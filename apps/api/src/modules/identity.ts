import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { loginSchema, normSearch, preferencesSchema, ROLES, userCreateSchema, userUpdateSchema, type Role } from '@bessma/shared';
import { db, type Db } from '../db';
import { env } from '../env';
import { AppError, badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { assertSecretFormat, burnVerify, hashSecret, newToken, sha256, verifySecret } from '../lib/secrets';
import { type Actor, requireActor, requirePermission, SESSION_COOKIE, SESSION_TTL_HOURS, setSessionCookie } from '../lib/auth';
import { decodeCursor, likePattern, parseList, toPage } from '../lib/list';
import { writeAudit } from '../lib/audit';
import { idempotent } from '../lib/idempotency';
import { assertAssignableRoles, assertCanManageUser } from '../lib/roles';

const MAX_FAILED = 5;
const BASE_LOCK_MIN = 15;

async function factoriesFor(a: Actor) {
  if (a.factoryIds.length === 0) return [];
  return db.selectFrom('factory').select(['id', 'code', 'name_ar', 'name_fr']).where('id', 'in', a.factoryIds).orderBy('code').execute();
}

async function revokeSessions(trx: Db, userId: string) {
  await trx.updateTable('user_session').set({ revoked_at: new Date() }).where('user_id', '=', userId).where('revoked_at', 'is', null).execute();
}

async function setUserRoles(trx: Db, actor: Actor, userId: string, roleIds: string[]) {
  await trx.deleteFrom('user_custom_role').where('user_id', '=', userId).execute();
  const ids = [...new Set(roleIds)];
  if (ids.length) {
    await trx
      .insertInto('user_custom_role')
      .values(ids.map((r) => ({ company_id: actor.companyId, user_id: userId, role_id: r, assigned_by: actor.id })))
      .execute();
  }
}

async function validFactories(companyId: string, ids: string[]) {
  if (!ids.length) return;
  const valid = await db.selectFrom('factory').select('id').where('company_id', '=', companyId).where('id', 'in', ids).execute();
  if (valid.length !== new Set(ids).size) throw badRequest('factory', 'Unknown factory', { factoryIds: 'invalid' });
}

export function identityRoutes(app: FastifyInstance) {
  app.get('/api/v1/auth/policy', async () => env.secretPolicy);

  app.post('/api/v1/auth/login', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const input = loginSchema.parse(req.body);
    const user = await db.selectFrom('app_user').selectAll().where('phone', '=', input.phone).executeTakeFirst();
    const fail = () => new AppError(401, 'invalid_credentials', 'Wrong phone or code');

    if (!user || user.disabled_at) {
      await burnVerify(input.secret);
      throw fail();
    }
    if (user.locked_until && user.locked_until > new Date()) {
      throw new AppError(429, 'locked', 'Account locked', undefined, { retryAt: user.locked_until.toISOString() });
    }
    const ok = await verifySecret(user.secret_hash, input.secret);
    if (!ok) {
      const failed = user.failed_attempts + 1;
      if (failed >= MAX_FAILED) {
        const lockouts = user.lockout_count + 1;
        const minutes = Math.min(BASE_LOCK_MIN * 2 ** (lockouts - 1), 24 * 60);
        await db
          .updateTable('app_user')
          .set({ failed_attempts: 0, lockout_count: lockouts, locked_until: new Date(Date.now() + minutes * 60_000) })
          .where('id', '=', user.id)
          .execute();
        await writeAudit(db, { companyId: user.company_id, id: user.id, fullName: user.full_name, ip: req.ip }, {
          action: 'auth.locked',
          entityType: 'user',
          entityId: user.id,
          after: { minutes },
          label: user.phone,
        });
      } else {
        await db.updateTable('app_user').set({ failed_attempts: failed }).where('id', '=', user.id).execute();
      }
      throw fail();
    }

    const token = newToken();
    const ttlH = SESSION_TTL_HOURS[user.role as Role];
    await db.transaction().execute(async (trx) => {
      await trx.updateTable('app_user').set({ failed_attempts: 0, lockout_count: 0, locked_until: null }).where('id', '=', user.id).execute();
      await trx
        .insertInto('user_session')
        .values({
          token_hash: sha256(token),
          user_id: user.id,
          expires_at: new Date(Date.now() + ttlH * 3600_000),
          ip: req.ip,
          user_agent: req.headers['user-agent']?.slice(0, 300) ?? null,
        })
        .execute();
      await writeAudit(trx, { companyId: user.company_id, id: user.id, fullName: user.full_name, ip: req.ip }, {
        action: 'auth.login',
        entityType: 'user',
        entityId: user.id,
        label: user.phone,
      });
    });
    setSessionCookie(reply, token, ttlH * 3600, env.isProd);
    return { ok: true };
  });

  app.post('/api/v1/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await db.updateTable('user_session').set({ revoked_at: new Date() }).where('token_hash', '=', sha256(token)).execute();
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/v1/me', async (req) => {
    const a = requireActor(req);
    const [factories, roles] = await Promise.all([
      factoriesFor(a),
      a.roleIds.length ? db.selectFrom('custom_role').select(['id', 'name_ar', 'name_fr']).where('id', 'in', a.roleIds).execute() : [],
    ]);
    return {
      id: a.id,
      fullName: a.fullName,
      phone: a.phone,
      role: a.role,
      locale: a.locale,
      permissions: [...a.permissions],
      roles: roles.map((r) => ({ id: r.id, nameAr: r.name_ar, nameFr: r.name_fr })),
      factories: factories.map((f) => ({ id: f.id, code: f.code, nameAr: f.name_ar, nameFr: f.name_fr })),
    };
  });

  app.patch('/api/v1/me/preferences', async (req) => {
    const a = requireActor(req);
    const { locale } = preferencesSchema.parse(req.body);
    await db.updateTable('app_user').set({ locale, updated_at: new Date() }).where('id', '=', a.id).execute();
    return { locale };
  });

  app.get('/api/v1/factories', async (req) => {
    const a = requireActor(req);
    return { items: await factoriesFor(a) };
  });

  // ---- users -------------------------------------------------------------
  const usersFilter = z.object({
    role: z.enum(ROLES).optional(),
    status: z.enum(['active', 'disabled']).optional(),
    factoryId: z.uuid().optional(),
    roleId: z.uuid().optional(),
  });

  app.get('/api/v1/users', async (req) => {
    const a = requirePermission(req, 'users.view');
    const lq = parseList(req.query);
    const f = usersFilter.parse(req.query);
    const cursor = decodeCursor(lq.cursor);

    let q = db
      .selectFrom('app_user as u')
      .select([
        'u.id',
        'u.full_name',
        'u.phone',
        'u.role',
        'u.locale',
        'u.disabled_at',
        'u.locked_until',
        'u.created_at',
        'u.version',
        sql<string[]>`coalesce((select array_agg(uf.factory_id) from user_factory uf where uf.user_id = u.id), '{}')`.as('factory_ids'),
        sql<{ id: string; nameAr: string; nameFr: string }[]>`coalesce((
          select json_agg(json_build_object('id', r.id, 'nameAr', r.name_ar, 'nameFr', r.name_fr) order by r.name_fr)
          from user_custom_role ur join custom_role r on r.id = ur.role_id
          where ur.user_id = u.id and r.archived_at is null), '[]'::json)`.as('roles'),
      ])
      .where('u.company_id', '=', a.companyId);

    // Non-super-admins only see users who share one of their factories, never super admins.
    if (a.role !== 'SUPER_ADMIN') {
      q = q
        .where('u.role', 'in', ['ADMIN', 'DRIVER'])
        .where((eb) => eb.exists(eb.selectFrom('user_factory as x').select('x.user_id').whereRef('x.user_id', '=', 'u.id').where('x.factory_id', 'in', a.factoryIds.length ? a.factoryIds : ['00000000-0000-0000-0000-000000000000'])));
    }
    if (lq.q) q = q.where(sql<boolean>`u.search_text like ${likePattern(normSearch(lq.q))}`);
    if (f.role) q = q.where('u.role', '=', f.role);
    if (f.status === 'active') q = q.where('u.disabled_at', 'is', null);
    if (f.status === 'disabled') q = q.where('u.disabled_at', 'is not', null);
    if (f.factoryId) q = q.where((eb) => eb.exists(eb.selectFrom('user_factory as y').select('y.user_id').whereRef('y.user_id', '=', 'u.id').where('y.factory_id', '=', f.factoryId!)));
    if (f.roleId) q = q.where((eb) => eb.exists(eb.selectFrom('user_custom_role as z').select('z.user_id').whereRef('z.user_id', '=', 'u.id').where('z.role_id', '=', f.roleId!)));
    if (cursor) q = q.where(sql<boolean>`(u.full_name, u.id) > (${String(cursor[0])}, ${String(cursor[1])}::uuid)`);

    const rows = await q.orderBy('u.full_name').orderBy('u.id').limit(lq.limit + 1).execute();
    return toPage(
      rows.map((r) => ({
        id: r.id,
        fullName: r.full_name,
        phone: r.phone,
        role: r.role,
        locale: r.locale,
        disabled: r.disabled_at !== null,
        locked: r.locked_until !== null && r.locked_until > new Date(),
        createdAt: r.created_at,
        version: r.version,
        factoryIds: r.factory_ids,
        roles: r.roles,
      })),
      lq.limit,
      (r) => [r.fullName, r.id],
      null,
    );
  });

  app.post('/api/v1/users', async (req, reply) => {
    const a = requireActor(req);
    const input = userCreateSchema.parse(req.body);
    const factoryIds = input.role === 'SUPER_ADMIN' ? [] : input.factoryIds;
    if (input.role === 'SUPER_ADMIN' && a.role !== 'SUPER_ADMIN') throw forbidden('role_scope', 'Cannot create this account');
    await assertCanManageUser(db, a, { id: '', role: input.role }, factoryIds);
    assertSecretFormat(input.role, input.secret);
    if (input.role !== 'SUPER_ADMIN' && factoryIds.length === 0) throw badRequest('factory_required', 'Pick at least one factory', { factoryIds: 'required' });
    await validFactories(a.companyId, factoryIds);
    await assertAssignableRoles(db, a, input.role, input.roleIds);

    const secretHash = await hashSecret(input.secret);
    const res = await idempotent(req, a, async (trx) => {
      const u = await trx
        .insertInto('app_user')
        .values({ company_id: a.companyId, phone: input.phone, full_name: input.fullName, role: input.role, locale: input.locale, secret_hash: secretHash, created_by: a.id })
        .returning(['id'])
        .executeTakeFirstOrThrow();
      if (factoryIds.length) await trx.insertInto('user_factory').values(factoryIds.map((f) => ({ company_id: a.companyId, user_id: u.id, factory_id: f }))).execute();
      await setUserRoles(trx, a, u.id, input.role === 'SUPER_ADMIN' ? [] : input.roleIds);
      await writeAudit(trx, a, { action: 'user.create', entityType: 'user', entityId: u.id, after: { ...input, secret: undefined }, label: `${input.fullName} ${input.phone}` });
      return { status: 201, body: { id: u.id } };
    });
    return reply.status(res.status).send(res.body);
  });

  async function loadTarget(a: Actor, id: string) {
    const t = await db.selectFrom('app_user').selectAll().where('id', '=', id).where('company_id', '=', a.companyId).executeTakeFirst();
    if (!t) throw notFound('user');
    const fids = (await db.selectFrom('user_factory').select('factory_id').where('user_id', '=', id).execute()).map((r) => r.factory_id);
    const rids = (await db.selectFrom('user_custom_role').select('role_id').where('user_id', '=', id).execute()).map((r) => r.role_id);
    return { t, fids, rids };
  }

  app.patch<{ Params: { id: string } }>('/api/v1/users/:id', async (req) => {
    const a = requireActor(req);
    const input = userUpdateSchema.parse(req.body);
    const { t, fids, rids } = await loadTarget(a, req.params.id);
    const role = (input.role ?? t.role) as Role;
    if (role === 'SUPER_ADMIN' && a.role !== 'SUPER_ADMIN') throw forbidden('role_scope', 'Cannot manage this account');
    if (t.id === a.id && input.role && input.role !== t.role) throw forbidden('self', 'Cannot change your own role');
    const newFids = role === 'SUPER_ADMIN' ? [] : (input.factoryIds ?? fids);
    // A change of account kind drops roles of the old kind unless new ones are given.
    const newRids = role === 'SUPER_ADMIN' ? [] : (input.roleIds ?? (role === t.role ? rids : []));
    await assertCanManageUser(db, a, { id: t.id, role: t.role as Role }, fids);
    await assertCanManageUser(db, a, { id: '', role }, newFids);
    if (role !== 'SUPER_ADMIN' && newFids.length === 0) throw badRequest('factory_required', 'Pick at least one factory', { factoryIds: 'required' });
    await validFactories(a.companyId, newFids);
    // Only roles being added need checking; keeping existing ones is always allowed.
    await assertAssignableRoles(db, a, role, newRids.filter((r) => !rids.includes(r) || role !== t.role));

    return db.transaction().execute(async (trx) => {
      const upd = await trx
        .updateTable('app_user')
        .set({ full_name: input.fullName ?? t.full_name, role, locale: input.locale ?? t.locale, version: t.version + 1, updated_at: new Date() })
        .where('id', '=', t.id)
        .where('version', '=', input.version)
        .executeTakeFirst();
      if (Number(upd.numUpdatedRows) !== 1) throw conflict('stale', 'Changed by someone else, reload');
      await trx.deleteFrom('user_factory').where('user_id', '=', t.id).execute();
      if (newFids.length) await trx.insertInto('user_factory').values(newFids.map((f) => ({ company_id: a.companyId, user_id: t.id, factory_id: f }))).execute();
      await setUserRoles(trx, a, t.id, newRids);
      await writeAudit(trx, a, {
        action: 'user.update',
        entityType: 'user',
        entityId: t.id,
        before: { fullName: t.full_name, role: t.role, locale: t.locale, factoryIds: fids, roleIds: rids },
        after: { ...input, factoryIds: newFids, roleIds: newRids },
        label: `${t.full_name} ${t.phone}`,
      });
      return { id: t.id, version: t.version + 1 };
    });
  });

  app.post<{ Params: { id: string } }>('/api/v1/users/:id/reset-secret', async (req) => {
    const a = requireActor(req);
    const { secret } = z.object({ secret: z.string().min(1).max(200) }).parse(req.body);
    const { t, fids } = await loadTarget(a, req.params.id);
    await assertCanManageUser(db, a, { id: t.id, role: t.role as Role }, fids);
    assertSecretFormat(t.role as Role, secret);
    const h = await hashSecret(secret);
    await db.transaction().execute(async (trx) => {
      await trx.updateTable('app_user').set({ secret_hash: h, failed_attempts: 0, lockout_count: 0, locked_until: null, updated_at: new Date() }).where('id', '=', t.id).execute();
      await revokeSessions(trx, t.id);
      await writeAudit(trx, a, { action: 'user.reset_secret', entityType: 'user', entityId: t.id, label: `${t.full_name} ${t.phone}` });
    });
    return { ok: true };
  });

  for (const action of ['deactivate', 'activate'] as const) {
    app.post<{ Params: { id: string } }>(`/api/v1/users/:id/${action}`, async (req) => {
      const a = requireActor(req);
      const { t, fids } = await loadTarget(a, req.params.id);
      await assertCanManageUser(db, a, { id: t.id, role: t.role as Role }, fids);
      if (t.id === a.id) throw forbidden('self', 'Cannot change your own status');
      await db.transaction().execute(async (trx) => {
        await trx
          .updateTable('app_user')
          .set({ disabled_at: action === 'deactivate' ? new Date() : null, updated_at: new Date(), version: t.version + 1 })
          .where('id', '=', t.id)
          .execute();
        if (action === 'deactivate') await revokeSessions(trx, t.id);
        await writeAudit(trx, a, { action: `user.${action}`, entityType: 'user', entityId: t.id, label: `${t.full_name} ${t.phone}` });
      });
      return { ok: true };
    });
  }
}
