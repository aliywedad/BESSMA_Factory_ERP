import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { normSearch } from '@bessma/shared';
import { db } from '../db';
import { requireActor, requirePermission } from '../lib/auth';
import { decodeCursor, likePattern, parseList, toPage } from '../lib/list';
import { writeAudit } from '../lib/audit';
import { conflict, notFound } from '../lib/errors';
import { idempotent } from '../lib/idempotency';

const PRODUCT_TYPES = ['RAW', 'PACKAGING', 'FINISHED', 'CONSUMABLE'] as const;
const money = z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d+(\.\d{1,2})?$/));
const qtyStr = z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d+(\.\d{1,6})?$/));

const productSchema = z.object({
  type: z.enum(PRODUCT_TYPES),
  sku: z.string().trim().max(40).optional().nullable(),
  nameAr: z.string().trim().min(1).max(120),
  nameFr: z.string().trim().min(1).max(120),
  baseUnitId: z.uuid(),
  tracksExpiry: z.boolean().default(false),
  shelfLifeDays: z.number().int().positive().nullable().optional(),
  lowStockThreshold: qtyStr.nullable().optional(),
  defaultPrice: money.nullable().optional(),
  units: z.array(z.object({ unitId: z.uuid(), numerator: qtyStr, denominator: qtyStr.default('1') })).default([]),
});

export function catalogRoutes(app: FastifyInstance) {
  app.get('/api/v1/units', async (req) => {
    const a = requireActor(req);
    return { items: await db.selectFrom('unit').select(['id', 'code', 'name_ar as nameAr', 'name_fr as nameFr']).where('company_id', '=', a.companyId).where('archived_at', 'is', null).orderBy('code').execute() };
  });

  /** Names, units and selling prices only — never costs. Any signed-in user may read it. */
  app.get('/api/v1/products', async (req) => {
    const a = requireActor(req);
    const lq = parseList(req.query);
    const f = z.object({ type: z.enum(PRODUCT_TYPES).optional(), status: z.enum(['active', 'archived']).optional() }).parse(req.query);
    const cursor = decodeCursor(lq.cursor);
    let q = db
      .selectFrom('product as p')
      .innerJoin('unit as u', 'u.id', 'p.base_unit_id')
      .select([
        'p.id', 'p.type', 'p.sku', 'p.name_ar', 'p.name_fr', 'p.base_unit_id', 'u.code as base_unit', 'p.tracks_expiry', 'p.shelf_life_days',
        'p.low_stock_threshold', 'p.default_price', 'p.version', 'p.archived_at',
        sql<{ unitId: string; code: string; numerator: string; denominator: string }[]>`coalesce((
          select json_agg(json_build_object('unitId', pu.unit_id, 'code', uu.code, 'numerator', pu.numerator, 'denominator', pu.denominator))
          from product_unit pu join unit uu on uu.id = pu.unit_id where pu.product_id = p.id), '[]'::json)`.as('units'),
      ])
      .where('p.company_id', '=', a.companyId);
    q = f.status === 'archived' ? q.where('p.archived_at', 'is not', null) : q.where('p.archived_at', 'is', null);
    if (f.type) q = q.where('p.type', '=', f.type);
    if (lq.q) q = q.where(sql<boolean>`p.search_text like ${likePattern(normSearch(lq.q))}`);
    if (cursor) q = q.where(sql<boolean>`(p.type, p.name_fr, p.id) > (${String(cursor[0])}, ${String(cursor[1])}, ${String(cursor[2])}::uuid)`);
    const rows = await q.orderBy('p.type').orderBy('p.name_fr').orderBy('p.id').limit(lq.limit + 1).execute();
    return toPage(
      rows.map((r) => ({
        id: r.id, type: r.type, sku: r.sku, nameAr: r.name_ar, nameFr: r.name_fr, baseUnitId: r.base_unit_id, baseUnit: r.base_unit,
        tracksExpiry: r.tracks_expiry, shelfLifeDays: r.shelf_life_days, lowStockThreshold: r.low_stock_threshold, defaultPrice: r.default_price,
        version: r.version, archived: r.archived_at !== null, units: r.units,
      })),
      lq.limit,
      (r) => [r.type, r.nameFr, r.id],
      null,
    );
  });

  app.post('/api/v1/products', async (req, reply) => {
    const a = requirePermission(req, 'stock.manage');
    const input = productSchema.parse(req.body);
    const res = await idempotent(req, a, async (trx) => {
      const p = await trx
        .insertInto('product')
        .values({
          company_id: a.companyId, type: input.type, sku: input.sku || null, name_ar: input.nameAr, name_fr: input.nameFr, base_unit_id: input.baseUnitId,
          tracks_expiry: input.tracksExpiry, shelf_life_days: input.shelfLifeDays ?? null, low_stock_threshold: input.lowStockThreshold ?? null,
          default_price: input.type === 'FINISHED' ? (input.defaultPrice ?? null) : null, created_by: a.id,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      for (const u of input.units.filter((u) => u.unitId !== input.baseUnitId)) {
        await trx.insertInto('product_unit').values({ product_id: p.id, unit_id: u.unitId, numerator: u.numerator, denominator: u.denominator }).execute();
      }
      await writeAudit(trx, a, { action: 'product.create', entityType: 'product', entityId: p.id, after: input, label: `${input.nameAr} ${input.nameFr}` });
      return { status: 201, body: { id: p.id } };
    });
    return reply.status(res.status).send(res.body);
  });

  app.patch<{ Params: { id: string } }>('/api/v1/products/:id', async (req) => {
    const a = requirePermission(req, 'stock.manage');
    const input = productSchema.omit({ type: true, baseUnitId: true, units: true }).partial().extend({ version: z.number().int(), archived: z.boolean().optional(), units: productSchema.shape.units.optional() }).parse(req.body);
    const p = await db.selectFrom('product').selectAll().where('id', '=', req.params.id).where('company_id', '=', a.companyId).executeTakeFirst();
    if (!p) throw notFound('product');
    return db.transaction().execute(async (trx) => {
      const upd = await trx
        .updateTable('product')
        .set({
          sku: input.sku === undefined ? p.sku : input.sku || null,
          name_ar: input.nameAr ?? p.name_ar,
          name_fr: input.nameFr ?? p.name_fr,
          tracks_expiry: input.tracksExpiry ?? p.tracks_expiry,
          shelf_life_days: input.shelfLifeDays === undefined ? p.shelf_life_days : input.shelfLifeDays,
          low_stock_threshold: input.lowStockThreshold === undefined ? p.low_stock_threshold : input.lowStockThreshold,
          default_price: input.defaultPrice === undefined ? p.default_price : input.defaultPrice,
          archived_at: input.archived === undefined ? p.archived_at : input.archived ? new Date() : null,
          version: p.version + 1,
        })
        .where('id', '=', p.id)
        .where('version', '=', input.version)
        .executeTakeFirst();
      if (Number(upd.numUpdatedRows) !== 1) throw conflict('stale', 'Changed by someone else, reload');
      // package sizes only convert at entry; past documents keep their base quantities
      if (input.units) {
        await trx.deleteFrom('product_unit').where('product_id', '=', p.id).execute();
        const rows = input.units.filter((u) => u.unitId !== p.base_unit_id);
        if (rows.length) await trx.insertInto('product_unit').values(rows.map((u) => ({ product_id: p.id, unit_id: u.unitId, numerator: u.numerator, denominator: u.denominator }))).execute();
      }
      // price changes are audited explicitly (spec §9)
      await writeAudit(trx, a, {
        action: input.defaultPrice !== undefined && input.defaultPrice !== p.default_price ? 'product.price_change' : 'product.update',
        entityType: 'product', entityId: p.id,
        before: { nameAr: p.name_ar, nameFr: p.name_fr, defaultPrice: p.default_price, sku: p.sku },
        after: input, label: `${p.name_ar} ${p.name_fr}`,
      });
      return { id: p.id, version: p.version + 1 };
    });
  });

  app.get('/api/v1/suppliers', async (req) => {
    const a = requirePermission(req, 'purchasing.view');
    const lq = parseList(req.query);
    let q = db.selectFrom('supplier').select(['id', 'name', 'phone']).where('company_id', '=', a.companyId).where('archived_at', 'is', null);
    if (lq.q) q = q.where(sql<boolean>`search_text like ${likePattern(normSearch(lq.q))}`);
    return { items: await q.orderBy('name').limit(lq.limit).execute() };
  });

  app.post('/api/v1/suppliers', async (req, reply) => {
    const a = requirePermission(req, 'purchasing.manage');
    const input = z.object({ name: z.string().trim().min(1).max(120), phone: z.string().trim().max(20).optional().nullable(), notes: z.string().max(500).optional().nullable() }).parse(req.body);
    const res = await idempotent(req, a, async (trx) => {
      const s = await trx.insertInto('supplier').values({ company_id: a.companyId, name: input.name, phone: input.phone || null, notes: input.notes || null }).returning('id').executeTakeFirstOrThrow();
      await writeAudit(trx, a, { action: 'supplier.create', entityType: 'supplier', entityId: s.id, after: input, label: input.name });
      return { status: 201, body: { id: s.id } };
    });
    return reply.status(res.status).send(res.body);
  });
}
