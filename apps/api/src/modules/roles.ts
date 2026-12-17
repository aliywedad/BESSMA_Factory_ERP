import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { normSearch, permissionsFor, ROLE_TARGETS, roleSchema, roleUpdateSchema, type Role } from '@bessma/shared';
import { db } from '../db';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { hasPermission, requireActor, requirePermission, type Actor } from '../lib/auth';
import { decodeCursor, likePattern, parseList, toPage } from '../lib/list';
import { writeAudit } from '../lib/audit';
import { idempotent } from '../lib/idempotency';
import { assertAssignableRoles, assertCanManageUser, assertSubset } from '../lib/roles';

function canReadRoles(a: Actor) {
  return hasPermission(a, 'roles.manage') || hasPermission(a, 'users.view');
}

function cleanPermissions(target: 'ADMIN' | 'DRIVER', perms: string[]) {
  const allowed = permissionsFor(target);
  const bad = perms.filter((p) => !allowed.includes(p));
  if (bad.length) throw badRequest('permission_kind', `Not allowed for this role type: ${bad.join(', ')}`, { permissions: 'kind' });
  return [...new Set(perms)].sort();
}

async function loadRole(a: Actor, id: string) {
  const r = await db.selectFrom('custom_role').selectAll().where('id', '=', id).where('company_id', '=', a.companyId).executeTakeFirst();
  if (!r) throw notFound('role');
  const perms = (await db.selectFrom('custom_role_permission').select('permission').where('role_id', '=', id).execute()).map((p) => p.permission);
  return { r, perms };
}

export function roleRoutes(app: FastifyInstance) {
  const filter = z.object({ appliesTo: z.enum(ROLE_TARGETS).optional(), status: z.enum(['active', 'archived']).optional() });

  app.get('/api/v1/roles', async (req) => {
    const a = requireActor(req);
    if (!canReadRoles(a)) throw forbidden('permission', 'Missing permission: users.view');
    const lq = parseList(req.query);
    const f = filter.parse(req.query);
    const cursor = decodeCursor(lq.cursor);
    let q = db
      .selectFrom('custom_role as r')
      .select([
        'r.id',
        'r.name_ar',
        'r.name_fr',
        'r.applies_to',
        'r.version',
        'r.archived_at',
        sql<string[]>`coalesce((select array_agg(p.permission order by p.permission) from custom_role_permission p where p.role_id = r.id), '{}')`.as('permissions'),
        sql<number>`(select count(*)::int from user_custom_role ur join app_user u on u.id = ur.user_id where ur.role_id = r.id and u.disabled_at is null)`.as('user_count'),
      ])
      .where('r.company_id', '=', a.companyId);
    if (f.status === 'archived') q = q.where('r.archived_at', 'is not', null);
    else q = q.where('r.archived_at', 'is', null);
    if (f.appliesTo) q = q.where('r.applies_to', '=', f.appliesTo);
    if (lq.q) q = q.where(sql<boolean>`r.search_text like ${likePattern(normSearch(lq.q))}`);
    if (cursor) q = q.where(sql<boolean>`(r.name_fr, r.id) > (${String(cursor[0])}, ${String(cursor[1])}::uuid)`);
    const rows = await q.orderBy('r.name_fr').orderBy('r.id').limit(lq.limit + 1).execute();
    return toPage(
      rows.map((r) => ({
        id: r.id,
        nameAr: r.name_ar,
        nameFr: r.name_fr,
        appliesTo: r.applies_to,
        version: r.version,
        archived: r.archived_at !== null,
        permissions: r.permissions,
        userCount: r.user_count,
      })),
      lq.limit,
      (r) => [r.nameFr, r.id],
      null,
    );
  });

  app.get<{ Params: { id: string } }>('/api/v1/roles/:id/members', async (req) => {
    const a = requireActor(req);
    if (!canReadRoles(a)) throw forbidden();
    await loadRole(a, req.params.id);
    let q = db
      .selectFrom('user_custom_role as ur')
      .innerJoin('app_user as u', 'u.id', 'ur.user_id')
      .select(['u.id', 'u.full_name', 'u.phone', 'u.role', 'u.disabled_at'])
      .where('ur.role_id', '=', req.params.id);
    if (a.role !== 'SUPER_ADMIN') {
      q = q.where((eb) => eb.exists(eb.selectFrom('user_factory as x').select('x.user_id').whereRef('x.user_id', '=', 'u.id').where('x.factory_id', 'in', a.factoryIds.length ? a.factoryIds : ['00000000-0000-0000-0000-000000000000'])));
    }
    const rows = await q.orderBy('u.full_name').execute();
    return { items: rows.map((u) => ({ id: u.id, fullName: u.full_name, phone: u.phone, role: u.role, disabled: u.disabled_at !== null })) };
  });

  app.post('/api/v1/roles', async (req, reply) => {
    const a = requirePermission(req, 'roles.manage');
    const input = roleSchema.parse(req.body);
    const perms = cleanPermissions(input.appliesTo, input.permissions);
    assertSubset(a, perms);
    const res = await idempotent(req, a, async (trx) => {
      const r = await trx
        .insertInto('custom_role')
        .values({ company_id: a.companyId, name_ar: input.nameAr, name_fr: input.nameFr, applies_to: input.appliesTo, created_by: a.id })
        .returning('id')
        .executeTakeFirstOrThrow();
      if (perms.length) await trx.insertInto('custom_role_permission').values(perms.map((p) => ({ role_id: r.id, permission: p }))).execute();
      await writeAudit(trx, a, { action: 'role.create', entityType: 'role', entityId: r.id, after: { ...input, permissions: perms }, label: `${input.nameAr} ${input.nameFr}` });
      return { status: 201, body: { id: r.id } };
    });
    return reply.status(res.status).send(res.body);
  });

  app.patch<{ Params: { id: string } }>('/api/v1/roles/:id', async (req) => {
    const a = requirePermission(req, 'roles.manage');
    const input = roleUpdateSchema.parse(req.body);
    const { r, perms: before } = await loadRole(a, req.params.id);
    if (r.archived_at) throw conflict('archived', 'Role is archived');
    const perms = cleanPermissions(r.applies_to as 'ADMIN' | 'DRIVER', input.permissions);
    // You can only edit roles you could have created, and only grant what you hold.
    assertSubset(a, before);
    assertSubset(a, perms);
    return db.transaction().execute(async (trx) => {
      const upd = await trx
        .updateTable('custom_role')
        .set({ name_ar: input.nameAr, name_fr: input.nameFr, version: r.version + 1, updated_at: new Date() })
        .where('id', '=', r.id)
        .where('version', '=', input.version)
        .executeTakeFirst();
      if (Number(upd.numUpdatedRows) !== 1) throw conflict('stale', 'Changed by someone else, reload');
      await trx.deleteFrom('custom_role_permission').where('role_id', '=', r.id).execute();
      if (perms.length) await trx.insertInto('custom_role_permission').values(perms.map((p) => ({ role_id: r.id, permission: p }))).execute();
      await writeAudit(trx, a, {
        action: 'role.update',
        entityType: 'role',
        entityId: r.id,
        before: { nameAr: r.name_ar, nameFr: r.name_fr, permissions: before },
        after: { nameAr: input.nameAr, nameFr: input.nameFr, permissions: perms },
        label: `${input.nameAr} ${input.nameFr}`,
      });
      return { id: r.id, version: r.version + 1 };
    });
  });

  for (const action of ['archive', 'restore'] as const) {
    app.post<{ Params: { id: string } }>(`/api/v1/roles/:id/${action}`, async (req) => {
      const a = requirePermission(req, 'roles.manage');
      const { r, perms } = await loadRole(a, req.params.id);
      assertSubset(a, perms);
      await db.transaction().execute(async (trx) => {
        await trx
          .updateTable('custom_role')
          .set({ archived_at: action === 'archive' ? new Date() : null, version: r.version + 1, updated_at: new Date() })
          .where('id', '=', r.id)
          .execute();
        await writeAudit(trx, a, { action: `role.${action}`, entityType: 'role', entityId: r.id, label: `${r.name_ar} ${r.name_fr}` });
      });
      return { ok: true };
    });
  }

  // ---- add / remove a role on one user --------------------------------------
  app.post<{ Params: { id: string } }>('/api/v1/roles/:id/members', async (req) => {
    const a = requireActor(req);
    const { userId } = z.object({ userId: z.uuid() }).parse(req.body);
    const { r } = await loadRole(a, req.params.id);
    const u = await db.selectFrom('app_user').select(['id', 'role', 'full_name', 'phone']).where('id', '=', userId).where('company_id', '=', a.companyId).executeTakeFirst();
    if (!u) throw notFound('user');
    const fids = (await db.selectFrom('user_factory').select('factory_id').where('user_id', '=', u.id).execute()).map((x) => x.factory_id);
    await assertCanManageUser(db, a, { id: u.id, role: u.role as Role }, fids);
    await assertAssignableRoles(db, a, u.role as Role, [r.id]);
    await db.transaction().execute(async (trx) => {
      await trx
        .insertInto('user_custom_role')
        .values({ company_id: a.companyId, user_id: u.id, role_id: r.id, assigned_by: a.id })
        .onConflict((oc) => oc.doNothing())
        .execute();
      await writeAudit(trx, a, { action: 'role.assign', entityType: 'user', entityId: u.id, after: { roleId: r.id }, label: `${u.full_name} ${u.phone} ${r.name_ar} ${r.name_fr}` });
    });
    return { ok: true };
  });

  app.delete<{ Params: { id: string; userId: string } }>('/api/v1/roles/:id/members/:userId', async (req) => {
    const a = requireActor(req);
    const { r } = await loadRole(a, req.params.id);
    const u = await db.selectFrom('app_user').select(['id', 'role', 'full_name', 'phone']).where('id', '=', req.params.userId).where('company_id', '=', a.companyId).executeTakeFirst();
    if (!u) throw notFound('user');
    const fids = (await db.selectFrom('user_factory').select('factory_id').where('user_id', '=', u.id).execute()).map((x) => x.factory_id);
    await assertCanManageUser(db, a, { id: u.id, role: u.role as Role }, fids);
    await db.transaction().execute(async (trx) => {
      await trx.deleteFrom('user_custom_role').where('user_id', '=', u.id).where('role_id', '=', r.id).execute();
      await writeAudit(trx, a, { action: 'role.unassign', entityType: 'user', entityId: u.id, before: { roleId: r.id }, label: `${u.full_name} ${u.phone} ${r.name_ar} ${r.name_fr}` });
    });
    return { ok: true };
  });
}
