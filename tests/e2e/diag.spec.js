// «Проверка устройства»: все проверки выполняются в браузере, отчёт собирается на устройстве, проект не меняется.
// В Chromium (и в CI — в WebKit) это проверка экрана, а не настоящего iPhone.
const { test, expect } = require('playwright/test');
const fs = require('fs');
const { openApp, fixture } = require('../helpers');

test('проверка устройства: все пункты, отчёт копируется и сохраняется файлом; проект не тронут', async ({ page }) => {
  test.setTimeout(240000);
  const errors = await openApp(page);
  const before = await page.evaluate(() => JSON.stringify({ stock: __fcam.st().stock, ops: __fcam.st().ops }));
  await page.getByRole('button', { name: 'Меню', exact: true }).click();
  await page.locator('#shBody').getByRole('button', { name: /Проверка устройства/ }).click();
  await page.locator('#diagRun').click();
  await expect(page.locator('#diagStatus')).toHaveText('Готово', { timeout: 200000 });
  const rows = await page.locator('.diag-row').evaluateAll(E => E.map(e => [e.dataset.name, e.dataset.ok, e.textContent]));
  expect(rows.map(r => r[0])).toEqual(['Устройство', 'Хранилище', 'IndexedDB', 'Холст (большие фото)', 'Память', 'WebAssembly', 'WebGPU', '3D', 'Большое фото', 'Распознавание надписей', 'PDF', 'Без интернета']);
  const ok = Object.fromEntries(rows.map(r => [r[0], r[1]]));
  for (const k of ['Устройство', 'IndexedDB', 'Холст (большие фото)', 'WebAssembly', 'Большое фото', 'Распознавание надписей', 'PDF']) expect(ok[k], k).toBe('true');
  expect(rows.find(r => r[0] === 'Распознавание надписей')[2]).toMatch(/прочитано [34] из 4/);
  const text = await page.locator('#diagText').inputValue();
  expect(text).toMatch(/^Fresa \d/); expect(text).toContain('никуда не отправлялся');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#diagSave').click()]);
  expect(dl.suggestedFilename()).toBe('fresa-proverka.txt');
  expect(fs.readFileSync(await dl.path(), 'utf8')).toBe(text);
  // своё фото
  await page.locator('#diagPhoto').setInputFiles(fixture('drawings', '06-chains', 'synth-perspective.jpg'));
  await expect(page.locator('.diag-row[data-name="Своё фото"]')).toContainText('раскодировано');
  expect(await page.evaluate(() => JSON.stringify({ stock: __fcam.st().stock, ops: __fcam.st().ops }))).toBe(before);
  expect(errors).toEqual([]);
});
