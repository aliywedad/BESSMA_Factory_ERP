import { defineConfig } from '@playwright/test';

// Records the tutorial videos against the *_test database (reset first), never the dev database.
// Same ports as the E2E run, so don't run both at once.
const API_PORT = 4199;
const WEB_PORT = 5199;

export default defineConfig({
  testDir: './scenes',
  outputDir: './.out',
  timeout: 40 * 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  globalSetup: '../e2e/global-setup.ts',
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    channel: process.env.E2E_CHANNEL ?? 'chrome',
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    actionTimeout: 20_000,
    locale: 'ar',
    timezoneId: 'Africa/Nouakchott',
  },
  webServer: [
    {
      command: 'pnpm --filter @bessma/api start:test',
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `pnpm --filter @bessma/web exec vite --port ${WEB_PORT} --strictPort --bypass-lock`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      env: { API_PORT: String(API_PORT), WEB_PORT: String(WEB_PORT) },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
