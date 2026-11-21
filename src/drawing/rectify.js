// Исправление перспективы фото чертежа: поиск листа бумаги на фоне и «распрямление» его в прямоугольник.
// Работает по яркости: лист светлее фона (стол, ткань, тень вокруг). Если фон такой же светлый, как лист
// (скан, лист во весь кадр) — лист не ищется, снимок разбирается как есть. Исходное изображение не меняется.
// Пропорции после исправления — по длинам сторон четырёхугольника: при сильном наклоне камеры они приблизительны,
// поэтому значения «≈ измерено» после исправления — только для проверки человеком; размеры «по размеру» берутся из надписей.

/** Порог Оцу по гистограмме (значения 0…255). */
function otsu(v) {
  const h = new Float64Array(256); for (let i = 0; i < v.length; i++) h[Math.max(0, Math.min(255, v[i] | 0))]++;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * h[i];
  let wB = 0, sB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) { wB += h[t]; if (!wB) continue; const wF = v.length - wB; if (!wF) break; sB += t * h[t];
    const mB = sB / wB, mF = (sum - sB) / wF, q = wB * wF * (mB - mF) * (mB - mF); if (q > best) { best = q; thr = t; } }
  return thr;
}
const pct = (arr, p) => { const a = Array.from(arr).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : 0; };

/** Выпуклая оболочка (монотонная цепь), точки [x, y]. */
function hull(P) {
  const p = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
/** Прямая по точкам (полные наименьшие квадраты): точка и направление. */
function fitLine(P) {
  let mx = 0, my = 0; for (const [x, y] of P) { mx += x; my += y; } mx /= P.length; my /= P.length;
  let sxx = 0, syy = 0, sxy = 0; for (const [x, y] of P) { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my); }
  const a = 0.5 * Math.atan2(2 * sxy, sxx - syy); return { x: mx, y: my, ux: Math.cos(a), uy: Math.sin(a) };
}
function cross(L1, L2) {
  const d = L1.ux * L2.uy - L1.uy * L2.ux; if (Math.abs(d) < 1e-9) return null;
  const t = ((L2.x - L1.x) * L2.uy - (L2.y - L1.y) * L2.ux) / d; return [L1.x + t * L1.ux, L1.y + t * L1.uy];
}
const area = Q => { let s = 0; for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; };

/**
 * Найти лист на снимке.
 * @param {Float32Array|Uint8ClampedArray} g  яркость 0…255, W×H, ось Y вниз
 * @returns {{quad:number[][], conf:number}|{quad:null, why:string}}  quad — углы в пикселях g: [ЛВ, ПВ, ПН, ЛН]
 */
export function findSheet(g, W, H) {
  const k = Math.max(1, Math.ceil(Math.max(W, H) / 320)), w = Math.floor(W / k), h = Math.floor(H / k), s = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let t = 0; for (let v = 0; v < k; v++) for (let u = 0; u < k; u++) t += g[(y * k + v) * W + x * k + u]; s[y * w + x] = t / (k * k); }
  // фон — по краю кадра, бумага — по середине
  const edge = []; for (let x = 0; x < w; x++) edge.push(s[x], s[(h - 1) * w + x]); for (let y = 0; y < h; y++) edge.push(s[y * w], s[y * w + w - 1]);
  const mid = []; for (let y = Math.floor(h * 0.3); y < h * 0.7; y++) for (let x = Math.floor(w * 0.3); x < w * 0.7; x++) mid.push(s[y * w + x]);
  const bg = pct(edge, 0.5), paper = pct(mid, 0.9);
  if (!(paper > 60) || bg > paper * 0.9) return { quad: null, why: 'фон не темнее листа — лист во весь кадр или скан' };
  const thr = Math.max((bg + paper) / 2, Math.min(otsu(s), paper * 0.9));
  // самая большая светлая область, не касающаяся краёв кадра по большей части
  const lab = new Int32Array(w * h).fill(-1); let best = -1, bestN = 0;
  const Q = new Int32Array(w * h);
  for (let i0 = 0; i0 < w * h; i0++) {
    if (lab[i0] !== -1 || s[i0] <= thr) continue;
    let qh = 0, qt = 0, n = 0; Q[qt++] = i0; lab[i0] = i0;
    while (qh < qt) { const i = Q[qh++]; n++; const x = i % w, y = (i / w) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && lab[j] === -1 && s[j] > thr) { lab[j] = i0; Q[qt++] = j; } }
    if (n > bestN) { bestN = n; best = i0; }
  }
  if (bestN < 0.15 * w * h) return { quad: null, why: 'светлая область листа слишком мала' };
  // заполнить «дырки» (линии чертежа): всё, что не достижимо от края кадра по не-листу
  const out = new Uint8Array(w * h); let qh = 0, qt = 0;
  const push = i => { if (!out[i] && lab[i] !== best) { out[i] = 1; Q[qt++] = i; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); } for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (qh < qt) { const i = Q[qh++], x = i % w, y = (i / w) | 0; if (x > 0) push(i - 1); if (x < w - 1) push(i + 1); if (y > 0) push(i - w); if (y < h - 1) push(i + w); }
  let fill = 0, onEdge = 0; for (let i = 0; i < w * h; i++) if (!out[i]) fill++;
  for (let x = 0; x < w; x++) onEdge += !out[x] + !out[(h - 1) * w + x]; for (let y = 0; y < h; y++) onEdge += !out[y * w] + !out[y * w + w - 1];
  if (onEdge > 0.5 * 2 * (w + h)) return { quad: null, why: 'лист выходит за кадр' };
  // граница листа: крайние точки по строкам и столбцам
  const B = [];
  for (let y = 0; y < h; y++) { let a = -1, b = -1; for (let x = 0; x < w; x++) if (!out[y * w + x]) { if (a < 0) a = x; b = x; } if (a >= 0) B.push([a, y], [b + 1, y]); }
  for (let x = 0; x < w; x++) { let a = -1, b = -1; for (let y = 0; y < h; y++) if (!out[y * w + x]) { if (a < 0) a = y; b = y; } if (a >= 0) B.push([x, a], [x, b + 1]); }
  const Hh = hull(B); if (Hh.length < 4) return { quad: null, why: 'граница листа не найдена' };
  const ext = f => Hh.reduce((m, p) => f(p) > f(m) ? p : m, Hh[0]);
  let C = [ext(p => -p[0] - p[1]), ext(p => p[0] - p[1]), ext(p => p[0] + p[1]), ext(p => -p[0] + p[1])];   // ЛВ, ПВ, ПН, ЛН
  // уточнить стороны: прямые по точкам границы между углами (кроме 10 % у углов)
  const diag = Math.hypot(w, h), L = [];
  for (let i = 0; i < 4; i++) {
    const a = C[i], b = C[(i + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const P = B.filter(p => { const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (len * len), d = Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len; return t > 0.1 && t < 0.9 && d < 0.03 * diag; });
    if (P.length < 6) return { quad: null, why: 'сторона листа не найдена' };
    let F = fitLine(P);
    const P2 = P.filter(p => Math.abs((p[0] - F.x) * F.uy - (p[1] - F.y) * F.ux) < 2.5); if (P2.length >= 6) F = fitLine(P2);
    L.push(F);
  }
  const C2 = [cross(L[3], L[0]), cross(L[0], L[1]), cross(L[1], L[2]), cross(L[2], L[3])];
  if (C2.some(c => !c)) return { quad: null, why: 'стороны листа параллельны' };
  // проверки: выпуклость, углы 50…130°, лист заполняет четырёхугольник, углы в кадре
  for (let i = 0; i < 4; i++) {
    const p = C2[(i + 3) % 4], q = C2[i], r = C2[(i + 1) % 4], v1 = [p[0] - q[0], p[1] - q[1]], v2 = [r[0] - q[0], r[1] - q[1]];
    const ang = Math.acos((v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2) || 1)) * 180 / Math.PI;
    if (!(ang > 50 && ang < 130)) return { quad: null, why: 'лист сильно искажён (угол ' + ang.toFixed(0) + '°)' };
    if (q[0] < -0.03 * w || q[0] > 1.03 * w || q[1] < -0.03 * h || q[1] > 1.03 * h) return { quad: null, why: 'угол листа за кадром' };
  }
  const A = area(C2), ratio = fill / A;
  if (A < 0.15 * w * h || ratio < 0.9 || ratio > 1.06) return { quad: null, why: 'светлая область не похожа на лист (заполнение ' + ratio.toFixed(2) + ')' };
  const conf = Math.max(0, Math.min(1, 1 - Math.abs(1 - ratio) * 5));
  return { quad: C2.map(([x, y]) => [x * k, y * k]), conf };
}

/** Гомография: 4 точки src → 4 точки dst (матрица 3×3 в строку, h[8] = 1). */
export function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) { const [x, y] = src[i], [X, Y] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -X * x, -X * y]); b.push(X); A.push([0, 0, 0, x, y, 1, -Y * x, -Y * y]); b.push(Y); }
  for (let i = 0; i < 8; i++) { let m = i; for (let r = i + 1; r < 8; r++) if (Math.abs(A[r][i]) > Math.abs(A[m][i])) m = r;
    [A[i], A[m]] = [A[m], A[i]]; [b[i], b[m]] = [b[m], b[i]]; if (Math.abs(A[i][i]) < 1e-12) return null;
    for (let r = 0; r < 8; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = i; c < 8; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; } }
  return [...b.map((v, i) => v / A[i][i]), 1];
}
export const applyH = (h, x, y) => { const w = h[6] * x + h[7] * y + h[8]; return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w]; };

/**
 * Распрямить четырёхугольник quad (в пикселях g) в прямоугольник. Размер — по средним длинам противоположных сторон,
 * не больше maxSide. Возвращает новую яркость (исходная g не меняется).
 */
export function warp(g, W, H, quad, maxSide) {
  const d = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]), [tl, tr, br, bl] = quad;
  let ow = (d(tl, tr) + d(bl, br)) / 2, oh = (d(tl, bl) + d(tr, br)) / 2; const s = Math.min(1, maxSide / Math.max(ow, oh));
  ow = Math.max(8, Math.round(ow * s)); oh = Math.max(8, Math.round(oh * s));
  const h = homography([[0, 0], [ow, 0], [ow, oh], [0, oh]], quad); if (!h) return null;
  const o = new Float32Array(ow * oh);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const [u, v] = applyH(h, x + 0.5, y + 0.5), x0 = Math.floor(u - 0.5), y0 = Math.floor(v - 0.5), fx = u - 0.5 - x0, fy = v - 0.5 - y0;
    if (x0 < 0 || y0 < 0 || x0 >= W - 1 || y0 >= H - 1) { o[y * ow + x] = 255; continue; }
    const i = y0 * W + x0;
    o[y * ow + x] = (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + W] * (1 - fx) + g[i + W + 1] * fx) * fy;
  }
  return { g: o, W: ow, H: oh };
}
