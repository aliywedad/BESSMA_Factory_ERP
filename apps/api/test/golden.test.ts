/**
 * Golden end-to-end fixture (04-delivery-and-tests.md), through the HTTP API on real PostgreSQL.
 * Start: zero stock/receivables/payables, Cash A 100,000 opening equity (seed).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { addDays, businessDate } from '@bessma/shared';
import { sql } from 'kysely';
import { db } from '../src/db';
import { ACTOR, Client, makeApp } from './helpers';

let app: FastifyInstance;
let admin: Client; // Mohamed Lemine, factory manager of A
let driver: Client; // Ahmed Salem, lorry A1, may sell on credit
let factoryA: string;
let ids: Record<string, string> = {};

async function as(actor: readonly [string, string]) {
  const c = new Client(app);
  const r = await c.login(actor[0], actor[1]);
  expect(r.statusCode, r.body).toBe(200);
  return c;
}
async function ok(p: Promise<{ statusCode: number; body: string; json: () => any }>, status = 201) {
  const r = await p;
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
}
const dash = async () => ok(admin.req('GET', `/api/v1/dashboard?factoryId=${factoryA}&all=1`), 200);
const money = async () => {
  const r = await ok(admin.req('GET', '/api/v1/accounts'), 200);
  const by = (code: string) => r.items.find((x: { code: string }) => x.code === code)?.balance;
  return { cashA: by('1101'), bankily: by('1111'), custody: by('CUST-33000001'), summary: r.summary };
};
const inv = (d: any, cat: string) => d.inventory.find((x: { category: string }) => x.category === cat);

beforeAll(async () => {
  app = await makeApp();
  admin = await as(ACTOR.adminA);
  driver = await as(ACTOR.driverA1);
  factoryA = (await db.selectFrom('factory').select('id').where('code', '=', 'A').executeTakeFirstOrThrow()).id;
  const p = await db.selectFrom('product').select(['id', 'sku']).execute();
  for (const x of p) ids[x.sku!] = x.id;
  const u = await db.selectFrom('unit').select(['id', 'code']).execute();
  for (const x of u) ids[`unit:${x.code}`] = x.id;
  const acc = await db.selectFrom('account').select(['id', 'code']).where('kind', 'is not', null).execute();
  for (const x of acc) ids[`acc:${x.code}`] = x.id;
  ids.lorryA1 = (await db.selectFrom('lorry').select('id').where('code', '=', 'A1').executeTakeFirstOrThrow()).id;
  ids.shopNour = (await db.selectFrom('shop').select('id').where('name', '=', 'Boutique Nour').executeTakeFirstOrThrow()).id;
  ids.fuel = (await db.selectFrom('expense_category').select('id').where('name_fr', '=', 'Carburant').executeTakeFirstOrThrow()).id;
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

describe('golden fixture — branch A: 80 sold, 15 returned, 5 left', () => {
  it('starts from Cash A 100,000 and nothing else', async () => {
    const m = await money();
    expect(m.cashA).toBe('100000.00');
    const d = await dash();
    expect(d.inventoryTotal).toBe('0.00');
    expect(d.balances.receivables).toBe('0.00');
  });

  it('buys and pays 1,000 L milk @25 and 1,000 cartons @3: cash 72,000, raw stock 28,000', async () => {
    const r = await ok(admin.req('POST', '/api/v1/purchases', {
      factoryId: factoryA,
      lines: [
        { productId: ids['RM-MILK'], qty: '1000', unitId: ids['unit:L'], unitPrice: '25' },
        { productId: ids['PK-CTN-1L'], qty: '1000', unitId: ids['unit:pcs'], unitPrice: '3' },
      ],
      payment: { accountId: ids['acc:1101'], amount: '28000' },
    }));
    expect(r.total).toBe('28000.00');
    expect((await money()).cashA).toBe('72000.00');
    expect(inv(await dash(), 'RAW').value).toBe('28000.00');
  });

  it('A05: production with unavailable input is rejected whole, nothing moves', async () => {
    const before = await db.selectFrom('stock_movement').select(db.fn.countAll().as('n')).executeTakeFirstOrThrow();
    const r = await admin.req('POST', '/api/v1/production-batches', {
      factoryId: factoryA, outputProductId: ids['FG-MILK-1L'], goodQty: '10',
      inputs: [{ productId: ids['RM-MILK'], qty: '10' }, { productId: ids['RM-SUGAR'], qty: '5' }],
    });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.code).toBe('insufficient_stock');
    const after = await db.selectFrom('stock_movement').select(db.fn.countAll().as('n')).executeTakeFirstOrThrow();
    expect(after.n).toBe(before.n);
  });

  it('A04: produces 980 good of 1,000 planned: yield 98%, unit cost 28.57142857, output 28,000', async () => {
    const r = await ok(admin.req('POST', '/api/v1/production-batches', {
      factoryId: factoryA, outputProductId: ids['FG-MILK-1L'], plannedQty: '1000', goodQty: '980', rejectedQty: '20',
      inputs: [{ productId: ids['RM-MILK'], qty: '1000' }, { productId: ids['PK-CTN-1L'], qty: '1000' }],
    }));
    expect(r.unitCost).toBe('28.57142857');
    expect(r.outputValue).toBe('28000.00');
    expect(r.expiresOn).toBe(addDays(businessDate(), 10));
    const list = await ok(admin.req('GET', '/api/v1/production-batches'), 200);
    expect(list.items[0].yieldPct).toBe('98.0');
    const d = await dash();
    expect(inv(d, 'RAW').value).toBe('0.00');
    expect(inv(d, 'FINISHED')).toEqual({ category: 'FINISHED', qty: '980.00', value: '28000.00' });
  });

  it('opens lorry A1 and loads 100 cartons', async () => {
    ids.session = (await ok(admin.req('POST', '/api/v1/sessions', { lorryId: ids.lorryA1 }))).id;
    await ok(admin.req('POST', `/api/v1/sessions/${ids.session}/load`, { lines: [{ productId: ids['FG-MILK-1L'], qty: '100' }] }));
    const home = await ok(driver.req('GET', '/api/v1/driver/home'), 200);
    expect(home.unitsOnLorry).toBe('100');
    expect(home.session.number).toMatch(/^SES-/);
  });

  it('consigns all 100 to Shop A at 50: shop holds 100, potential 5,000, no revenue, no receivable', async () => {
    const r = await ok(driver.req('POST', '/api/v1/deliveries', { shopId: ids.shopNour, type: 'CONSIGNMENT', lines: [{ productId: ids['FG-MILK-1L'], qty: '100' }] }));
    expect(r.potentialValue).toBe('5000.00');
    expect(r.nextVisitOn).toBe(addDays(businessDate(), 7)); // A09 default
    const d = await dash();
    expect(d.period.revenue).toBe('0.00');
    expect(d.balances.receivables).toBe('0.00');
    expect(d.consignedPotential).toBe('5000.00');
    expect(inv(d, 'FINISHED').qty).toBe('880.00');
    expect(inv(d, 'LORRY').qty).toBe('0.00');
    expect(inv(d, 'SHOP_CONSIGNMENT').qty).toBe('100.00');
  });

  it('A10/A12: visit — 80 sold, 15 returned, 5 left; 3,000 cash + 1,000 Bankily', async () => {
    const r = await ok(driver.req('POST', '/api/v1/visits', {
      shopId: ids.shopNour,
      lines: [{ productId: ids['FG-MILK-1L'], sold: '80', returned: '15', damaged: '0' }],
      payments: [{ accountId: 'CASH', amount: '3000' }, { accountId: ids['acc:1111'], amount: '1000', reference: 'BK-778812' }],
    }));
    expect(r.invoice.total).toBe('4000.00');
    expect(r.receivable).toBe('0.00');
    expect(r.consignedQty).toBe('5.000000');
    expect(r.payments.map((p: { status: string }) => p.status)).toEqual(['VERIFIED', 'PENDING']);
    ids.bankilyPayment = r.payments[1].id;

    const d = await dash();
    expect(d.period.revenue).toBe('4000.00');
    expect(d.period.cogs).toBe('2285.71');
    expect(d.period.grossProfit).toBe('1714.29');
    expect(d.inventoryTotal).toBe('25714.29');
    expect(inv(d, 'FINISHED')).toEqual({ category: 'FINISHED', qty: '880.00', value: '25142.86' });
    expect(inv(d, 'SHOP_CONSIGNMENT')).toEqual({ category: 'SHOP_CONSIGNMENT', qty: '5.00', value: '142.86' });
    expect(inv(d, 'QUARANTINE')).toEqual({ category: 'QUARANTINE', qty: '15.00', value: '428.57' });
    expect(d.consignedPotential).toBe('250.00');
    // A34: the wallet payment is pending, not company money yet
    expect(d.balances.wallets).toBe('0.00');
    expect(d.balances.walletPending).toBe('1000.00');
    expect(d.period.collectionsPending).toBe('1000.00');
    const m = await money();
    expect(m.cashA).toBe('72000.00'); // driver cash is not factory cash
    expect(m.custody).toBe('3000.00');
  });

  it('A34: verifying the Bankily payment posts once', async () => {
    await ok(admin.req('POST', `/api/v1/payments/${ids.bankilyPayment}/verify`), 200);
    const again = await admin.req('POST', `/api/v1/payments/${ids.bankilyPayment}/verify`);
    expect(again.statusCode).toBe(409);
    const m = await money();
    expect(m.bankily).toBe('1000.00');
    expect(m.summary.walletPending).toBe('0.00');
  });

  it('A17: handover 3,000 to factory cash: cash 75,000, custody 0, financial total 76,000, no income', async () => {
    const before = await dash();
    await ok(admin.req('POST', '/api/v1/cash-handovers', { driverId: (await db.selectFrom('app_user').select('id').where('phone', '=', '33000001').executeTakeFirstOrThrow()).id, toAccountId: ids['acc:1101'], amount: '3000' }));
    const m = await money();
    expect(m.cashA).toBe('75000.00');
    expect(m.custody).toBe('0.00');
    const d = await dash();
    expect(d.balances.financialTotal).toBe('76000.00');
    expect(d.period.operatingProfit).toBe(before.period.operatingProfit);
  });

  it('fuel expense 200 from cash: cash 74,800, operating profit 1,514.29 (before depreciation)', async () => {
    await ok(admin.req('POST', '/api/v1/expenses', { factoryId: factoryA, categoryId: ids.fuel, amount: '200', accountId: ids['acc:1101'] }));
    const d = await dash();
    expect((await money()).cashA).toBe('74800.00');
    expect(d.period.operatingProfit).toBe('1514.29');
    expect(d.depreciationIncluded).toBe(false);
  });

  it('A18: machine 10,000 from cash: asset 10,000, cash 64,800, operating profit unchanged; books balance', async () => {
    await ok(admin.req('POST', '/api/v1/assets', { factoryId: factoryA, name: 'Remplisseuse', cost: '10000', accountId: ids['acc:1101'] }));
    const d = await dash();
    expect((await money()).cashA).toBe('64800.00');
    expect(d.period.operatingProfit).toBe('1514.29');
    expect(d.period.operatingExpenses).toBe('200.00');
    expect(d.balances.fixedAssets).toBe('10000.00');
    expect(d.balances.financialTotal).toBe('65800.00');
    // inventory + assets + financial balances = opening equity + profit
    const total = Number(d.inventoryTotal) + Number(d.balances.fixedAssets) + Number(d.balances.financialTotal);
    expect(total.toFixed(2)).toBe('101514.29');
  });

  it('inspects returns: approve 10 for resale, dispose 5: stock 895, loss 142.86, expiry kept', async () => {
    await ok(admin.req('POST', `/api/v1/sessions/${ids.session}/unload`, { returns: true }));
    const q = (await ok(admin.req('GET', `/api/v1/stock?factoryId=${factoryA}&type=QUARANTINE`), 200)).items;
    expect(q).toHaveLength(1);
    const lot = q[0];
    expect(lot.locationType).toBe('QUARANTINE');
    await ok(admin.req('POST', '/api/v1/quarantine/release', { factoryId: factoryA, lines: [{ productId: lot.productId, lotId: lot.lotId, qty: '10' }] }));
    const noReason = await admin.req('POST', '/api/v1/quarantine/dispose', { factoryId: factoryA, lines: [{ productId: lot.productId, lotId: lot.lotId, qty: '5' }] });
    expect(noReason.statusCode).toBe(422);
    await ok(admin.req('POST', '/api/v1/quarantine/dispose', { factoryId: factoryA, reason: 'Emballage abîmé', lines: [{ productId: lot.productId, lotId: lot.lotId, qty: '5' }] }));
    const d = await dash();
    expect(d.period.inventoryLosses).toBe('142.86');
    expect(d.period.operatingProfit).toBe('1371.43');
    expect(d.period.revenue).toBe('4000.00'); // no revenue from returns or handover
    expect(d.inventoryTotal).toBe('25571.43');
    const units = d.inventory.reduce((t: number, x: { qty: string }) => t + Number(x.qty), 0);
    expect(units).toBe(895);
    // A14: released goods keep their original lot and expiry
    const fin = (await ok(admin.req('GET', `/api/v1/stock?factoryId=${factoryA}&type=FINISHED`), 200)).items;
    expect(fin.find((x: { lotId: string }) => x.lotId === lot.lotId).expiresOn).toBe(lot.expiresOn);
  });
});

describe('golden fixture — branch B: 85 sold, 15 returned, 0 left', () => {
  it('A08: driver quick-creates a shop with no details and gets a generated label', async () => {
    const r = await ok(driver.req('POST', '/api/v1/shops', {}));
    expect(r.label).toMatch(/^#\d{4}$/);
    ids.shopB = r.id;
  });

  it('same collection, different accounting: revenue 4,250, receivable 250, nothing left on consignment', async () => {
    const before = await dash();
    await ok(admin.req('POST', `/api/v1/sessions/${ids.session}/load`, { lines: [{ productId: ids['FG-MILK-1L'], qty: '100' }] }));
    const custom = addDays(businessDate(), 3);
    const del = await ok(driver.req('POST', '/api/v1/deliveries', { shopId: ids.shopB, lines: [{ productId: ids['FG-MILK-1L'], qty: '100' }], nextVisitOn: custom }));
    expect(del.nextVisitOn).toBe(custom); // A09 override persists
    const due = (await ok(driver.req('GET', '/api/v1/shops'), 200)).items.find((s: { id: string }) => s.id === ids.shopB);
    expect(due.nextVisitOn).toBe(custom);

    const r = await ok(driver.req('POST', '/api/v1/visits', {
      shopId: ids.shopB,
      lines: [{ productId: ids['FG-MILK-1L'], sold: '85', returned: '15' }],
      payments: [{ accountId: 'CASH', amount: '3000' }, { accountId: ids['acc:1111'], amount: '1000', reference: 'BK-778813' }],
    }));
    expect(r.invoice.total).toBe('4250.00');
    expect(r.receivable).toBe('250.00');
    const shop = await ok(driver.req('GET', `/api/v1/shops/${ids.shopB}`), 200);
    expect(shop.positions).toHaveLength(0);
    expect(shop.receivable).toBe('250.00');
    expect(shop.openInvoices[0].due).toBe('250.00');
    const d = await dash();
    expect(Number(d.period.revenue) - Number(before.period.revenue)).toBe(4250);
    expect(Number(d.balances.receivables) - Number(before.balances.receivables)).toBe(250);
  });

  it('cannot return more than the shop holds', async () => {
    const r = await driver.req('POST', '/api/v1/visits', { shopId: ids.shopB, lines: [{ productId: ids['FG-MILK-1L'], returned: '1' }] });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.code).toBe('insufficient_consignment');
  });

  it('A13: a later collect-only payment clears the debt', async () => {
    const r = await ok(driver.req('POST', '/api/v1/visits', { shopId: ids.shopB, payments: [{ accountId: 'CASH', amount: '250' }] }));
    expect(r.receivable).toBe('0.00');
  });

  it('a duplicate wallet reference is refused', async () => {
    const r = await driver.req('POST', '/api/v1/visits', { shopId: ids.shopB, payments: [{ accountId: ids['acc:1111'], amount: '10', reference: 'BK-778813' }] });
    expect(r.statusCode).toBe(409);
  });
});

describe('other acceptance checks', () => {
  it('A01: 100 cases x 24 = 2,400 pieces, original unit kept', async () => {
    const supplier = (await db.selectFrom('supplier').select('id').executeTakeFirstOrThrow()).id;
    const r = await ok(admin.req('POST', '/api/v1/purchases', { factoryId: factoryA, supplierId: supplier, lines: [{ productId: ids['PK-CTN-1L'], qty: '100', unitId: ids['unit:case'], unitPrice: '72' }] }));
    expect(r.due).toBe('7200.00'); // unpaid → payable
    const lines = (await ok(admin.req('GET', `/api/v1/purchases/${r.id}/lines`), 200)).items;
    expect(lines[0]).toMatchObject({ qty: '100.000000', unit: 'case', qty_base: '2400.000000', unit_cost: '3.00000000' });
    expect((await money()).summary.payables).toBe('7200.00');
  });

  it('unpaid purchase without a supplier is refused', async () => {
    const r = await admin.req('POST', '/api/v1/purchases', { factoryId: factoryA, lines: [{ productId: ids['RM-SUGAR'], qty: '10', unitId: ids['unit:kg'], unitPrice: '40' }] });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.code).toBe('supplier_required');
  });

  it('A03: freight is allocated once by value: 10,000 cartons @3 + 2,000 freight → 3.20 per carton', async () => {
    const r = await ok(admin.req('POST', '/api/v1/purchases', {
      factoryId: factoryA, lines: [{ productId: ids['PK-CTN-500'], qty: '10000', unitId: ids['unit:pcs'], unitPrice: '3' }], landedCosts: '2000', payment: { accountId: ids['acc:1101'], amount: '32000' },
    }));
    const lines = (await ok(admin.req('GET', `/api/v1/purchases/${r.id}/lines`), 200)).items;
    expect(lines[0].unit_cost).toBe('3.20000000');
    expect(lines[0].landed_value).toBe('2000.00');
  });

  it('cannot spend more than a cash account holds', async () => {
    const r = await admin.req('POST', '/api/v1/expenses', { factoryId: factoryA, categoryId: ids.fuel, amount: '99999999', accountId: ids['acc:1101'] });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.code).toBe('insufficient_funds');
  });

  it('A11: credit sale 100 at 50: 5,000 revenue and receivable, no company stock at the shop', async () => {
    await ok(admin.req('POST', `/api/v1/sessions/${ids.session}/load`, { lines: [{ productId: ids['FG-MILK-1L'], qty: '100' }] }));
    const before = await dash();
    const r = await ok(driver.req('POST', '/api/v1/deliveries', { shopId: ids.shopNour, type: 'CREDIT', lines: [{ productId: ids['FG-MILK-1L'], qty: '100' }] }));
    expect(r.invoice.total).toBe('5000.00');
    const d = await dash();
    expect(Number(d.period.revenue) - Number(before.period.revenue)).toBe(5000);
    expect(Number(d.balances.receivables) - Number(before.balances.receivables)).toBe(5000);
    expect(inv(d, 'SHOP_CONSIGNMENT').qty).toBe(inv(before, 'SHOP_CONSIGNMENT').qty);
  });

  it('a driver without credit permission cannot sell on credit, nor change the price', async () => {
    const moussa = await as(ACTOR.driverA2);
    const shop = (await db.selectFrom('shop').select('id').where('name', '=', 'Épicerie du Port').executeTakeFirstOrThrow()).id;
    expect((await moussa.req('POST', '/api/v1/deliveries', { shopId: shop, type: 'CREDIT', lines: [{ productId: ids['FG-MILK-1L'], qty: '1' }] })).statusCode).toBe(403);
    const p = await driver.req('POST', '/api/v1/deliveries', { shopId: ids.shopNour, lines: [{ productId: ids['FG-MILK-1L'], qty: '1', unitPrice: '40' }] });
    expect(p.statusCode).toBe(403);
    expect(p.json().error.code).toBe('price_override');
  });

  it("A21: drivers get no costs and cannot touch other drivers' shops or company reports", async () => {
    const home = await ok(driver.req('GET', '/api/v1/driver/home'), 200);
    expect(JSON.stringify(home)).not.toMatch(/"value"|unitCost|unit_cost|cogs/);
    const shop = await ok(driver.req('GET', `/api/v1/shops/${ids.shopNour}`), 200);
    expect(JSON.stringify(shop)).not.toMatch(/unitCost|unit_cost|cogs|"value"/);
    expect((await driver.req('GET', '/api/v1/dashboard')).statusCode).toBe(403);
    expect((await driver.req('GET', '/api/v1/stock')).statusCode).toBe(403);
    expect((await driver.req('GET', '/api/v1/accounts')).statusCode).toBe(403);
    const moussa = await as(ACTOR.driverA2);
    expect((await moussa.req('GET', `/api/v1/shops/${ids.shopNour}`)).statusCode).toBe(403);
    expect((await moussa.req('POST', '/api/v1/visits', { shopId: ids.shopNour, payments: [{ accountId: 'CASH', amount: '1' }] })).statusCode).toBe(403);
  });

  it('A23: a retried delivery with the same key returns the original result and moves stock once', async () => {
    await ok(admin.req('POST', `/api/v1/sessions/${ids.session}/load`, { lines: [{ productId: ids['FG-MILK-1L'], qty: '10' }] }));
    const body = { shopId: ids.shopNour, lines: [{ productId: ids['FG-MILK-1L'], qty: '4' }] };
    const h = { 'idempotency-key': 'golden-retry-0001' };
    const r1 = await ok(driver.req('POST', '/api/v1/deliveries', body, h));
    const r2 = await ok(driver.req('POST', '/api/v1/deliveries', body, h));
    expect(r2.number).toBe(r1.number);
    const home = await ok(driver.req('GET', '/api/v1/driver/home'), 200);
    expect(home.unitsOnLorry).toBe('6');
  });

  it('A22: two simultaneous loads that together exceed stock — one fails, nothing goes negative', async () => {
    const fin = (await ok(admin.req('GET', `/api/v1/stock?factoryId=${factoryA}&type=FINISHED`), 200)).items;
    const available = fin.filter((x: { productId: string }) => x.productId === ids['FG-MILK-1L']).reduce((t: number, x: { qty: string }) => t + Number(x.qty), 0);
    const half = Math.floor(available / 2) + 1;
    const [r1, r2] = await Promise.all([
      admin.req('POST', `/api/v1/sessions/${ids.session}/load`, { lines: [{ productId: ids['FG-MILK-1L'], qty: String(half) }] }),
      admin.req('POST', `/api/v1/sessions/${ids.session}/load`, { lines: [{ productId: ids['FG-MILK-1L'], qty: String(half) }] }),
    ]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([201, 422]);
    const neg = await db.selectFrom('stock_balance').select(db.fn.countAll().as('n')).where('qty', '<', '0').executeTakeFirstOrThrow();
    expect(Number(neg.n)).toBe(0);
  });

  it('every journal entry balances and stock valuation equals the sum of balance rows', async () => {
    const unbalanced = await db.selectFrom('journal_line').select('entry_id').groupBy('entry_id').having((eb) => eb(eb.fn.sum('debit'), '!=', eb.fn.sum('credit'))).execute();
    expect(unbalanced).toHaveLength(0);
    const d = await dash();
    const bal = await db.selectFrom('stock_balance as b').innerJoin('stock_location as l', 'l.id', 'b.location_id').select(sql<string>`sum(b.value)`.as('v')).where('l.factory_id', '=', factoryA).executeTakeFirstOrThrow();
    expect(Number(bal.v).toFixed(2)).toBe(d.inventoryTotal);
    // inventory GL accounts agree with the stock subledger
    const gl = await db.selectFrom('journal_line as jl').innerJoin('account as a', 'a.id', 'jl.account_id').select([sql<string>`sum(jl.debit)`.as('dr'), sql<string>`sum(jl.credit)`.as('cr')])
      .where('a.system_key', 'in', ['inventory_raw', 'inventory_finished']).executeTakeFirstOrThrow();
    const allStock = await db.selectFrom('stock_balance').select(db.fn.sum<string>('value').as('v')).executeTakeFirstOrThrow();
    expect((Number(gl.dr) - Number(gl.cr)).toFixed(2)).toBe(Number(allStock.v).toFixed(2));
  });
});
