import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { db } from '../src/db';
import { ACTOR, Client, makeApp } from './helpers';

let app: FastifyInstance;
let factoryA: string;
let roleId: Record<string, string>;

beforeAll(async () => {
  app = await makeApp();
  factoryA = (await db.selectFrom('factory').select('id').where('code', '=', 'A').executeTakeFirstOrThrow()).id;
  const roles = await db.selectFrom('custom_role').select(['id', 'name_fr']).execute();
  roleId = Object.fromEntries(roles.map((r) => [r.name_fr, r.id]));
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

let phoneSeq = 0;
async function newUser(s: Client, role: 'ADMIN' | 'DRIVER', roleIds: string[] = []) {
  const phone = `3501${String(++phoneSeq).padStart(4, '0')}`;
  const r = await s.req('POST', '/api/v1/users', { fullName: `Role Test ${phoneSeq}`, phone, role, factoryIds: [factoryA], roleIds, secret: '1234' });
  expect(r.statusCode, r.body).toBe(201);
  return { id: r.json().id as string, phone };
}

describe('custom roles', () => {
  it('lists roles with permissions and member counts; Arabic search', async () => {
    const s = await as(ACTOR.superAdmin);
    const all = (await s.req('GET', '/api/v1/roles')).json().items;
    expect(all.map((r: { nameFr: string }) => r.nameFr)).toContain('Lecture seule');
    const found = (await s.req('GET', `/api/v1/roles?q=${encodeURIComponent('إطلاع')}`)).json().items;
    expect(found.map((r: { nameFr: string }) => r.nameFr)).toEqual(['Lecture seule']);
    const drivers = (await s.req('GET', '/api/v1/roles?appliesTo=DRIVER')).json().items;
    expect(drivers.every((r: { appliesTo: string }) => r.appliesTo === 'DRIVER')).toBe(true);
  });

  it('adding and removing a role changes access immediately, without signing in again', async () => {
    const s = await as(ACTOR.superAdmin);
    const role = (await s.req('POST', '/api/v1/roles', { nameAr: 'مراجع المستخدمين', nameFr: 'Lecteur utilisateurs', appliesTo: 'ADMIN', permissions: ['users.view'] })).json().id;
    const u = await newUser(s, 'ADMIN');
    const c = await as([u.phone, '1234']);
    expect((await c.req('GET', '/api/v1/users')).statusCode).toBe(403);

    expect((await s.req('POST', `/api/v1/roles/${role}/members`, { userId: u.id })).statusCode).toBe(200);
    expect((await c.req('GET', '/api/v1/users')).statusCode).toBe(200);
    const members = (await s.req('GET', `/api/v1/roles/${role}/members`)).json().items;
    expect(members.map((m: { id: string }) => m.id)).toEqual([u.id]);

    expect((await s.req('DELETE', `/api/v1/roles/${role}/members/${u.id}`)).statusCode).toBe(200);
    expect((await c.req('GET', '/api/v1/users')).statusCode).toBe(403);
  });

  it('editing a role or archiving it applies to its members at once', async () => {
    const s = await as(ACTOR.superAdmin);
    const role = (await s.req('POST', '/api/v1/roles', { nameAr: 'دور مؤقت', nameFr: 'Rôle temporaire', appliesTo: 'ADMIN', permissions: ['users.view', 'audit.view'] })).json().id;
    const u = await newUser(s, 'ADMIN', [role]);
    const c = await as([u.phone, '1234']);
    expect((await c.req('GET', '/api/v1/users')).statusCode).toBe(200);

    const r = (await s.req('GET', '/api/v1/roles?q=temporaire')).json().items[0];
    expect((await s.req('PATCH', `/api/v1/roles/${role}`, { nameAr: 'دور مؤقت', nameFr: 'Rôle temporaire', permissions: ['audit.view'], version: r.version })).statusCode).toBe(200);
    expect((await c.req('GET', '/api/v1/users')).statusCode).toBe(403);
    expect((await c.req('GET', '/api/v1/audit')).statusCode).toBe(200);
    // stale version is refused
    expect((await s.req('PATCH', `/api/v1/roles/${role}`, { nameAr: 'x', nameFr: 'x', permissions: [], version: r.version })).statusCode).toBe(409);

    expect((await s.req('POST', `/api/v1/roles/${role}/archive`)).statusCode).toBe(200);
    expect((await c.req('GET', '/api/v1/audit')).statusCode).toBe(403);
    expect((await s.req('POST', `/api/v1/roles/${role}/restore`)).statusCode).toBe(200);
    expect((await c.req('GET', '/api/v1/audit')).statusCode).toBe(200);
  });

  it('manage implies view', async () => {
    const s = await as(ACTOR.superAdmin);
    const role = (await s.req('POST', '/api/v1/roles', { nameAr: 'إدارة المستخدمين', nameFr: 'Gestion utilisateurs', appliesTo: 'ADMIN', permissions: ['users.manage'] })).json().id;
    const u = await newUser(s, 'ADMIN', [role]);
    const c = await as([u.phone, '1234']);
    expect((await c.req('GET', '/api/v1/users')).statusCode).toBe(200);
  });

  it('driver roles cannot carry back-office permissions, and roles only fit their account type', async () => {
    const s = await as(ACTOR.superAdmin);
    const bad = await s.req('POST', '/api/v1/roles', { nameAr: 'سائق مدير', nameFr: 'Chauffeur admin', appliesTo: 'DRIVER', permissions: ['finance.view'] });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.code).toBe('permission_kind');

    const d = await newUser(s, 'DRIVER');
    const r = await s.req('POST', `/api/v1/roles/${roleId['Lecture seule']}/members`, { userId: d.id });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.code).toBe('role_kind');
    // the database refuses it too
    const company = await db.selectFrom('company').select('id').executeTakeFirstOrThrow();
    await expect(
      sql`insert into user_custom_role (company_id, user_id, role_id) values (${company.id}, ${d.id}, ${roleId['Lecture seule']})`.execute(db),
    ).rejects.toThrow(/cannot be assigned/);
  });

  it('changing an account from admin to driver drops its admin roles', async () => {
    const s = await as(ACTOR.superAdmin);
    const u = await newUser(s, 'ADMIN', [roleId['Lecture seule']!]);
    const row = (await s.req('GET', `/api/v1/users?q=${u.phone}`)).json().items[0];
    const r = await s.req('PATCH', `/api/v1/users/${u.id}`, { role: 'DRIVER', version: row.version });
    expect(r.statusCode, r.body).toBe(200);
    const after = (await s.req('GET', `/api/v1/users?q=${u.phone}`)).json().items[0];
    expect(after.roles).toEqual([]);
    expect(after.factoryIds).toEqual([factoryA]);
  });

  it('a partial edit keeps factories and roles that were not sent', async () => {
    const s = await as(ACTOR.superAdmin);
    const u = await newUser(s, 'ADMIN', [roleId['Lecture seule']!]);
    const row = (await s.req('GET', `/api/v1/users?q=${u.phone}`)).json().items[0];
    expect((await s.req('PATCH', `/api/v1/users/${u.id}`, { fullName: 'Renamed', version: row.version })).statusCode).toBe(200);
    const after = (await s.req('GET', `/api/v1/users?q=${u.phone}`)).json().items[0];
    expect(after.fullName).toBe('Renamed');
    expect(after.factoryIds).toEqual([factoryA]);
    expect(after.roles.map((r: { id: string }) => r.id)).toEqual([roleId['Lecture seule']]);
  });
});

describe('no privilege escalation', () => {
  it('only roles.manage can create roles', async () => {
    const a = await as(ACTOR.adminA); // factory manager: no roles.manage
    const r = await a.req('POST', '/api/v1/roles', { nameAr: 'س', nameFr: 'X', appliesTo: 'DRIVER', permissions: [] });
    expect(r.statusCode).toBe(403);
  });

  it('a delegate with roles.manage can only grant what they hold', async () => {
    const s = await as(ACTOR.superAdmin);
    const delegateRole = (await s.req('POST', '/api/v1/roles', { nameAr: 'مسؤول الأدوار', nameFr: 'Gestion des rôles', appliesTo: 'ADMIN', permissions: ['roles.manage', 'users.manage'] })).json().id;
    const u = await newUser(s, 'ADMIN', [delegateRole]);
    const d = await as([u.phone, '1234']);
    const tooMuch = await d.req('POST', '/api/v1/roles', { nameAr: 'مالية', nameFr: 'Finance totale', appliesTo: 'ADMIN', permissions: ['finance.manage'] });
    expect(tooMuch.statusCode).toBe(403);
    expect(tooMuch.json().error.code).toBe('escalation');
    const ok = await d.req('POST', '/api/v1/roles', { nameAr: 'قراءة المستخدمين', nameFr: 'Voir utilisateurs', appliesTo: 'ADMIN', permissions: ['users.view'] });
    expect(ok.statusCode).toBe(201);
    // cannot edit a role that holds more than they do
    const ro = (await s.req('GET', '/api/v1/roles?q=Lecture')).json().items[0];
    const edit = await d.req('PATCH', `/api/v1/roles/${ro.id}`, { nameAr: ro.nameAr, nameFr: ro.nameFr, permissions: [], version: ro.version });
    expect(edit.statusCode).toBe(403);
  });

  it('an admin with users.manage cannot hand out a role above their own permissions', async () => {
    const s = await as(ACTOR.superAdmin);
    const powerful = (await s.req('POST', '/api/v1/roles', { nameAr: 'صلاحيات عليا', nameFr: 'Pouvoirs élevés', appliesTo: 'ADMIN', permissions: ['roles.manage'] })).json().id;
    const target = await newUser(s, 'ADMIN');
    const a = await as(ACTOR.adminA);
    const r = await a.req('POST', `/api/v1/roles/${powerful}/members`, { userId: target.id });
    expect(r.statusCode).toBe(403);
    expect(r.json().error.code).toBe('escalation');
    // ...nor create a user with it
    const c = await a.req('POST', '/api/v1/users', { fullName: 'Y', phone: '35019999', role: 'ADMIN', factoryIds: [factoryA], roleIds: [powerful], secret: '1234' });
    expect(c.statusCode).toBe(403);
    // ...nor manage someone who holds it
    const holder = await newUser(s, 'ADMIN', [powerful]);
    expect((await a.req('POST', `/api/v1/users/${holder.id}/deactivate`)).statusCode).toBe(403);
    // but can assign a role within their own permissions
    expect((await a.req('POST', `/api/v1/roles/${roleId['Lecture seule']}/members`, { userId: target.id })).statusCode).toBe(200);
  });
});
