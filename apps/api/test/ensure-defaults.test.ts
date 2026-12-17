import { afterAll, describe, expect, it } from 'vitest';
import { db } from '../src/db';
import { ensureDefaults } from '../src/db/ensure-defaults';
import { SYSTEM_ACCOUNTS } from '../src/db/seed-ops';

let companyId: string | undefined;

afterAll(async () => {
  if (!companyId) return;
  await db.deleteFrom('unit').where('company_id', '=', companyId).execute();
  await db.deleteFrom('expense_category').where('company_id', '=', companyId).execute();
  await db.deleteFrom('account').where('company_id', '=', companyId).execute();
  await db.deleteFrom('stock_location').where('company_id', '=', companyId).execute();
  await db.deleteFrom('factory').where('company_id', '=', companyId).execute();
  await db.deleteFrom('company').where('id', '=', companyId).execute();
});

describe('ensureDefaults', () => {
  it('fills a company created outside the seed, and is idempotent', async () => {
    companyId = (await db.insertInto('company').values({ code: 'BARE', name: 'Bare' }).returning('id').executeTakeFirstOrThrow()).id;
    const f = await db.insertInto('factory').values({ company_id: companyId, code: 'X', name_ar: 'س', name_fr: 'X' }).returning('id').executeTakeFirstOrThrow();
    // a user account already holding a system code must not block creation
    await db.insertInto('account').values({ company_id: companyId, code: '1200', name_ar: 'حساب', name_fr: 'Compte', class: 'ASSET' }).execute();

    const count = async () => ({
      sys: (await db.selectFrom('account').select('system_key').where('company_id', '=', companyId!).where('system_key', 'is not', null).execute()).length,
      units: (await db.selectFrom('unit').select('id').where('company_id', '=', companyId!).execute()).length,
      cats: (await db.selectFrom('expense_category').select('id').where('company_id', '=', companyId!).execute()).length,
      locs: (await db.selectFrom('stock_location').select('id').where('factory_id', '=', f.id).execute()).length,
    });

    await ensureDefaults(db, () => {});
    const first = await count();
    expect(first.sys).toBe(SYSTEM_ACCOUNTS.length);
    expect(first.units).toBe(5);
    expect(first.cats).toBeGreaterThan(0);
    expect(first.locs).toBeGreaterThan(0);
    const ar = await db.selectFrom('account').select('code').where('company_id', '=', companyId).where('system_key', '=', 'ar').executeTakeFirstOrThrow();
    expect(ar.code).toBe('SYS-ar');

    await ensureDefaults(db, () => {});
    expect(await count()).toEqual(first);
  });
});
