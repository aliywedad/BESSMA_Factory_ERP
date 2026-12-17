import { execSync } from 'node:child_process';

export default function setup() {
  execSync('pnpm --filter @bessma/api db:reset-test', { stdio: 'inherit' });
}
