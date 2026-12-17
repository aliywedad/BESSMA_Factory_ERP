import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import { env } from '../env';
import type { DB } from './types';

// NUMERIC (1700) and INT8 (20) stay strings — never parse money/qty into JS floats.
pg.types.setTypeParser(1700, (v) => v);
pg.types.setTypeParser(20, (v) => v);
// DATE (1082) stays 'YYYY-MM-DD' (no timezone shifting)
pg.types.setTypeParser(1082, (v) => v);

export const pool = new pg.Pool({ connectionString: env.databaseUrl, max: 10 });
export const db = new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
export type Db = Kysely<DB>;
