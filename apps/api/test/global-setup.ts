import { readFileSync } from 'node:fs';
import pg from 'pg';

function loadEnv() {
  const txt = readFileSync(new URL('../../../.env', import.meta.url), 'utf8');
  for (const line of txt.split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2];
  }
}

/** Fresh test database schema for every run (real PostgreSQL, no mocks). */
export default async function setup() {
  loadEnv();
  process.env.NODE_ENV = 'test';
  const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await client.end();
  const { migrate } = await import('../src/db/migrate');
  await migrate(process.env.TEST_DATABASE_URL, () => {});
  const { seed } = await import('../src/db/seed');
  const { db } = await import('../src/db');
  await seed();
  await db.destroy();
}
