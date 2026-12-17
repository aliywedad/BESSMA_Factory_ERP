function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

import { DEV_SECRET_POLICY, PROD_SECRET_POLICY } from '@bessma/shared';

export const env = {
  databaseUrl: process.env.NODE_ENV === 'test' ? req('TEST_DATABASE_URL') : req('DATABASE_URL'),
  sessionSecret: req('SESSION_SECRET'),
  port: Number(process.env.API_PORT ?? 4100),
  isProd: process.env.NODE_ENV === 'production',
  /** Bind address. 0.0.0.0 lets phones on the LAN reach the API directly (the web dev server proxies /api anyway). */
  host: process.env.API_HOST ?? '127.0.0.1',
  secretPolicy: process.env.NODE_ENV === 'production' ? PROD_SECRET_POLICY : DEV_SECRET_POLICY,
};
