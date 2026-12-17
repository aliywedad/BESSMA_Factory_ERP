import { D } from '@bessma/shared';
import type { Db } from './index';
import type { Actor } from '../lib/auth';
import { postJournal, sysAccount, type SystemAccount, driverCustodyAccount } from '../engine/ledger';
import { ensureFactoryLocations, ensureLorryLocations } from '../engine/stock';
import { nextShopNumber } from '../engine/core';

/** Chart of accounts used by the posting engine. Codes are fictional, operational (not statutory). */
export const SYSTEM_ACCOUNTS: [SystemAccount, string, 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE', string, string][] = [
  ['inventory_raw', '1300', 'ASSET', 'مخزون المواد والتغليف', 'Stock matières et emballages'],
  ['inventory_finished', '1310', 'ASSET', 'مخزون المنتجات الجاهزة', 'Stock produits finis'],
  ['ar', '1200', 'ASSET', 'ذمم المحلات', 'Créances boutiques'],
  ['driver_shortage', '1210', 'ASSET', 'عجز السائقين', 'Manquants chauffeurs'],
  ['wallet_pending', '1190', 'ASSET', 'تحويلات قيد التحقق', 'Paiements à vérifier'],
  ['fixed_assets', '1500', 'ASSET', 'الأصول الثابتة', 'Immobilisations'],
  ['accum_depreciation', '1510', 'ASSET', 'مجمع الاستهلاك', 'Amortissements cumulés'],
  ['ap', '2100', 'LIABILITY', 'ذمم الموردين', 'Dettes fournisseurs'],
  ['unapplied_credits', '2200', 'LIABILITY', 'دفعات مقدمة من المحلات', 'Avances boutiques'],
  ['opening_equity', '3000', 'EQUITY', 'رصيد افتتاحي', "Capitaux d'ouverture"],
  ['owner_capital', '3100', 'EQUITY', 'رأس مال المالك', 'Apports du propriétaire'],
  ['owner_withdrawals', '3200', 'EQUITY', 'مسحوبات المالك', 'Retraits du propriétaire'],
  ['revenue', '4000', 'REVENUE', 'المبيعات', 'Ventes'],
  ['sales_returns', '4100', 'REVENUE', 'مردودات المبيعات', 'Retours sur ventes'],
  ['cash_over_short', '4900', 'REVENUE', 'فروقات النقد', 'Écarts de caisse'],
  ['cogs', '5000', 'EXPENSE', 'تكلفة البضاعة المباعة', 'Coût des ventes'],
  ['inventory_loss', '5100', 'EXPENSE', 'خسائر المخزون', 'Pertes de stock'],
  ['abnormal_loss', '5110', 'EXPENSE', 'خسائر إنتاج غير عادية', 'Pertes de production anormales'],
  ['count_variance', '5120', 'EXPENSE', 'فروقات الجرد', "Écarts d'inventaire"],
];

export const DEFAULT_UNITS: [string, string, string][] = [
  ['pcs', 'قطعة', 'pièce'],
  ['L', 'لتر', 'L'],
  ['kg', 'كغ', 'kg'],
  ['bag', 'كيس', 'sac'],
  ['case', 'كرتونة', 'carton'],
];

export const EXPENSE_CATEGORIES: [string, string, string][] = [
  ['6100', 'الأجور', 'Salaires'],
  ['6200', 'الوقود', 'Carburant'],
  ['6300', 'الكهرباء', 'Électricité'],
  ['6400', 'الإيجار', 'Loyer'],
  ['6500', 'الإصلاحات', 'Réparations'],
  ['6600', 'النقل', 'Transport'],
  ['6900', 'مصاريف أخرى', 'Autres charges'],
];

export async function seedOperations(trx: Db, companyId: string, fid: { A: string; B: string }, superAdmin: { id: string; fullName: string }) {
  // units
  const units: Record<string, string> = {};
  for (const [code, ar, fr] of DEFAULT_UNITS) {
    units[code] = (await trx.insertInto('unit').values({ company_id: companyId, code, name_ar: ar, name_fr: fr }).returning('id').executeTakeFirstOrThrow()).id;
  }

  // products
  const products: { key: string; type: string; sku: string; ar: string; fr: string; unit: string; price?: string; expiry?: boolean; shelf?: number; threshold?: string; alt?: [string, string][] }[] = [
    { key: 'milk', type: 'RAW', sku: 'RM-MILK', ar: 'حليب', fr: 'Lait', unit: 'L', expiry: true, threshold: '500' },
    { key: 'sugar', type: 'RAW', sku: 'RM-SUGAR', ar: 'سكر', fr: 'Sucre', unit: 'kg', threshold: '100' },
    { key: 'powder', type: 'RAW', sku: 'RM-POWDER', ar: 'حليب مجفف', fr: 'Lait en poudre', unit: 'kg', alt: [['bag', '25']] },
    { key: 'carton1l', type: 'PACKAGING', sku: 'PK-CTN-1L', ar: 'علبة 1 لتر', fr: 'Brique 1L', unit: 'pcs', threshold: '1000', alt: [['case', '24']] },
    { key: 'carton500', type: 'PACKAGING', sku: 'PK-CTN-500', ar: 'علبة 500 مل', fr: 'Brique 500ml', unit: 'pcs', alt: [['case', '24']] },
    { key: 'cap', type: 'PACKAGING', sku: 'PK-CAP', ar: 'غطاء', fr: 'Bouchon', unit: 'pcs' },
    { key: 'milk1l', type: 'FINISHED', sku: 'FG-MILK-1L', ar: 'حليب 1 لتر', fr: 'Lait 1L', unit: 'pcs', price: '50', expiry: true, shelf: 10, alt: [['case', '12']] },
    { key: 'water500', type: 'FINISHED', sku: 'FG-WATER-500', ar: 'ماء 500 مل', fr: 'Eau 500ml', unit: 'pcs', price: '15', expiry: true, shelf: 180, alt: [['case', '24']] },
  ];
  for (const p of products) {
    const row = await trx
      .insertInto('product')
      .values({
        company_id: companyId,
        type: p.type,
        sku: p.sku,
        name_ar: p.ar,
        name_fr: p.fr,
        base_unit_id: units[p.unit]!,
        tracks_expiry: !!p.expiry,
        shelf_life_days: p.shelf ?? null,
        default_price: p.price ?? null,
        low_stock_threshold: p.threshold ?? null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    for (const [u, n] of p.alt ?? []) await trx.insertInto('product_unit').values({ product_id: row.id, unit_id: units[u]!, numerator: n, denominator: '1' }).execute();
  }

  await trx.insertInto('supplier').values([
    { company_id: companyId, name: 'Laiterie du Fleuve', phone: '45000001' },
    { company_id: companyId, name: 'Emballages Atlantique', phone: '45000002' },
  ]).execute();

  // warehouses
  await ensureFactoryLocations(trx, companyId, fid.A);
  await ensureFactoryLocations(trx, companyId, fid.B);

  // chart of accounts
  for (const [key, code, cls, ar, fr] of SYSTEM_ACCOUNTS) {
    await trx.insertInto('account').values({ company_id: companyId, code, name_ar: ar, name_fr: fr, class: cls, system_key: key }).execute();
  }
  const money: [string, string, string, string, string | null][] = [
    ['1101', 'CASHBOX', 'صندوق المصنع أ', 'Caisse usine A', fid.A],
    ['1102', 'CASHBOX', 'صندوق المصنع ب', 'Caisse usine B', fid.B],
    ['1111', 'WALLET', 'بنكيلي', 'Bankily', null],
    ['1112', 'WALLET', 'مصرفي', 'Masrivi', null],
    ['1113', 'WALLET', 'سداد', 'Sedad', null],
    ['1121', 'BANK', 'البنك', 'Banque', null],
  ];
  const moneyIds: Record<string, string> = {};
  for (const [code, kind, ar, fr, factoryId] of money) {
    moneyIds[code] = (await trx.insertInto('account').values({ company_id: companyId, code, name_ar: ar, name_fr: fr, class: 'ASSET', kind, factory_id: factoryId }).returning('id').executeTakeFirstOrThrow()).id;
  }
  for (const [code, ar, fr] of EXPENSE_CATEGORIES) {
    const acc = await trx.insertInto('account').values({ company_id: companyId, code, name_ar: ar, name_fr: fr, class: 'EXPENSE' }).returning('id').executeTakeFirstOrThrow();
    await trx.insertInto('expense_category').values({ company_id: companyId, name_ar: ar, name_fr: fr, account_id: acc.id }).execute();
  }

  // lorries + assignments
  const drivers = await trx.selectFrom('app_user').select(['id', 'phone', 'full_name']).where('company_id', '=', companyId).where('role', '=', 'DRIVER').execute();
  const byPhone = Object.fromEntries(drivers.map((d) => [d.phone, d]));
  const lorries: [string, string, 'A' | 'B', string][] = [
    ['A1', '1234 AA 01', 'A', '33000001'],
    ['A2', '5678 AA 02', 'A', '33000002'],
    ['B1', '9012 BB 01', 'B', '33000003'],
  ];
  for (const [code, plate, f, phone] of lorries) {
    const l = await trx.insertInto('lorry').values({ company_id: companyId, factory_id: fid[f], code, plate }).returning(['id', 'factory_id', 'code']).executeTakeFirstOrThrow();
    await ensureLorryLocations(trx, companyId, l);
    await trx.insertInto('driver_assignment').values({ company_id: companyId, lorry_id: l.id, driver_id: byPhone[phone]!.id, created_by: superAdmin.id }).execute();
  }
  for (const d of drivers) await driverCustodyAccount(trx, companyId, d);

  // shops (quick-created style: some without a name)
  const shops: [string | null, string | null, string | null, string][] = [
    ['Boutique Nour', 'Mohamed Vall', '36000001', '33000001'],
    ['محل الأمل', 'سيدي أحمد', '36000002', '33000001'],
    [null, null, null, '33000001'],
    ['Épicerie du Port', null, '36000004', '33000002'],
    ['دكان البركة', 'فاطمة', '36000005', '33000003'],
  ];
  for (const [name, owner, phone, driverPhone] of shops) {
    const number = await nextShopNumber(trx, companyId);
    const sh = await trx
      .insertInto('shop')
      .values({ company_id: companyId, number, name, owner_name: owner, phone, location_text: name ? 'Ksar' : null, created_by: byPhone[driverPhone]!.id })
      .returning('id')
      .executeTakeFirstOrThrow();
    await trx.insertInto('shop_assignment').values({ shop_id: sh.id, driver_id: byPhone[driverPhone]!.id }).execute();
  }

  // opening balance: Cash A 100,000 MRU against opening equity (golden fixture start)
  const actor = { id: superAdmin.id, companyId, fullName: superAdmin.fullName } as Actor;
  await postJournal(
    { trx, actor, companyId, factoryId: fid.A, businessDate: '2026-01-01' },
    { sourceType: 'OPENING', sourceId: companyId, purpose: 'opening_cash', memo: 'Opening balance' },
    [
      { accountId: moneyIds['1101']!, debit: new D('100000') },
      { accountId: await sysAccount(trx, companyId, 'opening_equity'), credit: new D('100000') },
    ],
  );
}
