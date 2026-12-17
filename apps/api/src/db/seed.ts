import { ADMIN_PERMISSIONS, type Role } from '@bessma/shared';
import { env } from '../env';
import { hashSecret } from '../lib/secrets';
import { db } from './index';
import { seedOperations } from './seed-ops';

/** Development seed. Keep in sync with /actors.md. All data fictional. */
export const SEED_SECRET = '1234';

type RoleKey = 'factoryManager' | 'cashier' | 'readOnly' | 'driver' | 'driverCredit';

export const SEED_ROLES: Record<RoleKey, { nameAr: string; nameFr: string; appliesTo: 'ADMIN' | 'DRIVER'; permissions: string[] }> = {
  factoryManager: {
    nameAr: 'مدير مصنع',
    nameFr: "Responsable d'usine",
    appliesTo: 'ADMIN',
    permissions: ADMIN_PERMISSIONS.filter((p) => p !== 'roles.manage' && p !== 'settings.manage'),
  },
  cashier: { nameAr: 'أمين الصندوق', nameFr: 'Caissier', appliesTo: 'ADMIN', permissions: ['finance.manage', 'sales.view', 'reports.view'] },
  readOnly: {
    nameAr: 'اطلاع فقط',
    nameFr: 'Lecture seule',
    appliesTo: 'ADMIN',
    permissions: ADMIN_PERMISSIONS.filter((p) => p.endsWith('.view')),
  },
  driver: { nameAr: 'سائق', nameFr: 'Chauffeur', appliesTo: 'DRIVER', permissions: ['expense_submit'] },
  driverCredit: { nameAr: 'سائق - بيع بالآجل', nameFr: 'Chauffeur - vente à crédit', appliesTo: 'DRIVER', permissions: ['credit_sale', 'expense_submit'] },
};

export const SEED_USERS: {
  phone: string;
  fullName: string;
  role: Role;
  locale: 'ar' | 'fr';
  factories: ('A' | 'B')[];
  roles: RoleKey[];
  disabled?: boolean;
}[] = [
  { phone: '22000001', fullName: 'Sidi Mohamed', role: 'ADMIN', locale: 'ar', factories: ['A', 'B'], roles: ['readOnly'] },
  { phone: '22000002', fullName: 'Mariem Ahmed', role: 'SUPER_ADMIN', locale: 'fr', factories: [], roles: [] },
  { phone: '22000003', fullName: 'Mohamed Lemine', role: 'ADMIN', locale: 'ar', factories: ['A'], roles: ['factoryManager'] },
  { phone: '22000004', fullName: 'Aicha Brahim', role: 'ADMIN', locale: 'fr', factories: ['A'], roles: ['cashier'] },
  { phone: '22000005', fullName: 'Cheikh Ould Ali', role: 'ADMIN', locale: 'ar', factories: ['B'], roles: ['factoryManager'] },
  { phone: '33000001', fullName: 'Ahmed Salem', role: 'DRIVER', locale: 'ar', factories: ['A'], roles: ['driverCredit'] },
  { phone: '33000002', fullName: 'Moussa Diallo', role: 'DRIVER', locale: 'fr', factories: ['A'], roles: ['driver'] },
  { phone: '33000003', fullName: 'Khadijetou Sy', role: 'DRIVER', locale: 'ar', factories: ['B'], roles: ['driver'] },
  { phone: '33000009', fullName: 'Yahya Ba', role: 'DRIVER', locale: 'ar', factories: ['A'], roles: ['driver'], disabled: true },
];

export async function seed() {
  if (env.isProd) throw new Error('seed is for development only');
  const existing = await db.selectFrom('company').select('id').where('code', '=', 'BESSMA').executeTakeFirst();
  if (existing) {
    console.log('already seeded (run db:reset first for a clean seed)');
    return;
  }
  const secretHash = await hashSecret(SEED_SECRET);
  await db.transaction().execute(async (trx) => {
    const company = await trx.insertInto('company').values({ code: 'BESSMA', name: 'BESSMA' }).returning('id').executeTakeFirstOrThrow();
    const fA = await trx
      .insertInto('factory')
      .values({ company_id: company.id, code: 'A', name_ar: 'المصنع أ', name_fr: 'Usine A', location_text: 'Nouakchott' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const fB = await trx
      .insertInto('factory')
      .values({ company_id: company.id, code: 'B', name_ar: 'المصنع ب', name_fr: 'Usine B', location_text: 'Nouadhibou' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const fid = { A: fA.id, B: fB.id };

    const roleId = {} as Record<RoleKey, string>;
    for (const [key, r] of Object.entries(SEED_ROLES) as [RoleKey, (typeof SEED_ROLES)[RoleKey]][]) {
      const row = await trx
        .insertInto('custom_role')
        .values({ company_id: company.id, name_ar: r.nameAr, name_fr: r.nameFr, applies_to: r.appliesTo })
        .returning('id')
        .executeTakeFirstOrThrow();
      roleId[key] = row.id;
      await trx.insertInto('custom_role_permission').values(r.permissions.map((p) => ({ role_id: row.id, permission: p }))).execute();
    }

    for (const u of SEED_USERS) {
      const row = await trx
        .insertInto('app_user')
        .values({ company_id: company.id, phone: u.phone, full_name: u.fullName, role: u.role, locale: u.locale, secret_hash: secretHash, disabled_at: u.disabled ? new Date() : null })
        .returning('id')
        .executeTakeFirstOrThrow();
      if (u.factories.length) await trx.insertInto('user_factory').values(u.factories.map((f) => ({ company_id: company.id, user_id: row.id, factory_id: fid[f] }))).execute();
      if (u.roles.length) await trx.insertInto('user_custom_role').values(u.roles.map((r) => ({ company_id: company.id, user_id: row.id, role_id: roleId[r] }))).execute();
    }
    const sa = await trx.selectFrom('app_user').select(['id', 'full_name']).where('role', '=', 'SUPER_ADMIN').executeTakeFirstOrThrow();
    await seedOperations(trx, company.id, fid, { id: sa.id, fullName: sa.full_name });
  });
  console.log(`seeded company, 2 factories, ${Object.keys(SEED_ROLES).length} roles, ${SEED_USERS.length} users (secret ${SEED_SECRET})`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seed()
    .then(() => db.destroy())
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
