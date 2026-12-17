import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { db, type Db } from '../db';
import { AppError, conflict } from './errors';
import type { Actor } from './auth';

export interface Posted<T> {
  status: number;
  body: T;
}

function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/**
 * Runs `fn` in one transaction guarded by the Idempotency-Key header.
 * Same key + same payload → stored response. Same key + different payload → 409.
 */
export async function idempotent<T>(req: FastifyRequest, actor: Actor, fn: (trx: Db) => Promise<Posted<T>>): Promise<Posted<T>> {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || key.length < 8 || key.length > 100) {
    throw new AppError(422, 'idempotency_key', 'Idempotency-Key header required');
  }
  const route = `${req.method} ${req.routeOptions.url}`;
  const hash = createHash('sha256').update(route).update(stableStringify(req.params)).update(stableStringify(req.body)).digest('hex');

  const replay = async (): Promise<Posted<T> | null> => {
    const row = await db
      .selectFrom('idempotency_key')
      .select(['request_hash', 'status_code', 'response'])
      .where('company_id', '=', actor.companyId)
      .where('key', '=', key)
      .executeTakeFirst();
    if (!row) return null;
    if (row.request_hash !== hash) throw conflict('idempotency_mismatch', 'Key reused with a different request');
    return { status: row.status_code, body: row.response as T };
  };

  const prior = await replay();
  if (prior) return prior;

  try {
    return await db.transaction().execute(async (trx) => {
      const res = await fn(trx);
      await trx
        .insertInto('idempotency_key')
        .values({ company_id: actor.companyId, key, user_id: actor.id, route, request_hash: hash, status_code: res.status, response: JSON.stringify(res.body) })
        .execute();
      return res;
    });
  } catch (e) {
    // A concurrent identical request committed first: return its result.
    if ((e as { code?: string }).code === '23505' && (e as { constraint?: string }).constraint === 'idempotency_key_pkey') {
      const again = await replay();
      if (again) return again;
    }
    throw e;
  }
}
