import { defineConfig, devices } from '@playwright/test';

// scripts/verify.ts starts the app and its test services and sets these.
const baseURL = process.env.SLIP_BASE_URL;
const reportFile = process.env.SLIP_PLAYWRIGHT_REPORT;
const outputDir = process.env.SLIP_PLAYWRIGHT_OUTPUT;

if (!baseURL || !reportFile || !outputDir) {
  throw new Error('The E2E tests need the built app and its test services. Run them with `npm run verify:01`, `npm run verify:02` or `npm run verify:03`.');
}

export default defineConfig({
  testDir: 'tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  // A case signs in through the test inbox, publishes several times, and may hold a lock
  // while two requests collide, so it needs more than the default minute.
  timeout: 180_000,
  expect: { timeout: 10_000 },
  reporter: [['json', { outputFile: reportFile }]],
  outputDir,
  use: {
    baseURL,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
