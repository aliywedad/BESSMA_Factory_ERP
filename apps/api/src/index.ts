import { buildServer } from './server';
import { env } from './env';

const app = await buildServer();
await app.listen({ port: env.port, host: env.host });
console.log(`api listening on http://${env.host}:${env.port}`);
