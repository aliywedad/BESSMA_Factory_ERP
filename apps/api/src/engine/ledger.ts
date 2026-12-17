import { sql } from 'kysely';
import { D, type Dec } from '@bessma/shared';
import type { Db } from '../db';
import { AppError } from '../lib/errors';
import { InsufficientError, m2, type PostCtx } from './core';

export type SystemAccount =
  | 'inventory_raw'
  | 'inventory_finished'
  | 'ar'
  | 'driver_shortage'
  | 'unapplied_credits'
  | 'ap'
  | 'wallet_pending'
  | 'fixed_assets'
  | 'accum_depreciation'
  | 'opening_equity'
  | 'owner_capital'
  | 'owner_withdrawals'
  | 'revenue'
  | 'sales_returns'
  | 'cogs'
  | 'inventory_loss'
  | 'abnormal_loss'
  | 'count_variance'
  | 'cash_over_short';

export async function sysAccount(trx: Db, companyId: string, key: SystemAccount): Promise<string> {
  const r = await trx.selectFrom('account').select('id').where('company_id', '=', companyId).where('system_key', '=', key).executeTakeFirst();
  if (!r) throw new AppError(500, 'missing_account', `System account ${key} missing`);
  return r.id;
}

export const inventoryAccountKey = (productType: string): SystemAccount => (productType === 'FINISHED' ? 'inventory_finished' : 'inventory_raw');

export interface JLine {
  accountId: string;
  debit?: Dec;
  credit?: Dec;
  partyType?: 'SHOP' | 'SUPPLIER' | 'DRIVER';
  partyId?: string;
  factoryId?: string | null;
}

/** Inserts one balanced journal entry. Zero lines are dropped; imbalance is refused here and again by the DB at commit. */
export async function postJournal(
  ctx: PostCtx,
  e: { sourceType: string; sourceId: string; purpose: string; memo?: string; factoryId?: string | null },
  lines: JLine[],
) {
  const clean = lines
    .map((l) => ({ ...l, debit: m2(l.debit ?? new D(0)), credit: m2(l.credit ?? new D(0)) }))
    .filter((l) => !l.debit.isZero() || !l.credit.isZero());
  if (clean.length === 0) return null;
  const dr = clean.reduce((a, l) => a.plus(l.debit), new D(0));
  const cr = clean.reduce((a, l) => a.plus(l.credit), new D(0));
  if (!dr.equals(cr)) throw new AppError(500, 'unbalanced', `Unbalanced entry ${e.purpose}: ${dr} / ${cr}`);
  const factoryId = e.factoryId === undefined ? ctx.factoryId : e.factoryId;
  const entry = await ctx.trx
    .insertInto('journal_entry')
    .values({
      company_id: ctx.companyId,
      factory_id: factoryId,
      source_type: e.sourceType,
      source_id: e.sourceId,
      purpose: e.purpose,
      business_date: ctx.businessDate,
      memo: e.memo ?? null,
      posted_by: ctx.actor.id,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await ctx.trx
    .insertInto('journal_line')
    .values(
      clean.map((l) => ({
        entry_id: entry.id,
        company_id: ctx.companyId,
        account_id: l.accountId,
        factory_id: l.factoryId === undefined ? factoryId : l.factoryId,
        business_date: ctx.businessDate,
        debit: l.debit.toFixed(2),
        credit: l.credit.toFixed(2),
        party_type: l.partyType ?? null,
        party_id: l.partyId ?? null,
      })),
    )
    .execute();
  return entry.id;
}

/** Debit-positive balance of an account (assets/expenses positive), optionally up to a date. */
export async function accountBalance(trx: Db, accountId: string, asOf?: string): Promise<Dec> {
  let q = trx
    .selectFrom('journal_line')
    .select(sql<string>`coalesce(sum(debit) - sum(credit), 0)`.as('b'))
    .where('account_id', '=', accountId);
  if (asOf) q = q.where('business_date', '<=', asOf);
  const r = await q.executeTakeFirstOrThrow();
  return new D(r.b);
}

/** Locks the money account row, then refuses to pay out more than it holds. */
export async function assertFunds(trx: Db, accountId: string, amount: Dec) {
  await trx.selectFrom('account').select('id').where('id', '=', accountId).forUpdate().executeTakeFirst();
  const bal = await accountBalance(trx, accountId);
  if (bal.lessThan(amount)) throw new InsufficientError('funds', { accountId, balance: bal.toFixed(2), amount: amount.toFixed(2) });
}

/** A money account the actor may move money in/out of, in this company. */
export async function moneyAccount(trx: Db, companyId: string, accountId: string, kinds?: string[]) {
  let q = trx.selectFrom('account').selectAll().where('id', '=', accountId).where('company_id', '=', companyId).where('kind', 'is not', null).where('active', '=', true);
  if (kinds) q = q.where('kind', 'in', kinds);
  const a = await q.executeTakeFirst();
  if (!a) throw new AppError(422, 'account', 'Unknown or inactive money account', { accountId: 'invalid' });
  return a;
}

/** Each driver has one custody account, created on first use. */
export async function driverCustodyAccount(trx: Db, companyId: string, driver: { id: string; full_name: string; phone: string }) {
  const existing = await trx.selectFrom('account').select('id').where('driver_id', '=', driver.id).executeTakeFirst();
  if (existing) return existing.id;
  const r = await trx
    .insertInto('account')
    .values({
      company_id: companyId,
      code: `CUST-${driver.phone}`,
      name_ar: `عهدة ${driver.full_name}`,
      name_fr: `Caisse ${driver.full_name}`,
      class: 'ASSET',
      kind: 'DRIVER_CUSTODY',
      driver_id: driver.id,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return r.id;
}
