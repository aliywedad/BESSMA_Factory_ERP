import { sql } from 'kysely';
import { normSearch } from '@bessma/shared';
import type { Db } from '../db';
import { type Actor, assertFactory } from './auth';
import { badRequest } from './errors';
import { likePattern, type ResolvedRange } from './list';
import type { PostCtx } from '../engine/core';
import { resolveBusinessDate } from '../engine/core';

/** Factory ids for a read: one requested factory (checked) or every factory in scope. */
export function readFactories(a: Actor, factoryId?: string | null): string[] {
  if (factoryId && factoryId !== 'all') {
    assertFactory(a, factoryId);
    return [factoryId];
  }
  return a.factoryIds.length ? a.factoryIds : ['00000000-0000-0000-0000-000000000000'];
}

export function makeCtx(trx: Db, actor: Actor, factoryId: string, businessDate?: string | null): PostCtx {
  assertFactory(actor, factoryId);
  return { trx, actor, companyId: actor.companyId, factoryId, businessDate: resolveBusinessDate(businessDate) };
}

/** where-clause fragments shared by document lists */
export function rangeSql(column: string, r: ResolvedRange) {
  const parts = [];
  if (r.from) parts.push(sql`${sql.ref(column)} >= ${new Date(r.from)}`);
  if (r.to) parts.push(sql`${sql.ref(column)} <= ${new Date(r.to)}`);
  return parts.length ? sql<boolean>`${sql.join(parts, sql` and `)}` : sql<boolean>`true`;
}

export function searchSql(column: string, q?: string) {
  return q ? sql<boolean>`${sql.ref(column)} like ${likePattern(normSearch(q))}` : sql<boolean>`true`;
}

export function requireFactoryId(v: unknown): string {
  if (typeof v !== 'string' || !v) throw badRequest('factory_required', 'Factory is required', { factoryId: 'required' });
  return v;
}
