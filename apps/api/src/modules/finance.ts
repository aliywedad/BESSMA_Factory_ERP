import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { D, normSearch } from '@bessma/shared';
import { db } from '../db';
import { type Actor, requirePermission } from '../lib/auth';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { idempotent } from '../lib/idempotency';
import { decodeCursor, parseList, resolveRange, toPage } from '../lib/list';
import { writeAudit } from '../lib/audit';
import { dateIn, moneyIn } from '../lib/num';
import { makeCtx, rangeSql, readFactories, searchSql } from '../lib/scope';
import { nextNumber, s } from '../engine/core';
import { assertFunds, moneyAccount, postJournal, sysAccount } from '../engine/ledger';

const NIL = '00000000-0000-0000-0000-000000000000';

/** Money accounts this actor may see: corporate ones, cashboxes of their factories, custody of drivers in their factories. */
function visibleMoneyAccounts(a: Actor) {
  const f = a.factoryIds.length ? a.factoryIds : [NIL];
  return db
    .selectFrom('account as ac')
    .leftJoin('app_user as d', 'd.id', 'ac.driver_id')
    .select(['ac.id', 'ac.code', 'ac.name_ar', 'ac.name_fr', 'ac.kind', 'ac.factory_id', 'ac.driver_id', 'd.full_name as driver_name',
      sql<string>`coalesce((select sum(debit - credit) from journal_line jl where jl.account_id = ac.id), 0)`.as('balance')])
    .where('ac.company_id', '=', a.companyId).where('ac.kind', 'is not', null).where('ac.active', '=', true)
    .where((eb) => eb.or([
      eb.and([eb('ac.kind', '!=', 'DRIVER_CUSTODY'), eb.or([eb('ac.factory_id', 'is', null), eb('ac.factory_id', 'in', f)])]),
      eb.and([eb('ac.kind', '=', 'DRIVER_CUSTODY'), eb.exists(eb.selectFrom('user_factory as uf').select('uf.user_id').whereRef('uf.user_id', '=', 'ac.driver_id').where('uf.factory_id', 'in', f))]),
    ]));
}

export function financeRoutes(app: FastifyInstance) {
  app.get('/api/v1/accounts', async (req) => {
    const a = requirePermission(req, 'finance.view');
    const rows = await visibleMoneyAccounts(a).orderBy('ac.kind').orderBy('ac.code').execute();
    const sys = async (k: Parameters<typeof sysAccount>[2]) => {
      const id = await sysAccount(db, a.companyId, k);
      const r = await db.selectFrom('journal_line').select(sql<string>`coalesce(sum(debit - credit), 0)`.as('b')).where('account_id', '=', id).executeTakeFirstOrThrow();
      return new D(r.b);
    };
    return {
      items: rows.map((r) => ({ id: r.id, code: r.code, nameAr: r.name_ar, nameFr: r.name_fr, kind: r.kind, factoryId: r.factory_id, driverId: r.driver_id, driverName: r.driver_name, balance: new D(r.balance).toFixed(2) })),
      // company-wide control balances (signs flipped for liabilities)
      summary: {
        walletPending: (await sys('wallet_pending')).toFixed(2),
        receivables: (await sys('ar')).toFixed(2),
        payables: (await sys('ap')).negated().toFixed(2),
        shopCredits: (await sys('unapplied_credits')).negated().toFixed(2),
      },
    };
  });

  app.get<{ Params: { id: string } }>('/api/v1/accounts/:id/statement', async (req) => {
    const a = requirePermission(req, 'finance.view');
    const acc = await visibleMoneyAccounts(a).where('ac.id', '=', req.params.id).executeTakeFirst();
    if (!acc) throw notFound('account');
    const lq = parseList(req.query);
    const range = resolveRange(lq);
    const fromDate = range.from ? range.from.slice(0, 10) : null;
    const opening = fromDate ? await db.selectFrom('journal_line').select(sql<string>`coalesce(sum(debit - credit), 0)`.as('b')).where('account_id', '=', acc.id).where('business_date', '<', fromDate).executeTakeFirstOrThrow() : { b: '0' };
    let q = db.selectFrom('journal_line as l').innerJoin('journal_entry as e', 'e.id', 'l.entry_id')
      .select(['l.id', 'l.business_date', 'l.debit', 'l.credit', 'e.memo', 'e.source_type', 'e.purpose', 'e.posted_at']).where('l.account_id', '=', acc.id);
    if (fromDate) q = q.where('l.business_date', '>=', fromDate);
    if (range.to) q = q.where('l.business_date', '<=', range.to.slice(0, 10));
    const rows = await q.orderBy('l.business_date').orderBy('l.id').limit(500).execute();
    let run = new D(opening.b);
    return {
      account: { id: acc.id, nameAr: acc.name_ar, nameFr: acc.name_fr, kind: acc.kind }, opening: run.toFixed(2), range,
      items: rows.map((r) => {
        run = run.plus(r.debit).minus(r.credit);
        return { id: r.id, businessDate: r.business_date, memo: r.memo, sourceType: r.source_type, purpose: r.purpose, in: r.debit, out: r.credit, balance: run.toFixed(2) };
      }),
      closing: run.toFixed(2),
    };
  });

  // Driver cash custody -> factory cashbox: a transfer between accounts, never income or expense.
  app.post('/api/v1/cash-handovers', async (req, reply) => {
    const a = requirePermission(req, 'finance.manage');
    const input = z.object({ driverId: z.uuid(), toAccountId: z.uuid(), amount: moneyIn, businessDate: dateIn.optional(), notes: z.string().trim().max(300).optional().nullable() }).parse(req.body);
    const res = await idempotent(req, a, async (trx) => {
      const to = await moneyAccount(trx, a.companyId, input.toAccountId, ['CASHBOX']);
      if (!to.factory_id) throw badRequest('account', 'Pick a factory cashbox', { toAccountId: 'invalid' });
      const ctx = makeCtx(trx, a, to.factory_id, input.businessDate);
      const custody = await visibleMoneyAccounts(a).where('ac.driver_id', '=', input.driverId).executeTakeFirst();
      if (!custody) throw forbidden('driver_scope', 'Driver not in your factories');
      const amount = new D(input.amount);
      if (!amount.greaterThan(0)) throw badRequest('amount', 'Amount must be positive', { amount: 'positive' });
      await assertFunds(trx, custody.id, amount);
      const number = await nextNumber(trx, a.companyId, 'HND');
      const h = await trx.insertInto('cash_handover').values({ company_id: a.companyId, factory_id: ctx.factoryId, number, driver_id: input.driverId, from_account_id: custody.id, to_account_id: to.id, amount: s(amount, 2), business_date: ctx.businessDate, notes: input.notes || null, posted_by: a.id }).returning('id').executeTakeFirstOrThrow();
      await postJournal(ctx, { sourceType: 'HANDOVER', sourceId: h.id, purpose: 'handover', memo: `${number} ${custody.driver_name}` }, [
        { accountId: to.id, debit: amount },
        { accountId: custody.id, credit: amount },
      ]);
      await writeAudit(trx, a, { action: 'cash.handover', entityType: 'handover', entityId: h.id, factoryId: ctx.factoryId, after: { number, amount: s(amount, 2), driver: custody.driver_name }, label: number });
      return { status: 201, body: { id: h.id, number, amount: s(amount, 2) } };
    });
    return reply.status(res.status).send(res.body);
  });

  app.get('/api/v1/expense-categories', async (req) => {
    const a = requirePermission(req, 'finance.view');
    return { items: await db.selectFrom('expense_category').select(['id', 'name_ar as nameAr', 'name_fr as nameFr']).where('company_id', '=', a.companyId).where('archived_at', 'is', null).orderBy('name_fr').execute() };
  });

  app.get('/api/v1/expenses', async (req) => {
    const a = requirePermission(req, 'finance.view');
    const lq = parseList(req.query);
    const range = resolveRange(lq);
    const { factoryId } = z.object({ factoryId: z.string().optional() }).parse(req.query);
    const cursor = decodeCursor(lq.cursor);
    const fids = readFactories(a, factoryId);
    let q = db.selectFrom('expense as e').innerJoin('expense_category as c', 'c.id', 'e.category_id').innerJoin('account as ac', 'ac.id', 'e.account_id')
      .select(['e.id', 'e.number', 'e.amount', 'e.payee', 'e.reference', 'e.notes', 'e.business_date', 'e.posted_at', 'e.factory_id', 'c.name_ar as category_ar', 'c.name_fr as category_fr', 'ac.name_ar as account_ar', 'ac.name_fr as account_fr'])
      .where('e.company_id', '=', a.companyId)
      .where((eb) => (factoryId && factoryId !== 'all' ? eb('e.factory_id', 'in', fids) : eb.or([eb('e.factory_id', 'in', fids), eb('e.factory_id', 'is', null)])))
      .where(rangeSql('e.posted_at', range)).where(searchSql('e.search_text', lq.q));
    if (cursor) q = q.where(sql<boolean>`(e.posted_at, e.id) < (${String(cursor[0])}::timestamptz, ${String(cursor[1])}::uuid)`);
    const rows = await q.orderBy('e.posted_at', 'desc').orderBy('e.id', 'desc').limit(lq.limit + 1).execute();
    return toPage(rows.map((r) => ({ id: r.id, number: r.number, amount: r.amount, payee: r.payee, reference: r.reference, notes: r.notes, businessDate: r.business_date, postedAt: r.posted_at, factoryId: r.factory_id, categoryAr: r.category_ar, categoryFr: r.category_fr, accountAr: r.account_ar, accountFr: r.account_fr })), lq.limit, (r) => [r.postedAt, r.id], range);
  });

  app.post('/api/v1/expenses', async (req, reply) => {
    const a = requirePermission(req, 'finance.manage');
    const input = z.object({ factoryId: z.uuid(), categoryId: z.uuid(), amount: moneyIn, accountId: z.uuid(), payee: z.string().trim().max(120).optional().nullable(), reference: z.string().trim().max(60).optional().nullable(), notes: z.string().trim().max(500).optional().nullable(), businessDate: dateIn.optional() }).parse(req.body);
    const res = await idempotent(req, a, async (trx) => {
      const ctx = makeCtx(trx, a, input.factoryId, input.businessDate);
      const cat = await trx.selectFrom('expense_category').selectAll().where('id', '=', input.categoryId).where('company_id', '=', a.companyId).executeTakeFirst();
      if (!cat) throw badRequest('category', 'Unknown category', { categoryId: 'invalid' });
      const acc = await moneyAccount(trx, a.companyId, input.accountId, ['CASHBOX', 'BANK', 'WALLET']);
      const amount = new D(input.amount);
      if (!amount.greaterThan(0)) throw badRequest('amount', 'Amount must be positive', { amount: 'positive' });
      await assertFunds(trx, acc.id, amount);
      const number = await nextNumber(trx, a.companyId, 'EXP');
      const e = await trx.insertInto('expense').values({
        company_id: a.companyId, factory_id: ctx.factoryId, number, category_id: cat.id, amount: s(amount, 2), account_id: acc.id, payee: input.payee || null, reference: input.reference || null,
        notes: input.notes || null, business_date: ctx.businessDate, posted_by: a.id, search_text: normSearch(`${number} ${cat.name_ar} ${cat.name_fr} ${input.payee ?? ''} ${input.reference ?? ''} ${input.notes ?? ''}`),
      }).returning('id').executeTakeFirstOrThrow();
      await postJournal(ctx, { sourceType: 'EXPENSE', sourceId: e.id, purpose: 'expense', memo: `${number} ${cat.name_fr}` }, [
        { accountId: cat.account_id, debit: amount },
        { accountId: acc.id, credit: amount },
      ]);
      await writeAudit(trx, a, { action: 'expense.post', entityType: 'expense', entityId: e.id, factoryId: ctx.factoryId, after: { number, amount: s(amount, 2), category: cat.name_fr }, label: number });
      return { status: 201, body: { id: e.id, number, amount: s(amount, 2) } };
    });
    return reply.status(res.status).send(res.body);
  });

  // Machines are capital expenditure: fixed asset, never an operating expense.
  app.get('/api/v1/assets', async (req) => {
    const a = requirePermission(req, 'finance.view');
    const lq = parseList(req.query);
    const { factoryId } = z.object({ factoryId: z.string().optional() }).parse(req.query);
    let q = db.selectFrom('asset').select(['id', 'number', 'name', 'serial', 'supplier_name', 'cost', 'purchase_date', 'status', 'factory_id']).where('company_id', '=', a.companyId).where('factory_id', 'in', readFactories(a, factoryId));
    if (lq.q) q = q.where(sql<boolean>`(name ilike ${'%' + lq.q + '%'} or number ilike ${'%' + lq.q + '%'} or serial ilike ${'%' + lq.q + '%'})`);
    return { items: await q.orderBy('purchase_date', 'desc').limit(200).execute() };
  });

  app.post('/api/v1/assets', async (req, reply) => {
    const a = requirePermission(req, 'finance.manage');
    const input = z.object({ factoryId: z.uuid(), name: z.string().trim().min(1).max(120), cost: moneyIn, accountId: z.uuid(), purchaseDate: dateIn.optional(), serial: z.string().trim().max(60).optional().nullable(), supplierName: z.string().trim().max(120).optional().nullable() }).parse(req.body);
    const res = await idempotent(req, a, async (trx) => {
      const ctx = makeCtx(trx, a, input.factoryId, input.purchaseDate);
      const acc = await moneyAccount(trx, a.companyId, input.accountId, ['CASHBOX', 'BANK', 'WALLET']);
      const cost = new D(input.cost);
      if (!cost.greaterThan(0)) throw badRequest('amount', 'Cost must be positive', { cost: 'positive' });
      await assertFunds(trx, acc.id, cost);
      const number = await nextNumber(trx, a.companyId, 'AST');
      const as = await trx.insertInto('asset').values({ company_id: a.companyId, factory_id: ctx.factoryId, number, name: input.name, serial: input.serial || null, supplier_name: input.supplierName || null, cost: s(cost, 2), account_id: acc.id, purchase_date: ctx.businessDate, posted_by: a.id }).returning('id').executeTakeFirstOrThrow();
      await postJournal(ctx, { sourceType: 'ASSET', sourceId: as.id, purpose: 'acquisition', memo: `${number} ${input.name}` }, [
        { accountId: await sysAccount(trx, a.companyId, 'fixed_assets'), debit: cost },
        { accountId: acc.id, credit: cost },
      ]);
      await writeAudit(trx, a, { action: 'asset.acquire', entityType: 'asset', entityId: as.id, factoryId: ctx.factoryId, after: { number, name: input.name, cost: s(cost, 2) }, label: `${number} ${input.name}` });
      return { status: 201, body: { id: as.id, number, cost: s(cost, 2) } };
    });
    return reply.status(res.status).send(res.body);
  });
}
