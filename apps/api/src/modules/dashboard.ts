import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { addDays, businessDate as today, D } from '@bessma/shared';
import { db } from '../db';
import { hasPermission, requireActor, requirePermission } from '../lib/auth';
import { forbidden } from '../lib/errors';
import { parseList, resolveRange } from '../lib/list';
import { readFactories } from '../lib/scope';
import { accountBalance } from '../engine/ledger';
import { driverState } from '../lib/driver';
import { lorryStock } from './fleet';
import { shopLabel } from './sales';

const n = (v: unknown) => new D(String(v ?? 0));

export function dashboardRoutes(app: FastifyInstance) {
  /**
   * Company overview. Period flows (revenue, costs, collections) use business dates inside the window;
   * balances (money, receivables, inventory) are as of the window's end. Nothing is stored: all from ledger and movements.
   */
  app.get('/api/v1/dashboard', async (req) => {
    const a = requirePermission(req, 'reports.view');
    const lq = parseList(req.query);
    const range = resolveRange(lq);
    const { factoryId } = z.object({ factoryId: z.string().optional() }).parse(req.query);
    const fids = readFactories(a, factoryId);
    const allFactories = !factoryId || factoryId === 'all';
    const fromDate = range.from ? range.from.slice(0, 10) : '0001-01-01';
    const toDate = range.to ? range.to.slice(0, 10) : today();
    const showCost = hasPermission(a, 'cost.view');
    // corporate (no-factory) lines count only in the all-factories view
    const lineScope = allFactories ? sql`(jl.factory_id in (${sql.join(fids)}) or jl.factory_id is null)` : sql`jl.factory_id in (${sql.join(fids)})`;

    const flows = await sql<{ system_key: string | null; class: string; kind: string | null; dr: string; cr: string }>`
      select ac.system_key, ac.class, ac.kind, sum(jl.debit) as dr, sum(jl.credit) as cr
      from journal_line jl join account ac on ac.id = jl.account_id
      where jl.company_id = ${a.companyId} and jl.business_date between ${fromDate} and ${toDate} and ${lineScope}
        and ac.class in ('REVENUE', 'EXPENSE')
      group by ac.system_key, ac.class, ac.kind`.execute(db);
    const flow = (key: string) => flows.rows.filter((r) => r.system_key === key).reduce((t, r) => t.plus(n(r.dr).minus(r.cr)), new D(0));
    const revenue = flow('revenue').plus(flow('sales_returns')).negated();
    const cogs = flow('cogs');
    const opex = flows.rows.filter((r) => r.class === 'EXPENSE' && r.system_key === null).reduce((t, r) => t.plus(n(r.dr).minus(r.cr)), new D(0));
    const losses = flow('inventory_loss').plus(flow('abnormal_loss')).plus(flow('count_variance'));
    const otherIncome = flow('cash_over_short').negated();
    const gross = revenue.minus(cogs);

    const balances = await sql<{ system_key: string | null; kind: string | null; b: string }>`
      select ac.system_key, ac.kind, sum(jl.debit - jl.credit) as b
      from journal_line jl join account ac on ac.id = jl.account_id
      where jl.company_id = ${a.companyId} and jl.business_date <= ${toDate} and ${lineScope}
        and (ac.kind is not null or ac.system_key in ('ar', 'ap', 'wallet_pending', 'unapplied_credits', 'fixed_assets'))
      group by ac.system_key, ac.kind`.execute(db);
    const bal = (pred: (r: { system_key: string | null; kind: string | null }) => boolean) => balances.rows.filter(pred).reduce((t, r) => t.plus(r.b), new D(0));
    const money = { cash: bal((r) => r.kind === 'CASHBOX'), wallets: bal((r) => r.kind === 'WALLET'), bank: bal((r) => r.kind === 'BANK'), driverCustody: bal((r) => r.kind === 'DRIVER_CUSTODY') };
    const walletPending = bal((r) => r.system_key === 'wallet_pending');

    const collections = await db.selectFrom('payment').select([sql<string>`coalesce(sum(amount) filter (where status = 'VERIFIED'), 0)`.as('verified'), sql<string>`coalesce(sum(amount) filter (where status = 'PENDING'), 0)`.as('pending')])
      .where('company_id', '=', a.companyId).where('factory_id', 'in', fids).where('business_date', '>=', fromDate).where('business_date', '<=', toDate).executeTakeFirstOrThrow();

    // inventory at cost by location category, as of the end date, from movements
    const inv = await sql<{ cat: string; qty: string; value: string }>`
      with mv as (
        select l.type, l.lorry_id, m.qty, m.value from stock_movement m join inventory_event e on e.id = m.event_id join stock_location l on l.id = m.to_location_id
        where m.company_id = ${a.companyId} and e.business_date <= ${toDate} and l.factory_id in (${sql.join(fids)})
        union all
        select l.type, l.lorry_id, -m.qty, -m.value from stock_movement m join inventory_event e on e.id = m.event_id join stock_location l on l.id = m.from_location_id
        where m.company_id = ${a.companyId} and e.business_date <= ${toDate} and l.factory_id in (${sql.join(fids)})
      )
      select case when type in ('RAW', 'PACKAGING') then 'RAW' else type end as cat, sum(qty) as qty, sum(value) as value from mv group by 1`.execute(db);
    const cats = ['RAW', 'FINISHED', 'LORRY', 'SHOP_CONSIGNMENT', 'QUARANTINE', 'TRANSIT', 'WIP'];
    const inventory = cats.map((c) => {
      const r = inv.rows.find((x) => x.cat === c);
      return { category: c, qty: n(r?.qty).toFixed(2), value: showCost ? n(r?.value).toFixed(2) : null };
    }).filter((r) => !new D(r.qty).isZero() || ['RAW', 'FINISHED', 'LORRY', 'SHOP_CONSIGNMENT'].includes(r.category));
    const inventoryTotal = showCost ? inv.rows.reduce((t, r) => t.plus(r.value), new D(0)).toFixed(2) : null;

    const consigned = await db.selectFrom('consignment_position').select(sql<string>`coalesce(sum((delivered_qty - sold_qty - returned_qty - damaged_qty) * unit_price), 0)`.as('v')).where('company_id', '=', a.companyId).where('factory_id', 'in', fids).executeTakeFirstOrThrow();

    // trend: daily (or weekly for long windows) revenue and collections
    const days = range.all ? 9999 : Math.max(1, Math.round((new Date(toDate).getTime() - new Date(fromDate).getTime()) / 86400_000) + 1);
    const bucket = days > 62 ? 'week' : 'day';
    const trendFrom = range.all ? addDays(toDate, -364) : fromDate;
    const trend = await sql<{ d: string; revenue: string; collections: string }>`
      with r as (
        select date_trunc(${bucket}, jl.business_date)::date as d, sum(jl.credit - jl.debit) as v from journal_line jl join account ac on ac.id = jl.account_id
        where jl.company_id = ${a.companyId} and ac.system_key in ('revenue', 'sales_returns') and jl.business_date between ${trendFrom} and ${toDate} and ${lineScope} group by 1),
      c as (
        select date_trunc(${bucket}, business_date)::date as d, sum(amount) as v from payment
        where company_id = ${a.companyId} and factory_id in (${sql.join(fids)}) and status = 'VERIFIED' and business_date between ${trendFrom} and ${toDate} group by 1)
      select coalesce(r.d, c.d)::text as d, coalesce(r.v, 0) as revenue, coalesce(c.v, 0) as collections from r full join c on r.d = c.d order by 1`.execute(db);

    const day = today();
    const alerts = {
      overdueVisits: Number((await db.selectFrom('shop').select(sql<string>`count(*)`.as('c')).where('company_id', '=', a.companyId).where('archived_at', 'is', null).where('next_visit_on', '<', day).executeTakeFirstOrThrow()).c),
      pendingPayments: Number((await db.selectFrom('payment').select(sql<string>`count(*)`.as('c')).where('company_id', '=', a.companyId).where('factory_id', 'in', fids).where('status', '=', 'PENDING').executeTakeFirstOrThrow()).c),
      openSessions: Number((await db.selectFrom('distribution_session').select(sql<string>`count(*)`.as('c')).where('company_id', '=', a.companyId).where('factory_id', 'in', fids).where('status', '=', 'OPEN').where('business_date', '<', day).executeTakeFirstOrThrow()).c),
      expiringLots: Number((await sql<{ c: string }>`select count(distinct b.lot_id) as c from stock_balance b join lot on lot.id = b.lot_id join stock_location l on l.id = b.location_id
        where b.company_id = ${a.companyId} and b.qty > 0 and l.factory_id in (${sql.join(fids)}) and lot.expires_on <= ${addDays(day, 7)}`.execute(db)).rows[0]!.c),
      lowStock: Number((await sql<{ c: string }>`select count(*) as c from (
        select p.id from product p join stock_location l on l.factory_id in (${sql.join(fids)}) and l.type in ('RAW','PACKAGING','FINISHED') and l.lorry_id is null and l.shop_id is null
        left join stock_balance b on b.location_id = l.id and b.product_id = p.id
        where p.company_id = ${a.companyId} and p.archived_at is null and p.low_stock_threshold is not null
          and ((p.type in ('RAW','CONSUMABLE') and l.type = 'RAW') or (p.type = 'PACKAGING' and l.type = 'PACKAGING') or (p.type = 'FINISHED' and l.type = 'FINISHED'))
        group by p.id, l.factory_id, p.low_stock_threshold having coalesce(sum(b.qty), 0) < p.low_stock_threshold) x`.execute(db)).rows[0]!.c),
    };

    const factories = await sql<{ id: string; code: string; name_ar: string; name_fr: string; revenue: string; produced: string }>`
      select f.id, f.code, f.name_ar, f.name_fr,
        coalesce((select sum(jl.credit - jl.debit) from journal_line jl join account ac on ac.id = jl.account_id where jl.factory_id = f.id and ac.system_key in ('revenue','sales_returns') and jl.business_date between ${fromDate} and ${toDate}), 0) as revenue,
        coalesce((select sum(good_qty) from production_batch b where b.factory_id = f.id and b.business_date between ${fromDate} and ${toDate}), 0) as produced
      from factory f where f.id in (${sql.join(fids)}) order by f.code`.execute(db);

    return {
      range, fromDate, toDate, depreciationIncluded: false,
      period: {
        revenue: revenue.toFixed(2), cogs: cogs.toFixed(2), grossProfit: gross.toFixed(2), operatingExpenses: opex.toFixed(2), inventoryLosses: losses.toFixed(2),
        otherIncome: otherIncome.toFixed(2), operatingProfit: gross.minus(opex).minus(losses).plus(otherIncome).toFixed(2),
        collectionsVerified: n(collections.verified).toFixed(2), collectionsPending: n(collections.pending).toFixed(2),
      },
      balances: {
        cash: money.cash.toFixed(2), wallets: money.wallets.toFixed(2), bank: money.bank.toFixed(2), driverCustody: money.driverCustody.toFixed(2),
        financialTotal: money.cash.plus(money.wallets).plus(money.bank).plus(money.driverCustody).toFixed(2), walletPending: walletPending.toFixed(2),
        receivables: bal((r) => r.system_key === 'ar').toFixed(2), payables: bal((r) => r.system_key === 'ap').negated().toFixed(2),
        shopCredits: bal((r) => r.system_key === 'unapplied_credits').negated().toFixed(2), fixedAssets: showCost ? bal((r) => r.system_key === 'fixed_assets').toFixed(2) : null,
      },
      inventory, inventoryTotal, consignedPotential: n(consigned.v).toFixed(2),
      trend: { bucket, points: trend.rows.map((r) => ({ date: r.d, revenue: n(r.revenue).toFixed(2), collections: n(r.collections).toFixed(2) })) },
      alerts,
      factories: factories.rows.map((f) => ({ id: f.id, code: f.code, nameAr: f.name_ar, nameFr: f.name_fr, revenue: n(f.revenue).toFixed(2), produced: n(f.produced).toFixed(2) })),
    };
  });

  /** Driver home: own lorry, stock (no cost), cash held, visits due. */
  app.get('/api/v1/driver/home', async (req) => {
    const a = requireActor(req);
    if (a.role !== 'DRIVER') throw forbidden('driver_only');
    const st = await driverState(db, a);
    const custody = await db.selectFrom('account').select('id').where('driver_id', '=', a.id).executeTakeFirst();
    const day = today();
    const shops = await db.selectFrom('shop as sh').innerJoin('shop_assignment as x', 'x.shop_id', 'sh.id')
      .select(['sh.id', 'sh.number', 'sh.name', 'sh.phone', 'sh.next_visit_on']).where('x.driver_id', '=', a.id).where('sh.archived_at', 'is', null)
      .where('sh.next_visit_on', '<=', day).orderBy('sh.next_visit_on').orderBy('sh.number').limit(50).execute();
    const pending = await db.selectFrom('payment').select(sql<string>`coalesce(sum(amount), 0)`.as('v')).where('driver_id', '=', a.id).where('status', '=', 'PENDING').executeTakeFirstOrThrow();
    const stock = st.lorry ? await lorryStock(st.lorry.lorry_id, false) : [];
    return {
      lorry: st.lorry ? { id: st.lorry.lorry_id, code: st.lorry.code, plate: st.lorry.plate } : null,
      session: st.session ? { id: st.session.id, number: st.session.number, businessDate: st.session.business_date } : null,
      stock,
      unitsOnLorry: stock.filter((x) => x.kind === 'stock').reduce((t, x) => t.plus(x.qty), new D(0)).toString(),
      returnsAboard: stock.filter((x) => x.kind === 'returns').reduce((t, x) => t.plus(x.qty), new D(0)).toString(),
      cashHeld: custody ? (await accountBalance(db, custody.id)).toFixed(2) : '0.00',
      pendingVerification: n(pending.v).toFixed(2),
      visits: {
        overdue: shops.filter((s) => s.next_visit_on! < day).length,
        today: shops.filter((s) => s.next_visit_on === day).length,
        due: shops.map((s) => ({ id: s.id, label: shopLabel(s), phone: s.phone, nextVisitOn: s.next_visit_on, overdue: s.next_visit_on! < day })),
      },
    };
  });
}
