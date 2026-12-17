/**
 * Settings: the lists every dropdown in the app draws from. Admins maintain them here.
 * Records are archived, never deleted, because past documents point at them.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { D, normSearch } from '@bessma/shared';
import { db, type Db } from '../db';
import { type Actor, hasPermission, requireActor, requirePermission } from '../lib/auth';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors';
import { idempotent } from '../lib/idempotency';
import { writeAudit } from '../lib/audit';
import { moneyIn } from '../lib/num';
import { resolveBusinessDate } from '../engine/core';
import { accountBalance, postJournal, sysAccount } from '../engine/ledger';
import { ensureFactoryLocations, ensureLorryLocations } from '../engine/stock';

const name = z.string().trim().min(1).max(120);
const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const listQuery = z.object({ q: z.string().trim().max(100).optional(), status: z.enum(['active', 'archived']).optional() });

const page = <T>(items: T[]) => ({ items, nextCursor: null, range: null });
const like = (q: string) => `%${normSearch(q).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
const searchable = (...cols: string[]) => sql<string>`norm_search(${sql.join(cols.map((c) => sql`coalesce(${sql.ref(c)}::text, '')`), sql` || ' ' || `)})`;

const inUse = (code: string, message: string) => new AppError(409, code, message);

/** Next free numeric code in a range, e.g. 1101.. for money accounts. */
async function nextCode(trx: Db, companyId: string, prefix: string, start: number) {
  const r = await trx
    .selectFrom('account')
    .select(sql<number | null>`max(code::int)`.as('m'))
    .where('company_id', '=', companyId)
    .where(sql<boolean>`code ~ ${`^${prefix}[0-9]{${String(start).length - prefix.length}}$`}`)
    .executeTakeFirst();
  return String(Math.max(start, (r?.m ?? start - 1) + 1));
}

function manage(req: FastifyRequest) {
  return requirePermission(req, 'settings.manage');
}
function superAdmin(req: FastifyRequest) {
  const a = requireActor(req);
  if (a.role !== 'SUPER_ADMIN') throw forbidden('permission', 'Super admin only');
  return a;
}
function suppliersAccess(req: FastifyRequest) {
  const a = requireActor(req);
  if (!hasPermission(a, 'settings.manage') && !hasPermission(a, 'purchasing.manage')) throw forbidden('permission', 'Missing permission: settings.manage');
  return a;
}

async function created(req: FastifyRequest, a: Actor, reply: { status: (n: number) => { send: (b: unknown) => unknown } }, fn: (trx: Db) => Promise<{ id: string }>) {
  const res = await idempotent(req, a, async (trx) => ({ status: 201, body: await fn(trx) }));
  return reply.status(res.status).send(res.body);
}

export function settingsRoutes(app: FastifyInstance) {
  // ---- units ----------------------------------------------------------------
  app.get('/api/v1/settings/units', async (req) => {
    const a = manage(req);
    const f = listQuery.parse(req.query);
    let q = db.selectFrom('unit as u').select(['u.id', 'u.code', 'u.name_ar', 'u.name_fr', 'u.archived_at',
      sql<number>`(select count(*)::int from product p where p.base_unit_id = u.id and p.archived_at is null)`.as('products')])
      .where('u.company_id', '=', a.companyId)
      .where('u.archived_at', f.status === 'archived' ? 'is not' : 'is', null);
    if (f.q) q = q.where(sql<boolean>`${searchable('u.code', 'u.name_ar', 'u.name_fr')} like ${like(f.q)}`);
    const rows = await q.orderBy('u.code').limit(300).execute();
    return page(rows.map((r) => ({ id: r.id, code: r.code, nameAr: r.name_ar, nameFr: r.name_fr, archived: r.archived_at !== null, products: r.products })));
  });

  const unitIn = z.object({ code: z.string().trim().min(1).max(20), nameAr: name, nameFr: name });
  app.post('/api/v1/settings/units', async (req, reply) => {
    const a = manage(req);
    const input = unitIn.parse(req.body);
    return created(req, a, reply, async (trx) => {
      const u = await trx.insertInto('unit').values({ company_id: a.companyId, code: input.code, name_ar: input.nameAr, name_fr: input.nameFr }).returning('id').executeTakeFirstOrThrow();
      await writeAudit(trx, a, { action: 'unit.create', entityType: 'unit', entityId: u.id, after: input, label: input.code });
      return { id: u.id };
    });
  });

  app.patch<{ Params: { id: string } }>('/api/v1/settings/units/:id', async (req) => {
    const a = manage(req);
    const input = unitIn.partial().extend({ archived: z.boolean().optional() }).parse(req.body);
    return db.transaction().execute(async (trx) => {
      const u = await trx.selectFrom('unit').selectAll().where('id', '=', req.params.id).where('company_id', '=', a.companyId).forUpdate().executeTakeFirst();
      if (!u) throw notFound('unit');
      if (input.archived === true) {
        const used = await trx.selectFrom('product').select('id').where('base_unit_id', '=', u.id).where('archived_at', 'is', null).executeTakeFirst();
        if (used) throw inUse('unit_in_use', 'Active products use this unit');
      }
      await trx.updateTable('unit').set({
        code: input.code ?? u.code, name_ar: input.nameAr ?? u.name_ar, name_fr: input.nameFr ?? u.name_fr,
        archived_at: input.archived === undefined ? u.archived_at : input.archived ? new Date() : null,
      }).where('id', '=', u.id).execute();
      await writeAudit(trx, a, { action: input.archived === undefined ? 'unit.update' : input.archived ? 'unit.archive' : 'unit.restore', entityType: 'unit', entityId: u.id,
        before: { code: u.code, nameAr: u.name_ar, nameFr: u.name_fr }, after: input, label: input.code ?? u.code });
      return { id: u.id };
    });
  });

  // ---- suppliers ------------------------------------------------------------
  app.get('/api/v1/settings/suppliers', async (req) => {
    const a = suppliersAccess(req);
    const f = listQuery.parse(req.query);
    let q = db.selectFrom('supplier as s').select(['s.id', 's.name', 's.phone', 's.notes', 's.archived_at',
      sql<string>`(select count(*)::int from purchase p where p.supplier_id = s.id)`.as('purchases')])
      .where('s.company_id', '=', a.companyId)
      .where('s.archived_at', f.status === 'archived' ? 'is not' : 'is', null);
    if (f.q) q = q.where(sql<boolean>`s.search_text like ${like(f.q)}`);
    const rows = await q.orderBy('s.name').limit(300).execute();
    return page(rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, notes: r.notes, archived: r.archived_at !== null, purchases: Number(r.purchases) })));
  });

  const supplierIn = z.object({ name, phone: optText(20), notes: optText(500) });
  app.post('/api/v1/settings/suppliers', async (req, reply) => {
    const a = suppliersAccess(req);
    const input = supplierIn.parse(req.body);
    return created(req, a, reply, async (trx) => {
      const s = await trx.insertInto('supplier').values({ company_id: a.companyId, name: input.name, phone: input.phone, notes: input.notes }).returning('id').executeTakeFirstOrThrow();
      await writeAudit(trx, a, { action: 'supplier.create', entityType: 'supplier', entityId: s.id, after: input, label: input.name });
      return { id: s.id };
    });
  });

  app.patch<{ Params: { id: string } }>('/api/v1/settings/suppliers/:id', async (req) => {
    const a = suppliersAccess(req);
    const input = supplierIn.partial().extend({ archived: z.boolean().optional() }).parse(req.body);
    return db.transaction().execute(async (trx) => {
      const s = await trx.selectFrom('supplier').selectAll().where('id', '=', req.params.id).where('company_id', '=', a.companyId).forUpdate().executeTakeFirst();
      if (!s) throw notFound('supplier');
      await trx.updateTable('supplier').set({
        name: input.name ?? s.name,
        phone: input.phone === undefined ? s.phone : input.phone,
        notes: input.notes === undefined ? s.notes : input.notes,
        archived_at: input.archived === undefined ? s.archived_at : input.archived ? new Date() : null,
      }).where('id', '=', s.id).execute();
      await writeAudit(trx, a, { action: input.archived === undefined ? 'supplier.update' : input.archived ? 'supplier.archive' : 'supplier.restore', entityType: 'supplier', entityId: s.id,
        before: { name: s.name, phone: s.phone }, after: input, label: input.name ?? s.name });
      return { id: s.id };
    });
  });

  // ---- expense categories (each has its own expense account) -----------------
  app.get('/api/v1/settings/expense-categories', async (req) => {
    const a = manage(req);
    const f = listQuery.parse(req.query);
    let q = db.selectFrom('expense_category as c').innerJoin('account as ac', 'ac.id', 'c.account_id')
      .select(['c.id', 'c.name_ar', 'c.name_fr', 'c.archived_at', 'ac.code',
        sql<string>`(select count(*)::int from expense e where e.category_id = c.id)`.as('expenses')])
      .where('c.company_id', '=', a.companyId)
      .where('c.archived_at', f.status === 'archived' ? 'is not' : 'is', null);
    if (f.q) q = q.where(sql<boolean>`${searchable('c.name_ar', 'c.name_fr', 'ac.code')} like ${like(f.q)}`);
    const rows = await q.orderBy('ac.code').limit(300).execute();
    return page(rows.map((r) => ({ id: r.id, nameAr: r.name_ar, nameFr: r.name_fr, code: r.code, archived: r.archived_at !== null, expenses: Number(r.expenses) })));
  });

  const categoryIn = z.object({ nameAr: name, nameFr: name });
  app.post('/api/v1/settings/expense-categories', async (req, reply) => {
    const a = manage(req);
    const input = categoryIn.parse(req.body);
    return created(req, a, reply, async (trx) => {
      const code = await nextCode(trx, a.companyId, '6', 6100);
      const acc = await trx.insertInto('account').values({ company_id: a.companyId, code, name_ar: input.nameAr, name_fr: input.nameFr, class: 'EXPENSE' }).returning('id').executeTakeFirstOrThrow();
      const c = await trx.insertInto('expense_category').values({ company_id: a.companyId, name_ar: input.nameAr, name_fr: input.nameFr, account_id: acc.id }).returning('id').executeTakeFirstOrThrow();
      await writeAudit(trx, a, { action: 'expense_category.create', entityType: 'expense_category', entityId: c.id, after: { ...input, code }, label: input.nameAr });
      return { id: c.id };
    });
  });

  app.patch<{ Params: { id: string } }>('/api/v1/settings/expense-categories/:id', async (req) => {
    const a = manage(req);
    const input = categoryIn.partial().extend({ archived: z.boolean().optional() }).parse(req.body);
    return db.transaction().execute(async (trx) => {
      const c = await trx.selectFrom('expense_category').selectAll().where('id', '=', req.params.id).where('company_id', '=', a.companyId).forUpdate().executeTakeFirst();
      if (!c) throw notFound('expense_category');
      const nameAr = input.nameAr ?? c.name_ar;
      const nameFr = input.nameFr ?? c.name_fr;
      await trx.updateTable('expense_category').set({ name_ar: nameAr, name_fr: nameFr, archived_at: input.archived === undefined ? c.archived_at : input.archived ? new Date() : null }).where('id', '=', c.id).execute();
      await trx.updateTable('account').set({ name_ar: nameAr, name_fr: nameFr }).where('id', '=', c.account_id).execute();
      await writeAudit(trx, a, { action: input.archived === undefined ? 'expense_category.update' : input.archived ? 'expense_category.archive' : 'expense_category.restore',
        entityType: 'expense_category', entityId: c.id, before: { nameAr: c.name_ar, nameFr: c.name_fr }, after: input, label: nameAr });
      return { id: c.id };
    });
  });

  // ---- money accounts: cash boxes, wallets, bank ------------------------------
  const MONEY_KINDS = ['CASHBOX', 'WALLET', 'BANK'] as const;
  app.get('/api/v1/settings/accounts', async (req) => {
    const a = manage(req);
    const f = listQuery.parse(req.query);
    let q = db.selectFrom('account as ac').leftJoin('factory as fa', 'fa.id', 'ac.factory_id')
      .select(['ac.id', 'ac.code', 'ac.name_ar', 'ac.name_fr', 'ac.kind', 'ac.factory_id', 'ac.active', 'fa.name_ar as factory_ar', 'fa.name_fr as factory_fr',
        sql<string>`coalesce((select sum(debit - credit) from journal_line jl where jl.account_id = ac.id), 0)`.as('balance')])
      .where('ac.company_id', '=', a.companyId).where('ac.kind', 'in', [...MONEY_KINDS])
      .where('ac.active', '=', f.status !== 'archived');
    if (f.q) q = q.where(sql<boolean>`${searchable('ac.code', 'ac.name_ar', 'ac.name_fr')} like ${like(f.q)}`);
    const rows = await q.orderBy('ac.kind').orderBy('ac.code').limit(300).execute();
    return page(rows.map((r) => ({ id: r.id, code: r.code, nameAr: r.name_ar, nameFr: r.name_fr, kind: r.kind, factoryId: r.factory_id,
      factoryAr: r.factory_ar, factoryFr: r.factory_fr, archived: !r.active, balance: new D(r.balance).toFixed(2) })));
  });

  app.post('/api/v1/settings/accounts', async (req, reply) => {
    const a = manage(req);
    const input = z.object({ kind: z.enum(MONEY_KINDS), nameAr: name, nameFr: name, factoryId: z.uuid().optional().nullable(), openingBalance: moneyIn.optional().nullable() }).parse(req.body);
    if (input.kind === 'CASHBOX' && !input.factoryId) throw badRequest('validation', 'A cash box belongs to a factory', { factoryId: 'required' });
    if (input.factoryId && !a.factoryIds.includes(input.factoryId)) throw forbidden('factory_scope', 'Factory not in your scope');
    return created(req, a, reply, async (trx) => {
      const code = await nextCode(trx, a.companyId, '11', 1101);
      const acc = await trx.insertInto('account').values({ company_id: a.companyId, code, name_ar: input.nameAr, name_fr: input.nameFr, class: 'ASSET', kind: input.kind, factory_id: input.factoryId ?? null })
        .returning('id').executeTakeFirstOrThrow();
      const opening = input.openingBalance ? new D(input.openingBalance) : new D(0);
      if (opening.greaterThan(0)) {
        // money already held when the account is added: brought in against opening equity, once
        await postJournal(
          { trx, actor: a, companyId: a.companyId, factoryId: input.factoryId ?? a.factoryIds[0] ?? '', businessDate: resolveBusinessDate(null) },
          { sourceType: 'OPENING', sourceId: acc.id, purpose: 'opening_balance', memo: input.nameAr, factoryId: input.factoryId ?? null },
          [{ accountId: acc.id, debit: opening }, { accountId: await sysAccount(trx, a.companyId, 'opening_equity'), credit: opening }],
        );
      }
      await writeAudit(trx, a, { action: 'account.create', entityType: 'account', entityId: acc.id, factoryId: input.factoryId ?? null, after: { ...input, code }, label: input.nameAr });
      return { id: acc.id };
    });
  });

  app.patch<{ Params: { id: string } }>('/api/v1/settings/accounts/:id', async (req) => {
    const a = manage(req);
    const input = z.object({ nameAr: name.optional(), nameFr: name.optional(), archived: z.boolean().optional() }).parse(req.body);
    return db.transaction().execute(async (trx) => {
      const acc = await trx.selectFrom('account').selectAll().where('id', '=', req.params.id).where('company_id', '=', a.companyId).where('kind', 'in', [...MONEY_KINDS]).forUpdate().executeTakeFirst();
      if (!acc) throw notFound('account');
      if (acc.factory_id && !a.factoryIds.includes(acc.factory_id)) throw forbidden('factory_scope', 'Factory not in your scope');
      if (input.archived === true) {
        const bal = await accountBalance(trx, acc.id);
        if (!bal.isZero()) throw inUse('balance_not_zero', 'Move the money out before archiving');
        if (acc.kind === 'WALLET') {
          const pending = await trx.selectFrom('payment').select('id').where('account_id', '=', acc.id).where('status', '=', 'PENDING').executeTakeFirst();
          if (pending) throw inUse('pending_payments', 'Transfers are waiting to be confirmed');
        }
      }
      await trx.updateTable('account').set({ name_ar: input.nameAr ?? acc.name_ar, name_fr: input.nameFr ?? acc.name_fr, active: input.archived === undefined ? acc.active : !input.archived })
        .where('id', '=', acc.id).execute();
      await writeAudit(trx, a, { action: input.archived === undefined ? 'account.update' : input.archived ? 'account.archive' : 'account.restore', entityType: 'account', entityId: acc.id,
        factoryId: acc.factory_id, before: { nameAr: acc.name_ar, nameFr: acc.name_fr }, after: input, label: input.nameAr ?? acc.name_ar });
      return { id: acc.id };
    });
  });

  // ---- factories (super admin) ------------------------------------------------
  app.get('/api/v1/settings/factories', async (req) => {
    const a = manage(req);
    const f = listQuery.parse(req.query);
    let q = db.selectFrom('factory as fa').select(['fa.id', 'fa.code', 'fa.name_ar', 'fa.name_fr', 'fa.location_text', 'fa.archived_at',
      sql<string>`(select count(*)::int from lorry l where l.factory_id = fa.id and l.status <> 'RETIRED')`.as('lorries'),
      sql<string>`(select count(*)::int from user_factory uf join app_user u on u.id = uf.user_id where uf.factory_id = fa.id and u.disabled_at is null)`.as('users')])
      .where('fa.company_id', '=', a.companyId)
      .where('fa.archived_at', f.status === 'archived' ? 'is not' : 'is', null);
    if (a.role !== 'SUPER_ADMIN') q = q.where('fa.id', 'in', a.factoryIds.length ? a.factoryIds : ['00000000-0000-0000-0000-000000000000']);
    if (f.q) q = q.where(sql<boolean>`${searchable('fa.code', 'fa.name_ar', 'fa.name_fr', 'fa.location_text')} like ${like(f.q)}`);
    const rows = await q.orderBy('fa.code').limit(300).execute();
    return page(rows.map((r) => ({ id: r.id, code: r.code, nameAr: r.name_ar, nameFr: r.name_fr, locationText: r.location_text, archived: r.archived_at !== null, lorries: Number(r.lorries), users: Number(r.users) })));
  });

  const factoryIn = z.object({ code: z.string().trim().min(1).max(20), nameAr: name, nameFr: name, locationText: optText(200) });
  app.post('/api/v1/settings/factories', async (req, reply) => {
    const a = superAdmin(req);
    const input = factoryIn.parse(req.body);
    return created(req, a, reply, async (trx) => {
      const fa = await trx.insertInto('factory').values({ company_id: a.companyId, code: input.code, name_ar: input.nameAr, name_fr: input.nameFr, location_text: input.locationText })
        .returning('id').executeTakeFirstOrThrow();
      await ensureFactoryLocations(trx, a.companyId, fa.id);
      // every factory needs a cash box for purchases and expenses
      const code = await nextCode(trx, a.companyId, '11', 1101);
      await trx.insertInto('account').values({ company_id: a.companyId, code, name_ar: `صندوق ${input.nameAr}`, name_fr: `Caisse ${input.nameFr}`, class: 'ASSET', kind: 'CASHBOX', factory_id: fa.id }).execute();
      await writeAudit(trx, a, { action: 'factory.create', entityType: 'factory', entityId: fa.id, factoryId: fa.id, after: input, label: input.nameAr });
      return { id: fa.id };
    });
  });

  app.patch<{ Params: { id: string } }>('/api/v1/settings/factories/:id', async (req) => {
    const a = superAdmin(req);
    const input = factoryIn.partial().extend({ archived: z.boolean().optional() }).parse(req.body);
    return db.transaction().execute(async (trx) => {
      const fa = await trx.selectFrom('factory').selectAll().where('id', '=', req.params.id).where('company_id', '=', a.companyId).forUpdate().executeTakeFirst();
      if (!fa) throw notFound('factory');
      if (input.archived === true) {
        const open = await trx.selectFrom('distribution_session').select('id').where('factory_id', '=', fa.id).where('status', '=', 'OPEN').executeTakeFirst();
        if (open) throw inUse('session_open', 'A session is open in this factory');
        const stock = await trx.selectFrom('stock_balance as b').innerJoin('stock_location as l', 'l.id', 'b.location_id').select('b.location_id')
          .where('l.factory_id', '=', fa.id).where('b.qty', '>', '0').executeTakeFirst();
        if (stock) throw inUse('stock_left', 'Stock is still held in this factory');
        const money = await trx.selectFrom('account as ac').select('ac.id').where('ac.factory_id', '=', fa.id)
          .where(sql<boolean>`coalesce((select sum(debit - credit) from journal_line jl where jl.account_id = ac.id), 0) <> 0`).executeTakeFirst();
        if (money) throw inUse('balance_not_zero', 'A cash box of this factory still holds money');
        const others = await trx.selectFrom('factory').select('id').where('company_id', '=', a.companyId).where('archived_at', 'is', null).where('id', '!=', fa.id).executeTakeFirst();
        if (!others) throw inUse('last_factory', 'The last factory cannot be archived');
      }
      await trx.updateTable('factory').set({
        code: input.code ?? fa.code, name_ar: input.nameAr ?? fa.name_ar, name_fr: input.nameFr ?? fa.name_fr,
        location_text: input.locationText === undefined ? fa.location_text : input.locationText,
        archived_at: input.archived === undefined ? fa.archived_at : input.archived ? new Date() : null,
      }).where('id', '=', fa.id).execute();
      await writeAudit(trx, a, { action: input.archived === undefined ? 'factory.update' : input.archived ? 'factory.archive' : 'factory.restore', entityType: 'factory', entityId: fa.id,
        factoryId: fa.id, before: { code: fa.code, nameAr: fa.name_ar, nameFr: fa.name_fr, locationText: fa.location_text }, after: input, label: input.nameAr ?? fa.name_ar });
      return { id: fa.id };
    });
  });

  // ---- lorries and their responsible driver ------------------------------------
  app.get('/api/v1/settings/lorries', async (req) => {
    const a = manage(req);
    const f = listQuery.parse(req.query);
    let q = db.selectFrom('lorry as l').innerJoin('factory as fa', 'fa.id', 'l.factory_id')
      .leftJoin('driver_assignment as d', (j) => j.onRef('d.lorry_id', '=', 'l.id').on('d.valid_to', 'is', null))
      .leftJoin('app_user as u', 'u.id', 'd.driver_id')
      .select(['l.id', 'l.code', 'l.plate', 'l.status', 'l.notes', 'l.factory_id', 'fa.name_ar as factory_ar', 'fa.name_fr as factory_fr', 'u.id as driver_id', 'u.full_name as driver_name',
        sql<boolean>`exists (select 1 from distribution_session s where s.lorry_id = l.id and s.status = 'OPEN')`.as('session_open')])
      .where('l.company_id', '=', a.companyId)
      .where('l.factory_id', 'in', a.factoryIds.length ? a.factoryIds : ['00000000-0000-0000-0000-000000000000'])
      .where('l.status', f.status === 'archived' ? '=' : '!=', 'RETIRED');
    if (f.q) q = q.where(sql<boolean>`${searchable('l.code', 'l.plate', 'u.full_name')} like ${like(f.q)}`);
    const rows = await q.orderBy('l.code').limit(300).execute();
    return page(rows.map((r) => ({ id: r.id, code: r.code, plate: r.plate, status: r.status, notes: r.notes, factoryId: r.factory_id, factoryAr: r.factory_ar, factoryFr: r.factory_fr,
      driverId: r.driver_id, driverName: r.driver_name, sessionOpen: r.session_open, archived: r.status === 'RETIRED' })));
  });

  /** Active drivers who may be put on a lorry of this factory. */
  app.get('/api/v1/settings/drivers', async (req) => {
    const a = manage(req);
    const { factoryId } = z.object({ factoryId: z.uuid() }).parse(req.query);
    if (!a.factoryIds.includes(factoryId)) throw forbidden('factory_scope', 'Factory not in your scope');
    const rows = await db.selectFrom('app_user as u').innerJoin('user_factory as uf', 'uf.user_id', 'u.id')
      .leftJoin('driver_assignment as d', (j) => j.onRef('d.driver_id', '=', 'u.id').on('d.valid_to', 'is', null))
      .leftJoin('lorry as l', 'l.id', 'd.lorry_id')
      .select(['u.id', 'u.full_name', 'u.phone', 'l.code as lorry_code'])
      .where('u.company_id', '=', a.companyId).where('u.role', '=', 'DRIVER').where('u.disabled_at', 'is', null).where('uf.factory_id', '=', factoryId)
      .orderBy('u.full_name').execute();
    return { items: rows.map((r) => ({ id: r.id, fullName: r.full_name, phone: r.phone, lorryCode: r.lorry_code })) };
  });

  async function assignDriver(trx: Db, a: Actor, lorry: { id: string; factory_id: string; company_id: string }, driverId: string | null) {
    const current = await trx.selectFrom('driver_assignment').select(['id', 'driver_id']).where('lorry_id', '=', lorry.id).where('valid_to', 'is', null).executeTakeFirst();
    if ((current?.driver_id ?? null) === driverId) return;
    const open = await trx.selectFrom('distribution_session').select('id').where('lorry_id', '=', lorry.id).where('status', '=', 'OPEN').executeTakeFirst();
    if (open) throw inUse('session_open', 'Close the open session before changing the driver');
    if (current) await trx.updateTable('driver_assignment').set({ valid_to: sql`greatest(now(), valid_from + interval '1 millisecond')` }).where('id', '=', current.id).execute();
    if (!driverId) return;
    const driver = await trx.selectFrom('app_user as u').innerJoin('user_factory as uf', 'uf.user_id', 'u.id').select('u.id')
      .where('u.id', '=', driverId).where('u.company_id', '=', a.companyId).where('u.role', '=', 'DRIVER').where('u.disabled_at', 'is', null).where('uf.factory_id', '=', lorry.factory_id)
      .executeTakeFirst();
    if (!driver) throw badRequest('validation', 'Not an active driver of this factory', { driverId: 'invalid' });
    // a driver drives one lorry at a time: release the previous one
    const prev = await trx.selectFrom('driver_assignment').select(['id', 'lorry_id']).where('driver_id', '=', driverId).where('valid_to', 'is', null).executeTakeFirst();
    if (prev) {
      const busy = await trx.selectFrom('distribution_session').select('id').where('lorry_id', '=', prev.lorry_id).where('status', '=', 'OPEN').executeTakeFirst();
      if (busy) throw inUse('session_open', 'This driver has an open session on another lorry');
      await trx.updateTable('driver_assignment').set({ valid_to: sql`greatest(now(), valid_from + interval '1 millisecond')` }).where('id', '=', prev.id).execute();
    }
    await trx.insertInto('driver_assignment').values({ company_id: a.companyId, lorry_id: lorry.id, driver_id: driverId, created_by: a.id }).execute();
  }

  const lorryIn = z.object({ code: z.string().trim().min(1).max(20), plate: optText(30), notes: optText(500), driverId: z.uuid().optional().nullable() });
  app.post('/api/v1/settings/lorries', async (req, reply) => {
    const a = manage(req);
    const input = lorryIn.extend({ factoryId: z.uuid() }).parse(req.body);
    if (!a.factoryIds.includes(input.factoryId)) throw forbidden('factory_scope', 'Factory not in your scope');
    return created(req, a, reply, async (trx) => {
      const l = await trx.insertInto('lorry').values({ company_id: a.companyId, factory_id: input.factoryId, code: input.code, plate: input.plate, notes: input.notes })
        .returning(['id', 'factory_id', 'code', 'company_id']).executeTakeFirstOrThrow();
      await ensureLorryLocations(trx, a.companyId, l);
      await assignDriver(trx, a, l, input.driverId ?? null);
      await writeAudit(trx, a, { action: 'lorry.create', entityType: 'lorry', entityId: l.id, factoryId: l.factory_id, after: input, label: input.code });
      return { id: l.id };
    });
  });

  app.patch<{ Params: { id: string } }>('/api/v1/settings/lorries/:id', async (req) => {
    const a = manage(req);
    const input = lorryIn.partial().extend({ status: z.enum(['ACTIVE', 'MAINTENANCE', 'RETIRED']).optional() }).parse(req.body);
    return db.transaction().execute(async (trx) => {
      const l = await trx.selectFrom('lorry').selectAll().where('id', '=', req.params.id).where('company_id', '=', a.companyId).forUpdate().executeTakeFirst();
      if (!l) throw notFound('lorry');
      if (!a.factoryIds.includes(l.factory_id)) throw forbidden('factory_scope', 'Factory not in your scope');
      if (input.status && input.status !== 'ACTIVE' && l.status === 'ACTIVE') {
        const open = await trx.selectFrom('distribution_session').select('id').where('lorry_id', '=', l.id).where('status', '=', 'OPEN').executeTakeFirst();
        if (open) throw inUse('session_open', 'Close the open session first');
      }
      if (input.status === 'RETIRED') {
        const stock = await trx.selectFrom('stock_balance as b').innerJoin('stock_location as sl', 'sl.id', 'b.location_id').select('b.location_id')
          .where('sl.lorry_id', '=', l.id).where('b.qty', '>', '0').executeTakeFirst();
        if (stock) throw inUse('stock_left', 'Unload the lorry first');
      }
      await trx.updateTable('lorry').set({
        code: input.code ?? l.code,
        plate: input.plate === undefined ? l.plate : input.plate,
        notes: input.notes === undefined ? l.notes : input.notes,
        status: input.status ?? l.status,
      }).where('id', '=', l.id).execute();
      if (input.status === 'RETIRED') await assignDriver(trx, a, l, null);
      else if (input.driverId !== undefined) await assignDriver(trx, a, l, input.driverId);
      await writeAudit(trx, a, { action: input.status === 'RETIRED' && l.status !== 'RETIRED' ? 'lorry.archive' : 'lorry.update', entityType: 'lorry', entityId: l.id, factoryId: l.factory_id,
        before: { code: l.code, plate: l.plate, status: l.status }, after: input, label: input.code ?? l.code });
      return { id: l.id };
    });
  });
}
