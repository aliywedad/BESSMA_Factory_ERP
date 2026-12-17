import type { Db } from './index';
import { SYSTEM_ACCOUNTS, EXPENSE_CATEGORIES, DEFAULT_UNITS } from './seed-ops';
import { ensureFactoryLocations, ensureLorryLocations } from '../engine/stock';
import { driverCustodyAccount } from '../engine/ledger';

/**
 * Records the app cannot work without, for every company: the system ledger accounts, factory
 * warehouses, lorry locations, driver custody accounts and (when a company has none) the default
 * units of measure and expense categories. Idempotent; runs at API start so a database filled outside the
 * seed script (production import, manual SQL) still works. Never touches balances or postings.
 */
export async function ensureDefaults(db: Db, log: (msg: string) => void = console.log) {
  const companies = await db.selectFrom('company').select('id').execute();
  for (const { id: companyId } of companies) {
    await db.transaction().execute(async (trx) => {
      const made: string[] = [];

      const haveKeys = new Set(
        (await trx.selectFrom('account').select('system_key').where('company_id', '=', companyId).where('system_key', 'is not', null).execute()).map((r) => r.system_key),
      );
      for (const [key, code, cls, ar, fr] of SYSTEM_ACCOUNTS) {
        if (haveKeys.has(key)) continue;
        // keep the usual code when free, otherwise a code that cannot collide with a user account
        const taken = await trx.selectFrom('account').select('id').where('company_id', '=', companyId).where('code', '=', code).executeTakeFirst();
        await trx.insertInto('account').values({ company_id: companyId, code: taken ? `SYS-${key}` : code, name_ar: ar, name_fr: fr, class: cls, system_key: key }).execute();
        made.push(`account ${key}`);
      }

      const hasUnit = await trx.selectFrom('unit').select('id').where('company_id', '=', companyId).executeTakeFirst();
      if (!hasUnit) {
        await trx.insertInto('unit').values(DEFAULT_UNITS.map(([code, ar, fr]) => ({ company_id: companyId, code, name_ar: ar, name_fr: fr }))).execute();
        made.push('units');
      }

      const hasCategory = await trx.selectFrom('expense_category').select('id').where('company_id', '=', companyId).executeTakeFirst();
      if (!hasCategory) {
        for (const [code, ar, fr] of EXPENSE_CATEGORIES) {
          const taken = await trx.selectFrom('account').select('id').where('company_id', '=', companyId).where('code', '=', code).executeTakeFirst();
          const acc = await trx.insertInto('account').values({ company_id: companyId, code: taken ? `EXP-${code}` : code, name_ar: ar, name_fr: fr, class: 'EXPENSE' }).returning('id').executeTakeFirstOrThrow();
          await trx.insertInto('expense_category').values({ company_id: companyId, name_ar: ar, name_fr: fr, account_id: acc.id }).execute();
        }
        made.push('expense categories');
      }

      const factories = await trx.selectFrom('factory').select('id').where('company_id', '=', companyId).execute();
      for (const f of factories) await ensureFactoryLocations(trx, companyId, f.id);

      const lorries = await trx.selectFrom('lorry').select(['id', 'factory_id', 'code']).where('company_id', '=', companyId).execute();
      for (const l of lorries) await ensureLorryLocations(trx, companyId, l);

      const drivers = await trx.selectFrom('app_user').select(['id', 'full_name', 'phone']).where('company_id', '=', companyId).where('role', '=', 'DRIVER').execute();
      for (const d of drivers) await driverCustodyAccount(trx, companyId, d);

      if (made.length) log(`company ${companyId}: created missing ${made.join(', ')}`);
    });
  }
}
