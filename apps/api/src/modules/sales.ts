import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { addDays, businessDate as today, D, type Dec } from '@bessma/shared';
import { db, type Db } from '../db';
import { type Actor, hasPermission, requireActor, requirePermission } from '../lib/auth';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors';
import { idempotent } from '../lib/idempotency';
import { decodeCursor, likePattern, parseList, resolveRange, toPage } from '../lib/list';
import { writeAudit } from '../lib/audit';
import { assertShopAccess, requireOpenSession } from '../lib/driver';
import { dateIn, moneyIn, qtyIn } from '../lib/num';
import { makeCtx, rangeSql, readFactories } from '../lib/scope';
import { normSearch } from '@bessma/shared';
import { InsufficientError, m2, nextNumber, nextShopNumber, s, type PostCtx } from '../engine/core';
import { driverCustodyAccount, moneyAccount, postJournal, sysAccount } from '../engine/ledger';
import { createEvent, lorryLocations, move, shopLocation, sumValue } from '../engine/stock';

export const shopLabel = (sh: { name: string | null; number: number }) => sh.name || `#${String(sh.number).padStart(4, '0')}`;

const paymentsSchema = z
  .array(z.object({ accountId: z.union([z.uuid(), z.literal('CASH')]), amount: moneyIn, reference: z.string().trim().max(60).optional().nullable() }))
  .max(5)
  .default([]);

/** Shop receivable (AR) and unapplied credit from the ledger. */
async function shopBalances(trx: Db, companyId: string, shopIds: string[]) {
  if (!shopIds.length) return new Map<string, { receivable: string; credit: string }>();
  const ar = await sysAccount(trx, companyId, 'ar');
  const cr = await sysAccount(trx, companyId, 'unapplied_credits');
  const rows = await trx
    .selectFrom('journal_line')
    .select(['party_id', sql<string>`coalesce(sum(debit - credit) filter (where account_id = ${ar}), 0)`.as('ar'), sql<string>`coalesce(sum(credit - debit) filter (where account_id = ${cr}), 0)`.as('cr')])
    .where('party_type', '=', 'SHOP').where('party_id', 'in', shopIds).where('account_id', 'in', [ar, cr])
    .groupBy('party_id').execute();
  return new Map(rows.map((r) => [r.party_id!, { receivable: new D(r.ar).toFixed(2), credit: new D(r.cr).toFixed(2) }]));
}

function nextVisit(ctx: PostCtx, shop: { visit_interval_days: number }, requested?: string | null) {
  if (requested) {
    if (requested < ctx.businessDate) throw badRequest('next_visit_past', 'Next visit cannot be in the past', { nextVisitOn: 'past' });
    return requested;
  }
  return addDays(ctx.businessDate, shop.visit_interval_days);
}

/** Records collections, allocates them to the shop's oldest open invoices of this factory, keeps any excess as shop credit. */
async function recordPayments(
  ctx: PostCtx,
  p: { shop: { id: string; number: number; name: string | null }; driver: { id: string; full_name: string; phone: string }; visitId: string | null; payments: z.infer<typeof paymentsSchema> },
) {
  const out: { id: string; number: string; amount: string; status: string; account: string }[] = [];
  if (!p.payments.length) return out;
  const ar = await sysAccount(ctx.trx, ctx.companyId, 'ar');
  const credits = await sysAccount(ctx.trx, ctx.companyId, 'unapplied_credits');
  const pendingAcc = await sysAccount(ctx.trx, ctx.companyId, 'wallet_pending');
  for (const pay of p.payments) {
    const amount = new D(pay.amount);
    if (!amount.greaterThan(0)) throw badRequest('amount', 'Amount must be positive', { payments: 'positive' });
    // cash stays in the driver's custody until handed over; wallets/bank wait for verification
    let accountId: string;
    let status: 'VERIFIED' | 'PENDING';
    let accName: string;
    if (pay.accountId === 'CASH') {
      accountId = await driverCustodyAccount(ctx.trx, ctx.companyId, p.driver);
      status = 'VERIFIED';
      accName = 'CASH';
    } else {
      const acc = await moneyAccount(ctx.trx, ctx.companyId, pay.accountId, ['WALLET', 'BANK']);
      accountId = acc.id;
      status = 'PENDING';
      accName = acc.name_fr;
    }
    const number = await nextNumber(ctx.trx, ctx.companyId, 'PAY');
    const payment = await ctx.trx
      .insertInto('payment')
      .values({ company_id: ctx.companyId, factory_id: ctx.factoryId, number, shop_id: p.shop.id, driver_id: p.driver.id, visit_id: p.visitId, account_id: accountId, amount: s(amount, 2), reference: pay.reference || null, status, business_date: ctx.businessDate, posted_by: ctx.actor.id })
      .returning('id')
      .executeTakeFirstOrThrow();

    // oldest open invoices first, locked
    const open = await ctx.trx.selectFrom('sales_invoice').select(['id', 'total', 'paid']).where('shop_id', '=', p.shop.id).where('factory_id', '=', ctx.factoryId)
      .where(sql<boolean>`paid < total`).orderBy('posted_at').orderBy('id').forUpdate().execute();
    let left = amount;
    for (const inv of open) {
      if (left.isZero()) break;
      const due = new D(inv.total).minus(inv.paid);
      const apply = D.min(due, left);
      await ctx.trx.insertInto('payment_allocation').values({ payment_id: payment.id, invoice_id: inv.id, amount: s(apply, 2) }).execute();
      await ctx.trx.updateTable('sales_invoice').set({ paid: s(new D(inv.paid).plus(apply), 2) }).where('id', '=', inv.id).execute();
      left = left.minus(apply);
    }
    const applied = amount.minus(left);
    await postJournal(ctx, { sourceType: 'PAYMENT', sourceId: payment.id, purpose: 'collection', memo: `${number} ${shopLabel(p.shop)}` }, [
      { accountId: status === 'PENDING' ? pendingAcc : accountId, debit: amount },
      { accountId: ar, credit: applied, partyType: 'SHOP', partyId: p.shop.id },
      { accountId: credits, credit: left, partyType: 'SHOP', partyId: p.shop.id },
    ]);
    out.push({ id: payment.id, number, amount: s(amount, 2), status, account: accName });
  }
  return out;
}

/** Sale recognition: invoice, AR + revenue, COGS + inventory. Lines carry the exact cost layers sold. */
async function postInvoice(
  ctx: PostCtx,
  p: { shopId: string; sourceType: 'VISIT' | 'DELIVERY'; sourceId: string; lines: { productId: string; lotId: string; layerId: string; positionId?: string; qty: Dec; unitPrice: Dec; cogs: Dec }[] },
) {
  const number = await nextNumber(ctx.trx, ctx.companyId, 'INV');
  const lines = p.lines.map((l) => ({ ...l, amount: m2(l.qty.times(l.unitPrice)) }));
  const total = lines.reduce((t, l) => t.plus(l.amount), new D(0));
  const cogs = lines.reduce((t, l) => t.plus(l.cogs), new D(0));
  const inv = await ctx.trx
    .insertInto('sales_invoice')
    .values({ company_id: ctx.companyId, factory_id: ctx.factoryId, number, shop_id: p.shopId, source_type: p.sourceType, source_id: p.sourceId, business_date: ctx.businessDate, total: s(total, 2), cogs: s(cogs, 2), posted_by: ctx.actor.id })
    .returning('id')
    .executeTakeFirstOrThrow();
  await ctx.trx.insertInto('invoice_line').values(lines.map((l) => ({ invoice_id: inv.id, product_id: l.productId, lot_id: l.lotId, layer_id: l.layerId, position_id: l.positionId ?? null, qty: s(l.qty), unit_price: s(l.unitPrice, 2), amount: s(l.amount, 2), cogs: s(l.cogs, 2) }))).execute();
  await postJournal(ctx, { sourceType: 'INVOICE', sourceId: inv.id, purpose: 'sale', memo: number }, [
    { accountId: await sysAccount(ctx.trx, ctx.companyId, 'ar'), debit: total, partyType: 'SHOP', partyId: p.shopId },
    { accountId: await sysAccount(ctx.trx, ctx.companyId, 'revenue'), credit: total },
  ]);
  await postJournal(ctx, { sourceType: 'INVOICE', sourceId: inv.id, purpose: 'cogs', memo: number }, [
    { accountId: await sysAccount(ctx.trx, ctx.companyId, 'cogs'), debit: cogs },
    { accountId: await sysAccount(ctx.trx, ctx.companyId, 'inventory_finished'), credit: cogs },
  ]);
  return { id: inv.id, number, total, cogs };
}

async function driverRow(trx: Db, a: Actor) {
  return trx.selectFrom('app_user').select(['id', 'full_name', 'phone']).where('id', '=', a.id).executeTakeFirstOrThrow();
}

export function salesRoutes(app: FastifyInstance) {
  // ---- shops ---------------------------------------------------------------
  app.get('/api/v1/shops', async (req) => {
    const a = requireActor(req);
    if (a.role !== 'DRIVER' && !hasPermission(a, 'sales.view')) throw forbidden('permission', 'Missing permission: sales.view');
    const lq = parseList(req.query);
    const f = z.object({ due: z.enum(['overdue', 'today', 'upcoming', 'due']).optional(), driverId: z.uuid().optional() }).parse(req.query);
    const cursor = decodeCursor(lq.cursor);
    const day = today();
    let q = db.selectFrom('shop as sh').select(['sh.id', 'sh.number', 'sh.name', 'sh.owner_name', 'sh.phone', 'sh.location_text', 'sh.next_visit_on', 'sh.notes',
      sql<string>`coalesce((select sum(cp.delivered_qty - cp.sold_qty - cp.returned_qty - cp.damaged_qty) from consignment_position cp where cp.shop_id = sh.id), 0)`.as('consigned_qty'),
      sql<string>`coalesce((select sum((cp.delivered_qty - cp.sold_qty - cp.returned_qty - cp.damaged_qty) * cp.unit_price) from consignment_position cp where cp.shop_id = sh.id), 0)`.as('consigned_value'),
      sql<string>`coalesce(sh.next_visit_on::text, '9999-12-31')`.as('sort_date')])
      .where('sh.company_id', '=', a.companyId).where('sh.archived_at', 'is', null);
    if (a.role === 'DRIVER') q = q.where((eb) => eb.exists(eb.selectFrom('shop_assignment as x').select('x.shop_id').whereRef('x.shop_id', '=', 'sh.id').where('x.driver_id', '=', a.id)));
    else if (f.driverId) q = q.where((eb) => eb.exists(eb.selectFrom('shop_assignment as x').select('x.shop_id').whereRef('x.shop_id', '=', 'sh.id').where('x.driver_id', '=', f.driverId!)));
    if (lq.q) q = q.where(sql<boolean>`sh.search_text like ${likePattern(normSearch(lq.q))}`);
    if (f.due === 'overdue') q = q.where('sh.next_visit_on', '<', day);
    if (f.due === 'today') q = q.where('sh.next_visit_on', '=', day);
    if (f.due === 'due') q = q.where('sh.next_visit_on', '<=', day);
    if (f.due === 'upcoming') q = q.where('sh.next_visit_on', '>', day);
    // overdue first, then due, then upcoming; no date last
    if (cursor) q = q.where(sql<boolean>`(coalesce(sh.next_visit_on::text, '9999-12-31'), sh.number) > (${String(cursor[0])}, ${Number(cursor[1])})`);
    const rows = await q.orderBy(sql`coalesce(sh.next_visit_on::text, '9999-12-31')`).orderBy('sh.number').limit(lq.limit + 1).execute();
    const bal = await shopBalances(db, a.companyId, rows.map((r) => r.id));
    return toPage(
      rows.map((r) => ({
        id: r.id, number: r.number, label: shopLabel(r), name: r.name, ownerName: r.owner_name, phone: r.phone, locationText: r.location_text, notes: r.notes,
        nextVisitOn: r.next_visit_on, overdue: r.next_visit_on ? r.next_visit_on < day : false, consignedQty: r.consigned_qty, consignedValue: new D(r.consigned_value).toFixed(2),
        receivable: bal.get(r.id)?.receivable ?? '0.00', credit: bal.get(r.id)?.credit ?? '0.00', sortDate: r.sort_date,
      })),
      lq.limit, (r) => [r.sortDate, r.number], null,
    );
  });

  app.get<{ Params: { id: string } }>('/api/v1/shops/:id', async (req) => {
    const a = requireActor(req);
    if (a.role !== 'DRIVER' && !hasPermission(a, 'sales.view')) throw forbidden();
    const shop = await assertShopAccess(db, a, req.params.id);
    const positions = await db
      .selectFrom('consignment_position as cp').innerJoin('product as p', 'p.id', 'cp.product_id').innerJoin('lot', 'lot.id', 'cp.lot_id').innerJoin('delivery_line as dl', 'dl.id', 'cp.delivery_line_id').innerJoin('delivery as d', 'd.id', 'dl.delivery_id')
      .select(['cp.id', 'cp.product_id', 'cp.factory_id', 'p.name_ar', 'p.name_fr', 'lot.code as lot', 'lot.expires_on', 'cp.unit_price', 'cp.delivered_qty', 'd.number as delivery', 'd.business_date',
        sql<string>`cp.delivered_qty - cp.sold_qty - cp.returned_qty - cp.damaged_qty`.as('remaining')])
      .where('cp.shop_id', '=', shop.id).where(sql<boolean>`cp.sold_qty + cp.returned_qty + cp.damaged_qty < cp.delivered_qty`)
      .where('cp.factory_id', 'in', a.factoryIds.length ? a.factoryIds : ['00000000-0000-0000-0000-000000000000'])
      .orderBy('cp.delivered_at').execute();
    const invoices = await db.selectFrom('sales_invoice').select(['id', 'number', 'business_date', 'total', 'paid']).where('shop_id', '=', shop.id).where(sql<boolean>`paid < total`).orderBy('posted_at').execute();
    const bal = (await shopBalances(db, a.companyId, [shop.id])).get(shop.id);
    const recent = await sql<{ kind: string; number: string; business_date: string; amount: string; posted_at: Date }>`
      (select 'DELIVERY' as kind, number, business_date::text, total_value as amount, posted_at from delivery where shop_id = ${shop.id} order by posted_at desc limit 10)
      union all (select 'VISIT', number, business_date::text, sold_value, posted_at from visit where shop_id = ${shop.id} order by posted_at desc limit 10)
      union all (select 'PAYMENT:' || status, number, business_date::text, amount, posted_at from payment where shop_id = ${shop.id} order by posted_at desc limit 10)
      order by posted_at desc limit 20`.execute(db);
    return {
      shop: { id: shop.id, number: shop.number, label: shopLabel(shop), name: shop.name, ownerName: shop.owner_name, phone: shop.phone, locationText: shop.location_text, notes: shop.notes, nextVisitOn: shop.next_visit_on, visitIntervalDays: shop.visit_interval_days },
      positions: positions.map((r) => ({ id: r.id, productId: r.product_id, factoryId: r.factory_id, nameAr: r.name_ar, nameFr: r.name_fr, lot: r.lot, expiresOn: r.expires_on, unitPrice: r.unit_price, remaining: r.remaining, delivery: r.delivery, deliveredOn: r.business_date })),
      receivable: bal?.receivable ?? '0.00',
      credit: bal?.credit ?? '0.00',
      openInvoices: invoices.map((i) => ({ id: i.id, number: i.number, businessDate: i.business_date, total: i.total, due: new D(i.total).minus(i.paid).toFixed(2) })),
      recent: recent.rows.map((r) => ({ kind: r.kind, number: r.number, businessDate: r.business_date, amount: r.amount, postedAt: r.posted_at })),
    };

  });

  app.post('/api/v1/shops', async (req, reply) => {
    const a = requireActor(req);
    if (a.role !== 'DRIVER' && !hasPermission(a, 'sales.manage')) throw forbidden('permission', 'Missing permission: sales.manage');
    const opt = z.string().trim().max(200).optional().nullable().transform((v) => v || null);
    const input = z.object({ name: opt, ownerName: opt, phone: z.string().trim().max(20).optional().nullable().transform((v) => v?.replace(/\s/g, '') || null), locationText: opt, notes: z.string().trim().max(500).optional().nullable().transform((v) => v || null), driverId: z.uuid().optional() }).parse(req.body);
    const res = await idempotent(req, a, async (trx) => {
      const number = await nextShopNumber(trx, a.companyId);
      const sh = await trx.insertInto('shop').values({ company_id: a.companyId, number, name: input.name, owner_name: input.ownerName, phone: input.phone, location_text: input.locationText, notes: input.notes, created_by: a.id }).returning('id').executeTakeFirstOrThrow();
      const driverId = a.role === 'DRIVER' ? a.id : input.driverId;
      if (driverId) await trx.insertInto('shop_assignment').values({ shop_id: sh.id, driver_id: driverId }).execute();
      // possible duplicates are only hinted, never blocked
      const dup = input.phone ? await trx.selectFrom('shop').select(['id', 'number', 'name']).where('company_id', '=', a.companyId).where('phone', '=', input.phone).where('id', '!=', sh.id).execute() : [];
      await writeAudit(trx, a, { action: 'shop.create', entityType: 'shop', entityId: sh.id, after: input, label: shopLabel({ name: input.name, number }) });
      return { status: 201, body: { id: sh.id, number, label: shopLabel({ name: input.name, number }), possibleDuplicates: dup.map((d) => ({ id: d.id, label: shopLabel(d) })) } };
    });
    return reply.status(res.status).send(res.body);
  });

  // ---- deliveries ---------------------------------------------------------------
  app.post('/api/v1/deliveries', async (req, reply) => {
    const a = requireActor(req);
    const input = z.object({
      shopId: z.uuid(), type: z.enum(['CONSIGNMENT', 'CREDIT', 'DIRECT']).default('CONSIGNMENT'),
      lines: z.array(z.object({ productId: z.uuid(), qty: qtyIn, unitPrice: moneyIn.optional().nullable(), lotId: z.uuid().optional().nullable() })).min(1).max(30),
      payments: paymentsSchema, nextVisitOn: dateIn.optional().nullable(),
    }).parse(req.body);
    if (input.type === 'CREDIT' && !hasPermission(a, 'credit_sale')) throw forbidden('permission', 'Missing permission: credit_sale');
    if (input.type !== 'DIRECT' && input.payments.length) throw badRequest('payments_not_allowed', 'Collect payments on a visit or a direct sale');

    const res = await idempotent(req, a, async (trx) => {
      const shop = await assertShopAccess(trx, a, input.shopId);
      const { lorry, session } = await requireOpenSession(trx, a);
      const ctx = makeCtx(trx, a, session.factory_id);
      const products = await trx.selectFrom('product').select(['id', 'type', 'default_price', 'name_fr']).where('company_id', '=', a.companyId).where('id', 'in', input.lines.map((l) => l.productId)).execute();
      const locs = await lorryLocations(trx, lorry.lorry_id);
      const number = await nextNumber(trx, a.companyId, 'DLV');
      const deliveryId = crypto.randomUUID();
      const eventId = await createEvent(ctx, input.type === 'CONSIGNMENT' ? 'CONSIGN' : 'SALE', 'DELIVERY', deliveryId);
      const toShop = input.type === 'CONSIGNMENT' ? await shopLocation(trx, a.companyId, ctx.factoryId, shop) : null;
      let totalValue = new D(0);
      const invoiceLines: Parameters<typeof postInvoice>[1]['lines'] = [];
      const lineRows: { id: string; delivery_id: string; product_id: string; qty: string; unit_price: string; price_overridden: boolean }[] = [];
      const positions: Record<string, unknown>[] = [];
      for (const [i, l] of input.lines.entries()) {
        const p = products.find((x) => x.id === l.productId);
        if (!p || p.type !== 'FINISHED') throw badRequest('product', 'Only finished products can be delivered', { [`lines.${i}.productId`]: 'invalid' });
        if (p.default_price === null && !l.unitPrice) throw badRequest('price_required', 'Price required', { [`lines.${i}.unitPrice`]: 'required' });
        const price = new D(l.unitPrice ?? p.default_price!);
        const overridden = p.default_price === null || !price.equals(p.default_price);
        if (overridden && p.default_price !== null && !hasPermission(a, 'price_override')) throw forbidden('price_override', 'Changing the price needs permission');
        const qty = new D(l.qty);
        // the actual price is stored on the transaction, never a reference to the price list
        const allocs = await move(ctx, eventId, { from: locs.stock, to: toShop, productId: p.id, qty, lotId: l.lotId ?? undefined });
        const lineId = crypto.randomUUID();
        lineRows.push({ id: lineId, delivery_id: deliveryId, product_id: p.id, qty: s(qty), unit_price: s(price, 2), price_overridden: overridden });
        totalValue = totalValue.plus(m2(qty.times(price)));
        for (const al of allocs) {
          if (toShop) positions.push({ company_id: a.companyId, factory_id: ctx.factoryId, shop_id: shop.id, delivery_line_id: lineId, product_id: p.id, lot_id: al.lotId, layer_id: al.layerId, unit_price: s(price, 2), delivered_qty: s(al.qty) });
          else invoiceLines.push({ productId: p.id, lotId: al.lotId, layerId: al.layerId, qty: al.qty, unitPrice: price, cogs: al.value });
        }
      }
      const nextOn = input.type === 'DIRECT' ? (shop.next_visit_on ?? null) : nextVisit(ctx, shop, input.nextVisitOn);
      await trx.insertInto('delivery').values({ id: deliveryId, company_id: a.companyId, factory_id: ctx.factoryId, number, type: input.type, session_id: session.id, shop_id: shop.id, driver_id: a.id, business_date: ctx.businessDate, next_visit_on: nextOn, total_value: s(totalValue, 2), posted_by: a.id }).execute();
      await trx.insertInto('delivery_line').values(lineRows).execute();
      if (positions.length) await trx.insertInto('consignment_position').values(positions as never).execute();
      let invoice: Awaited<ReturnType<typeof postInvoice>> | null = null;
      let pays: Awaited<ReturnType<typeof recordPayments>> = [];
      if (input.type !== 'CONSIGNMENT') {
        invoice = await postInvoice(ctx, { shopId: shop.id, sourceType: 'DELIVERY', sourceId: deliveryId, lines: invoiceLines });
        if (input.type === 'DIRECT') {
          const paid = input.payments.reduce((t, p) => t.plus(p.amount), new D(0));
          if (paid.greaterThan(invoice.total)) throw badRequest('overpaid', 'Payments exceed the sale total', { payments: 'max' });
          if (paid.lessThan(invoice.total) && !hasPermission(a, 'credit_sale')) throw badRequest('unpaid', 'A direct sale must be paid in full', { payments: 'total' });
          pays = await recordPayments(ctx, { shop, driver: await driverRow(trx, a), visitId: null, payments: input.payments });
        }
      }
      if (nextOn) await trx.updateTable('shop').set({ next_visit_on: nextOn }).where('id', '=', shop.id).execute();
      await writeAudit(trx, a, { action: `delivery.${input.type.toLowerCase()}`, entityType: 'delivery', entityId: deliveryId, factoryId: ctx.factoryId, after: { number, shop: shopLabel(shop), total: s(totalValue, 2) }, label: `${number} ${shopLabel(shop)}` });
      return { status: 201, body: { id: deliveryId, number, type: input.type, potentialValue: s(totalValue, 2), invoice: invoice ? { number: invoice.number, total: s(invoice.total, 2) } : null, payments: pays, nextVisitOn: nextOn } };
    });
    return reply.status(res.status).send(res.body);
  });

  // ---- visit / settlement ------------------------------------------------------------
  app.post('/api/v1/visits', async (req, reply) => {
    const a = requireActor(req);
    const input = z.object({
      shopId: z.uuid(),
      lines: z.array(z.object({ productId: z.uuid(), sold: qtyIn.default('0'), returned: qtyIn.default('0'), damaged: qtyIn.default('0') })).max(30).default([]),
      payments: paymentsSchema, nextVisitOn: dateIn.optional().nullable(), notes: z.string().trim().max(500).optional().nullable(),
    }).parse(req.body);

    const res = await idempotent(req, a, async (trx) => {
      const shop = await assertShopAccess(trx, a, input.shopId);
      const { lorry, session } = await requireOpenSession(trx, a);
      const ctx = makeCtx(trx, a, session.factory_id);
      const lines = input.lines.filter((l) => !new D(l.sold).plus(l.returned).plus(l.damaged).isZero());
      if (!lines.length && !input.payments.length && !input.nextVisitOn) throw badRequest('empty_visit', 'Nothing to record');
      const locs = await lorryLocations(trx, lorry.lorry_id);
      const shopLoc = await shopLocation(trx, a.companyId, ctx.factoryId, shop);
      const number = await nextNumber(trx, a.companyId, 'VIS');
      const visitId = crypto.randomUUID();
      const events: Record<string, string> = {};
      const eventFor = async (t: 'VISIT_SALE' | 'VISIT_RETURN' | 'VISIT_DAMAGED') => (events[t] ??= await createEvent(ctx, t, 'VISIT', visitId));
      const visitLines: Record<string, unknown>[] = [];
      const invoiceLines: Parameters<typeof postInvoice>[1]['lines'] = [];

      for (const [i, l] of lines.entries()) {
        // open positions of this factory at the shop, oldest first, locked
        const pos = await trx.selectFrom('consignment_position').selectAll().where('shop_id', '=', shop.id).where('factory_id', '=', ctx.factoryId).where('product_id', '=', l.productId)
          .where(sql<boolean>`sold_qty + returned_qty + damaged_qty < delivered_qty`).orderBy('delivered_at').orderBy('id').forUpdate().execute();
        const held = pos.reduce((t, p) => t.plus(new D(p.delivered_qty).minus(p.sold_qty).minus(p.returned_qty).minus(p.damaged_qty)), new D(0));
        const want = { sold: new D(l.sold), returned: new D(l.returned), damaged: new D(l.damaged) };
        // never return or sell more than the shop holds on consignment
        if (want.sold.plus(want.returned).plus(want.damaged).greaterThan(held)) {
          throw new InsufficientError('consignment', { line: i, productId: l.productId, held: s(held), requested: s(want.sold.plus(want.returned).plus(want.damaged)) });
        }
        for (const p of pos) {
          let rem = new D(p.delivered_qty).minus(p.sold_qty).minus(p.returned_qty).minus(p.damaged_qty);
          const take = { sold: new D(0), returned: new D(0), damaged: new D(0) };
          for (const k of ['sold', 'returned', 'damaged'] as const) {
            const q = D.min(rem, want[k]);
            take[k] = q;
            want[k] = want[k].minus(q);
            rem = rem.minus(q);
          }
          if (take.sold.plus(take.returned).plus(take.damaged).isZero()) continue;
          if (take.sold.greaterThan(0)) {
            const al = await move(ctx, await eventFor('VISIT_SALE'), { from: shopLoc, to: null, productId: p.product_id, qty: take.sold, layerId: p.layer_id });
            invoiceLines.push({ productId: p.product_id, lotId: p.lot_id, layerId: p.layer_id, positionId: p.id, qty: take.sold, unitPrice: new D(p.unit_price), cogs: sumValue(al) });
          }
          // unsold returns and damaged goods ride back in the lorry's quarantine; not a sale, not a refund
          if (take.returned.greaterThan(0)) await move(ctx, await eventFor('VISIT_RETURN'), { from: shopLoc, to: locs.quarantine, productId: p.product_id, qty: take.returned, layerId: p.layer_id });
          if (take.damaged.greaterThan(0)) await move(ctx, await eventFor('VISIT_DAMAGED'), { from: shopLoc, to: locs.quarantine, productId: p.product_id, qty: take.damaged, layerId: p.layer_id });
          await trx.updateTable('consignment_position').set({
            sold_qty: s(new D(p.sold_qty).plus(take.sold)), returned_qty: s(new D(p.returned_qty).plus(take.returned)), damaged_qty: s(new D(p.damaged_qty).plus(take.damaged)),
          }).where('id', '=', p.id).execute();
          visitLines.push({ visit_id: visitId, position_id: p.id, product_id: p.product_id, held_qty: s(new D(p.delivered_qty).minus(p.sold_qty).minus(p.returned_qty).minus(p.damaged_qty)), sold_qty: s(take.sold), returned_qty: s(take.returned), damaged_qty: s(take.damaged) });
        }
      }

      const nextOn = nextVisit(ctx, shop, input.nextVisitOn);
      const collected = input.payments.reduce((t, p) => t.plus(p.amount), new D(0));
      // invoice first so the (immutable) visit row is written once with its final sold value
      const invoice = invoiceLines.length ? await postInvoice(ctx, { shopId: shop.id, sourceType: 'VISIT', sourceId: visitId, lines: invoiceLines }) : null;
      await trx.insertInto('visit').values({
        id: visitId, company_id: a.companyId, factory_id: ctx.factoryId, number, shop_id: shop.id, driver_id: a.id, session_id: session.id, business_date: ctx.businessDate,
        next_visit_on: nextOn, sold_value: invoice ? s(invoice.total, 2) : '0', collected: s(collected, 2), notes: input.notes || null, posted_by: a.id,
      }).execute();
      if (visitLines.length) await trx.insertInto('visit_line').values(visitLines as never).execute();
      const pays = await recordPayments(ctx, { shop, driver: await driverRow(trx, a), visitId, payments: input.payments });
      await trx.updateTable('shop').set({ next_visit_on: nextOn }).where('id', '=', shop.id).execute();
      const bal = (await shopBalances(trx, a.companyId, [shop.id])).get(shop.id);
      const stillHeld = await trx.selectFrom('consignment_position').select(sql<string>`coalesce(sum(delivered_qty - sold_qty - returned_qty - damaged_qty), 0)`.as('q')).where('shop_id', '=', shop.id).executeTakeFirstOrThrow();
      await writeAudit(trx, a, { action: 'visit.post', entityType: 'visit', entityId: visitId, factoryId: ctx.factoryId, after: { number, sold: invoice ? s(invoice.total, 2) : '0.00', collected: s(collected, 2) }, label: `${number} ${shopLabel(shop)}` });
      return {
        status: 201,
        body: {
          id: visitId, number, invoice: invoice ? { number: invoice.number, total: s(invoice.total, 2) } : null, payments: pays,
          receivable: bal?.receivable ?? '0.00', credit: bal?.credit ?? '0.00', consignedQty: stillHeld.q, nextVisitOn: nextOn,
          allocation: visitLines.map((v) => ({ positionId: v.position_id, productId: v.product_id, sold: v.sold_qty, returned: v.returned_qty, damaged: v.damaged_qty })),
        },
      };
    });
    return reply.status(res.status).send(res.body);
  });

  /** Payment methods a collector can pick: cash (driver custody) plus company wallets and bank. No balances. */
  app.get('/api/v1/payment-methods', async (req) => {
    const a = requireActor(req);
    const rows = await db.selectFrom('account').select(['id', 'name_ar', 'name_fr', 'kind']).where('company_id', '=', a.companyId).where('kind', 'in', ['WALLET', 'BANK']).where('active', '=', true).orderBy('code').execute();
    return { items: [{ id: 'CASH', nameAr: 'نقدًا', nameFr: 'Espèces', kind: 'CASH' }, ...rows.map((r) => ({ id: r.id, nameAr: r.name_ar, nameFr: r.name_fr, kind: r.kind }))] };
  });

  // ---- payments ---------------------------------------------------------------------
  app.get('/api/v1/payments', async (req) => {
    const a = requireActor(req);
    if (!hasPermission(a, 'finance.view') && !hasPermission(a, 'sales.view')) throw forbidden();
    const lq = parseList(req.query);
    const f = z.object({ status: z.enum(['PENDING', 'VERIFIED', 'REJECTED']).optional(), factoryId: z.string().optional() }).parse(req.query);
    // pending verifications are always shown in full; everything else follows the date window
    const range = f.status === 'PENDING' ? { from: null, to: null, all: true } : resolveRange(lq);
    const cursor = decodeCursor(lq.cursor);
    let q = db.selectFrom('payment as p').innerJoin('shop as sh', 'sh.id', 'p.shop_id').innerJoin('account as ac', 'ac.id', 'p.account_id').leftJoin('app_user as u', 'u.id', 'p.driver_id')
      .select(['p.id', 'p.number', 'p.amount', 'p.status', 'p.reference', 'p.business_date', 'p.posted_at', 'p.factory_id', 'sh.number as shop_number', 'sh.name as shop_name', 'ac.name_ar as account_ar', 'ac.name_fr as account_fr', 'ac.kind', 'u.full_name as driver'])
      .where('p.company_id', '=', a.companyId).where('p.factory_id', 'in', readFactories(a, f.factoryId)).where(rangeSql('p.posted_at', range));
    if (f.status) q = q.where('p.status', '=', f.status);
    if (lq.q) q = q.where(sql<boolean>`(p.number ilike ${'%' + lq.q + '%'} or p.reference ilike ${'%' + lq.q + '%'} or sh.search_text like ${likePattern(normSearch(lq.q))})`);
    if (cursor) q = q.where(sql<boolean>`(p.posted_at, p.id) < (${String(cursor[0])}::timestamptz, ${String(cursor[1])}::uuid)`);
    const rows = await q.orderBy('p.posted_at', 'desc').orderBy('p.id', 'desc').limit(lq.limit + 1).execute();
    return toPage(rows.map((r) => ({
      id: r.id, number: r.number, amount: r.amount, status: r.status, reference: r.reference, businessDate: r.business_date, postedAt: r.posted_at, factoryId: r.factory_id,
      shop: shopLabel({ name: r.shop_name, number: r.shop_number }), accountAr: r.kind === 'DRIVER_CUSTODY' ? 'نقدًا (عهدة السائق)' : r.account_ar, accountFr: r.kind === 'DRIVER_CUSTODY' ? 'Espèces (caisse chauffeur)' : r.account_fr, driver: r.driver,
    })), lq.limit, (r) => [r.postedAt, r.id], range);
  });

  app.post<{ Params: { id: string } }>('/api/v1/payments/:id/verify', async (req, reply) => {
    const a = requirePermission(req, 'finance.manage');
    const res = await idempotent(req, a, async (trx) => {
      const p = await trx.selectFrom('payment').selectAll().where('id', '=', req.params.id).where('company_id', '=', a.companyId).forUpdate().executeTakeFirst();
      if (!p) throw notFound('payment');
      const ctx = makeCtx(trx, a, p.factory_id);
      if (p.status !== 'PENDING') throw new AppError(409, 'not_pending', 'Payment is not pending');
      await trx.updateTable('payment').set({ status: 'VERIFIED', verified_at: new Date(), verified_by: a.id }).where('id', '=', p.id).execute();
      // posts once: the unique (source, purpose) on journal entries forbids a second verification entry
      await postJournal(ctx, { sourceType: 'PAYMENT', sourceId: p.id, purpose: 'verification', memo: p.number }, [
        { accountId: p.account_id, debit: new D(p.amount) },
        { accountId: await sysAccount(trx, a.companyId, 'wallet_pending'), credit: new D(p.amount) },
      ]);
      await writeAudit(trx, a, { action: 'payment.verify', entityType: 'payment', entityId: p.id, factoryId: p.factory_id, after: { amount: p.amount, reference: p.reference }, label: p.number });
      return { status: 200, body: { id: p.id, status: 'VERIFIED' } };
    });
    return reply.status(res.status).send(res.body);
  });
}
