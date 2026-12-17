import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { addDays, D, normSearch } from '@bessma/shared';
import { db } from '../db';
import { requirePermission } from '../lib/auth';
import { badRequest } from '../lib/errors';
import { idempotent } from '../lib/idempotency';
import { decodeCursor, parseList, resolveRange, toPage } from '../lib/list';
import { writeAudit } from '../lib/audit';
import { dateIn, qtyIn } from '../lib/num';
import { makeCtx, rangeSql, readFactories, searchSql } from '../lib/scope';
import { m2, nextNumber, s } from '../engine/core';
import { postJournal, sysAccount } from '../engine/ledger';
import { createEvent, createLayer, factoryLocation, move, receive, sumValue } from '../engine/stock';

const batchSchema = z.object({
  factoryId: z.uuid(),
  businessDate: dateIn.optional(),
  outputProductId: z.uuid(),
  plannedQty: qtyIn.optional().nullable(),
  goodQty: qtyIn,
  rejectedQty: qtyIn.default('0'),
  abnormalLoss: z.boolean().default(false),
  reason: z.string().trim().max(300).optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
  lotCode: z.string().trim().max(40).optional().nullable(),
  expiresOn: dateIn.optional().nullable(),
  inputs: z.array(z.object({ productId: z.uuid(), qty: qtyIn, lotId: z.uuid().optional().nullable() })).min(1).max(50),
});

export function productionRoutes(app: FastifyInstance) {
  app.get('/api/v1/production-batches', async (req) => {
    const a = requirePermission(req, 'production.view');
    const lq = parseList(req.query);
    const range = resolveRange(lq);
    const { factoryId } = z.object({ factoryId: z.string().optional() }).parse(req.query);
    const cursor = decodeCursor(lq.cursor);
    let q = db
      .selectFrom('production_batch as b').innerJoin('product as p', 'p.id', 'b.output_product_id').innerJoin('lot', 'lot.id', 'b.output_lot_id')
      .select(['b.id', 'b.number', 'b.factory_id', 'b.business_date', 'b.planned_qty', 'b.good_qty', 'b.rejected_qty', 'b.abnormal_loss', 'b.input_value', 'b.output_value', 'b.abnormal_value', 'b.posted_at', 'b.reason',
        'p.name_ar', 'p.name_fr', 'lot.code as lot', 'lot.expires_on'])
      .where('b.company_id', '=', a.companyId).where('b.factory_id', 'in', readFactories(a, factoryId))
      .where(rangeSql('b.posted_at', range)).where(searchSql('b.search_text', lq.q));
    if (cursor) q = q.where(sql<boolean>`(b.posted_at, b.id) < (${String(cursor[0])}::timestamptz, ${String(cursor[1])}::uuid)`);
    const rows = await q.orderBy('b.posted_at', 'desc').orderBy('b.id', 'desc').limit(lq.limit + 1).execute();
    const showCost = a.role === 'SUPER_ADMIN' || a.permissions.has('cost.view');
    return toPage(
      rows.map((r) => {
        const total = new D(r.good_qty).plus(r.rejected_qty);
        return {
          id: r.id, number: r.number, factoryId: r.factory_id, businessDate: r.business_date, productAr: r.name_ar, productFr: r.name_fr, lot: r.lot, expiresOn: r.expires_on,
          plannedQty: r.planned_qty, goodQty: r.good_qty, rejectedQty: r.rejected_qty, abnormalLoss: r.abnormal_loss, reason: r.reason,
          yieldPct: r.planned_qty ? new D(r.good_qty).div(r.planned_qty).times(100).toFixed(1) : total.isZero() ? null : new D(r.good_qty).div(total).times(100).toFixed(1),
          inputValue: showCost ? r.input_value : null, outputValue: showCost ? r.output_value : null, abnormalValue: showCost ? r.abnormal_value : null,
          unitCost: showCost ? new D(r.output_value).div(r.good_qty).toFixed(4) : null, postedAt: r.posted_at,
        };
      }),
      lq.limit, (r) => [r.postedAt, r.id], range,
    );
  });

  app.post('/api/v1/production-batches', async (req, reply) => {
    const a = requirePermission(req, 'production.manage');
    const input = batchSchema.parse(req.body);
    const good = new D(input.goodQty);
    const rejected = new D(input.rejectedQty);
    if (!good.greaterThan(0)) throw badRequest('qty', 'Good output must be positive', { goodQty: 'positive' });
    if (input.abnormalLoss && (!input.reason || rejected.isZero())) throw badRequest('reason_required', 'Abnormal loss needs rejected quantity and a reason', { reason: 'required' });

    const res = await idempotent(req, a, async (trx) => {
      const ctx = makeCtx(trx, a, input.factoryId, input.businessDate);
      const output = await trx.selectFrom('product').selectAll().where('id', '=', input.outputProductId).where('company_id', '=', a.companyId).executeTakeFirst();
      if (!output || output.type !== 'FINISHED' || output.archived_at) throw badRequest('product', 'Output must be a finished product', { outputProductId: 'invalid' });
      let expiresOn = input.expiresOn ?? null;
      if (!expiresOn && output.tracks_expiry) {
        if (!output.shelf_life_days) throw badRequest('expiry_required', 'Expiry date is required', { expiresOn: 'required' });
        expiresOn = addDays(ctx.businessDate, output.shelf_life_days);
      }
      const inputsProducts = await trx.selectFrom('product').select(['id', 'type', 'name_fr']).where('company_id', '=', a.companyId).where('id', 'in', input.inputs.map((i) => i.productId)).execute();

      const number = await nextNumber(trx, a.companyId, 'PRD');
      const batchId = crypto.randomUUID();
      const eventId = await createEvent(ctx, 'PRODUCTION', 'PRODUCTION', batchId, input.reason);
      // consume actual inputs (FEFO unless a lot is chosen); any shortage rolls the whole batch back
      let inputValue = new D(0);
      const inputRows: Record<string, unknown>[] = [];
      for (const [i, inp] of input.inputs.entries()) {
        const p = inputsProducts.find((x) => x.id === inp.productId);
        if (!p || p.type === 'FINISHED') throw badRequest('product', 'Inputs must be raw, packaging or consumable', { [`inputs.${i}.productId`]: 'invalid' });
        const loc = await factoryLocation(trx, ctx.factoryId, p.type === 'PACKAGING' ? 'PACKAGING' : 'RAW');
        const allocs = await move(ctx, eventId, { from: loc, to: null, productId: p.id, qty: new D(inp.qty), lotId: inp.lotId ?? undefined });
        const v = sumValue(allocs);
        inputValue = inputValue.plus(v);
        inputRows.push({ batch_id: batchId, product_id: p.id, location_id: loc, requested_qty: inp.qty, value: s(v, 2) });
      }
      // normal loss is absorbed by good units; abnormal loss is expensed in proportion to rejected units (decision D3)
      const abnormal = input.abnormalLoss ? m2(inputValue.times(rejected).div(good.plus(rejected))) : new D(0);
      const outputValue = inputValue.minus(abnormal);
      const layer = await createLayer(ctx, {
        productId: output.id, lotCode: input.lotCode || number, manufacturedOn: ctx.businessDate, expiresOn,
        sourceType: 'PRODUCTION', sourceId: batchId, qty: good, value: outputValue,
      });
      await receive(ctx, eventId, await factoryLocation(trx, ctx.factoryId, 'FINISHED'), layer);

      await trx.insertInto('production_batch').values({
        id: batchId, company_id: a.companyId, factory_id: ctx.factoryId, number, business_date: ctx.businessDate, output_product_id: output.id,
        planned_qty: input.plannedQty ?? null, good_qty: input.goodQty, rejected_qty: input.rejectedQty, abnormal_loss: input.abnormalLoss,
        input_value: s(inputValue, 2), output_value: s(outputValue, 2), abnormal_value: s(abnormal, 2), output_lot_id: layer.lotId, output_layer_id: layer.layerId,
        reason: input.reason || null, notes: input.notes || null, posted_by: a.id, search_text: normSearch(`${number} ${output.name_ar} ${output.name_fr} ${input.lotCode ?? ''}`),
      }).execute();
      await trx.insertInto('batch_input').values(inputRows as never).execute();
      await postJournal(ctx, { sourceType: 'PRODUCTION', sourceId: batchId, purpose: 'production', memo: number }, [
        { accountId: await sysAccount(trx, a.companyId, 'inventory_finished'), debit: outputValue },
        { accountId: await sysAccount(trx, a.companyId, 'abnormal_loss'), debit: abnormal },
        { accountId: await sysAccount(trx, a.companyId, 'inventory_raw'), credit: inputValue },
      ]);
      await writeAudit(trx, a, { action: 'production.post', entityType: 'production_batch', entityId: batchId, factoryId: ctx.factoryId, after: { number, good: input.goodQty, rejected: input.rejectedQty, inputValue: s(inputValue, 2) }, label: number });
      return {
        status: 201,
        body: { id: batchId, number, lot: input.lotCode || number, expiresOn, inputValue: s(inputValue, 2), outputValue: s(outputValue, 2), abnormalValue: s(abnormal, 2), unitCost: layer.unitCost.toFixed(8) },
      };
    });
    return reply.status(res.status).send(res.body);
  });
}
