import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { sql } from 'kysely';
import { db } from './db';
import { env } from './env';
import { errorHandler } from './lib/errors';
import { registerAuth } from './lib/auth';
import { identityRoutes } from './modules/identity';
import { auditRoutes } from './modules/audit';
import { roleRoutes } from './modules/roles';
import { catalogRoutes } from './modules/catalog';
import { purchasingRoutes } from './modules/purchasing';
import { productionRoutes } from './modules/production';
import { fleetRoutes } from './modules/fleet';
import { inventoryRoutes } from './modules/inventory';
import { salesRoutes } from './modules/sales';
import { financeRoutes } from './modules/finance';
import { dashboardRoutes } from './modules/dashboard';
import { settingsRoutes } from './modules/settings';

export async function buildServer(opts: { logger?: boolean } = {}) {
  const app = Fastify({
    logger: opts.logger ?? { level: env.isProd ? 'info' : 'warn', redact: ['req.headers.cookie', 'req.body.secret'] },
    trustProxy: true,
    bodyLimit: 1_000_000,
  });
  await app.register(cookie, { secret: env.sessionSecret });
  await app.register(rateLimit, { global: false });
  app.setErrorHandler(errorHandler);
  registerAuth(app);

  app.get('/api/health', async () => {
    await sql`select 1`.execute(db);
    return { ok: true };
  });

  identityRoutes(app);
  auditRoutes(app);
  roleRoutes(app);
  catalogRoutes(app);
  purchasingRoutes(app);
  productionRoutes(app);
  fleetRoutes(app);
  inventoryRoutes(app);
  salesRoutes(app);
  settingsRoutes(app);
  financeRoutes(app);
  dashboardRoutes(app);
  return app;
}
