import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { db } from '../src/db';
import { ACTOR, Client, makeApp } from './helpers';

export async function asActor(app: FastifyInstance, actor: readonly [string, string]) {
  const c = new Client(app);
  const r = await c.login(actor[0], actor[1]);
  expect(r.statusCode, r.body).toBe(200);
  return c;
}

let app: FastifyInstance;
let factoryA: string;
let factoryB: string;

beforeAll(async () => {
  app = await makeApp();
  const fs = await db.selectFrom('factory').select(['id', 'code']).execute();
  factoryA = fs.find((f) => f.code === 'A')!.id;
  factoryB = fs.find((f) => f.code === 'B')!.id;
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

describe('login and session', () => {
  it('returns role, factories and permissions for a driver', async () => {
    const c = await as(ACTOR.driverA1);
    const me = (await c.req('GET', '/api/v1/me')).json();
    expect(me.role).toBe('DRIVER');
    expect(me.factories.map((f: { code: string }) => f.code)).toEqual(['A']);
    expect(me.permissions).toContain('credit_sale');
    expect(me.roles.map((r: { nameFr: string }) => r.nameFr)).toEqual(['Chauffeur - vente à crédit']);
  });

  it('rejects requests without the CSRF header', async () => {
    const c = await as(ACTOR.superAdmin);
    const r = await c.req('PATCH', '/api/v1/me/preferences', { locale: 'fr' }, { 'x-bessma': '' });
    expect(r.statusCode).toBe(403);
  });

  it('A36: deactivated user cannot sign in', async () => {
    const r = await new Client(app).login(...ACTOR.disabled);
    expect(r.statusCode).toBe(401);
  });

  it('A36: five wrong PINs lock the account, then the right PIN is refused', async () => {
    const admin = await as(ACTOR.superAdmin);
    const created = await admin.req('POST', '/api/v1/users', {
      fullName: 'Lock Test', phone: '33009001', role: 'DRIVER', factoryIds: [factoryA], secret: '1111',
    });
    expect(created.statusCode, created.body).toBe(201);
    const c = new Client(app);
    for (let i = 0; i < 5; i++) expect((await c.login('33009001', '9999')).statusCode).toBe(401);
    const locked = await c.login('33009001', '1111');
    expect(locked.statusCode).toBe(429);
    expect(locked.json().error.retryAt).toBeTruthy();
  });

  it('A36: resetting a PIN revokes existing sessions', async () => {
    const admin = await as(ACTOR.superAdmin);
    const id = (await admin.req('POST', '/api/v1/users', { fullName: 'Reset Test', phone: '33009002', role: 'DRIVER', factoryIds: [factoryA], secret: '1234' })).json().id;
    const d = await as(['33009002', '1234']);
    expect((await d.req('GET', '/api/v1/me')).statusCode).toBe(200);
    expect((await admin.req('POST', `/api/v1/users/${id}/reset-secret`, { secret: '4321' })).statusCode).toBe(200);
    expect((await d.req('GET', '/api/v1/me')).statusCode).toBe(401);
  });

  it('A36: more than 20 sign-in attempts a minute from one IP are throttled', async () => {
    const c = new Client(app, '10.9.9.9');
    const codes: number[] = [];
    for (let i = 0; i < 21; i++) codes.push((await c.login('33999999', '0000')).statusCode);
    expect(codes.slice(0, 20).every((s) => s === 401)).toBe(true);
    expect(codes[20]).toBe(429);
  });

  it('logout revokes the session', async () => {
    const c = await as(ACTOR.driverA2);
    await c.req('POST', '/api/v1/auth/logout');
    expect((await c.req('GET', '/api/v1/me')).statusCode).toBe(401);
  });
});

describe('scope and permissions', () => {
  it('A20: a "Read only" role can read but every write is refused', async () => {
    const v = await as(ACTOR.viewer);
    expect((await v.req('GET', '/api/v1/users')).statusCode).toBe(200);
    expect((await v.req('GET', '/api/v1/audit')).statusCode).toBe(200);
    const w = await v.req('POST', '/api/v1/users', { fullName: 'X', phone: '33009003', role: 'DRIVER', factoryIds: [factoryA], secret: '1234' });
    expect(w.statusCode).toBe(403);
    expect(w.json().error.code).toBe('permission');
    expect((await v.req('POST', '/api/v1/roles', { nameAr: 'س', nameFr: 'X', appliesTo: 'DRIVER', permissions: [] })).statusCode).toBe(403);
    // language preference is always allowed
    expect((await v.req('PATCH', '/api/v1/me/preferences', { locale: 'fr' })).statusCode).toBe(200);
  });

  it('A35: factory B admin cannot create a user in factory A', async () => {
    const b = await as(ACTOR.adminB);
    const r = await b.req('POST', '/api/v1/users', { fullName: 'X', phone: '33009004', role: 'DRIVER', factoryIds: [factoryA], secret: '1234' });
    expect(r.statusCode).toBe(403);
    expect(r.json().error.code).toBe('factory_scope');
  });

  it('factory admin cannot create a super admin', async () => {
    const a = await as(ACTOR.adminA);
    const r = await a.req('POST', '/api/v1/users', { fullName: 'X', phone: '22009005', role: 'SUPER_ADMIN', factoryIds: [factoryA], secret: '1234' });
    expect(r.statusCode).toBe(403);
  });

  it('cashier role has no user access', async () => {
    const f = await as(ACTOR.cashierA);
    expect((await f.req('GET', '/api/v1/users')).statusCode).toBe(403);
  });

  it('factory admin only lists users of their own factories', async () => {
    const b = await as(ACTOR.adminB);
    const items = (await b.req('GET', '/api/v1/users?limit=100')).json().items as { phone: string }[];
    const phones = items.map((i) => i.phone);
    expect(phones).toContain('33000003');
    expect(phones).not.toContain('33000001');
    expect(phones).not.toContain('22000002');
  });

  it('drivers cannot list users or audit', async () => {
    const d = await as(ACTOR.driverA1);
    expect((await d.req('GET', '/api/v1/users')).statusCode).toBe(403);
    expect((await d.req('GET', '/api/v1/audit')).statusCode).toBe(403);
  });

  it('applies the dev secret policy: 4+ characters, driver PIN numeric', async () => {
    const s = await as(ACTOR.superAdmin);
    expect((await s.req('GET', '/api/v1/auth/policy')).json()).toEqual({ pinMin: 4, passwordMin: 4 });
    expect((await s.req('POST', '/api/v1/users', { fullName: 'X', phone: '22009006', role: 'ADMIN', factoryIds: [factoryB], secret: 'abc' })).statusCode).toBe(422);
    expect((await s.req('POST', '/api/v1/users', { fullName: 'X', phone: '33009007', role: 'DRIVER', factoryIds: [factoryB], secret: 'abcd' })).statusCode).toBe(422);
    expect((await s.req('POST', '/api/v1/users', { fullName: 'X', phone: '33009008', role: 'DRIVER', factoryIds: [factoryB], secret: '123' })).statusCode).toBe(422);
  });
});

describe('lists: server-side search, 24h default, paging', () => {
  it('finds users with Arabic/Latin normalised search', async () => {
    const s = await as(ACTOR.superAdmin);
    await s.req('POST', '/api/v1/users', { fullName: 'فاطمة أحمد', phone: '33009010', role: 'DRIVER', factoryIds: [factoryA], secret: '1234' });
    const r = (await s.req('GET', `/api/v1/users?q=${encodeURIComponent('فاطمه احمد')}`)).json();
    expect(r.items.map((i: { phone: string }) => i.phone)).toEqual(['33009010']);
    const r2 = (await s.req('GET', '/api/v1/users?q=ahmed')).json();
    expect(r2.items.length).toBeGreaterThanOrEqual(2);
  });

  it('pages with a cursor without repeats', async () => {
    const s = await as(ACTOR.superAdmin);
    const p1 = (await s.req('GET', '/api/v1/users?limit=3')).json();
    expect(p1.items).toHaveLength(3);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = (await s.req('GET', `/api/v1/users?limit=3&cursor=${p1.nextCursor}`)).json();
    const ids = new Set([...p1.items, ...p2.items].map((i: { id: string }) => i.id));
    expect(ids.size).toBe(p1.items.length + p2.items.length);
  });

  it('audit defaults to the last 24 hours; all=1 widens it', async () => {
    const s = await as(ACTOR.superAdmin);
    // an event dated two days ago
    const company = await db.selectFrom('company').select('id').executeTakeFirstOrThrow();
    await db.insertInto('audit_event').values({ company_id: company.id, action: 'test.old', entity_type: 'test', search_text: 'test old', created_at: new Date(Date.now() - 48 * 3600_000) }).execute();
    const def = (await s.req('GET', '/api/v1/audit?q=test old')).json();
    expect(def.range.all).toBe(false);
    expect(new Date(def.range.to).getTime() - new Date(def.range.from).getTime()).toBe(24 * 3600_000);
    expect(def.items).toHaveLength(0);
    const all = (await s.req('GET', '/api/v1/audit?q=test old&all=1')).json();
    expect(all.items).toHaveLength(1);
  });

  it('audit rows cannot be modified', async () => {
    await expect(db.updateTable('audit_event').set({ action: 'x' }).where('action', '=', 'test.old').execute()).rejects.toThrow(/not allowed/);
  });
});

describe('idempotency', () => {
  it('A23: same key + same body returns the original result; different body conflicts', async () => {
    const s = await as(ACTOR.superAdmin);
    const body = { fullName: 'Idem Test', phone: '33009020', role: 'DRIVER', factoryIds: [factoryA], secret: '1234' };
    const h = { 'idempotency-key': 'test-key-0001' };
    const r1 = await s.req('POST', '/api/v1/users', body, h);
    const r2 = await s.req('POST', '/api/v1/users', body, h);
    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(201);
    expect(r2.json().id).toBe(r1.json().id);
    const count = await db.selectFrom('app_user').select(db.fn.countAll().as('n')).where('phone', '=', '33009020').executeTakeFirstOrThrow();
    expect(Number(count.n)).toBe(1);
    const r3 = await s.req('POST', '/api/v1/users', { ...body, fullName: 'Other' }, h);
    expect(r3.statusCode).toBe(409);
  });
});
