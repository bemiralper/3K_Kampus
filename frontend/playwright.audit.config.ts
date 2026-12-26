import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000';

export default defineConfig({
  testDir: './e2e',
  testMatch: /responsive-audit\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  timeout: 240_000,
  reporter: [['list']],
  use: {
    baseURL,
    ignoreHTTPSErrors: true,
  },
  projects: [
    {
      name: 'iphone13',
      use: { ...devices['iPhone 13'] }, // 390x844 WebKit (Safari engine)
    },
    {
      name: 'tablet',
      use: { ...devices['iPad Mini'] }, // 768x1024 WebKit
    },
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
});
