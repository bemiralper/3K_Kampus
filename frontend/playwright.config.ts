import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // Testler next dev'e karşı koşar. 4+ işçide sunucu 4-5 GB'a çıkıp yeniden
  // başlayabiliyor ve testler chrome-error ile düşüyor.
  workers: process.env.CI ? 1 : 2,
  reporter: [['list']],
  // next dev sayfayı ilk ziyarette derler; paralel testlerde bu 5 sn'yi aşabiliyor.
  // API'ler sahte olduğu için daha uzun bekleme gerçek hatayı gizlemez.
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: process.env.PLAYWRIGHT_SKIP_WEBSERVER
    ? undefined
    : {
        command: 'npm run dev',
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
