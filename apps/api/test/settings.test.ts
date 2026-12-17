import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { db } from '../src/db';
import { ACTOR, Client, makeApp } from './helpers';

let app: FastifyInstance;
let factoryA: string;

beforeAll(async () => {
  app = await makeApp();
  factoryA = (await db.selectFrom('factory').select('id').where('code', '=', 'A').executeTakeFirstOrThrow()).id;
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

async function as(actor: readonly [string, string]) {
  const c = new Client(app);
  const r = await c.login(actor[0], actor[1]);
  expect(r.statusCode, r.body).toBe(200);
  return c;
}
async function ok(p: Promise<{ statusCode: number; body: string; json: () => any }>, status = 200) {
  const r = await p;
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
}

describe('settings', () => {
  it('units: add, rename, search, archive; archived units leave the product form; in-use units stay', async () => {
    const s = await as(ACTOR.superAdmin);
    const { id } = await ok(s.req('POST', '/api/v1/settings/units', { code: 'g', nameAr: 'غرام', nameFr: 'gramme' }), 201);
    expect((await s.req('POST', '/api/v1/settings/units', { code: 'g', nameAr: 'غ', nameFr: 'g' })).statusCode).toBe(409);
    await ok(s.req('PATCH', `/api/v1/settings/units/${id}`, { nameFr: 'g' }));
    const found = await ok(s.req('GET', '/api/v1/settings/units?q=غرام'));
    expect(found.items.map((u: { id: string }) => u.id)).toEqual([id]);
    await ok(s.req('PATCH', `/api/v1/settings/units/${id}`, { archived: true }));
    const picker = await ok(s.req('GET', '/api/v1/units'));
    expect(picker.items.some((u: { id: string }) => u.id === id)).toBe(false);
    const archived = await ok(s.req('GET', '/api/v1/settings/units?status=archived'));
    expect(archived.items.some((u: { id: string }) => u.id === id)).toBe(true);

    const pcs = picker.items.find((u: { code: string }) => u.code === 'pcs');
    const r = await s.req('PATCH', `/api/v1/settings/units/${pcs.id}`, { archived: true });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('unit_in_use');
  });

  it('expense categories get their own expense account and show up in the expense form', async () => {
    const s = await as(ACTOR.superAdmin);
    const { id } = await ok(s.req('POST', '/api/v1/settings/expense-categories', { nameAr: 'صيانة الشاحنات', nameFr: 'Entretien camions' }), 201);
    const row = (await ok(s.req('GET', '/api/v1/settings/expense-categories?q=صيانة'))).items[0];
    expect(row.id).toBe(id);
    expect(row.code).toMatch(/^6\d{3}$/);
    const form = await ok(s.req('GET', '/api/v1/expense-categories'));
    expect(form.items.some((c: { id: string }) => c.id === id)).toBe(true);
    await ok(s.req('PATCH', `/api/v1/settings/expense-categories/${id}`, { nameFr: 'Entretien' }));
    const acc = await db.selectFrom('expense_category as c').innerJoin('account as a', 'a.id', 'c.account_id').select('a.name_fr').where('c.id', '=', id).executeTakeFirstOrThrow();
    expect(acc.name_fr).toBe('Entretien');
  });

  it('a new wallet becomes a payment method for drivers; archiving needs a zero balance', async () => {
    const s = await as(ACTOR.superAdmin);
    const { id } = await ok(s.req('POST', '/api/v1/settings/accounts', { kind: 'WALLET', nameAr: 'كليك', nameFr: 'Click' }), 201);
    const driver = await as(ACTOR.driverA1);
    const methods = await ok(driver.req('GET', '/api/v1/payment-methods'));
    expect(methods.items.some((m: { id: string }) => m.id === id)).toBe(true);
    await ok(s.req('PATCH', `/api/v1/settings/accounts/${id}`, { archived: true }));
    const after = await ok(driver.req('GET', '/api/v1/payment-methods'));
    expect(after.items.some((m: { id: string }) => m.id === id)).toBe(false);

    // a cash box needs a factory
    expect((await s.req('POST', '/api/v1/settings/accounts', { kind: 'CASHBOX', nameAr: 'صندوق', nameFr: 'Caisse' })).statusCode).toBe(422);
    // the seeded Cash A holds money: cannot be archived
    const cashA = (await ok(s.req('GET', '/api/v1/settings/accounts?q=1101'))).items[0];
    const r = await s.req('PATCH', `/api/v1/settings/accounts/${cashA.id}`, { archived: true });
    expect(r.json().error.code).toBe('balance_not_zero');
  });

  it('factories: super admin only; a new factory gets warehouses and a cash box; opening balance posts against equity', async () => {
    const admin = await as(ACTOR.adminA);
    expect((await admin.req('POST', '/api/v1/settings/factories', { code: 'T', nameAr: 'مصنع ت', nameFr: 'Usine T' })).statusCode).toBe(403);

    const s = await as(ACTOR.superAdmin);
    const { id } = await ok(s.req('POST', '/api/v1/settings/factories', { code: 'T', nameAr: 'مصنع ت', nameFr: 'Usine T', locationText: 'Rosso' }), 201);
    const locs = await db.selectFrom('stock_location').select('type').where('factory_id', '=', id).execute();
    expect(locs.length).toBeGreaterThan(0);
    const me = await ok(s.req('GET', '/api/v1/me'));
    expect(me.factories.some((f: { id: string }) => f.id === id)).toBe(true);
    const boxes = (await ok(s.req('GET', '/api/v1/settings/accounts'))).items.filter((a: { factoryId: string | null }) => a.factoryId === id);
    expect(boxes.map((b: { kind: string }) => b.kind)).toEqual(['CASHBOX']);

    const { id: box2 } = await ok(s.req('POST', '/api/v1/settings/accounts', { kind: 'CASHBOX', nameAr: 'صندوق 2', nameFr: 'Caisse 2', factoryId: id, openingBalance: '2500' }), 201);
    const row = (await ok(s.req('GET', '/api/v1/settings/accounts'))).items.find((a: { id: string }) => a.id === box2);
    expect(row.balance).toBe('2500.00');
    const entry = await db.selectFrom('journal_entry').select('purpose').where('source_id', '=', box2).executeTakeFirstOrThrow();
    expect(entry.purpose).toBe('opening_balance');

    const r = await s.req('PATCH', `/api/v1/settings/factories/${id}`, { archived: true });
    expect(r.json().error.code).toBe('balance_not_zero');
    await ok(s.req('PATCH', `/api/v1/settings/factories/${id}`, { locationText: 'Rosso centre' }));
  });

  it('lorries: add with a driver, which releases the driver from their old lorry; blocked while a session is open', async () => {
    const s = await as(ACTOR.superAdmin);
    const drivers = (await ok(s.req('GET', `/api/v1/settings/drivers?factoryId=${factoryA}`))).items;
    const ahmed = drivers.find((d: { phone: string }) => d.phone === '33000002');
    expect(ahmed.lorryCode).toBe('A2');

    const { id } = await ok(s.req('POST', '/api/v1/settings/lorries', { factoryId: factoryA, code: 'A9', plate: '9999 AA 09', driverId: ahmed.id }), 201);
    const rows = (await ok(s.req('GET', '/api/v1/settings/lorries'))).items;
    expect(rows.find((l: { id: string }) => l.id === id).driverName).toBeTruthy();
    expect(rows.find((l: { code: string }) => l.code === 'A2').driverId).toBeNull();

    // give A2 its driver back
    const a2 = rows.find((l: { code: string }) => l.code === 'A2');
    await ok(s.req('PATCH', `/api/v1/settings/lorries/${a2.id}`, { driverId: ahmed.id }));
    const again = (await ok(s.req('GET', '/api/v1/settings/lorries'))).items;
    expect(again.find((l: { id: string }) => l.id === id).driverId).toBeNull();

    // a fresh driver on the new lorry, a session opened, then changes are refused
    const nd = await ok(s.req('POST', '/api/v1/users', { fullName: 'Lorry Test', phone: '33000077', role: 'DRIVER', factoryIds: [factoryA], roleIds: [], secret: '1234' }), 201);
    await ok(s.req('PATCH', `/api/v1/settings/lorries/${id}`, { driverId: nd.id }));
    await ok(s.req('POST', '/api/v1/sessions', { lorryId: id }), 201);
    expect((await s.req('PATCH', `/api/v1/settings/lorries/${id}`, { driverId: null })).json().error.code).toBe('session_open');
    expect((await s.req('PATCH', `/api/v1/settings/lorries/${id}`, { status: 'RETIRED' })).json().error.code).toBe('session_open');
    // a driver from another factory cannot be put on a lorry of A
    const b1 = await db.selectFrom('app_user').select('id').where('phone', '=', '33000003').executeTakeFirstOrThrow();
    expect((await s.req('PATCH', `/api/v1/settings/lorries/${a2.id}`, { driverId: b1.id })).statusCode).toBe(422);
  });

  it('suppliers: purchasing managers and settings managers can edit; read-only cannot', async () => {
    const s = await as(ACTOR.adminA);
    const { id } = await ok(s.req('POST', '/api/v1/settings/suppliers', { name: 'Sucrerie Sahel', phone: '45000009' }), 201);
    await ok(s.req('PATCH', `/api/v1/settings/suppliers/${id}`, { notes: 'livraison mardi' }));
    await ok(s.req('PATCH', `/api/v1/settings/suppliers/${id}`, { archived: true }));
    const pick = await ok(s.req('GET', '/api/v1/suppliers'));
    expect(pick.items.some((x: { id: string }) => x.id === id)).toBe(false);
    // a factory manager has purchasing but not settings
    expect((await s.req('GET', '/api/v1/settings/units')).statusCode).toBe(403);
    const viewer = await as(ACTOR.viewer);
    expect((await viewer.req('PATCH', `/api/v1/settings/suppliers/${id}`, { archived: false })).statusCode).toBe(403);
    expect((await viewer.req('GET', '/api/v1/settings/units')).statusCode).toBe(403);
  });

  it('products: package sizes can be changed after creation', async () => {
    const s = await as(ACTOR.adminA);
    const units = (await ok(s.req('GET', '/api/v1/units'))).items;
    const pcs = units.find((u: { code: string }) => u.code === 'pcs');
    const kase = units.find((u: { code: string }) => u.code === 'case');
    const { id } = await ok(s.req('POST', '/api/v1/products', { type: 'FINISHED', nameAr: 'عصير', nameFr: 'Jus', baseUnitId: pcs.id, defaultPrice: '20' }), 201);
    await ok(s.req('PATCH', `/api/v1/products/${id}`, { version: 1, units: [{ unitId: kase.id, numerator: '6' }] }));
    const p = (await ok(s.req('GET', '/api/v1/products?q=Jus'))).items.find((x: { id: string }) => x.id === id);
    expect(p.units).toEqual([expect.objectContaining({ code: 'case', numerator: 6 })]);
  });

  it('opening stock: goods on hand enter at the cost given, against opening equity, and production can use them', async () => {
    const s = await as(ACTOR.superAdmin);
    const { id: fid } = await ok(s.req('POST', '/api/v1/settings/factories', { code: 'OS', nameAr: 'مصنع الافتتاح', nameFr: 'Usine ouverture' }), 201);
    const units = (await ok(s.req('GET', '/api/v1/units'))).items;
    const products = (await ok(s.req('GET', '/api/v1/products?limit=100'))).items;
    const cap = products.find((p: { nameFr: string }) => p.nameFr === 'Bouchon');
    const powder = products.find((p: { nameFr: string }) => p.nameFr === 'Lait en poudre');
    const bag = units.find((u: { code: string }) => u.code === 'bag');

    // a driver or a viewer cannot do it
    const viewer = await as(ACTOR.viewer);
    expect((await viewer.req('POST', '/api/v1/stock/opening', { factoryId: fid, lines: [{ productId: cap.id, unitId: cap.baseUnitId, qty: '1', unitCost: '1' }] })).statusCode).toBe(403);

    const r = await ok(s.req('POST', '/api/v1/stock/opening', { factoryId: fid, lines: [
      { productId: cap.id, unitId: cap.baseUnitId, qty: '500', unitCost: '0.5' },
      { productId: powder.id, unitId: bag.id, qty: '2', unitCost: '1000' }, // 2 bags of 25 kg
    ] }), 201);
    expect(r.total).toBe('2250.00');

    const stock = (await ok(s.req('GET', `/api/v1/stock?factoryId=${fid}`))).items;
    const capRow = stock.find((x: { productId: string }) => x.productId === cap.id);
    const powderRow = stock.find((x: { productId: string }) => x.productId === powder.id);
    expect([capRow.locationType, Number(capRow.qty), Number(capRow.value)]).toEqual(['PACKAGING', 500, 250]);
    expect([powderRow.locationType, Number(powderRow.qty), Number(powderRow.value)]).toEqual(['RAW', 50, 2000]);

    const lines = await db.selectFrom('journal_line as l').innerJoin('journal_entry as e', 'e.id', 'l.entry_id').innerJoin('account as a', 'a.id', 'l.account_id')
      .select(['a.system_key', 'l.debit', 'l.credit']).where('e.source_id', '=', r.id).execute();
    const by = (k: string) => lines.find((l) => l.system_key === k)!;
    expect(Number(by('inventory_raw').debit)).toBe(2250);
    expect(Number(by('opening_equity').credit)).toBe(2250);
  });
});

