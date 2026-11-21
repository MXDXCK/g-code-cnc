// Автотесты Fresa. Запуск: npm test (в CI) или см. tests/README.md для запуска без npm.
const { defineConfig, devices } = require('playwright/test');

// WebKit (движок Safari) в эмуляции iPhone 17 — только в CI (WEBKIT=1, нужен `npx playwright install webkit`).
// Это НЕ настоящий Mobile Safari на iPhone: другой ОС, нет HEIC, другие пределы памяти. Набор — то, что важно для iPhone.
const IPHONE_SPECS = /(diag|photo-rectify|test-web|drawing-milling|plate|storage|offline|ui)\.spec\.js$/;
const chromium = { name: 'chromium', use: { browserName: 'chromium', viewport: { width: 400, height: 860 }, launchOptions: { args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] } } };
const webkit = { name: 'webkit-iphone', testMatch: IPHONE_SPECS, use: { ...devices['iPhone 17'], browserName: 'webkit' } };

module.exports = defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'test-report' }]] : 'list',
  webServer: { command: 'node tests/server.js', url: 'http://127.0.0.1:8765/index.html', reuseExistingServer: !process.env.CI, timeout: 20_000 },
  projects: process.env.WEBKIT ? [webkit] : [chromium],
});
