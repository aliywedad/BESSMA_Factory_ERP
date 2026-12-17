import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { grants, type Permission, type Role } from '@bessma/shared';
import { db } from '../db';
import { AppError, forbidden } from './errors';
import { sha256 } from './secrets';

export const SESSION_COOKIE = 'bsid';
export const SESSION_TTL_HOURS: Record<Role, number> = { DRIVER: 24 * 7, ADMIN: 12, SUPER_ADMIN: 12 };

export interface Actor {
  id: string;
  companyId: string;
  fullName: string;
  phone: string;
  role: Role;
  locale: 'ar' | 'fr';
  /** Union of the permissions of the user's active custom roles. */
  permissions: Set<Permission>;
  roleIds: string[];
  /** Factories this actor may read/write. Super admin: every company factory. */
  factoryIds: string[];
  sessionHash: string;
  ip?: string;
  userAgent?: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor | null;
  }
}

export async function loadActor(token: string): Promise<Actor | null> {
  const tokenHash = sha256(token);
  const row = await db
    .selectFrom('user_session as s')
    .innerJoin('app_user as u', 'u.id', 's.user_id')
    .select(['u.id', 'u.company_id', 'u.full_name', 'u.phone', 'u.role', 'u.locale', 'u.disabled_at', 's.expires_at', 's.revoked_at', 's.last_seen_at'])
    .where('s.token_hash', '=', tokenHash)
    .executeTakeFirst();
  if (!row || row.revoked_at || row.disabled_at || row.expires_at < new Date()) return null;

  const role = row.role as Role;
  const [perms, factories] = await Promise.all([
    db
      .selectFrom('user_custom_role as ur')
      .innerJoin('custom_role as r', 'r.id', 'ur.role_id')
      .leftJoin('custom_role_permission as p', 'p.role_id', 'r.id')
      .select(['r.id as role_id', 'p.permission'])
      .where('ur.user_id', '=', row.id)
      .where('r.archived_at', 'is', null)
      .where('r.applies_to', '=', role) // defence in depth; the DB trigger enforces this too
      .execute(),
    role === 'SUPER_ADMIN'
      ? db.selectFrom('factory').select('id').where('company_id', '=', row.company_id).where('archived_at', 'is', null).execute()
      : db
          .selectFrom('user_factory as uf')
          .innerJoin('factory as f', 'f.id', 'uf.factory_id')
          .select('f.id')
          .where('uf.user_id', '=', row.id)
          .where('f.archived_at', 'is', null)
          .execute(),
  ]);

  if (Date.now() - row.last_seen_at.getTime() > 5 * 60_000) {
    await db.updateTable('user_session').set({ last_seen_at: new Date() }).where('token_hash', '=', tokenHash).execute();
  }

  return {
    id: row.id,
    companyId: row.company_id,
    fullName: row.full_name,
    phone: row.phone,
    role,
    locale: row.locale as 'ar' | 'fr',
    permissions: new Set(perms.map((p) => p.permission).filter((p): p is string => !!p)),
    roleIds: [...new Set(perms.map((p) => p.role_id))],
    factoryIds: factories.map((f) => f.id),
    sessionHash: tokenHash,
  };
}

export function registerAuth(app: FastifyInstance) {
  app.decorateRequest('actor', null);

  app.addHook('onRequest', async (req: FastifyRequest) => {
    // CSRF: browsers cannot send this header cross-site without a CORS preflight we never grant.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-bessma'] !== '1') {
      throw new AppError(403, 'csrf', 'Missing request header');
    }
    const token = req.cookies[SESSION_COOKIE];
    if (token) {
      const actor = await loadActor(token);
      if (actor) {
        actor.ip = req.ip;
        actor.userAgent = req.headers['user-agent']?.slice(0, 300);
        req.actor = actor;
      }
    }
  });
}

export function requireActor(req: FastifyRequest): Actor {
  if (!req.actor) throw new AppError(401, 'unauthenticated', 'Sign in required');
  return req.actor;
}

/** Super admin has every permission; everyone else through custom roles (x.manage implies x.view). */
export function hasPermission(a: Actor, p: Permission): boolean {
  if (a.role === 'SUPER_ADMIN') return true;
  return grants(a.permissions, p);
}

export function requirePermission(req: FastifyRequest, p: Permission): Actor {
  const a = requireActor(req);
  if (!hasPermission(a, p)) throw forbidden('permission', `Missing permission: ${p}`);
  return a;
}

export function requireRole(req: FastifyRequest, ...roles: Role[]): Actor {
  const a = requireActor(req);
  if (!roles.includes(a.role)) throw forbidden();
  return a;
}

export function assertFactory(a: Actor, factoryId: string) {
  if (!a.factoryIds.includes(factoryId)) throw forbidden('factory_scope', 'Factory not in your scope');
}

export function setSessionCookie(reply: FastifyReply, token: string, maxAgeSec: number, secure: boolean) {
  reply.setCookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: maxAgeSec });
}
