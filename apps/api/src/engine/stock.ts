import { sql } from 'kysely';
import { D, UNIT_COST_DP, type Dec } from '@bessma/shared';
import type { Db } from '../db';
import { AppError } from '../lib/errors';
import { InsufficientError, m2, s, type PostCtx } from './core';

export interface Alloc {
  productId: string;
  lotId: string;
  layerId: string;
  qty: Dec;
  value: Dec;
  unitCost: Dec;
}

export const WAREHOUSE_TYPES = ['RAW', 'PACKAGING', 'FINISHED', 'QUARANTINE'] as const;
const WAREHOUSE_NAMES: Record<(typeof WAREHOUSE_TYPES)[number], [string, string]> = {
  RAW: ['مخزن المواد الخام', 'Matières premières'],
  PACKAGING: ['مخزن التغليف', 'Emballages'],
  FINISHED: ['مخزن المنتجات الجاهزة', 'Produits finis'],
  QUARANTINE: ['الحجر', 'Quarantaine'],
};

export async function ensureFactoryLocations(trx: Db, companyId: string, factoryId: string) {
  for (const type of WAREHOUSE_TYPES) {
    const [ar, fr] = WAREHOUSE_NAMES[type];
    await trx
      .insertInto('stock_location')
      .values({ company_id: companyId, factory_id: factoryId, type, name_ar: ar, name_fr: fr })
      .onConflict((oc) => oc.columns(['factory_id', 'type']).where('lorry_id', 'is', null).where('shop_id', 'is', null).doNothing())
      .execute();
  }
}

export async function ensureLorryLocations(trx: Db, companyId: string, lorry: { id: string; factory_id: string; code: string }) {
  for (const [type, ar, fr] of [
    ['LORRY', `الشاحنة ${lorry.code}`, `Camion ${lorry.code}`],
    ['QUARANTINE', `مرتجعات الشاحنة ${lorry.code}`, `Retours camion ${lorry.code}`],
  ] as const) {
    await trx
      .insertInto('stock_location')
      .values({ company_id: companyId, factory_id: lorry.factory_id, type, lorry_id: lorry.id, name_ar: ar, name_fr: fr })
      .onConflict((oc) => oc.columns(['lorry_id', 'type']).where('lorry_id', 'is not', null).doNothing())
      .execute();
  }
}

export async function factoryLocation(trx: Db, factoryId: string, type: (typeof WAREHOUSE_TYPES)[number]) {
  const r = await trx.selectFrom('stock_location').select('id').where('factory_id', '=', factoryId).where('type', '=', type).where('lorry_id', 'is', null).where('shop_id', 'is', null).executeTakeFirst();
  if (!r) throw new AppError(500, 'missing_location', `No ${type} location for factory`);
  return r.id;
}

export async function lorryLocations(trx: Db, lorryId: string) {
  const rows = await trx.selectFrom('stock_location').select(['id', 'type']).where('lorry_id', '=', lorryId).execute();
  const stock = rows.find((r) => r.type === 'LORRY')?.id;
  const quarantine = rows.find((r) => r.type === 'QUARANTINE')?.id;
  if (!stock || !quarantine) throw new AppError(500, 'missing_location', 'Lorry locations missing');
  return { stock, quarantine };
}

/** Consignment stock is kept per shop and factory so factory attribution survives at the shop. */
export async function shopLocation(trx: Db, companyId: string, factoryId: string, shop: { id: string; number: number }) {
  const existing = await trx.selectFrom('stock_location').select('id').where('shop_id', '=', shop.id).where('factory_id', '=', factoryId).executeTakeFirst();
  if (existing) return existing.id;
  const label = `#${String(shop.number).padStart(4, '0')}`;
  const r = await trx
    .insertInto('stock_location')
    .values({ company_id: companyId, factory_id: factoryId, type: 'SHOP_CONSIGNMENT', shop_id: shop.id, name_ar: `المحل ${label}`, name_fr: `Boutique ${label}` })
    .onConflict((oc) => oc.columns(['shop_id', 'factory_id']).where('shop_id', 'is not', null).doNothing())
    .returning('id')
    .executeTakeFirst();
  if (r) return r.id;
  return (await trx.selectFrom('stock_location').select('id').where('shop_id', '=', shop.id).where('factory_id', '=', factoryId).executeTakeFirstOrThrow()).id;
}

export async function createEvent(ctx: PostCtx, type: string, sourceType: string, sourceId: string, reason?: string | null) {
  const r = await ctx.trx
    .insertInto('inventory_event')
    .values({ company_id: ctx.companyId, factory_id: ctx.factoryId, type, source_type: sourceType, source_id: sourceId, business_date: ctx.businessDate, posted_by: ctx.actor.id, reason: reason ?? null })
    .returning('id')
    .executeTakeFirstOrThrow();
  return r.id;
}

/** New lot + cost layer for goods entering the company (purchase receipt, production output). */
export async function createLayer(
  ctx: PostCtx,
  p: { productId: string; lotCode: string; manufacturedOn?: string | null; expiresOn?: string | null; sourceType: string; sourceId: string; qty: Dec; value: Dec },
) {
  const lot = await ctx.trx
    .insertInto('lot')
    .values({ company_id: ctx.companyId, product_id: p.productId, code: p.lotCode, manufactured_on: p.manufacturedOn ?? null, expires_on: p.expiresOn ?? null, source_type: p.sourceType, source_id: p.sourceId })
    .returning('id')
    .executeTakeFirstOrThrow();
  const unitCost = p.value.div(p.qty).toDecimalPlaces(UNIT_COST_DP);
  const layer = await ctx.trx
    .insertInto('cost_layer')
    .values({
      company_id: ctx.companyId,
      product_id: p.productId,
      lot_id: lot.id,
      source_type: p.sourceType,
      source_id: p.sourceId,
      original_qty: s(p.qty),
      original_value: s(p.value, 2),
      unit_cost: s(unitCost, UNIT_COST_DP),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { productId: p.productId, lotId: lot.id, layerId: layer.id, qty: p.qty, value: p.value, unitCost } satisfies Alloc;
}

async function putBalance(ctx: PostCtx, locationId: string, a: Alloc) {
  await sql`
    insert into stock_balance (location_id, layer_id, company_id, product_id, lot_id, qty, value)
    values (${locationId}, ${a.layerId}, ${ctx.companyId}, ${a.productId}, ${a.lotId}, ${s(a.qty)}::numeric, ${s(a.value, 2)}::numeric)
    on conflict (location_id, layer_id) do update
      set qty = stock_balance.qty + excluded.qty, value = stock_balance.value + excluded.value
  `.execute(ctx.trx);
}

async function insertMovement(ctx: PostCtx, eventId: string, from: string | null, to: string | null, a: Alloc) {
  await ctx.trx
    .insertInto('stock_movement')
    .values({ company_id: ctx.companyId, event_id: eventId, product_id: a.productId, lot_id: a.lotId, layer_id: a.layerId, from_location_id: from, to_location_id: to, qty: s(a.qty), value: s(a.value, 2) })
    .execute();
}

/** Goods entering the company (receipt, production output). */
export async function receive(ctx: PostCtx, eventId: string, toLocationId: string, a: Alloc) {
  await putBalance(ctx, toLocationId, a);
  await insertMovement(ctx, eventId, null, toLocationId, a);
}

/**
 * Takes `qty` of a product out of a location: FEFO (earliest expiry, then oldest layer), or a specific lot/layer.
 * Rows are locked in a deterministic order. Taking a whole balance row takes exactly its remaining value,
 * so rounding residuals never strand on a layer.
 */
export async function take(ctx: PostCtx, p: { locationId: string; productId: string; qty: Dec; lotId?: string; layerId?: string }): Promise<Alloc[]> {
  if (!p.qty.greaterThan(0)) throw new AppError(422, 'qty', 'Quantity must be positive');
  const rows = await sql<{ layer_id: string; lot_id: string; qty: string; value: string; unit_cost: string }>`
    select b.layer_id, b.lot_id, b.qty, b.value, l.unit_cost
    from stock_balance b
    join cost_layer l on l.id = b.layer_id
    join lot on lot.id = b.lot_id
    where b.location_id = ${p.locationId} and b.product_id = ${p.productId} and b.qty > 0
      ${p.lotId ? sql`and b.lot_id = ${p.lotId}` : sql``}
      ${p.layerId ? sql`and b.layer_id = ${p.layerId}` : sql``}
    order by lot.expires_on asc nulls last, l.created_at asc, l.id asc
    for update of b
  `.execute(ctx.trx);

  let need = p.qty;
  const out: Alloc[] = [];
  for (const r of rows.rows) {
    if (need.isZero()) break;
    const rowQty = new D(r.qty);
    const rowValue = new D(r.value);
    const q = D.min(need, rowQty);
    let v = q.equals(rowQty) ? rowValue : m2(q.times(r.unit_cost));
    if (v.greaterThan(rowValue)) v = rowValue;
    out.push({ productId: p.productId, lotId: r.lot_id, layerId: r.layer_id, qty: q, value: v, unitCost: new D(r.unit_cost) });
    await sql`update stock_balance set qty = qty - ${s(q)}::numeric, value = value - ${s(v, 2)}::numeric where location_id = ${p.locationId} and layer_id = ${r.layer_id}`.execute(ctx.trx);
    need = need.minus(q);
  }
  if (need.greaterThan(0)) {
    const available = rows.rows.reduce((a, r) => a.plus(r.qty), new D(0));
    throw new InsufficientError('stock', { productId: p.productId, locationId: p.locationId, requested: s(p.qty), available: s(available) });
  }
  return out;
}

/** Moves stock between locations (or out of the company when `to` is null), preserving lot and cost. */
export async function move(ctx: PostCtx, eventId: string, p: { from: string; to: string | null; productId: string; qty: Dec; lotId?: string; layerId?: string }) {
  const allocs = await take(ctx, { locationId: p.from, productId: p.productId, qty: p.qty, lotId: p.lotId, layerId: p.layerId });
  for (const a of allocs) {
    if (p.to) await putBalance(ctx, p.to, a);
    await insertMovement(ctx, eventId, p.from, p.to, a);
  }
  return allocs;
}

export const sumValue = (as: Alloc[]) => as.reduce((t, a) => t.plus(a.value), new D(0));
export const sumQty = (as: Alloc[]) => as.reduce((t, a) => t.plus(a.qty), new D(0));
