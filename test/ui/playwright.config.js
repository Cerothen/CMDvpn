// The web page in a real browser, against made-up data. Usage: cd test/ui && npm ci && npx playwright install chromium && npx playwright test
const { defineConfig, devices } = require('@playwright/test');
module.exports = defineConfig({
  testDir: '.', fullyParallel: true, workers: 4, retries: process.env.CI ? 1 : 0, reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'https://127.0.0.1:8123', ignoreHTTPSErrors: true, screenshot: 'only-on-failure', trace: process.env.CI ? 'retain-on-failure' : 'off' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 850 } } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: { command: 'node ../demo.js', url: 'https://127.0.0.1:8123', ignoreHTTPSErrors: true, reuseExistingServer: !process.env.CI },
});
