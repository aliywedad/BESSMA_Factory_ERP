import { readFileSync } from 'node:fs';
const txt = readFileSync(new URL('../../../.env', import.meta.url), 'utf8');
for (const line of txt.split('\n')) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2];
}
process.env.NODE_ENV = 'test';
