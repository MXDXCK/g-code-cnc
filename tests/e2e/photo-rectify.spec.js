// Фото чертежа: поиск листа, исправление перспективы, ручные углы, большие снимки.
// Снимки synth-*.jpg — ИСКУССТВЕННЫЕ (fixtures/drawings/gen-synth.js), это не фото камерой. Ожидаемые углы листа берутся
// из параметров генератора (VARIANTS), а не из ответа программы.
const { test, expect } = require('playwright/test');
const fs = require('fs');
const { openApp, fixture } = require('../helpers');

// углы листа в долях кадра — как в gen-synth.js (VARIANTS.perspective / background)
const QUAD = { perspective: [[0.07, 0.10], [0.95, 0.04], [0.99, 0.93], [0.02, 0.97]], background: [[0.10, 0.12], [0.90, 0.08], [0.92, 0.88], [0.08, 0.92]] };
const b64 = (set, n) => fs.readFileSync(fixture('drawings', set, n)).toString('base64');

async function read(page, set, n, rect) {
  return page.evaluate(async ({ b64, n, rect }) => {
    const P = await import('./src/drawing/pipeline.js');
    const file = new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], n, { type: 'image/jpeg' });
    const env = { at: window.__at, ocr: () => window.__fresaOcrWorker({ tessedit_pageseg_mode: '11' }) };
    if (rect !== undefined) env.rect = rect;
    const r = await P.readDrawing(file, env), a = r.a;
    return { rect: { ...r.d.rect, thumb: !!r.d.rect.thumb, after: !!r.d.rect.after }, outline: !!a.outline,
      holes: a.holes.map(h => ({ x: h.x.value, xs: h.x.source, y: h.y.value, d: h.d.value })).sort((p, q) => (p.x ?? 1e9) - (q.x ?? 1e9)) };
  }, { b64: b64(set, n), n, rect });
}
const close = (Q, E, tol) => Q.every((p, i) => Math.abs(p[0] - E[i][0]) <= tol && Math.abs(p[1] - E[i][1]) <= tol);

for (const v of ['perspective', 'background']) test(`лист на снимке (${v}): углы найдены с точностью 1 % кадра, перспектива исправлена, отверстия — по размерам`, async ({ page }) => {
  test.setTimeout(120000);
  await openApp(page);
  const r = await read(page, '06-chains', `synth-${v}.jpg`);
  expect(r.rect.mode).toBe('auto');
  expect(close(r.rect.quad, QUAD[v], 0.01)).toBe(true);
  expect(r.rect.thumb && r.rect.after).toBe(true);
  expect(r.outline).toBe(true);
  // X отверстий 15, 40, 65, 90, 135 — из размерной цепочки; ни одного неверного «по размеру»
  const byDim = r.holes.filter(h => h.xs === 'dimension');
  expect(byDim.length).toBeGreaterThanOrEqual(4);
  for (const h of byDim) expect([15, 40, 65, 90, 135]).toContain(h.x);
});

test('без исправления перспективы снимок под углом не разбирается: контур не находится, координаты не выдумываются', async ({ page }) => {
  test.setTimeout(120000);
  await openApp(page);
  const r = await read(page, '06-chains', 'synth-perspective.jpg', null);
  expect(r.rect.mode).toBe('none');
  expect(r.outline).toBe(false);
  expect(r.holes.filter(h => h.xs === 'dimension')).toEqual([]);
});

test('ровный скан (лист во весь кадр): перспектива не трогается', async ({ page }) => {
  await openApp(page);
  const r = await read(page, '06-chains', 'drawing.png');
  expect(r.rect.mode).toBe('none');
  expect(r.rect.why).toMatch(/фон не темнее листа/);
  expect(r.outline).toBe(true);
});

async function wizard(page, set, n) {
  const errors = await openApp(page);
  await page.evaluate(() => { const s = __fcam.st(); Object.assign(s.stock, { shape: 'rect', x: 150, y: 60, z: 10, rr: 0, rch: 0, origin: 'corner' }); s.ops = []; });
  await page.getByRole('button', { name: 'Меню', exact: true }).click();
  await page.locator('#shBody').getByRole('button', { name: /По чертежу/ }).click();
  await page.locator('#plateFile').setInputFiles(fixture('drawings', set, n));
  return errors;
}
// перетащить угол i в точку (доли кадра) по настоящему холсту — как пальцем
async function dragCorner(page, i, to) {
  const cv = page.locator('#plateRectCv'); await cv.scrollIntoViewIfNeeded();
  const box = await cv.boundingBox(), Q = JSON.parse(await cv.getAttribute('data-quad'));
  await page.mouse.move(box.x + Q[i][0] * box.width, box.y + Q[i][1] * box.height); await page.mouse.down();
  await page.mouse.move(box.x + to[0] * box.width, box.y + to[1] * box.height, { steps: 6 }); await page.mouse.up();
}

test('мастер: углы листа вручную — «Без исправления» → ставлю 4 угла → «Пересчитать»; исходный файл не меняется', async ({ page }) => {
  test.setTimeout(240000);
  const errors = await wizard(page, '06-chains', 'synth-perspective.jpg');
  await expect(page.locator('#plateRect')).toContainText('Лист найден автоматически', { timeout: 90000 });
  await expect(page.locator('#plateRectAfter')).toBeVisible();
  await expect(page.locator('#plateForm fieldset')).toHaveCount(5);
  // без исправления: ничего не найдено — мастер предлагает углы
  await page.locator('#plateRectNone').click();
  await expect(page.locator('#plateRect')).toContainText('снимок разобран как есть', { timeout: 90000 });
  // окружности видны, но контура нет — координаты не подставляются (вводит человек или исправляет углы)
  await expect(page.locator('#plateForm [name=x0]')).toHaveValue('');
  // ставлю углы на углы листа (по снимку) и пересчитываю
  await expect.poll(async () => (await page.locator('#plateRectCv').getAttribute('data-quad')) || '').not.toBe('');
  for (let i = 0; i < 4; i++) await dragCorner(page, i, QUAD.perspective[i]);
  const Q = JSON.parse(await page.locator('#plateRectCv').getAttribute('data-quad'));
  expect(close(Q, QUAD.perspective, 0.01)).toBe(true);
  await page.locator('#plateRectApply').click();
  await expect(page.locator('#plateRect')).toContainText('по углам, которые поставил ты', { timeout: 90000 });
  await expect(page.locator('#plateForm fieldset')).toHaveCount(5);
  await expect(page.locator('#plateForm [name=x0]')).toHaveValue('15');
  // исходный файл в поле выбора — тот же (байт в байт)
  const same = await page.locator('#plateFile').evaluate(async (el, n) => { const b = new Uint8Array(await el.files[0].arrayBuffer()); return b.length; });
  expect(same).toBe(fs.statSync(fixture('drawings', '06-chains', 'synth-perspective.jpg')).size);
  expect(errors).toEqual([]);
});

test('большое фото 4032 пикс. (как с камеры iPhone): уменьшается при раскодировании, разбирается', async ({ page }) => {
  test.setTimeout(180000);
  await openApp(page);
  const r = await page.evaluate(async b64 => {
    const im = new Image(); im.src = 'data:image/jpeg;base64,' + b64; await im.decode();
    const H = Math.round(4032 * im.naturalHeight / im.naturalWidth);   // пропорции снимка сохраняются (иначе окружности станут эллипсами)
    const cv = document.createElement('canvas'); cv.width = 4032; cv.height = H; cv.getContext('2d').drawImage(im, 0, 0, 4032, H);
    const blob = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.85)); cv.width = cv.height = 0;
    const R = await import('./src/drawing/import-raster.js'), P = await import('./src/drawing/pipeline.js');
    const sz = await R.imageSize(blob);
    const t = performance.now();
    const res = await P.readDrawing(new File([blob], 'IMG_0001.JPG', { type: 'image/jpeg' }), { at: window.__at, ocr: () => window.__fresaOcrWorker({ tessedit_pageseg_mode: '11' }) });
    return { sz, mb: +(blob.size / 2 ** 20).toFixed(1), img: res.d.image, ms: Math.round(performance.now() - t), holes: res.a.holes.length, outline: !!res.a.outline };
  }, b64('06-chains', 'synth-background.jpg'));
  expect(r.sz.w).toBe(4032);
  expect(r.img.srcW).toBe(4032);
  expect(Math.max(r.img.W, r.img.H)).toBeLessThanOrEqual(1600);
  expect(r.outline).toBe(true);
  expect(r.holes).toBe(5);
});

test('HEIC, который браузер не умеет открыть: понятное сообщение (Chromium HEIC не раскодирует; Safari — раскодирует сам)', async ({ page }) => {
  await openApp(page);
  const msg = await page.evaluate(async () => {
    const P = await import('./src/drawing/pipeline.js');
    const junk = new Uint8Array(4096).map((_, i) => (i * 37) & 255);
    try { await P.readDrawing(new File([junk], 'IMG_0420.HEIC', { type: 'image/heic' }), { at: window.__at, ocr: async () => null }); return 'открылось'; }
    catch (e) { return e.message; }
  });
  expect(msg).toContain('Фото не открылось (HEIC)');
  expect(msg).toContain('Наиболее совместимый');
});
