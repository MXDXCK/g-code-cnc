// Тестовая веб-версия для iPhone (tools/build-test-web.mjs): метка сборки, свои ключи и база, без чертежей и секретов.
// Здесь копия открывается на ТОМ ЖЕ адресе, что и рабочая (худший случай) — проверяется запасная изоляция.
// Основная изоляция — отдельный адрес (origin) при размещении, см. docs/TEST_WEB_IPHONE.md.
const { test, expect } = require('playwright/test');
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');
const { openApp, ROOT } = require('../helpers');

const OUT = path.join(ROOT, '_site-test');
test.describe.configure({ mode: 'serial' });
test.beforeAll(() => execFileSync('node', [path.join(ROOT, 'tools', 'build-test-web.mjs'), OUT, 'web-test.e2e+abc1234']));
test.afterAll(() => fs.rmSync(OUT, { recursive: true, force: true }));

test('тестовая веб-версия: «ТЕСТ» и номер сборки, данные рабочей версии не видны, своя база IndexedDB', async ({ page }) => {
  const errors = await openApp(page);
  // «рабочая» Fresa на этом адресе уже хранит проект
  await page.evaluate(() => localStorage.setItem('fcam_proj_demo', 'рабочие данные'));
  await page.goto(page.url().replace('/index.html', '/_site-test/index.html'));
  await page.waitForFunction(() => !!window.__fcam, null, { timeout: 15000 });
  await expect(page.locator('#ver')).toContainText('ТЕСТ web-test.e2e+abc1234');
  expect(await page.title()).toContain('ТЕСТ');
  const r = await page.evaluate(async () => {
    const seen = localStorage.getItem('fcam_proj_demo');
    localStorage.setItem('fcam_test_key', '1');
    const raw = []; const L = Object.getOwnPropertyDescriptor(Storage.prototype, 'length');
    const S = await import('./src/storage/idb.js'); await S.open();
    const dbs = indexedDB.databases ? (await indexedDB.databases()).map(d => d.name) : [];
    return { seen, keys: Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)), dbs, web: window.FRESA_TEST_WEB };
  });
  expect(r.seen).toBeNull();                         // ключ рабочей версии не виден
  expect(r.keys).toContain('fcam_test_key');
  expect(r.keys).not.toContain('fcam_proj_demo');
  expect(r.dbs).toContain('fresa-test');
  expect(r.web).toEqual({ tag: 'web-test.e2e+abc1234', commit: expect.any(String) });
  // на «рабочей» странице ключ теста — с префиксом, свой ключ на месте
  await page.goto(page.url().replace('/_site-test/index.html', '/index.html'));
  const prod = await page.evaluate(() => ({ demo: localStorage.getItem('fcam_proj_demo'), test: localStorage.getItem('fcam_test_key'), pref: localStorage.getItem('fresa-test:fcam_test_key') }));
  expect(prod).toEqual({ demo: 'рабочие данные', test: null, pref: '1' });
  expect(errors).toEqual([]);
});

test('в тестовую веб-версию не попадают тесты, чертежи, документы; кэш и манифест — свои', () => {
  const files = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.relative(OUT, path.join(d, e.name))); };
  walk(OUT);
  expect(files.filter(f => /^(tests|docs|android|windows)[\\/]|\.(dxf|pdf|jpg)$/i.test(f))).toEqual([]);
  expect(fs.readFileSync(path.join(OUT, 'sw.js'), 'utf8')).toMatch(/const C = 'gcnc-test-/);
  const m = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.webmanifest'), 'utf8'));
  expect(m.short_name).toBe('Fresa ТЕСТ'); expect(m.id).toBe('./?fresa-test');
  expect(fs.readFileSync(path.join(OUT, 'robots.txt'), 'utf8')).toContain('Disallow: /');
});
