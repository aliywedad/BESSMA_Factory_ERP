import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { A, SECRET } from './actors';

/** M1 golden flow in the UI: admin prepares stock through the API, the driver does consignment + visit on a 360px phone. */
const PHONE = { width: 360, height: 780 };
const API = 'http://127.0.0.1:5199/api/v1';
const shot = (page: Page, name: string, fullPage = false) => page.screenshot({ path: `e2e/screenshots/${name}.png`, fullPage, animations: 'disabled' });
let n = 0;
const h = () => ({ 'x-bessma': '1', 'idempotency-key': `e2e-${Date.now()}-${n++}` });

async function admin(request: APIRequestContext) {
  const r = await request.post(`${API}/auth/login`, { headers: h(), data: { phone: '22000003', secret: SECRET } });
  expect(r.ok()).toBe(true);
  return request;
}
async function post(req: APIRequestContext, path: string, data: unknown) {
  const r = await req.post(`${API}${path}`, { headers: h(), data });
  expect(r.status(), await r.text()).toBeLessThan(300);
  return r.json();
}
async function login(page: Page, who: { phone: string; secret: string }) {
  await page.goto('/');
  await page.locator('input[type="tel"]').fill(who.phone);
  await page.locator('input[type="password"]').fill(who.secret);
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator('header h1')).toBeVisible();
}
async function noOverflow(page: Page) {
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  expect(sw).toBeLessThanOrEqual(iw);
}

test('driver: consign 100, then visit 80 sold / 15 returned with cash + Bankily', async ({ page, playwright }) => {
  // admin prepares: purchase, produce 980, open session for lorry A1, load 100
  const req = await admin(await playwright.request.newContext());
  const get = async (p: string) => (await req.get(`${API}${p}`)).json();
  const factoryA = (await get('/factories')).items[0].id;
  const products = (await get('/products?limit=100')).items as { id: string; sku: string; baseUnitId: string }[];
  const sku = (s: string) => products.find((p) => p.sku === s)!;
  const cash = (await get('/accounts')).items.find((a: { code: string }) => a.code === '1101').id;
  await post(req, '/purchases', { factoryId: factoryA, lines: [{ productId: sku('RM-MILK').id, qty: '1000', unitId: sku('RM-MILK').baseUnitId, unitPrice: '25' }, { productId: sku('PK-CTN-1L').id, qty: '1000', unitId: sku('PK-CTN-1L').baseUnitId, unitPrice: '3' }], payment: { accountId: cash, amount: '28000' } });
  await post(req, '/production-batches', { factoryId: factoryA, outputProductId: sku('FG-MILK-1L').id, plannedQty: '1000', goodQty: '980', rejectedQty: '20', inputs: [{ productId: sku('RM-MILK').id, qty: '1000' }, { productId: sku('PK-CTN-1L').id, qty: '1000' }] });
  const lorry = (await get('/lorries')).items.find((l: { code: string }) => l.code === 'A1');
  const session = lorry.sessionId ?? (await post(req, '/sessions', { lorryId: lorry.id })).id;
  await post(req, `/sessions/${session}/load`, { lines: [{ productId: sku('FG-MILK-1L').id, qty: '100' }] });

  // driver on a phone (Arabic, RTL)
  await page.setViewportSize(PHONE);
  await login(page, A.driverA1);
  await expect(page.getByText('على الشاحنة').first()).toBeVisible();
  await expect(page.locator('a', { hasText: 'على الشاحنة' })).toContainText('100');
  await noOverflow(page);
  await shot(page, '20-driver-home-ar-360', true);

  // new delivery: pick shop, consign 100
  await page.getByRole('link', { name: 'تسليم المنتجات' }).click();
  await page.getByRole('searchbox').fill('Nour');
  await page.getByRole('button', { name: /Boutique Nour/ }).click();
  await expect(page.getByRole('radio', { name: 'أمانة' })).toHaveAttribute('aria-checked', 'true');
  await page.getByLabel('حليب 1 لتر', { exact: true }).fill('100');
  await noOverflow(page);
  await shot(page, '21-delivery-form-ar-360');
  await page.getByRole('button', { name: 'مراجعة' }).click();
  await expect(page.getByText('5,000.00 MRU').first()).toBeVisible();
  await shot(page, '22-delivery-review-ar-360');
  await page.getByRole('button', { name: 'تأكيد' }).click();
  await expect(page.getByRole('status')).toContainText('تم التسليم');
  await shot(page, '23-delivery-receipt-ar-360');

  // go to the shop, start the visit
  await page.getByRole('button', { name: 'Boutique Nour' }).click();
  await expect(page.getByText('بضاعة لدى المحل').first()).toBeVisible();
  await shot(page, '24-shop-detail-ar-360', true);
  await page.getByRole('link', { name: 'بدء الزيارة' }).click();
  await page.getByLabel('حليب 1 لتر مباع').fill('80');
  await page.getByLabel('حليب 1 لتر مرتجع').fill('15');
  await expect(page.getByText('يبقى: 5')).toBeVisible();
  await page.getByLabel('المبلغ').first().fill('3000');
  await page.getByRole('button', { name: 'طريقة أخرى' }).click();
  const methods = page.getByLabel('الطريقة');
  await methods.nth(1).selectOption({ label: 'بنكيلي' });
  await page.getByLabel('المبلغ').nth(1).fill('1000');
  await page.getByLabel(/المرجع/).fill('BK-UI-0001');
  await noOverflow(page);
  await shot(page, '25-visit-form-ar-360', true);
  await page.getByRole('button', { name: 'مراجعة' }).click();
  await expect(page.getByText('4,000.00 MRU').first()).toBeVisible();
  await shot(page, '26-visit-review-ar-360', true);
  await page.getByRole('button', { name: 'تأكيد' }).click();
  await expect(page.getByRole('status')).toContainText('تم تسجيل الزيارة');
  const receipt = page.locator('dl').first();
  await expect(receipt).toContainText('4,000.00 MRU');
  await expect(receipt).toContainText('0.00 MRU');
  await shot(page, '27-visit-receipt-ar-360', true);

  // home now shows cash held 3,000 and 1,000 pending
  await page.getByRole('link', { name: 'الرئيسية' }).first().click();
  await expect(page.getByText('3,000.00 MRU')).toBeVisible();
  await expect(page.getByText(/1,000.00 MRU/)).toBeVisible();
});

test('admin dashboard on a phone and on desktop reflects the visit', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await login(page, { phone: '22000003', secret: SECRET });
  await expect(page.getByText('المبيعات').first()).toBeVisible();
  await expect(page.locator('a, div').filter({ hasText: /^المبيعات/ }).first()).toContainText('4,000.00');
  await noOverflow(page);
  await shot(page, '28-dashboard-ar-360', true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await expect(page.getByText('الربح التشغيلي')).toBeVisible();
  await shot(page, '29-dashboard-ar-1440', true);
  // pending Bankily payment is listed for verification
  await page.goto('/finance?tab=pending');
  await expect(page.locator('table').getByText('BK-UI-0001')).toBeVisible();
  await shot(page, '30-finance-pending-ar-1440');
});

test('admin screens fit a 360px phone in French', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await login(page, A.superAdmin);
  for (const [path, name] of [['/stock', 'stock'], ['/fleet', 'fleet'], ['/finance', 'finance'], ['/purchases', 'purchases'], ['/production', 'production'], ['/catalog', 'catalog'], ['/shops', 'shops']] as const) {
    await page.goto(path);
    await expect(page.locator('main')).not.toBeEmpty();
    await page.waitForLoadState('networkidle');
    await noOverflow(page);
    await shot(page, `31-${name}-fr-360`, true);
  }
  await page.goto('/purchases');
  await page.getByRole('button', { name: 'Nouvel achat' }).click();
  await noOverflow(page);
  await shot(page, '32-purchase-form-fr-360');
});
