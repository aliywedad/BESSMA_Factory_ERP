import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { D, normSearch, toBase, type Dec } from '@bessma/shared';
import { db } from '../db';
import { hasPermission, requirePermission } from '../lib/auth';
import { badRequest, forbidden } from '../lib/errors';
import { idempotent } from '../lib/idempotency';
import { likePattern } from '../lib/list';
import { writeAudit } from '../lib/audit';
import { dateIn, priceIn, qtyIn } from '../lib/num';
import { makeCtx, readFactories } from '../lib/scope';
import { m2, nextNumber, s } from '../engine/core';
import { inventoryAccountKey, postJournal, sysAccount } from '../engine/ledger';
import { createEvent, createLayer, factoryLocation, move, receive, sumQty, sumValue, type Alloc } from '../engine/stock';

const LOCATION_TYPES = ['RAW', 'PACKAGING', 'FINISHED', 'QUARANTINE', 'LORRY', 'SHOP_CONSIGNMENT'] as const;

const RECEIVE_INTO = { RAW: 'RAW', CONSUMABLE: 'RAW', PACKAGING: 'PACKAGING', FINISHED: 'FINISHED' } as const;

export function inventoryRoutes(app: FastifyInstance) {
  /**
   * Opening stock: goods already on hand when the company starts using the app (or adds a factory).
   * Each line becomes its own lot and cost layer at the cost entered; the value is brought in
   * against opening equity, like a cash box's opening balance. Not for day-to-day receipts: those are purchases.
   */
  app.post('/api/v1/stock/opening', async (req, reply) => {
    const a = requirePermission(req, 'stock.manage');
    if (!hasPermission(a, 'cost.view')) throw forbidden('permission', 'Missing permission: cost.view');
    const input = z.object({
      factoryId: z.uuid(),
      businessDate: dateIn.optional(),
      notes: z.string().trim().max(500).optional().nullable(),
      lines: z.array(z.object({
        productId: z.uuid(), qty: qtyIn, unitId: z.uuid(), unitCost: priceIn,
        lotCode: z.string().trim().max(40).optional().nullable(), expiresOn: dateIn.optional().nullable(),
      })).min(1).max(100),
    }).parse(req.body);

    const res = await idempotent(req, a, async (trx) => {
      const ctx = makeCtx(trx, a, input.factoryId, input.businessDate);
      const ids = input.lines.map((l) => l.productId);
      const products = await trx.selectFrom('product').select(['id', 'type', 'base_unit_id', 'archived_at', 'name_ar', 'name_fr']).where('company_id', '=', a.companyId).where('id', 'in', ids).execute();
      const conv = await trx.selectFrom('product_unit').select(['product_id', 'unit_id', 'numerator', 'denominator']).where('product_id', 'in', ids).execute();
      const number = await nextNumber(trx, a.companyId, 'OPN');
      const docId = crypto.randomUUID();
      const eventId = await createEvent(ctx, 'OPENING', 'OPENING_STOCK', docId, input.notes);
      const byAccount = new Map<string, Dec>();
      let total = new D(0);
      for (const [i, l] of input.lines.entries()) {
        const p = products.find((x) => x.id === l.productId);
        if (!p || p.archived_at) throw badRequest('product', 'Unknown product', { [`lines.${i}.productId`]: 'invalid' });
        let qtyBase: Dec;
        if (l.unitId === p.base_unit_id) qtyBase = new D(l.qty);
        else {
          const c = conv.find((x) => x.product_id === p.id && x.unit_id === l.unitId);
          if (!c) throw badRequest('unit', 'Unit not allowed for this product', { [`lines.${i}.unitId`]: 'invalid' });
          qtyBase = toBase(l.qty, c.numerator, c.denominator);
        }
        if (!qtyBase.greaterThan(0)) throw badRequest('qty', 'Quantity must be positive', { [`lines.${i}.qty`]: 'positive' });
        const value = m2(new D(l.qty).times(l.unitCost));
        const layer = await createLayer(ctx, { productId: p.id, lotCode: l.lotCode || `${number}-${i + 1}`, expiresOn: l.expiresOn ?? null, sourceType: 'OPENING_STOCK', sourceId: docId, qty: qtyBase, value });
        await receive(ctx, eventId, await factoryLocation(trx, ctx.factoryId, RECEIVE_INTO[p.type as keyof typeof RECEIVE_INTO]), layer);
        const acc = await sysAccount(trx, a.companyId, inventoryAccountKey(p.type));
        byAccount.set(acc, (byAccount.get(acc) ?? new D(0)).plus(value));
        total = total.plus(value);
      }
      await postJournal(ctx, { sourceType: 'OPENING_STOCK', sourceId: docId, purpose: 'opening_stock', memo: number }, [
        ...[...byAccount.entries()].map(([accountId, debit]) => ({ accountId, debit })),
        { accountId: await sysAccount(trx, a.companyId, 'opening_equity'), credit: total },
      ]);
      await writeAudit(trx, a, { action: 'stock.opening', entityType: 'opening_stock', entityId: docId, factoryId: ctx.factoryId,
        after: { number, total: s(total, 2), lines: input.lines }, label: `${number} ${products.map((p) => p.name_ar).join(' ')}` });
      return { status: 201, body: { id: docId, number, total: s(total, 2) } };
    });
    return reply.status(res.status).send(res.body);
  });

  /** Current stock by location, product and lot. A master-data style view: "as of now", no date window. */
  app.get('/api/v1/stock', async (req) => {
    const a = requirePermission(req, 'stock.view');
    const f = z.object({ factoryId: z.string().optional(), type: z.enum(LOCATION_TYPES).optional(), q: z.string().max(100).optional(), productId: z.uuid().optional() }).parse(req.query);
    const showCost = hasPermission(a, 'cost.view');
    let q = db
      .selectFrom('stock_balance as b').innerJoin('stock_location as l', 'l.id', 'b.location_id').innerJoin('product as p', 'p.id', 'b.product_id')
      .innerJoin('lot', 'lot.id', 'b.lot_id').innerJoin('unit as u', 'u.id', 'p.base_unit_id').leftJoin('lorry as lr', 'lr.id', 'l.lorry_id').leftJoin('shop as sh', 'sh.id', 'l.shop_id')
      .select(['l.id as location_id', 'l.type as location_type', 'l.name_ar as location_ar', 'l.name_fr as location_fr', 'l.factory_id', 'lr.code as lorry', 'sh.number as shop_number', 'sh.name as shop_name',
        'p.id as product_id', 'p.type as product_type', 'p.name_ar', 'p.name_fr', 'u.code as unit', 'p.low_stock_threshold', 'lot.id as lot_id', 'lot.code as lot', 'lot.expires_on',
        sql<string>`sum(b.qty)`.as('qty'), sql<string>`sum(b.value)`.as('value')])
      .where('b.company_id', '=', a.companyId).where('l.factory_id', 'in', readFactories(a, f.factoryId)).where('b.qty', '>', '0');
    if (f.type === 'QUARANTINE') q = q.where('l.type', '=', 'QUARANTINE');
    else if (f.type) q = q.where('l.type', '=', f.type);
    if (f.productId) q = q.where('p.id', '=', f.productId);
    if (f.q) q = q.where(sql<boolean>`(p.search_text like ${likePattern(normSearch(f.q))} or lot.code ilike ${'%' + f.q + '%'})`);
    const rows = await q
      .groupBy(['l.id', 'l.type', 'l.name_ar', 'l.name_fr', 'l.factory_id', 'lr.code', 'sh.number', 'sh.name', 'p.id', 'p.type', 'p.name_ar', 'p.name_fr', 'u.code', 'p.low_stock_threshold', 'lot.id', 'lot.code', 'lot.expires_on'])
      .orderBy('l.type').orderBy('p.name_fr').orderBy('lot.expires_on').limit(500).execute();
    return {
      items: rows.map((r) => ({
        locationId: r.location_id, locationType: r.location_type, locationAr: r.location_ar, locationFr: r.location_fr, factoryId: r.factory_id, lorry: r.lorry,
        shop: r.shop_number ? (r.shop_name ?? `#${String(r.shop_number).padStart(4, '0')}`) : null,
        productId: r.product_id, productType: r.product_type, nameAr: r.name_ar, nameFr: r.name_fr, unit: r.unit, lotId: r.lot_id, lot: r.lot, expiresOn: r.expires_on,
        qty: r.qty, value: showCost ? r.value : null, unitCost: showCost ? new D(r.value).div(r.qty).toFixed(4) : null,
      })),
    };
  });

  // Quarantine inspection: release approved goods back to sellable stock, or dispose of them as a loss.
  for (const kind of ['release', 'dispose'] as const) {
    app.post(`/api/v1/quarantine/${kind}`, async (req, reply) => {
      const a = requirePermission(req, 'stock.manage');
      const input = z.object({
        factoryId: z.uuid(), businessDate: dateIn.optional(), reason: z.string().trim().max(300).optional().nullable(),
        lines: z.array(z.object({ productId: z.uuid(), lotId: z.uuid(), qty: qtyIn })).min(1).max(50),
      }).parse(req.body);
      if (kind === 'dispose' && !input.reason) throw badRequest('reason_required', 'A reason is required', { reason: 'required' });
      const res = await idempotent(req, a, async (trx) => {
        const ctx = makeCtx(trx, a, input.factoryId, input.businessDate);
        const qLoc = await factoryLocation(trx, ctx.factoryId, 'QUARANTINE');
        const to = kind === 'release' ? await factoryLocation(trx, ctx.factoryId, 'FINISHED') : null;
        const number = await nextNumber(trx, a.companyId, kind === 'release' ? 'QRL' : 'QDS');
        const id = crypto.randomUUID();
        const eventId = await createEvent(ctx, kind === 'release' ? 'QUARANTINE_RELEASE' : 'DISPOSAL', 'TRANSFER', id, input.reason);
        const all: Alloc[] = [];
        // lot and expiry are preserved: released goods keep their original shelf life
        for (const l of input.lines) all.push(...(await move(ctx, eventId, { from: qLoc, to, productId: l.productId, qty: new D(l.qty), lotId: l.lotId })));
        await trx.insertInto('stock_transfer').values({ id, company_id: a.companyId, factory_id: ctx.factoryId, number, type: kind === 'release' ? 'QUARANTINE_RELEASE' : 'QUARANTINE_DISPOSE', business_date: ctx.businessDate, reason: input.reason || null, total_qty: s(sumQty(all)), total_value: s(sumValue(all), 2), posted_by: a.id }).execute();
        if (kind === 'dispose') {
          // credit the inventory account of each product's type
          const types = await trx.selectFrom('product').select(['id', 'type']).where('id', 'in', [...new Set(all.map((x) => x.productId))]).execute();
          const credits = new Map<string, Dec>();
          for (const x of all) {
            const acc = await sysAccount(trx, a.companyId, inventoryAccountKey(types.find((t) => t.id === x.productId)!.type));
            credits.set(acc, (credits.get(acc) ?? new D(0)).plus(x.value));
          }
          await postJournal(ctx, { sourceType: 'TRANSFER', sourceId: id, purpose: 'disposal', memo: `${number} ${input.reason}` }, [
            { accountId: await sysAccount(trx, a.companyId, 'inventory_loss'), debit: sumValue(all) },
            ...[...credits.entries()].map(([accountId, v]) => ({ accountId, credit: v })),
          ]);
        }
        await writeAudit(trx, a, { action: `quarantine.${kind}`, entityType: 'transfer', entityId: id, factoryId: ctx.factoryId, after: { number, qty: s(sumQty(all)), reason: input.reason }, label: number });
        return { status: 201, body: { id, number, qty: s(sumQty(all)), value: hasPermission(a, 'cost.view') ? s(sumValue(all), 2) : undefined } };
      });
      return reply.status(res.status).send(res.body);
    });
  }
}
