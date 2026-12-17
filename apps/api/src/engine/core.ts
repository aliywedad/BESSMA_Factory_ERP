import { sql } from 'kysely';
import { businessDate as todayBusinessDate, D, MONEY_DP, type Dec } from '@bessma/shared';
import type { Db } from '../db';
import type { Actor } from '../lib/auth';
import { AppError, badRequest } from '../lib/errors';

/** Everything a posting needs: one transaction, who, which company/factory, which business day. */
export interface PostCtx {
  trx: Db;
  actor: Actor;
  companyId: string;
  factoryId: string;
  businessDate: string;
}

export function resolveBusinessDate(input?: string | null): string {
  const today = todayBusinessDate();
  if (!input) return today;
  if (input > today) throw badRequest('future_date', 'Business date is in the future', { businessDate: 'future' });
  return input;
}

export const dec = (v: string | number | Dec) => new D(v);
export const m2 = (v: Dec) => v.toDecimalPlaces(MONEY_DP);
export const s = (v: Dec, dp = 6) => v.toFixed(dp);

/** PUR-2026-000001 style numbers, unique per company and prefix. */
export async function nextNumber(trx: Db, companyId: string, prefix: string, year = new Date().getFullYear()): Promise<string> {
  const key = `${prefix}-${year}`;
  const r = await sql<{ n: number }>`select next_number(${companyId}::uuid, ${key}) as n`.execute(trx);
  return `${key}-${String(r.rows[0]!.n).padStart(6, '0')}`;
}

export async function nextShopNumber(trx: Db, companyId: string): Promise<number> {
  const r = await sql<{ n: number }>`select next_number(${companyId}::uuid, 'SHOP') as n`.execute(trx);
  return r.rows[0]!.n;
}

export class InsufficientError extends AppError {
  constructor(what: 'stock' | 'funds' | 'consignment', detail: Record<string, unknown>) {
    super(422, `insufficient_${what}`, `Not enough ${what}`, undefined, { detail });
  }
}
