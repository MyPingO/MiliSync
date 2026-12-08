import { defineConfig } from '@playwright/test';
import { browserTestIdentityFromEnvironment } from './scripts/browser-test-server.ts';

const identity = browserTestIdentityFromEnvironment();

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  globalSetup: './scripts/browser-test-setup.ts',
  use: {
    baseURL: identity.url,
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      ...(process.env.MILISYNC_CHROMIUM_PATH ? { executablePath: process.env.MILISYNC_CHROMIUM_PATH } : {}),
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    },
  },
});
