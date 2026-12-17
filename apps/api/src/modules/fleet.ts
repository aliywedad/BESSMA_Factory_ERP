import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { D } from '@bessma/shared';
import { db } from '../db';
import { hasPermission, requirePermission } from '../lib/auth';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { idempotent } from '../lib/idempotency';
import { decodeCursor, parseList, resolveRange, toPage } from '../lib/list';
import { writeAudit } from '../lib/audit';
import { dateIn, qtyIn } from '../lib/num';
import { makeCtx, rangeSql, readFactories } from '../lib/scope';
import { nextNumber, s } from '../engine/core';
import { createEvent, factoryLocation, lorryLocations, move, sumQty, sumValue, type Alloc } from '../engine/stock';
import { accountBalance } from '../engine/ledger';

const linesSchema = z.array(z.object({ productId: z.uuid(), qty: qtyIn, lotId: z.uuid().optional().nullable() })).max(50);

async function loadSession(companyId: string, id: string) {
  const s = await db
    .selectFrom('distribution_session as s').innerJoin('lorry as l', 'l.id', 's.lorry_id').innerJoin('app_user as u', 'u.id', 's.driver_id')
    .select(['s.id', 's.number', 's.factory_id', 's.lorry_id', 's.driver_id', 's.status', 's.business_date', 's.opened_at', 's.closed_at', 'l.code as lorry_code', 'l.plate', 'u.full_name as driver_name'])
    .where('s.id', '=', id).where('s.company_id', '=', companyId).executeTakeFirst();
  if (!s) throw notFound('session');
  return s;
}

/** Lorry stock (sellable and returns aboard) by product and lot. Cost only with cost.view. */
export async function lorryStock(lorryId: string, showCost: boolean) {
  const locs = await lorryLocations(db, lorryId);
  const rows = await db
    .selectFrom('stock_balance as b').innerJoin('product as p', 'p.id', 'b.product_id').innerJoin('lot', 'lot.id', 'b.lot_id')
    .select(['b.location_id', 'b.product_id', 'p.name_ar', 'p.name_fr', 'p.default_price', 'lot.id as lot_id', 'lot.code as lot', 'lot.expires_on',
      sql<string>`sum(b.qty)`.as('qty'), sql<string>`sum(b.value)`.as('value')])
    .where('b.location_id', 'in', [locs.stock, locs.quarantine]).where('b.qty', '>', '0')
    .groupBy(['b.location_id', 'b.product_id', 'p.name_ar', 'p.name_fr', 'p.default_price', 'lot.id', 'lot.code', 'lot.expires_on'])
    .orderBy('p.name_fr').orderBy('lot.expires_on').execute();
  return rows.map((r) => ({
    kind: r.location_id === locs.stock ? ('stock' as const) : ('returns' as const),
    productId: r.product_id, nameAr: r.name_ar, nameFr: r.name_fr, lotId: r.lot_id, lot: r.lot, expiresOn: r.expires_on, qty: r.qty,
    price: r.default_price, value: showCost ? r.value : undefined,
  }));
}

export function fleetRoutes(app: FastifyInstance) {
  app.get('/api/v1/lorries', async (req) => {
    const a = requirePermission(req, 'dispatch.view');
    const { factoryId } = z.object({ factoryId: z.string().optional() }).parse(req.query);
    const rows = await db
      .selectFrom('lorry as l')
      .leftJoin('driver_assignment as d', (j) => j.onRef('d.lorry_id', '=', 'l.id').on('d.valid_to', 'is', null))
      .leftJoin('app_user as u', 'u.id', 'd.driver_id')
      .leftJoin('distribution_session as s', (j) => j.onRef('s.lorry_id', '=', 'l.id').on('s.status', '=', 'OPEN'))
      .select(['l.id', 'l.code', 'l.plate', 'l.status', 'l.factory_id', 'u.id as driver_id', 'u.full_name as driver_name', 's.id as session_id', 's.number as session_number', 's.business_date as session_date',
        sql<string>`coalesce((select sum(b.qty) from stock_balance b join stock_location sl on sl.id = b.location_id where sl.lorry_id = l.id and sl.type = 'LORRY'), 0)`.as('stock_qty'),
        sql<string>`coalesce((select sum(b.qty) from stock_balance b join stock_location sl on sl.id = b.location_id where sl.lorry_id = l.id and sl.type = 'QUARANTINE'), 0)`.as('returns_qty')])
      .where('l.company_id', '=', a.companyId).where('l.status', '!=', 'RETIRED').where('l.factory_id', 'in', readFactories(a, factoryId)).orderBy('l.code').execute();
    return { items: rows.map((r) => ({ id: r.id, code: r.code, plate: r.plate, status: r.status, factoryId: r.factory_id, driverId: r.driver_id, driverName: r.driver_name, sessionId: r.session_id, sessionNumber: r.session_number, sessionDate: r.session_date, stockQty: r.stock_qty, returnsQty: r.returns_qty })) };
  });

  app.get('/api/v1/sessions', async (req) => {
    const a = requirePermission(req, 'dispatch.view');
    const lq = parseList(req.query);
    const range = resolveRange(lq);
    const f = z.object({ factoryId: z.string().optional(), status: z.enum(['OPEN', 'CLOSED']).optional() }).parse(req.query);
    const cursor = decodeCursor(lq.cursor);
    let q = db
      .selectFrom('distribution_session as s').innerJoin('lorry as l', 'l.id', 's.lorry_id').innerJoin('app_user as u', 'u.id', 's.driver_id')
      .select(['s.id', 's.number', 's.status', 's.business_date', 's.opened_at', 's.factory_id', 'l.code as lorry_code', 'u.full_name as driver_name'])
      .where('s.company_id', '=', a.companyId).where('s.factory_id', 'in', readFactories(a, f.factoryId));
    // open sessions are always shown; closed ones follow the date window
    if (f.status) q = q.where('s.status', '=', f.status);
    q = q.where((eb) => eb.or([eb('s.status', '=', 'OPEN'), rangeSql('s.opened_at', range) as never]));
    if (lq.q) q = q.where(sql<boolean>`(s.number ilike ${'%' + lq.q + '%'} or l.code ilike ${'%' + lq.q + '%'} or u.full_name ilike ${'%' + lq.q + '%'})`);
    if (cursor) q = q.where(sql<boolean>`(s.opened_at, s.id) < (${String(cursor[0])}::timestamptz, ${String(cursor[1])}::uuid)`);
    const rows = await q.orderBy('s.opened_at', 'desc').orderBy('s.id', 'desc').limit(lq.limit + 1).execute();
    return toPage(rows.map((r) => ({ id: r.id, number: r.number, status: r.status, businessDate: r.business_date, openedAt: r.opened_at, factoryId: r.factory_id, lorry: r.lorry_code, driver: r.driver_name })), lq.limit, (r) => [r.openedAt, r.id], range);
  });

  app.get<{ Params: { id: string } }>('/api/v1/sessions/:id', async (req) => {
    const a = requirePermission(req, 'dispatch.view');
    const ses = await loadSession(a.companyId, req.params.id);
    if (!a.factoryIds.includes(ses.factory_id)) throw forbidden('factory_scope');
    const showCost = hasPermission(a, 'cost.view');
    // movement summary for this session's documents
    const summary = await sql<{ type: string; qty: string; value: string }>`
      select e.type, sum(m.qty) as qty, sum(m.value) as value
      from inventory_event e join stock_movement m on m.event_id = e.id
      where e.source_id in (
        select id from stock_transfer where session_id = ${ses.id}
        union all select id from delivery where session_id = ${ses.id}
        union all select id from visit where session_id = ${ses.id})
      group by e.type`.execute(db);
    const custody = await db.selectFrom('account').select('id').where('driver_id', '=', ses.driver_id).executeTakeFirst();
    const collected = await db.selectFrom('payment').select([sql<string>`coalesce(sum(amount), 0)`.as('total'), sql<string>`coalesce(sum(amount) filter (where status = 'PENDING'), 0)`.as('pending')])
      .where('visit_id', 'in', db.selectFrom('visit').select('id').where('session_id', '=', ses.id)).executeTakeFirstOrThrow();
    return {
      session: { id: ses.id, number: ses.number, status: ses.status, businessDate: ses.business_date, openedAt: ses.opened_at, lorryId: ses.lorry_id, lorry: ses.lorry_code, plate: ses.plate, driverId: ses.driver_id, driver: ses.driver_name, factoryId: ses.factory_id },
      stock: await lorryStock(ses.lorry_id, showCost),
      summary: summary.rows.map((r) => ({ type: r.type, qty: r.qty, value: showCost ? r.value : undefined })),
      cash: { custody: custody ? (await accountBalance(db, custody.id)).toFixed(2) : '0.00', collected: collected.total, pendingVerification: collected.pending },
    };
  });

  app.post('/api/v1/sessions', async (req, reply) => {
    const a = requirePermission(req, 'dispatch.manage');
    const input = z.object({ lorryId: z.uuid(), businessDate: dateIn.optional() }).parse(req.body);
    const res = await idempotent(req, a, async (trx) => {
      const lorry = await trx.selectFrom('lorry').selectAll().where('id', '=', input.lorryId).where('company_id', '=', a.companyId).executeTakeFirst();
      if (!lorry) throw notFound('lorry');
      const ctx = makeCtx(trx, a, lorry.factory_id, input.businessDate);
      if (lorry.status !== 'ACTIVE') throw badRequest('lorry_inactive', 'Lorry is not active');
      const asg = await trx.selectFrom('driver_assignment').select('driver_id').where('lorry_id', '=', lorry.id).where('valid_to', 'is', null).executeTakeFirst();
      if (!asg) throw badRequest('no_driver', 'Lorry has no assigned driver');
      const open = await trx.selectFrom('distribution_session').select('id').where('lorry_id', '=', lorry.id).where('status', '=', 'OPEN').executeTakeFirst();
      if (open) throw conflict('session_open', 'Lorry already has an open session');
      const number = await nextNumber(trx, a.companyId, 'SES');
      const sesn = await trx.insertInto('distribution_session').values({ company_id: a.companyId, factory_id: lorry.factory_id, number, lorry_id: lorry.id, driver_id: asg.driver_id, business_date: ctx.businessDate, opened_by: a.id }).returning('id').executeTakeFirstOrThrow();
      await writeAudit(trx, a, { action: 'session.open', entityType: 'session', entityId: sesn.id, factoryId: lorry.factory_id, label: `${number} ${lorry.code}` });
      return { status: 201, body: { id: sesn.id, number } };
    });
    return reply.status(res.status).send(res.body);
  });

  // load: finished warehouse -> lorry. unload: lorry -> finished warehouse, returns aboard -> factory quarantine.
  for (const kind of ['load', 'unload'] as const) {
    app.post<{ Params: { id: string } }>(`/api/v1/sessions/:id/${kind}`, async (req, reply) => {
      const a = requirePermission(req, 'dispatch.manage');
      const input = z.object({ lines: linesSchema.default([]), returns: z.boolean().default(false), businessDate: dateIn.optional() }).parse(req.body);
      if (input.lines.length === 0 && !(kind === 'unload' && input.returns)) throw badRequest('lines_required', 'Add at least one line', { lines: 'required' });
      const res = await idempotent(req, a, async (trx) => {
        const ses = await loadSession(a.companyId, req.params.id);
        if (ses.status !== 'OPEN') throw conflict('session_closed', 'Session is closed');
        const ctx = makeCtx(trx, a, ses.factory_id, input.businessDate);
        const lorry = await lorryLocations(trx, ses.lorry_id);
        const finished = await factoryLocation(trx, ses.factory_id, 'FINISHED');
        const number = await nextNumber(trx, a.companyId, kind === 'load' ? 'LOD' : 'ULD');
        const transferId = crypto.randomUUID();
        const eventId = await createEvent(ctx, kind === 'load' ? 'LOAD' : 'UNLOAD', 'TRANSFER', transferId);
        const all: Alloc[] = [];
        for (const l of input.lines) {
          all.push(...(await move(ctx, eventId, { from: kind === 'load' ? finished : lorry.stock, to: kind === 'load' ? lorry.stock : finished, productId: l.productId, qty: new D(l.qty), lotId: l.lotId ?? undefined })));
        }
        if (kind === 'unload' && input.returns) {
          const factoryQ = await factoryLocation(trx, ses.factory_id, 'QUARANTINE');
          const rows = await trx.selectFrom('stock_balance').select(['product_id', 'layer_id', 'qty']).where('location_id', '=', lorry.quarantine).where('qty', '>', '0').execute();
          for (const r of rows) all.push(...(await move(ctx, eventId, { from: lorry.quarantine, to: factoryQ, productId: r.product_id, qty: new D(r.qty), layerId: r.layer_id })));
        }
        if (all.length === 0) throw badRequest('nothing', 'Nothing to move');
        await trx.insertInto('stock_transfer').values({ id: transferId, company_id: a.companyId, factory_id: ses.factory_id, number, type: kind === 'load' ? 'LOAD' : 'UNLOAD', session_id: ses.id, business_date: ctx.businessDate, total_qty: s(sumQty(all)), total_value: s(sumValue(all), 2), posted_by: a.id }).execute();
        await writeAudit(trx, a, { action: `session.${kind}`, entityType: 'session', entityId: ses.id, factoryId: ses.factory_id, after: { number, qty: s(sumQty(all)) }, label: `${number} ${ses.lorry_code}` });
        return { status: 201, body: { id: transferId, number, qty: s(sumQty(all)) } };
      });
      return reply.status(res.status).send(res.body);
    });
  }
}
