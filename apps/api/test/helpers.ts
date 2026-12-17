import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server';

export async function makeApp() {
  return buildServer({ logger: false });
}

let ipSeq = 1;

/** Each client gets its own source IP, like separate phones. */
export class Client {
  cookie = '';
  ip: string;
  constructor(private app: FastifyInstance, ip?: string) {
    this.ip = ip ?? `10.0.${Math.floor(ipSeq / 250)}.${(ipSeq++ % 250) + 1}`;
  }

  async login(phone: string, secret: string) {
    const r = await this.req('POST', '/api/v1/auth/login', { phone, secret });
    const set = r.headers['set-cookie'];
    const c = Array.isArray(set) ? set[0] : set;
    if (c) this.cookie = c.split(';')[0]!;
    return r;
  }

  req(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown, headers: Record<string, string> = {}) {
    return this.app.inject({
      method,
      url,
      payload: body as object | undefined,
      remoteAddress: this.ip,
      headers: { 'x-bessma': '1', 'idempotency-key': randomUUID(), ...(this.cookie ? { cookie: this.cookie } : {}), ...headers },
    });
  }
}

export const SECRET = '1234';
export const ACTOR = {
  viewer: ['22000001', SECRET], // admin with the "Read only" custom role on both factories
  superAdmin: ['22000002', SECRET],
  adminA: ['22000003', SECRET],
  cashierA: ['22000004', SECRET],
  adminB: ['22000005', SECRET],
  driverA1: ['33000001', SECRET],
  driverA2: ['33000002', SECRET],
  driverB1: ['33000003', SECRET],
  disabled: ['33000009', SECRET],
} as const;
