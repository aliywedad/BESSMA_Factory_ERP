import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { allocate, D, normSearch, toBase, type Dec } from '@bessma/shared';
import { db } from '../db';
import { hasPermission, requirePermission } from '../lib/auth';
import { badRequest, forbidden } from '../lib/errors';
import { idempotent } from '../lib/idempotency';
import { decodeCursor, parseList, resolveRange, toPage } from '../lib/list';
import { writeAudit } from '../lib/audit';
import { dateIn, moneyIn, priceIn, qtyIn } from '../lib/num';
import { makeCtx, rangeSql, readFactories, searchSql } from '../lib/scope';
import { m2, nextNumber, s } from '../engine/core';
import { assertFunds, inventoryAccountKey, moneyAccount, postJournal, sysAccount } from '../engine/ledger';
import { createEvent, createLayer, factoryLocation, receive } from '../engine/stock';

const purchaseSchema = z.object({
  factoryId: z.uuid(),
  supplierId: z.uuid().nullable().optional(),
  businessDate: dateIn.optional(),
  reference: z.string().trim().max(60).optional().nullable(),
  lines: z
    .array(
      z.object({
        productId: z.uuid(),
        qty: qtyIn,
        unitId: z.uuid(),
        unitPrice: priceIn,
        lotCode: z.string().trim().max(40).optional().nullable(),
        expiresOn: dateIn.optional().nullable(),
      }),
    )
    .min(1)
    .max(100),
  landedCosts: moneyIn.default('0'),
  landedBasis: z.enum(['VALUE', 'QTY']).default('VALUE'),
  payment: z.object({ accountId: z.uuid(), amount: moneyIn }).optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
});

const LOCATION_FOR_TYPE = { RAW: 'RAW', CONSUMABLE: 'RAW', PACKAGING: 'PACKAGING', FINISHED: 'FINISHED' } as const;

export function purchasingRoutes(app: FastifyInstance) {
  app.get('/api/v1/purchases', async (req) => {
    const a = requirePermission(req, 'purchasing.view');
    const lq = parseList(req.query);
    const range = resolveRange(lq);
    const { factoryId } = z.object({ factoryId: z.string().optional() }).parse(req.query);
    const cursor = decodeCursor(lq.cursor);
    let q = db
      .selectFrom('purchase as p')
      .leftJoin('supplier as s', 's.id', 'p.supplier_id')
      .select(['p.id', 'p.number', 'p.factory_id', 'p.business_date', 'p.reference', 'p.goods_value', 'p.landed_costs', 'p.total', 'p.paid_amount', 'p.posted_at', 's.name as supplier_name',
        sql<number>`(select count(*)::int from purchase_line l where l.purchase_id = p.id)`.as('line_count')])
      .where('p.company_id', '=', a.companyId)
      .where('p.factory_id', 'in', readFactories(a, factoryId))
      .where(rangeSql('p.posted_at', range))
      .where(searchSql('p.search_text', lq.q));
    if (cursor) q = q.where(sql<boolean>`(p.posted_at, p.id) < (${String(cursor[0])}::timestamptz, ${String(cursor[1])}::uuid)`);
    const rows = await q.orderBy('p.posted_at', 'desc').orderBy('p.id', 'desc').limit(lq.limit + 1).execute();
    return toPage(
      rows.map((r) => ({
        id: r.id, number: r.number, factoryId: r.factory_id, businessDate: r.business_date, reference: r.reference, supplier: r.supplier_name,
        goodsValue: r.goods_value, landedCosts: r.landed_costs, total: r.total, paid: r.paid_amount, due: new D(r.total).minus(r.paid_amount).toFixed(2),
        lineCount: r.line_count, postedAt: r.posted_at,
      })),
      lq.limit, (r) => [r.postedAt, r.id], range,
    );
  });

  app.get<{ Params: { id: string } }>('/api/v1/purchases/:id/lines', async (req) => {
    const a = requirePermission(req, 'purchasing.view');
    const p = await db.selectFrom('purchase').select(['id', 'factory_id']).where('id', '=', req.params.id).where('company_id', '=', a.companyId).executeTakeFirst();
    if (!p || !a.factoryIds.includes(p.factory_id)) throw forbidden();
    const rows = await db
      .selectFrom('purchase_line as l').innerJoin('product as pr', 'pr.id', 'l.product_id').innerJoin('unit as u', 'u.id', 'l.unit_id')
      .innerJoin('cost_layer as c', 'c.id', 'l.layer_id').innerJoin('lot', 'lot.id', 'c.lot_id')
      .select(['l.line_no', 'pr.name_ar', 'pr.name_fr', 'l.qty', 'u.code as unit', 'l.qty_base', 'l.unit_price', 'l.line_value', 'l.landed_value', 'c.unit_cost', 'lot.code as lot', 'lot.expires_on'])
      .where('l.purchase_id', '=', p.id).orderBy('l.line_no').execute();
    return { items: rows };
  });

  app.post('/api/v1/purchases', async (req, reply) => {
    const a = requirePermission(req, 'purchasing.manage');
    const input = purchaseSchema.parse(req.body);
    const paid = new D(input.payment?.amount ?? '0');
    if (paid.greaterThan(0) && !hasPermission(a, 'finance.manage')) throw forbidden('permission', 'Paying a purchase needs finance.manage');

    const res = await idempotent(req, a, async (trx) => {
      const ctx = makeCtx(trx, a, input.factoryId, input.businessDate);
      const products = await trx.selectFrom('product').select(['id', 'type', 'base_unit_id', 'tracks_expiry', 'archived_at', 'name_fr']).where('company_id', '=', a.companyId).where('id', 'in', input.lines.map((l) => l.productId)).execute();
      const conv = await trx.selectFrom('product_unit').select(['product_id', 'unit_id', 'numerator', 'denominator']).where('product_id', 'in', input.lines.map((l) => l.productId)).execute();
      let supplier: { id: string; name: string } | undefined;
      if (input.supplierId) {
        supplier = await trx.selectFrom('supplier').select(['id', 'name']).where('id', '=', input.supplierId).where('company_id', '=', a.companyId).executeTakeFirst();
        if (!supplier) throw badRequest('supplier', 'Unknown supplier', { supplierId: 'invalid' });
      }

      // normalise every line to base units, keeping what was entered
      const lines = input.lines.map((l, i) => {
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
        const value = m2(new D(l.qty).times(l.unitPrice));
        return { ...l, product: p, qtyBase, value };
      });
      const goods = lines.reduce((t, l) => t.plus(l.value), new D(0));
      const landed = new D(input.landedCosts);
      const total = goods.plus(landed);
      // landed costs allocated once, by the chosen basis
      const weights = input.landedBasis === 'QTY' ? lines.map((l) => l.qtyBase) : lines.map((l) => l.value);
      const landedParts = landed.isZero() ? lines.map(() => new D(0)) : allocate(landed, weights);
      if (paid.greaterThan(total)) throw badRequest('overpaid', 'Payment is more than the purchase total', { 'payment.amount': 'max' });
      if (!supplier && paid.lessThan(total)) throw badRequest('supplier_required', 'A supplier is required for an unpaid balance', { supplierId: 'required' });

      const number = await nextNumber(trx, a.companyId, 'PUR');
      const purchaseId = crypto.randomUUID();
      const eventId = await createEvent(ctx, 'RECEIPT', 'PURCHASE', purchaseId);
      const byAccount = new Map<string, Dec>();
      const lineRows: Record<string, unknown>[] = [];
      for (const [i, l] of lines.entries()) {
        const value = l.value.plus(landedParts[i]!);
        const layer = await createLayer(ctx, {
          productId: l.product.id, lotCode: l.lotCode || `${number}-${i + 1}`, expiresOn: l.expiresOn ?? null,
          sourceType: 'PURCHASE', sourceId: purchaseId, qty: l.qtyBase, value,
        });
        const loc = await factoryLocation(trx, ctx.factoryId, LOCATION_FOR_TYPE[l.product.type as keyof typeof LOCATION_FOR_TYPE]);
        await receive(ctx, eventId, loc, layer);
        const acc = await sysAccount(trx, a.companyId, inventoryAccountKey(l.product.type));
        byAccount.set(acc, (byAccount.get(acc) ?? new D(0)).plus(value));
        lineRows.push({
          purchase_id: purchaseId, line_no: i + 1, product_id: l.product.id, location_id: loc, qty: l.qty, unit_id: l.unitId, qty_base: s(l.qtyBase),
          unit_price: l.unitPrice, line_value: s(l.value, 2), landed_value: s(landedParts[i]!, 2), layer_id: layer.layerId,
        });
      }

      let payAccount: { id: string } | undefined;
      if (paid.greaterThan(0)) {
        payAccount = await moneyAccount(trx, a.companyId, input.payment!.accountId, ['CASHBOX', 'BANK', 'WALLET']);
        await assertFunds(trx, payAccount.id, paid);
      }
      await trx.insertInto('purchase').values({
        id: purchaseId, company_id: a.companyId, factory_id: ctx.factoryId, number, supplier_id: supplier?.id ?? null, business_date: ctx.businessDate,
        reference: input.reference || null, goods_value: s(goods, 2), landed_costs: s(landed, 2), landed_basis: input.landedBasis, total: s(total, 2),
        paid_amount: s(paid, 2), payment_account_id: payAccount?.id ?? null, notes: input.notes || null, posted_by: a.id,
        search_text: normSearch(`${number} ${supplier?.name ?? ''} ${input.reference ?? ''} ${lines.map((l) => l.product.name_fr).join(' ')}`),
      }).execute();
      await trx.insertInto('purchase_line').values(lineRows as never).execute();

      const inventoryLines = [...byAccount.entries()].map(([accountId, v]) => ({ accountId, debit: v }));
      if (supplier) {
        const ap = await sysAccount(trx, a.companyId, 'ap');
        await postJournal(ctx, { sourceType: 'PURCHASE', sourceId: purchaseId, purpose: 'receipt', memo: number }, [
          ...inventoryLines,
          { accountId: ap, credit: total, partyType: 'SUPPLIER', partyId: supplier.id },
        ]);
        if (payAccount) {
          await postJournal(ctx, { sourceType: 'PURCHASE', sourceId: purchaseId, purpose: 'payment', memo: number }, [
            { accountId: ap, debit: paid, partyType: 'SUPPLIER', partyId: supplier.id },
            { accountId: payAccount.id, credit: paid },
          ]);
        }
      } else {
        // cash purchase with no supplier: paid in full, straight from the money account
        await postJournal(ctx, { sourceType: 'PURCHASE', sourceId: purchaseId, purpose: 'receipt', memo: number }, [...inventoryLines, { accountId: payAccount!.id, credit: total }]);
      }
      await writeAudit(trx, a, { action: 'purchase.post', entityType: 'purchase', entityId: purchaseId, factoryId: ctx.factoryId, after: { number, total: s(total, 2), paid: s(paid, 2) }, label: number });
      return { status: 201, body: { id: purchaseId, number, total: s(total, 2), paid: s(paid, 2), due: s(total.minus(paid), 2) } };
    });
    return reply.status(res.status).send(res.body);
  });
}
