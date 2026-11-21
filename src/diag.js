// «Проверка устройства»: что умеет этот браузер / телефон для Fresa — без сервера и без отправки данных.
// Отчёт остаётся на устройстве: его можно скопировать, поделиться им или скачать файлом и вставить в чат вручную.
// Проверки не трогают проект пользователя (заготовку, операции, программу): всё создаётся отдельно и удаляется.

const T0 = () => performance.now();
const ms = t => Math.round(performance.now() - t);
const mb = b => (b / 2 ** 20).toFixed(b > 100 * 2 ** 20 ? 0 : 1) + ' МБ';

/** Одна проверка: имя, функция → {ok:true|false|null, text}. null — «нет данных / не поддерживается браузером». */
async function check(name, fn) {
  const t = T0();
  try { const r = await fn(); return { name, ...r, ms: ms(t) }; }
  catch (e) { return { name, ok: false, text: 'ошибка: ' + (e && e.message || e), ms: ms(t) }; }
}

function device() {
  const ua = navigator.userAgent, ios = /OS (\d+)_(\d+)(?:_(\d+))? like Mac OS X/.exec(ua);
  const standalone = navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  return {
    ok: true,
    text: [
      /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : navigator.platform || '—',
      ios ? `iOS по строке браузера: ${ios[1]}.${ios[2]}${ios[3] ? '.' + ios[3] : ''} (Safari может показывать «замороженную» версию — сверь с Настройками)` : '',
      `экран ${screen.width}×${screen.height}, плотность ×${devicePixelRatio}`,
      `ядер: ${navigator.hardwareConcurrency || '—'}`,
      standalone ? 'запущено как приложение (на экране «Домой»)' : 'открыто во вкладке браузера',
      navigator.onLine ? 'сеть есть' : 'сети нет',
    ].filter(Boolean).join(' · '),
    ua,
  };
}

async function storage() {
  const out = [];
  if (navigator.storage && navigator.storage.estimate) {
    const e = await navigator.storage.estimate(); out.push(`занято ${mb(e.usage || 0)} из доступных ${mb(e.quota || 0)}`);
  } else out.push('объём хранилища браузер не сообщает');
  if (navigator.storage && navigator.storage.persisted) out.push((await navigator.storage.persisted()) ? 'данные защищены от автоочистки' : 'данные НЕ защищены от автоочистки (Safari может удалить их, если долго не открывать; установка на экран «Домой» помогает)');
  return { ok: true, text: out.join(' · ') };
}

async function idb() {
  const S = await import('./storage/idb.js');
  await S.open(); if (!S.status.available) return { ok: false, text: 'IndexedDB недоступна — исходники чертежей не сохраняются' };
  const big = new Uint8Array(5 * 2 ** 20); for (let i = 0; i < big.length; i += 4096) big[i] = i & 255;
  const id = 'diag-' + Date.now(), t = T0();
  await S.putBlob(id, new Blob([big]), { name: 'diag.bin' });
  const back = await S.getBlob(id); const ok = back && back.size === big.length;
  await S.del('blobs', id).catch(() => {});
  try { const k = await S.keys('blobs'); for (const x of k) if (String(x).startsWith('diag-')) await S.del('blobs', x).catch(() => {}); } catch (e) { /* нет */ }
  return { ok, text: ok ? `запись и чтение 5 МБ — ${ms(t)} мс` : 'файл не прочитался обратно' };
}

/** Самый большой холст, который реально рисуется (на iPhone есть предел площади холста). */
function canvasLimit() {
  const sizes = [[2048, 2048], [4096, 4096], [4096, 6144], [6144, 6144], [8192, 8192]];
  let best = null;
  for (const [w, h] of sizes) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d'); let ok = false;
    if (x) { x.fillStyle = '#ff0000'; x.fillRect(w - 2, h - 2, 2, 2); try { ok = x.getImageData(w - 1, h - 1, 1, 1).data[0] === 255; } catch (e) { ok = false; } }
    c.width = c.height = 0;
    if (!ok) break; best = [w, h];
  }
  return { ok: !!best, text: best ? `рисуется холст до ${best[0]}×${best[1]} (${(best[0] * best[1] / 1e6).toFixed(0)} Мп). Fresa разбирает фото не больше 1600 пикс. по стороне` : 'даже 2048×2048 не рисуется' };
}

function memory() {
  const out = [];
  if (navigator.deviceMemory) out.push(`ОЗУ устройства ≈ ${navigator.deviceMemory} ГБ (браузер округляет)`);
  if (performance.memory) out.push(`память страницы: ${mb(performance.memory.usedJSHeapSize)} из ${mb(performance.memory.jsHeapSizeLimit)}`);
  // аккуратная проба: 8 × 32 МБ, сразу освобождается (больше не берём — Safari может закрыть страницу)
  const t = T0(), A = []; let got = 0;
  try { for (let i = 0; i < 8; i++) { const a = new Float32Array(8 * 2 ** 20); a[a.length - 1] = i; A.push(a); got += a.byteLength; } } catch (e) { /* предел */ }
  A.length = 0;
  out.push(`выделено и освобождено ${mb(got)} за ${ms(t)} мс`);
  if (!navigator.deviceMemory && !performance.memory) out.push('Safari не сообщает объём памяти — это нормально');
  return { ok: got >= 128 * 2 ** 20, text: out.join(' · ') };
}

function wasm() {
  if (typeof WebAssembly !== 'object') return { ok: false, text: 'WebAssembly нет — распознавание фото работать не будет' };
  // минимальный модуль с командой SIMD (v128.const) — проверка без загрузки чего-либо
  const simd = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 22, 1, 20, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 11]));
  const threads = typeof SharedArrayBuffer === 'function' && window.crossOriginIsolated === true;
  return { ok: true, text: `WebAssembly есть · SIMD: ${simd ? 'да (распознавание быстрее)' : 'нет'} · потоки: ${threads ? 'да' : 'нет (страница без изоляции — для Fresa не нужно)'}` };
}

async function webgpu() {
  if (!navigator.gpu) return { ok: null, text: 'WebGPU нет — для Fresa не нужен (нужен только для нейросети в браузере)' };
  const a = await navigator.gpu.requestAdapter(); if (!a) return { ok: null, text: 'WebGPU есть, но видеоадаптер не выдан' };
  const info = a.info || (a.requestAdapterInfo ? await a.requestAdapterInfo() : {}), L = a.limits || {};
  const f16 = a.features && a.features.has && a.features.has('shader-f16');
  return { ok: true, text: `WebGPU есть · ${[info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'адаптер'} · буфер до ${L.maxBufferSize ? mb(L.maxBufferSize) : '—'} · хранилище в шейдере до ${L.maxStorageBufferBindingSize ? mb(L.maxStorageBufferBindingSize) : '—'} · f16: ${f16 ? 'да' : 'нет'}` };
}

async function webgl3d() {
  const THREE = await import('three');
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 200;
  let r; try { r = new THREE.WebGLRenderer({ canvas: cv, antialias: false }); } catch (e) { return { ok: false, text: '3D (WebGL) не запускается: ' + e.message }; }
  const gl = r.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const name = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  // сетка как у 3D-симуляции детали: 256×256 ячеек ≈ 130 тыс. треугольников
  const g = new THREE.PlaneGeometry(10, 10, 256, 256), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 3) * Math.cos(p.getY(i) * 2) * 0.3);
  g.computeVertexNormals();
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(45, 1.6, 0.1, 100), mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x8899aa }));
  scene.add(mesh, new THREE.HemisphereLight(0xffffff, 0x333333, 1)); cam.position.set(0, -12, 10); cam.lookAt(0, 0, 0);
  const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  let t = T0(); r.render(scene, cam); gl.finish(); const first = ms(t);                 // первый кадр — сборка шейдеров
  t = T0(); let n = 0;
  while (performance.now() - t < 1500 && n < 600) { mesh.rotation.z += 0.02; r.render(scene, cam); gl.finish(); n++; if (n % 5 === 0) await new Promise(res => setTimeout(res, 0)); }
  const fps = n / ((performance.now() - t) / 1000);
  g.dispose(); mesh.material.dispose(); r.dispose(); cv.width = cv.height = 0;
  return { ok: fps >= 10, text: `${name || 'WebGL'} · текстура до ${maxTex} · первый кадр ${first} мс · сетка 130 тыс. треугольников: ${fps.toFixed(0)} кадров/с` };
}

/** Большое фото как с камеры: раскодирование сразу уменьшенным (без полноразмерной копии в памяти). */
async function bigPhoto() {
  const W = 4032, H = 3024, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'); x.fillStyle = '#eee'; x.fillRect(0, 0, W, H); x.strokeStyle = '#111'; x.lineWidth = 8; x.strokeRect(800, 600, 2400, 1800);
  let t = T0(); const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.85)); c.width = c.height = 0; const enc = ms(t);
  t = T0(); let bm, how = 'с уменьшением';
  try { bm = await createImageBitmap(blob, { resizeWidth: 1600, resizeQuality: 'high' }); } catch (e) { how = 'без уменьшения (браузер не умеет)'; bm = await createImageBitmap(blob); }
  const dec = ms(t), dims = `${bm.width}×${bm.height}`; bm.close && bm.close();
  return { ok: true, text: `фото 12 Мп (${mb(blob.size)}): создано за ${enc} мс, раскодировано ${how} в ${dims} за ${dec} мс` };
}

/** Распознавание надписей (тот же конвейер, что в «По чертежу»): английский и русский проходы. */
async function ocr(ctx) {
  const c = document.createElement('canvas'); c.width = 900; c.height = 260;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 900, 260); x.fillStyle = '#111'; x.font = 'italic 44px sans-serif';
  x.fillText('Толщина 10', 40, 90); x.fillText('4 отв. Ø8', 470, 90); x.fillText('Глубина 5', 40, 200); x.fillText('R8', 470, 200);
  const blob = await new Promise(res => c.toBlob(res, 'image/png')); c.width = c.height = 0;
  const R = await import('./drawing/import-raster.js');
  let t = T0(); const w = await ctx.ocrWorker(); const load = ms(t);
  t = T0();
  let r; try { r = await R.importRaster(blob, { at: ctx.at, ocr: w, ocrRu: ctx.ocrWorkerRu }); } finally { w.terminate && await w.terminate(); }
  const run = ms(t), texts = r.texts.map(q => q.s), want = ['Толщина 10', '4 отв. Ø8', 'Глубина 5', 'R8'], hit = want.filter(s => texts.includes(s));
  return { ok: hit.length >= 3, text: `загрузка ${load} мс, два прохода ${run} мс · прочитано ${hit.length} из 4: ${texts.map(s => '«' + s + '»').join(' ')}` };
}

async function pdf(ctx) {
  const t = T0(); const lib = await ctx.pdfjs(); return { ok: !!lib, text: `pdf.js ${lib && lib.version || ''} загружен за ${ms(t)} мс` };
}

/** Что из нужного для работы без сети уже лежит в кэше браузера. */
async function offline() {
  if (!('serviceWorker' in navigator)) return { ok: false, text: 'service worker нет — без сети не откроется' };
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return { ok: false, text: 'офлайн-кэш не установлен (откройте Fresa с интернетом)' };
  if (!window.caches) return { ok: false, text: 'Cache Storage нет' };
  const names = await caches.keys(), urls = [];
  for (const n of names) for (const r of await (await caches.open(n)).keys()) urls.push(r.url);
  const has = re => urls.some(u => re.test(u));
  const parts = [['страница', /index\.html$/], ['3D (three.js)', /three\.module\.js/], ['распознавание (Tesseract)', /tesseract(\.min)?\.js|worker\.min\.js/],
    ['ядро распознавания', /tesseract-core.*\.(js|wasm)/], ['словарь eng', /eng\.traineddata/], ['словарь rus', /rus\.traineddata/], ['PDF (pdf.js)', /pdf(\.min)?\.mjs|pdf\.min\.js/]];
  const miss = parts.filter(([, re]) => !has(re)).map(([n]) => n);
  return { ok: !miss.length, text: `кэш: ${urls.length} файлов · ${miss.length ? 'нет: ' + miss.join(', ') + ' — нажми «Подготовить к работе без интернета»' : 'всё нужное для работы без сети на месте'}`, missing: miss };
}

/** Подготовить офлайн: один раз загрузить всё, что нужно для фото и PDF (service worker сохранит в кэш). */
export async function prepareOffline(ctx, say = () => {}) {
  say('Загружаю распознавание (английский словарь)…'); const w = await ctx.ocrWorker(); await w.terminate();
  say('Загружаю русский словарь…'); const w2 = await ctx.ocrWorkerRu(); await w2.terminate();
  say('Загружаю PDF…'); await ctx.pdfjs();
  say('Готово');
}

export const CHECKS = [
  ['Устройство', device], ['Хранилище', storage], ['IndexedDB', idb], ['Холст (большие фото)', canvasLimit], ['Память', memory],
  ['WebAssembly', wasm], ['WebGPU', webgpu], ['3D', webgl3d], ['Большое фото', bigPhoto], ['Распознавание надписей', ocr], ['PDF', pdf], ['Без интернета', offline],
];

/** Запустить проверки по очереди; onItem(r) — после каждой. */
export async function runAll(ctx, onItem = () => {}, only = null) {
  const res = [];
  for (const [name, fn] of CHECKS) { if (only && !only.includes(name)) continue; const r = await check(name, () => fn(ctx)); res.push(r); onItem(r); }
  return res;
}

export function report(res, ctx) {
  const mark = r => r.ok === true ? '✓' : r.ok === false ? '✗' : '—';
  const d = res.find(r => r.name === 'Устройство');
  return [`Fresa ${ctx.version}${ctx.build ? ' · ' + ctx.build : ''} — проверка устройства, ${new Date().toLocaleString('ru-RU')}`,
    ...res.map(r => `${mark(r)} ${r.name} (${r.ms} мс): ${r.text}`),
    d && d.ua ? 'Браузер: ' + d.ua : '',
    'Отчёт составлен на устройстве и никуда не отправлялся.'].filter(Boolean).join('\n');
}

/** Проверить своё фото (в т. ч. HEIC с камеры iPhone): раскодирование и размер — без отправки куда-либо. */
export async function photoCheck(file) {
  const t = T0(), out = [`файл «${file.name}», ${file.type || 'тип не указан'}, ${mb(file.size)}`];
  let bm = null, err = '';
  try { bm = await createImageBitmap(file); } catch (e) { err = e.message || String(e); }
  if (bm) { out.push(`раскодировано: ${bm.width}×${bm.height} за ${ms(t)} мс`); bm.close && bm.close(); return { ok: true, text: out.join(' · ') }; }
  // запасной путь — через <img> (так Safari открывает HEIC, если createImageBitmap не умеет)
  const url = URL.createObjectURL(file);
  try { const im = new Image(); im.src = url; await im.decode(); out.push(`раскодировано через изображение: ${im.naturalWidth}×${im.naturalHeight}`); return { ok: true, text: out.join(' · ') }; }
  catch (e) { out.push('не раскодировано' + (err ? ' (' + err + ')' : '') + ' — пришли фото как JPG'); return { ok: false, text: out.join(' · ') }; }
  finally { URL.revokeObjectURL(url); }
}
