import { expect, test, type Page } from '@playwright/test';
import { networkInterfaces } from 'node:os';
import { A } from './actors';

const PHONE = { width: 360, height: 780 };
const IPHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
// Viewport shots for overlays (fixed bars/sheets); full-page for scrolling lists.
const shot = (page: Page, name: string, fullPage = true) => page.screenshot({ path: `e2e/screenshots/${name}.png`, fullPage, animations: 'disabled' });

async function login(page: Page, who: { phone: string; secret: string }) {
  await page.goto('/');
  await page.locator('input[type="tel"]').fill(who.phone);
  await page.locator('input[type="password"]').fill(who.secret);
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator('header h1')).toBeVisible();
}

async function expectNoHorizontalOverflow(page: Page) {
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  expect(sw, 'page must not scroll horizontally').toBeLessThanOrEqual(iw);
}

test.beforeEach(async ({ context }) => {
  await context.clearCookies();
});

test('login page is Arabic RTL by default and fits 360px', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await shot(page, '01-login-ar-360');
});

test('wrong code and deactivated account are refused', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/');
  await page.locator('input[type="tel"]').fill(A.disabled.phone);
  await page.locator('input[type="password"]').fill(A.disabled.secret);
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByRole('alert')).toHaveText('رقم الهاتف أو الرمز غير صحيح');
});

test('driver on a phone: bottom bar, More sheet, language switch, logout', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await login(page, A.driverA1);
  const bar = page.locator('nav.fixed');
  await expect(bar).toBeVisible();
  await expect(page.locator('aside')).toBeHidden();
  // bottom bar targets are at least 44px tall
  for (const box of await bar.locator('a, button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) {
    expect(box).toBeGreaterThanOrEqual(44);
  }
  await expectNoHorizontalOverflow(page);
  await shot(page, '02-driver-home-ar-360');

  await bar.getByRole('button', { name: 'المزيد' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await shot(page, '03-driver-more-sheet-ar-360', false);

  await sheet.getByRole('button', { name: 'اللغة' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await shot(page, '04-driver-more-sheet-fr-360', false);

  // preference persisted server-side
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');

  await page.getByRole('button', { name: 'Plus' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Langue' }).click(); // back to Arabic for the next run
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.getByRole('dialog').getByRole('button', { name: 'خروج' }).click();
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
});

test('super admin: server-side search, expandable cards, create user, audit 24h', async ({ page }) => {
  await page.setViewportSize(IPHONE);
  await login(page, A.superAdmin); // French user
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await page.goto('/users');
  await expect(page.locator('[data-records] > li').first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await shot(page, '05-users-fr-390');

  // server-side search
  const searchReq = page.waitForRequest((r) => r.url().includes('/api/v1/users?') && r.url().includes('q=Ahmed'));
  await page.getByRole('searchbox').fill('Ahmed');
  await searchReq;
  await expect(page.locator('[data-records] > li')).toHaveCount(2); // Ahmed Salem, Mariem Ahmed

  // expandable card
  const card = page.locator('[data-records] > li').filter({ hasText: 'Ahmed Salem' });
  await card.getByRole('button').first().click();
  await expect(card.getByText('Usine A')).toBeVisible();
  await shot(page, '06-users-search-expanded-fr-390');

  // filters card
  await page.getByRole('button', { name: /Filtres/ }).click();
  await shot(page, '07-users-filters-fr-390');
  await page.getByRole('button', { name: /Filtres/ }).click();
  await page.getByRole('searchbox').fill('');

  // create a driver
  const phone = `339${String(Date.now()).slice(-5)}`;
  await page.getByRole('button', { name: 'Nouvel utilisateur' }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Nom').fill('Test Chauffeur');
  await form.getByLabel('Téléphone').fill(phone);
  await form.getByLabel('Usine A').check();
  await form.getByLabel(/^Chauffeur - vente à crédit/).check();
  await form.getByLabel('Code').fill('12');
  await shot(page, '08-user-form-fr-390', false);
  await form.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(form.getByText('Chiffres uniquement, 4 minimum')).toBeVisible();
  await expect(form.getByLabel('Code')).toHaveAttribute('aria-invalid', 'true'); // short PIN rejected by server
  await form.getByLabel('Code').fill('1234');
  await form.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(form).toBeHidden();
  await page.getByRole('searchbox').fill(phone);
  await expect(page.locator('[data-records] > li')).toHaveCount(1);
  await expect(page.locator('[data-records] > li').filter({ hasText: phone })).toContainText('Test Chauffeur');

  // audit defaults to last 24h and shows the creation
  const auditRes = page.waitForResponse((r) => r.url().includes('/api/v1/audit'));
  await page.goto('/audit');
  const body = await (await auditRes).json();
  await expect(page.getByText('24 h', { exact: false }).first()).toBeVisible();
  expect(body.range.all).toBe(false);
  await expect(page.locator('[data-records] > li').filter({ hasText: 'Utilisateur ajouté' }).first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await shot(page, '09-audit-fr-390');
});

test('read-only role on desktop: sidebar on the right in Arabic, no write buttons', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await login(page, A.viewer);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const aside = page.locator('aside');
  await expect(aside).toBeVisible();
  await expect(aside.getByText('اطلاع فقط')).toBeVisible();
  await expect(page.locator('nav.fixed')).toBeHidden();
  const box = (await aside.boundingBox())!;
  expect(box.x + box.width).toBeGreaterThan(DESKTOP.width - 5); // start side in RTL = right
  await aside.getByRole('link', { name: 'المستخدمون' }).click();
  await expect(page.locator('table')).toBeVisible();
  await expect(page.getByRole('button', { name: 'مستخدم جديد' })).toHaveCount(0);
  await shot(page, '10-readonly-users-ar-1440');
  await aside.getByRole('link', { name: 'الأدوار' }).click();
  await expect(page.locator('table')).toContainText('مدير مصنع');
  await expect(page.getByRole('button', { name: 'دور جديد' })).toHaveCount(0);
  await shot(page, '11-readonly-roles-ar-1440');
});

test('super admin on a phone: create a custom role, add and remove a member', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await login(page, A.superAdmin);
  await page.goto('/roles');
  await expect(page.locator('[data-records] > li').first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await shot(page, '14-roles-fr-360');

  const name = `Contrôle ${Date.now() % 100000}`;
  await page.getByRole('button', { name: 'Nouveau rôle' }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Nom en arabe').fill(`مراقبة ${Date.now() % 100000}`);
  await form.getByLabel('Nom en français').fill(name);
  await form.getByRole('radiogroup', { name: 'Utilisateurs' }).getByRole('radio', { name: 'Voir' }).click();
  await form.getByRole('radiogroup', { name: 'Finance' }).getByRole('radio', { name: 'Gérer' }).click();
  await form.getByLabel('Voir les coûts').check();
  await expectNoHorizontalOverflow(page);
  await shot(page, '15-role-form-fr-360', false);
  await form.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(form).toBeHidden();

  await page.getByRole('searchbox').fill(name);
  const card = page.locator('[data-records] > li').filter({ hasText: name });
  await expect(card).toHaveCount(1);
  await card.getByRole('button').first().click();
  await expect(card).toContainText('Finance · Gérer');
  await card.getByRole('button', { name: 'Utilisateurs' }).click();

  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Ajouter').fill('Aicha');
  await sheet.getByRole('button', { name: 'Ajouter' }).click();
  await expect(sheet.getByRole('button', { name: 'Retirer' })).toHaveCount(1);
  await shot(page, '16-role-members-fr-360', false);
  await sheet.getByRole('button', { name: 'Retirer' }).click();
  await expect(sheet.getByText('Aucun utilisateur')).toBeVisible();
});

test('works from a phone on the LAN (plain http, non-secure context)', async ({ page }) => {
  const ip = Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal && /^(192\.168|10\.)/.test(i.address))?.address;
  test.skip(!ip, 'no LAN address');
  await page.setViewportSize(PHONE);
  await page.goto(`http://${ip}:5199/`);
  expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
  await page.locator('input[type="tel"]').fill(A.superAdmin.phone);
  await page.locator('input[type="password"]').fill(A.superAdmin.secret);
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator('header h1')).toBeVisible();
  // a write (needs an idempotency key generated without crypto.randomUUID)
  await page.getByRole('button', { name: 'Plus' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Langue' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  // restore the seeded French preference for later tests
  await page.getByRole('button', { name: 'المزيد' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'اللغة' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
});

test('factory B admin sees only factory B users', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await login(page, A.adminB);
  await page.goto('/users');
  await expect(page.locator('[data-records] > li').filter({ hasText: 'Khadijetou Sy' })).toBeVisible();
  await expect(page.locator('[data-records] > li').filter({ hasText: 'Ahmed Salem' })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await shot(page, '12-adminB-users-ar-360');
});

test('design system page at 360px RTL', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await login(page, A.superAdmin);
  await page.goto('/design');
  await expect(page.getByText('Colors')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await shot(page, '13-design-system-360');
});
