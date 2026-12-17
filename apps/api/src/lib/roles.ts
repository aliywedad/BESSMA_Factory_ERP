import { grants, type Role } from '@bessma/shared';
import type { Db } from '../db';
import { badRequest, forbidden } from './errors';
import { type Actor, hasPermission } from './auth';

/** Permissions a user currently holds through active roles. */
export async function userPermissions(trx: Db, userId: string): Promise<Set<string>> {
  const rows = await trx
    .selectFrom('user_custom_role as ur')
    .innerJoin('custom_role as r', 'r.id', 'ur.role_id')
    .innerJoin('custom_role_permission as p', 'p.role_id', 'r.id')
    .select('p.permission')
    .where('ur.user_id', '=', userId)
    .where('r.archived_at', 'is', null)
    .execute();
  return new Set(rows.map((r) => r.permission));
}

/** Non-super-admins may only hand out (or edit) what they hold themselves. */
export function assertSubset(actor: Actor, perms: Iterable<string>) {
  if (actor.role === 'SUPER_ADMIN') return;
  for (const p of perms) {
    if (!grants(actor.permissions, p)) throw forbidden('escalation', `You do not hold permission ${p}`);
  }
}

/** Checks a set of role ids can be given to an account of `targetRole` by `actor`. */
export async function assertAssignableRoles(trx: Db, actor: Actor, targetRole: Role, roleIds: string[]) {
  if (roleIds.length === 0) return;
  if (targetRole === 'SUPER_ADMIN') throw badRequest('role_kind', 'Super admin has every permission', { roleIds: 'super_admin' });
  const roles = await trx
    .selectFrom('custom_role')
    .select(['id', 'applies_to'])
    .where('company_id', '=', actor.companyId)
    .where('archived_at', 'is', null)
    .where('id', 'in', roleIds)
    .execute();
  if (roles.length !== new Set(roleIds).size) throw badRequest('role', 'Unknown role', { roleIds: 'invalid' });
  if (roles.some((r) => r.applies_to !== targetRole)) throw badRequest('role_kind', 'Role does not apply to this account', { roleIds: 'kind' });
  const perms = await trx.selectFrom('custom_role_permission').select('permission').where('role_id', 'in', roleIds).execute();
  assertSubset(actor, perms.map((p) => p.permission));
}

/** May `actor` manage `target` at all? */
export async function assertCanManageUser(trx: Db, actor: Actor, target: { id: string; role: Role }, targetFactoryIds: string[]) {
  if (actor.role === 'SUPER_ADMIN') return;
  if (!hasPermission(actor, 'users.manage')) throw forbidden('permission', 'Missing permission: users.manage');
  if (target.role === 'SUPER_ADMIN') throw forbidden('role_scope', 'Cannot manage this account');
  if (targetFactoryIds.length === 0 || targetFactoryIds.some((f) => !actor.factoryIds.includes(f))) {
    throw forbidden('factory_scope', 'Factory not in your scope');
  }
  if (target.id) assertSubset(actor, await userPermissions(trx, target.id));
}
