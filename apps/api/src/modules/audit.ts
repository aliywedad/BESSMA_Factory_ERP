import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { normSearch } from '@bessma/shared';
import { db } from '../db';
import { requirePermission } from '../lib/auth';
import { decodeCursor, likePattern, parseList, resolveRange, toPage } from '../lib/list';

export function auditRoutes(app: FastifyInstance) {
  app.get('/api/v1/audit', async (req) => {
    const a = requirePermission(req, 'audit.view');
    const lq = parseList(req.query);
    const range = resolveRange(lq);
    const cursor = decodeCursor(lq.cursor);

    let q = db
      .selectFrom('audit_event as e')
      .leftJoin('app_user as u', 'u.id', 'e.actor_id')
      .select(['e.id', 'e.action', 'e.entity_type', 'e.entity_id', 'e.factory_id', 'e.before', 'e.after', 'e.ip', 'e.created_at', 'u.full_name as actor_name'])
      .where('e.company_id', '=', a.companyId);

    // Factory admins: events in their factories, or company-level events they made themselves.
    if (a.role !== 'SUPER_ADMIN') q = q.where((eb) => eb.or([eb('e.factory_id', 'in', a.factoryIds.length ? a.factoryIds : ['00000000-0000-0000-0000-000000000000']), eb('e.actor_id', '=', a.id)]));
    if (range.from) q = q.where('e.created_at', '>=', new Date(range.from));
    if (range.to) q = q.where('e.created_at', '<=', new Date(range.to));
    if (lq.q) q = q.where(sql<boolean>`e.search_text like ${likePattern(normSearch(lq.q))}`);
    if (cursor) q = q.where(sql<boolean>`(e.created_at, e.id) < (${String(cursor[0])}::timestamptz, ${String(cursor[1])}::bigint)`);

    const rows = await q.orderBy('e.created_at', 'desc').orderBy('e.id', 'desc').limit(lq.limit + 1).execute();
    return toPage(
      rows.map((r) => ({
        id: r.id,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        factoryId: r.factory_id,
        actorName: r.actor_name,
        before: r.before,
        after: r.after,
        ip: r.ip,
        createdAt: r.created_at,
      })),
      lq.limit,
      (r) => [r.createdAt, r.id],
      range,
    );
  });
}
