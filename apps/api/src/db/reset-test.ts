// Resets the TEST database (never the dev one): drop schema, migrate, seed.
export {};
process.env.NODE_ENV = 'test';
const { env } = await import('../env');
if (!/_test(\?|$)/.test(new URL(env.databaseUrl).pathname + '')) throw new Error('refusing: not a *_test database');
const pg = (await import('pg')).default;
const c = new pg.Client({ connectionString: env.databaseUrl });
await c.connect();
await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
await c.end();
const { migrate } = await import('./migrate');
await migrate(env.databaseUrl, () => {});
const { seed } = await import('./seed');
const { db } = await import('./index');
await seed();
await db.destroy();
