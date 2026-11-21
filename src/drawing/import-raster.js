import { findSheet, warp } from './rectify.js';
// Фото / скан чертежа → отрезки, окружности, надписи (в пикселях, ось Y вверх) — без нейросети.
// Линии: адаптивный порог и утоньшение из автообводки Fresa (window.__at.atLines), отрезки — Дуглас–Пекер.
// Окружности: голосование краёв (Хаф) + проверка, что кольцо чернил обходит ≥ 75% окружности; центр уточняется по скелету.
// Надписи: Tesseract (уже есть в приложении), режим «разреженный текст» + второй проход для повёрнутых на 90°.
// Перспектива: лист ищется на фоне и распрямляется (rectify.js); углы можно задать вручную. Освещение выравнивается.
// Надписи: eng (числа, Ø) + rus+eng (русские слова).

const rdp = (P, eps) => {
  if (P.length < 3) return P;
  let iMax = 0, dMax = 0; const [a, b] = [P[0], P[P.length - 1]], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
  for (let i = 1; i < P.length - 1; i++) { const d = Math.abs((b[0] - a[0]) * (a[1] - P[i][1]) - (a[0] - P[i][0]) * (b[1] - a[1])) / L; if (d > dMax) { dMax = d; iMax = i; } }
  return dMax > eps ? rdp(P.slice(0, iMax + 1), eps).slice(0, -1).concat(rdp(P.slice(iMax), eps)) : [a, b];
};
function fitC(P) {
  const n = P.length; if (n < 5) return null; let sx = 0, sy = 0; for (const p of P) { sx += p[0]; sy += p[1]; } const mx = sx / n, my = sy / n;
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const p of P) { const u = p[0] - mx, v = p[1] - my; suu += u * u; svv += v * v; suv += u * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u; }
  const det = suu * svv - suv * suv; if (Math.abs(det) < 1e-9) return null;
  const b1 = (suuu + suvv) / 2, b2 = (svvv + svuu) / 2, uc = (b1 * svv - b2 * suv) / det, vc = (suu * b2 - suv * b1) / det;
  const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / n), cx = uc + mx, cy = vc + my;
  let e = 0; for (const p of P) { const d = Math.hypot(p[0] - cx, p[1] - cy) - r; e += d * d; }
  return { cx, cy, r, rms: Math.sqrt(e / n) };
}

/**
 * Склеить куски скелета. Трассировщик автообводки рвёт наклонные линии и дуги на «ступеньки» по 1–3 пикселя;
 * здесь кусок продолжается соседним (концы ≤ 2 пикс.), который лучше всего сохраняет направление (≤ 35°).
 * На перекрёстках линия идёт прямо, ответвление остаётся отдельным куском.
 */
function linkPieces(pieces) {
  const key = (x, y) => Math.round(x) + ',' + Math.round(y), grid = new Map();
  pieces.forEach((P, i) => { for (const k of [0, 1]) { const p = k ? P[P.length - 1] : P[0], kk = key(p[0], p[1]); if (!grid.has(kk)) grid.set(kk, []); grid.get(kk).push([i, k]); } });
  const used = new Uint8Array(pieces.length), out = [];
  const extend = chain => {
    for (;;) {
      const e = chain[chain.length - 1], back = chain[Math.max(0, chain.length - 12)];
      let best = null, bs = Infinity;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const L = grid.get(key(e[0] + dx, e[1] + dy)); if (!L) continue;
        for (const [j, k] of L) {
          if (used[j]) continue;
          const Q = pieces[j], far = k ? Q[0] : Q[Q.length - 1], gap = Math.hypot(dx, dy);
          let ang = 0;
          if (chain.length >= 4) {
            const v1 = [e[0] - back[0], e[1] - back[1]], v2 = [far[0] - back[0], far[1] - back[1]];
            const n1 = Math.hypot(...v1), n2 = Math.hypot(...v2); if (n2 < 1e-9) continue;
            ang = Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2 || 1))));
            if (ang > 0.6) continue;
          }
          const sc = gap + 10 * ang; if (sc < bs) { bs = sc; best = [j, k]; }
        }
      }
      if (!best) return;
      const [j, k] = best; used[j] = 1; const Q = k ? [...pieces[j]].reverse() : pieces[j];
      for (const q of Q) { const l = chain[chain.length - 1]; if (q[0] !== l[0] || q[1] !== l[1]) chain.push(q); }
    }
  };
  const order = pieces.map((_, i) => i).sort((a, b) => pieces[b].length - pieces[a].length);
  for (const i of order) { if (used[i]) continue; used[i] = 1; const chain = [...pieces[i]]; extend(chain); chain.reverse(); extend(chain); out.push(chain); }
  return out;
}

/** Угол наклона по длинным отрезкам: взвешенная по длине медиана угла к ближайшей оси (−45°…45°). */
function estimateSkew(segs, minLen) {
  const A = [];
  for (const g of segs) {
    const L = Math.hypot(g.x2 - g.x1, g.y2 - g.y1); if (L < minLen) continue;
    let a = Math.atan2(g.y2 - g.y1, g.x2 - g.x1); while (a > Math.PI / 4) a -= Math.PI / 2; while (a <= -Math.PI / 4) a += Math.PI / 2;
    A.push([a, L]);
  }
  if (A.length < 3) return 0;
  A.sort((p, q) => p[0] - q[0]); const tot = A.reduce((t, x) => t + x[1], 0); let acc = 0;
  for (const [a, L] of A) { acc += L; if (acc >= tot / 2) return a; }
  return 0;
}

/** Размер картинки по заголовку JPEG/PNG — без раскодирования (чтобы большое фото сразу уменьшать при раскодировании). */
export async function imageSize(blob) {
  const b = new Uint8Array(await blob.slice(0, 256 * 1024).arrayBuffer());
  if (b[0] === 0x89 && b[1] === 0x50) return { w: (b[16] << 24 | b[17] << 16 | b[18] << 8 | b[19]) >>> 0, h: (b[20] << 24 | b[21] << 16 | b[22] << 8 | b[23]) >>> 0 };
  if (b[0] === 0xFF && b[1] === 0xD8) for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xFF) { i++; continue; } const m = b[i + 1], len = b[i + 2] << 8 | b[i + 3];
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { w: b[i + 7] << 8 | b[i + 8], h: b[i + 5] << 8 | b[i + 6] };
    i += 2 + len;
  }
  return null;
}

/**
 * Раскодировать фото сразу уменьшенным (≤ maxSide по большей стороне; на iPhone полноразмерное фото 12–48 Мп
 * в памяти — 50–200 МБ на копию). Возвращает яркость (одна копия) и размеры; растровая картинка сразу освобождается.
 */
async function decode(blob, maxSide) {
  const sz = await imageSize(blob).catch(() => null);
  let bm = null;
  if (sz && Math.max(sz.w, sz.h) > maxSide * 1.05) {
    const k0 = maxSide / Math.max(sz.w, sz.h);
    try { bm = await createImageBitmap(blob, { resizeWidth: Math.round(sz.w * k0), resizeQuality: 'high' }); } catch (e) { bm = null; }
  }
  if (!bm) try { bm = await createImageBitmap(blob); } catch (e) {
    // запасной путь: через <img> (так браузер иногда открывает то, что не умеет createImageBitmap, например HEIC)
    const url = URL.createObjectURL(blob);
    try { const im = new Image(); im.src = url; await im.decode(); bm = im; }
    catch (e2) { throw new Error('Фото не открылось' + (/heic|heif/i.test(blob.type || blob.name || '') ? ' (HEIC). В настройках камеры iPhone выбери «Наиболее совместимый» или пришли фото как JPG' : '') + '.'); }
    finally { setTimeout(() => URL.revokeObjectURL(url), 0); }
  }
  if (bm.naturalWidth) { bm = { width: bm.naturalWidth, height: bm.naturalHeight, img: bm }; }
  const srcW = sz ? sz.w : bm.width, srcH = sz ? sz.h : bm.height;
  const k = Math.min(1, maxSide / Math.max(bm.width, bm.height));
  const W = Math.round(bm.width * k), H = Math.round(bm.height * k), cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d', { willReadFrequently: true }); c.fillStyle = '#fff'; c.fillRect(0, 0, W, H); c.drawImage(bm.img || bm, 0, 0, W, H);
  if (bm.close) bm.close();
  const d = c.getImageData(0, 0, W, H).data, g = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) g[i] = 0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2];
  cv.width = cv.height = 0;                                                       // освободить память холста
  return { g, W, H, k: W / Math.max(1, srcW), srcW, srcH };
}

/** Серый холст из яркости (для OCR и миниатюры). */
function grayCanvas(g, W, H, maxSide = 0) {
  const s = maxSide ? Math.min(1, maxSide / Math.max(W, H)) : 1, w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s));
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const c = cv.getContext('2d', { willReadFrequently: true }), id = c.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = g[Math.min(H - 1, Math.floor(y / s)) * W + Math.min(W - 1, Math.floor(x / s))], o = 4 * (y * w + x); id.data[o] = id.data[o + 1] = id.data[o + 2] = v; id.data[o + 3] = 255; }
  c.putImageData(id, 0, 0); return cv;
}

/** Выровнять освещение: яркость бумаги оценивается максимумом по крупным клеткам (чернила тёмные и тонкие), сглаживается
 *  и делится — тени, виньетка и неравномерный свет пропадают, линии остаются. На ровном скане почти ничего не меняет. */
export function flatten(g, W, H) {
  const B = Math.max(16, Math.round(Math.max(W, H) / 40)), nx = Math.ceil(W / B), ny = Math.ceil(H / B), M = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v = []; for (let y = j * B; y < Math.min(H, (j + 1) * B); y += 2) for (let x = i * B; x < Math.min(W, (i + 1) * B); x += 2) v.push(g[y * W + x]);
    v.sort((a, b) => b - a); M[j * nx + i] = v[Math.floor(v.length * 0.1)] || 255;    // 90-й перцентиль: «бумага», не одиночный блик
  }
  // сгладить (3×3 максимум, затем среднее) — чтобы клетка, целиком занятая линией, не стала «бумагой»
  const M2 = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { let m = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < nx && b < ny) m = Math.max(m, M[b * nx + a]); } M2[j * nx + i] = m; }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { let s = 0, n = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < nx && b < ny) { s += M2[b * nx + a]; n++; } } M[j * nx + i] = s / n; }
  for (let y = 0; y < H; y++) {
    const fy = Math.min(ny - 1.001, Math.max(0, y / B - 0.5)), j0 = Math.floor(fy), ty = fy - j0;
    for (let x = 0; x < W; x++) {
      const fx = Math.min(nx - 1.001, Math.max(0, x / B - 0.5)), i0 = Math.floor(fx), tx = fx - i0;
      const bg = (M[j0 * nx + i0] * (1 - tx) + M[j0 * nx + i0 + 1] * tx) * (1 - ty) + (M[(j0 + 1) * nx + i0] * (1 - tx) + M[(j0 + 1) * nx + i0 + 1] * tx) * ty;
      g[y * W + x] = Math.min(255, 255 * g[y * W + x] / Math.max(40, bg));
    }
  }
}

/** Распознать слова с рамками; второй проход — картинка, повёрнутая на 90°, для вертикальных размеров. */
async function ocrWords(cv, worker) {
  const out = [];
  const run = async (canvas, back) => {
    const { data } = await worker.recognize(canvas);
    for (const w of data.words || []) {
      const t = (w.text || '').trim(); if (!t || w.confidence < 30) continue;
      const b = w.bbox; out.push({ ...back(b), s: t, conf: w.confidence / 100 });
    }
  };
  const W = cv.width, H = cv.height;
  await run(cv, b => ({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, ang: 0 }));
  const r = document.createElement('canvas'); r.width = H; r.height = W; const c = r.getContext('2d');
  c.translate(H, 0); c.rotate(Math.PI / 2); c.drawImage(cv, 0, 0);                 // поворот по часовой: текст «снизу вверх» становится горизонтальным
  await run(r, b => ({ x0: b.y0, y0: H - b.x1, x1: b.y1, y1: H - b.x0, ang: 90 })); // рамка обратно в исходные координаты
  return out;
}

/** Склеить соседние слова одной строки и поправить типичные ошибки OCR в обозначении диаметра. */
const KEY_RU = /толщ|глуб|сквозн|фаск|карман|паз|отв|радиус|неуказ/i;
function phrases(words, ru = false) {
  // вдоль строки: для 0° — x растёт; для 90° (текст снизу вверх) — y убывает
  const ws = words.map(w => ({ ...w, h: w.ang ? w.x1 - w.x0 : w.y1 - w.y0 }));
  const along = w => w.ang ? -w.y1 : w.x0, alongEnd = w => w.ang ? -w.y0 : w.x1, across = w => w.ang ? (w.x0 + w.x1) / 2 : (w.y0 + w.y1) / 2;
  ws.sort((a, b) => a.ang - b.ang || along(a) - along(b));
  const out = [];
  for (const w of ws) {
    let L = null, best = Infinity;
    for (const o of out) {
      if (o.ang !== w.ang) continue; const gap = along(w) - alongEnd(o), h = Math.max(o.h, w.h);
      if (Math.abs(across(o) - across(w)) < 0.5 * h && gap > -0.3 * h && gap < 1.2 * h && gap < best) { best = gap; L = o; }
    }
    if (L) { L.s += ' ' + w.s; L.x1 = Math.max(L.x1, w.x1); L.y0 = Math.min(L.y0, w.y0); L.y1 = Math.max(L.y1, w.y1); L.x0 = Math.min(L.x0, w.x0); L.conf = Math.min(L.conf, w.conf); L.h = Math.max(L.h, w.h); }
    else out.push({ ...w });
  }
  for (const p of out) {
    // «010», «O10», «@10» перед числом — почти всегда знак Ø; отмечаем пониженной уверенностью
    // (с русским словарём знак Ø читается и как кириллические «О», «о», «Ф», «ф»)
    // (и с полем допуска: «@10H7» → «Ø10H7»)
    const m = /(^|\s)[0OoQ@DОоФф](\d+(?:[.,]\d+)?)([A-Za-z]{1,2}\d{1,2})?$/.exec(p.s);
    if (m && !/^\d+$/.test(p.s.trim()) || (m && /^0\d/.test(p.s.trim()))) { p.s = p.s.replace(/(^|\s)[0OoQ@DОоФф](\d+(?:[.,]\d+)?)([A-Za-z]{1,2}\d{1,2})?$/, '$1Ø$2$3'); p.conf = Math.min(p.conf, 0.6); p.guess = 'Ø из «' + m[0].trim() + '»'; }
    p.s = p.s.replace(/(\d+)\s*(?:OTB|0TB|oTB|OTS|ors|ove|otb|oms|0ms|отв|[oо0][tтm][bвs8])\.?(?=\s|$)/i, '$1 отв.');
  }
  // «слова» без цифр с низкой уверенностью — обычно это углы и штрихи чертежа («L», «=)»), а не надписи:
  // их не берём, чтобы они не закрывали линии под собой
  // (русский проход: строки с ключевыми словами — «Сквозное», «Глубина» — берём и с меньшей уверенностью, они только подсказка)
  return out.filter(p => /\d/.test(p.s) || p.conf >= 0.85 || ru && KEY_RU.test(p.s) && p.conf >= 0.5);
}

/** Объединить основной OCR (eng) и проход с русским словарём (строки с русскими ключевыми словами).
 *  Числа, Ø, R, M и поля допусков всегда берутся из основного прохода (русский словарь путает Ø с «2»/«9», R с «В»).
 *  • числа совпали (считаются только «числовые» слова, не «ny6uHa») → русские слова + числа основного прохода;
 *  • в основном — голое число, а русский прочёл его вместе со словами («4» и «4 отв. 98») → строка русская, с пометкой:
 *    голое число не должно стать размером, если это часть надписи;
 *  • иначе — основная строка; русская строка на пустом месте добавляется. */
export function combineRu(E, R) {
  const numTok = t => /\d/.test(t) && (t.match(/[A-Za-zА-Яа-яЁё]/g) || []).length <= 2;
  const toks = s => String(s).split(/\s+/).filter(Boolean);
  const digits = s => toks(s).filter(numTok).map(t => (t.match(/\d+(?:[.,]\d+)?/g) || []).join(' ')).join(' ');
  const ov = (a, b) => a.ang === b.ang && a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  const out = E.map(e => ({ ...e }));
  for (const r of R) {
    if (!/[а-яё]{3,}/i.test(r.s) || !KEY_RU.test(r.s)) continue;
    const hits = out.filter(e => ov(e, r));
    if (!hits.length) { if (r.conf >= 0.6) out.push({ ...r, ru: true }); continue; }
    if (hits.length !== 1) continue;
    const e = hits[0], box = { x0: Math.min(e.x0, r.x0), y0: Math.min(e.y0, r.y0), x1: Math.max(e.x1, r.x1), y1: Math.max(e.y1, r.y1), conf: Math.min(e.conf, r.conf), ru: true };
    if (!/Ø/.test(e.s) && digits(e.s) === digits(r.s)) {
      const eN = toks(e.s).filter(numTok); let k = 0;
      Object.assign(e, box, { s: toks(r.s).map(t => numTok(t) && k < eN.length ? eN[k++] : t).join(' ') });
    } else if (/^\d+(?:[.,]\d+)?$/.test(e.s.trim()) && toks(r.s).some(t => t === e.s.trim())) {
      Object.assign(e, box, { s: r.s, guess: 'число прочитано вместе со словами — это часть надписи, не размер' });
    }
  }
  return out;
}

/** Толщина линии отрезка (пикс.): медиана ширины чернил поперёк линии в 7 точках. Координаты отрезка — ось Y вверх. */
function strokeWidth(g, W, H, ink, sg) {
  const L = Math.hypot(sg.x2 - sg.x1, sg.y2 - sg.y1) || 1, nx = -(sg.y2 - sg.y1) / L, ny = (sg.x2 - sg.x1) / L, R = [];
  for (let k = 1; k <= 7; k++) {
    const t = 0.1 + 0.8 * k / 8, x = sg.x1 + t * (sg.x2 - sg.x1), y = H - (sg.y1 + t * (sg.y2 - sg.y1));
    const isInk = (u, v) => { const X = Math.round(u), Y = Math.round(v); return X >= 0 && Y >= 0 && X < W && Y < H && g[Y * W + X] < ink; };
    let c = 0; for (let d = -1; d <= 1; d++) if (isInk(x + d * nx, y - d * ny)) c++;
    if (!c) continue;
    let a = 0, b = 0; while (a < 25 && isInk(x + (a + 1) * nx, y - (a + 1) * ny)) a++; while (b < 25 && isInk(x - (b + 1) * nx, y + (b + 1) * ny)) b++;
    R.push(a + b + 1);
  }
  R.sort((p, q) => p - q); return R.length ? R[R.length >> 1] : 0;
}

/** Порог Оцу по гистограмме яркости (чернила / бумага). */
function otsu(g) {
  const h = new Float64Array(256); for (let i = 0; i < g.length; i++) h[Math.max(0, Math.min(255, g[i] | 0))]++;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * h[i];
  let wB = 0, sB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) { wB += h[t]; if (!wB) continue; const wF = g.length - wB; if (!wF) break; sB += t * h[t];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF); if (v > best) { best = v; thr = t; } }
  return thr;
}

/**
 * Окружности по голосованию (Хаф по градиенту) + проверка кольцом.
 * Скелет окружности толстой линии распадается на «ступеньки» по 2 пикселя — по кускам дугу не подогнать,
 * поэтому центр ищется голосованием краёв, а радиус — по доле чернил на окружности (нужно ≥ 75% обхода).
 */
function houghCircles(g, W, H, skip, rMin, rMax) {
  const ink = otsu(g), acc = new Uint16Array(W * H), E = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    const gx = g[i - W + 1] + 2 * g[i + 1] + g[i + W + 1] - g[i - W - 1] - 2 * g[i - 1] - g[i + W - 1];
    const gy = g[i + W - 1] + 2 * g[i + W] + g[i + W + 1] - g[i - W - 1] - 2 * g[i - W] - g[i - W + 1];
    const m = Math.hypot(gx, gy); if (m > 160 && !skip(x, y)) E.push(x, y, gx / m, gy / m);
  }
  const step = Math.max(1, Math.ceil(E.length / 4 / 200000)) * 4;                 // большие фото: прореживаем края
  for (let k = 0; k < E.length; k += step) {
    const x = E[k], y = E[k + 1], dx = E[k + 2], dy = E[k + 3];
    for (let r = rMin; r <= rMax; r++) for (const sg of [1, -1]) {
      const cx = Math.round(x + sg * r * dx), cy = Math.round(y + sg * r * dy);
      if (cx >= 0 && cy >= 0 && cx < W && cy < H) { const j = cy * W + cx; if (acc[j] < 65535) acc[j]++; }
    }
  }
  const S = (x, y) => { let s = 0; for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) s += acc[(y + v) * W + x + u]; return s; };
  const peaks = [];
  for (let y = 4; y < H - 4; y++) for (let x = 4; x < W - 4; x++) {
    if (acc[y * W + x] < 8) continue; const s = S(x, y); if (s < 40 * step / 4) continue;
    let mx = true; for (let v = -3; v <= 3 && mx; v++) for (let u = -3; u <= 3; u++) if ((u || v) && S(x + u, y + v) > s) { mx = false; break; }
    if (mx) peaks.push({ x, y, s });
  }
  peaks.sort((a, b) => b.s - a.s);
  const out = [], N = 72, isInk = (x, y) => { const X = Math.round(x), Y = Math.round(y); return X >= 0 && Y >= 0 && X < W && Y < H && g[Y * W + X] < ink; };
  for (const p of peaks.slice(0, 400)) {
    const prof = [];
    for (let r = rMin; r <= rMax; r++) { let n = 0; for (let a = 0; a < N; a++) if (isInk(p.x + r * Math.cos(2 * Math.PI * a / N), p.y + r * Math.sin(2 * Math.PI * a / N))) n++; prof.push(n / N); }
    for (let i = 0; i < prof.length; i++) {
      if (prof[i] < 0.75) continue; let j = i; while (j + 1 < prof.length && prof[j + 1] >= 0.75) j++;
      if (j - i <= Math.max(3, 0.25 * (rMin + i))) {                                // кольцо, а не залитое пятно
        const r = rMin + (i + j) / 2;
        if (!out.some(c => Math.hypot(c.cx - p.x, c.cy - p.y) < Math.max(3, 0.1 * r) && Math.abs(c.r - r) < Math.max(3, 0.1 * r))) out.push({ cx: p.x, cy: p.y, r, cov: Math.max(...prof.slice(i, j + 1)) });
      }
      i = j;
    }
  }
  return out;
}

/**
 * @param {Blob} blob   фото или скан
 * @param {{at:object, ocr?:object, maxSide?:number}} env  at = window.__at, ocr = воркер Tesseract (или null — без надписей)
 */
export async function importRaster(blob, env) {
  const D = await decode(blob, env.maxSide || 1600), warn = [];
  // 1–2) лист и перспектива: env.rect — undefined (сам), null (не исправлять), [[x,y]×4] в долях кадра (углы от человека)
  const thumbCv = grayCanvas(D.g, D.W, D.H, 480), thumb = thumbCv.toDataURL('image/jpeg', 0.7); thumbCv.width = thumbCv.height = 0;
  let quad = null, rect = { mode: 'none', thumb, W: D.W, H: D.H };
  if (Array.isArray(env.rect)) { quad = env.rect.map(([x, y]) => [x * D.W, y * D.H]); rect.mode = 'manual'; }
  else if (env.rect !== null) {
    const S = findSheet(D.g, D.W, D.H);
    if (S.quad) {
      const far = S.quad.some((p, i) => Math.hypot(p[0] - [0, D.W, D.W, 0][i], p[1] - [0, 0, D.H, D.H][i]) > 0.005 * Math.hypot(D.W, D.H));
      if (far) { quad = S.quad; rect.mode = 'auto'; rect.conf = S.conf; }
    } else rect.why = S.why;
  }
  let g = D.g, W = D.W, H = D.H;
  if (quad) {
    const R = warp(D.g, D.W, D.H, quad, env.maxSide || 1600);
    if (R) { g = R.g; W = R.W; H = R.H; rect.quad = quad.map(([x, y]) => [+(x / D.W).toFixed(4), +(y / D.H).toFixed(4)]);
      warn.push(rect.mode === 'auto' ? 'найден лист — перспектива исправлена; пропорции по снимку приблизительны, «≈ измерено» проверь' : 'перспектива исправлена по углам, указанным вручную'); }
    else { rect.mode = 'none'; warn.push('углы листа заданы неверно — снимок разобран без исправления'); }
  }
  const k = D.k, srcW = D.srcW, srcH = D.srcH;
  // 3–4) выровнять освещение (тени, виньетка); OCR читает выровненную картинку
  flatten(g, W, H);
  { const t = grayCanvas(g, W, H, 480); rect.after = t.toDataURL('image/jpeg', 0.7); t.width = t.height = 0; }   // что получилось — показать человеку
  const cv = grayCanvas(g, W, H);
  let words = env.ocr ? phrases(await ocrWords(cv, env.ocr)) : [];
  if (!env.ocr) warn.push('надписи не распознавались — размеры нужно ввести вручную');
  // второй проход с русским словарём — только для русских слов («Толщина», «Глубина», «Сквозное», «Фаска»…):
  // числа и знак Ø остаются из основного (английского) прохода — так меньше путаницы «Ø10 → 210»
  if (env.ocr && env.ocrRu) {
    const w2 = await env.ocrRu().catch(() => null);
    if (!w2) warn.push('русские надписи не распознавались (нет словаря) — «Толщина», «Глубина» и т. п. проверь сам');
    else try { words = combineRu(words, phrases(await ocrWords(cv, w2), true)); } finally { if (w2.terminate) await w2.terminate().catch(() => {}); }
  }
  const inText = (x, y, m = 3) => words.some(w => x >= w.x0 - m && x <= w.x1 + m && y >= w.y0 - m && y <= w.y1 + m);
  const raw0 = env.at.atLines(g, W, H, 50);
  const raw = [...raw0.filter(x => x.circle), ...linkPieces(raw0.filter(x => !x.circle && x.P.length).map(x => x.P)).map(P => ({ P }))];
  const pts = []; for (const { P, circle } of raw) if (!circle) for (const q of P) if (!inText(q[0], q[1])) pts.push(q);
  // окружности: голосование + уточнение по точкам скелета вблизи найденного кольца
  const found = houghCircles(g, W, H, (x, y) => inText(x, y, 1), 6, Math.round(Math.min(W, H) / 4));
  for (const x of raw) if (x.circle && x.circle.r >= 6) found.push({ cx: x.circle.cx, cy: x.circle.cy, r: x.circle.r, cov: 1 });
  const hMed = (() => { const hs = words.map(w => w.ang ? w.x1 - w.x0 : w.y1 - w.y0).sort((a, b) => a - b); return hs.length ? hs[hs.length >> 1] : 0; })();
  const C0 = [];
  for (const c of found) {
    const near = pts.filter(([x, y]) => Math.abs(Math.hypot(x - c.cx, y - c.cy) - c.r) < Math.max(3, 0.08 * c.r));
    const f = near.length >= 12 ? fitC(near) : null, q = f && Math.abs(f.r - c.r) < Math.max(3, 0.1 * c.r) && f.rms < Math.max(1.2, 0.04 * c.r) ? f : c;
    if (C0.some(o => Math.hypot(o.cx - q.cx, o.cy - q.cy) < Math.max(3, 0.1 * q.r) && Math.abs(o.r - q.r) < Math.max(3, 0.1 * q.r))) continue;
    // буквы «о», «0», «Ø» — маленькие кольца рядом с надписями
    if (hMed && 2 * q.r < 0.9 * hMed && inText(q.cx, q.cy, hMed)) continue;
    C0.push({ cx: q.cx, cy: q.cy, r: q.r, conf: Math.min(1, c.cov) });
  }
  const onCircle = (x, y) => C0.some(c => Math.abs(Math.hypot(x - c.cx, y - c.cy) - c.r) < Math.max(3, 0.08 * c.r));
  const polys = [];
  for (const { P, circle } of raw) {
    if (circle) continue;
    // штрихи букв и цифр — внутри рамок слов; но длинная линия (больше 2,5 высоты шрифта) — не буква,
    // даже если OCR ошибочно положил на неё рамку «слова» (так бывает на углах и выносных)
    const ext = P.length > 1 ? Math.max(Math.abs(P[P.length - 1][0] - P[0][0]), Math.abs(P[P.length - 1][1] - P[0][1])) : 0;
    if (P.every(([x, y]) => inText(x, y)) && !(hMed && ext > 2.5 * hMed)) continue;
    let cur = [];                                                                    // части, лежащие на окружности, — не отрезки
    for (const q of P) { if (onCircle(q[0], q[1])) { if (cur.length > 1) polys.push(cur); cur = []; } else cur.push(q); }
    if (cur.length > 1) polys.push(cur);
  }
  const C = C0.map(c => ({ cx: c.cx, cy: H - c.cy, r: c.r, conf: c.conf }));
  const segs = [];
  for (const P of polys) {
    const Q = rdp(P, 1.5);
    for (let i = 1; i < Q.length; i++) { const [a, b] = [Q[i - 1], Q[i]]; if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 4) segs.push({ x1: a[0], y1: H - a[1], x2: b[0], y2: H - b[1], src: 'raster' }); }
  }
  // толщина линий: по ГОСТ 2.303 линия контура (s) толще размерных и выносных (s/3…s/2) — помогает отличить контур
  // детали от прямоугольника из размерной и выносных линий (на фото они срастаются в «рамку» вокруг детали)
  const inkT = otsu(g);
  for (const sg of segs) sg.w = strokeWidth(g, W, H, inkT, sg);
  // маленькое кольцо без осевых линий через центр — скорее буква «о»/«0», чем отверстие
  // (осевая выходит за окружность с обеих сторон; косая черта знака «Ø» — почти нет)
  const small = Math.max(20, 1.2 * hMed), mark = c => segs.some(s => {
    const L = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) || 1e-9, ux = (s.x2 - s.x1) / L, uy = (s.y2 - s.y1) / L, t0 = (s.x1 - c.cx) * ux + (s.y1 - c.cy) * uy, t1 = t0 + L;
    const d = Math.abs((s.x1 - c.cx) * uy - (s.y1 - c.cy) * ux), m = c.r + Math.max(5, 0.4 * c.r);
    return d <= 2.5 && Math.min(t0, t1) <= -m && Math.max(t0, t1) >= m; });
  const C1 = C.filter(c => 2 * c.r >= small || mark(c));
  if (C1.length < C.length) warn.push('пропущено мелких колец без осевых линий (похожи на буквы): ' + (C.length - C1.length));
  const texts = words.map(w => ({ s: w.s, x: (w.x0 + w.x1) / 2, y: H - (w.y0 + w.y1) / 2, h: w.ang ? w.x1 - w.x0 : w.y1 - w.y0, ang: w.ang, conf: w.conf, guess: w.guess, src: 'ocr' }));
  // наклон снимка: длинные линии чертежа почти всегда идут по осям — по ним находим угол и выравниваем всё вместе
  const skew = estimateSkew(segs, 0.05 * Math.min(W, H));
  if (Math.abs(skew) > 0.1 * Math.PI / 180 && Math.abs(skew) < 10 * Math.PI / 180) {
    const c = Math.cos(-skew), sn = Math.sin(-skew), ox = W / 2, oy = H / 2, R = (x, y) => [ox + (x - ox) * c - (y - oy) * sn, oy + (x - ox) * sn + (y - oy) * c];
    for (const g of segs) { [g.x1, g.y1] = R(g.x1, g.y1); [g.x2, g.y2] = R(g.x2, g.y2); }
    for (const q of C1) [q.cx, q.cy] = R(q.cx, q.cy);
    for (const t of texts) [t.x, t.y] = R(t.x, t.y);
    warn.push(`снимок наклонён на ${(skew * 180 / Math.PI).toFixed(1)}° — выровнен по линиям чертежа`);
  }
  cv.width = cv.height = 0;
  return { units: 'px', skewDeg: +(skew * 180 / Math.PI).toFixed(2), segs, circles: C1, texts, image: { W, H, k, srcW, srcH }, rect, warnings: warn };
}
