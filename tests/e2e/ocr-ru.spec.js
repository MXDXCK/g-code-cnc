// Русские надписи на картинках: распознавание тем же конвейером, что в мастере (eng + русский проход), и привязка к элементам.
// Картинки надписей (fixtures/ocr-phrases) — искусственные: шрифт не ГОСТ 2.304, искажения нарисованы программой.
// Пороги — замер 21.11.2026 (верно на чистых 24 из 30); тест ловит ухудшение, а не подтверждает заранее заданный ответ.
const { test, expect } = require('playwright/test');
const fs = require('fs'), path = require('path');
const { openApp, FIX, fixture } = require('../helpers');

const NUM = ['linear', 'dia', 'rad', 'thick', 'depth', 'chamfer', 'thread'];
const MIN = { clean: 22, small: 21, blur: 21, 'low-contrast': 19, skew: 17, 'shadow-noise': 13 };

test('надписи: «Толщина 10», «4 отв. Ø8», «Глубина 5», «Фаска 1×45°», «R8», «Ø10H7», допуски — качество по искажениям', async ({ page }) => {
  test.setTimeout(600000);
  await openApp(page);
  const E = JSON.parse(fs.readFileSync(path.join(FIX, 'ocr-phrases', 'expected.json')));
  const res = await page.evaluate(async items => {
    const R = await import('./src/drawing/import-raster.js'), D = await import('./src/drawing/dimtext.js'), out = [];
    const w = await window.__fresaOcrWorker({ tessedit_pageseg_mode: '11' });
    for (const it of items) {
      const blob = await (await fetch('/tests/fixtures/ocr-phrases/' + it.file)).blob();
      const r = await R.importRaster(blob, { at: window.__at, ocr: w, ocrRu: () => window.__fresaOcrWorker({ tessedit_pageseg_mode: '11' }, null, 'rus+eng') });
      const txt = r.texts.slice().sort((a, b) => Math.abs(a.y - b.y) > Math.max(a.h, b.h) / 2 ? b.y - a.y : a.x - b.x).map(t => t.s).join(' ');
      const p = D.parseDimText(txt), e = D.parseDimText(it.text);
      out.push({ v: it.variant, text: it.text, got: txt, ok: p.kind === e.kind && p.value === e.value && p.count === e.count, gk: p.kind, gv: p.value, ev: e.value, ek: e.kind });
    }
    await w.terminate(); return out;
  }, E.items);
  const by = {}; let danger = [];
  for (const r of res) {
    (by[r.v] ||= { ok: 0, n: 0 }).n++; if (r.ok) by[r.v].ok++;
    if (NUM.includes(r.gk) && !(r.gk === r.ek && r.gv === r.ev)) danger.push(`${r.v}: «${r.text}» → «${r.got}»`);
  }
  console.log(JSON.stringify(by), '\nчисло с видом размера, но неверное:', danger.length, danger.join(' | '));
  for (const [v, m] of Object.entries(MIN)) expect(by[v].ok, v).toBeGreaterThanOrEqual(m);
  // известная беда: Ø перед «20» читается как «2» («220 +0,021»). На чертеже такое число не сходится с геометрией и
  // помечается спорным (матрица: неверных «по размеру» — 0); здесь — следим, чтобы таких случаев не стало больше
  expect(danger.length).toBeLessThanOrEqual(12);
});

// привязка надписи к элементу чертежа (фото, PNG)
async function readPng(page, set) {
  return page.evaluate(async b64 => {
    const P = await import('./src/drawing/pipeline.js');
    const r = await P.readDrawing(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'd.png', { type: 'image/png' }),
      { at: window.__at, ocr: () => window.__fresaOcrWorker({ tessedit_pageseg_mode: '11' }), ocrRu: () => window.__fresaOcrWorker({ tessedit_pageseg_mode: '11' }, null, 'rus+eng') });
    const a = r.a;
    return { thick: a.thickness, depth: a.depthTexts.map(t => t.text), holes: a.holes.map(h => ({ d: h.d.value, ds: h.d.source })),
      corners: a.outline ? a.outline.corners.map(c => ({ kind: c.kind, r: c.r && c.r.value, rs: c.r && c.r.source })) : null, unassigned: a.unassigned.map(t => t.text || t.s) };
  }, fs.readFileSync(fixture('drawings', set, 'drawing.png')).toString('base64'));
}
test('привязка на фото: «Карман глубина 5» — подсказка глубины; «R8» — к скруглённому углу; «2 отв. Ø10H7» — к двум отверстиям', async ({ page }) => {
  test.setTimeout(240000);
  await openApp(page);
  const p03 = await readPng(page, '03-pocket');
  expect(p03.depth).toContain('Карман глубина 5');
  // «R8» стоит на полке выноски над «2 отв. Ø8»: на картинке OCR его пока не читает (K-21) — тогда радиус только «≈ измерено»,
  // но «по размеру» с другим числом быть не должно; в PDF (текст векторный) — привязывается к углу
  const p02 = await readPng(page, '02-contour-radii');
  for (const c of p02.corners.filter(c => c.rs === 'dimension' && c.kind === 'fillet')) expect(c.r).toBe(8);
  const pdf02 = await page.evaluate(async b64 => {
    const P = await import('./src/drawing/pipeline.js'), I = await import('./src/drawing/import-pdf.js');
    const r = await P.readDrawing(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'd.pdf', { type: 'application/pdf' }), { at: window.__at, pdfjs: () => I.loadPdfjs(false) });
    return r.a.outline.corners.filter(c => c.kind === 'fillet' && c.r && c.r.source === 'dimension').map(c => c.r.value);
  }, fs.readFileSync(fixture('drawings', '02-contour-radii', 'drawing.pdf')).toString('base64'));
  expect(pdf02).toContain(8);
  const p07 = await readPng(page, '07-tolerances');
  expect(p07.holes.map(h => [h.d, h.ds])).toEqual([[10, 'dimension'], [10, 'dimension']]);
});
