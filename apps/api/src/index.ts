import { buildServer } from './server';
import { env } from './env';
import { db } from './db';
import { migrate } from './db/migrate';
import { ensureDefaults } from './db/ensure-defaults';

await migrate();
await ensureDefaults(db);
const app = await buildServer();
await app.listen({ port: env.port, host: env.host });
console.log(`api listening on http://${env.host}:${env.port}`);
