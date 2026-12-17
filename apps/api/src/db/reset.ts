import pg from 'pg';
import { env } from '../env';
import { migrate } from './migrate';

// Development only: drops every table in the public schema owned by the app role, then migrates.
if (env.isProd) throw new Error('db:reset is disabled in production');
const client = new pg.Client({ connectionString: env.databaseUrl });
await client.connect();
await client.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
await client.end();
await migrate();
console.log('database reset');
