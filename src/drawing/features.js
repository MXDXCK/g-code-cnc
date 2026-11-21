// Элементы внутри контура детали: прямоугольные карманы (острые / скруглённые углы) и пазы со скруглёнными торцами.
// Только геометрия рисунка (единицы рисунка, ось Y вверх). Что это — карман, окно, выступ — решает человек в мастере:
// графический элемент ≠ технологическая операция.
// Опорные точки (keypoints) — координаты, к которым на чертеже ставят размеры: стороны кармана, центры торцов паза, стороны паза.

const len = s => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
const near = (a, b, t) => Math.abs(a - b) <= t;
function ptSeg(px, py, s) {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1, L2 = dx * dx + dy * dy || 1e-12;
  const u = ((px - s.x1) * dx + (py - s.y1) * dy) / L2, cx = s.x1 + u * dx, cy = s.y1 + u * dy;
  return { d: Math.hypot(px - cx, py - cy), u };
}

/**
 * @param {Array} segs  отрезки рисунка
 * @param {object} outline  контур детали {x0,x1,y0,y1} (или null — тогда элементы не ищутся: нет «внутри»)
 * @param {number} tol  допуск в единицах рисунка
 * @param {object} findRects  функция поиска прямоугольников (из associate.js) — чтобы не дублировать правила углов
 * @returns {{pockets:Array, slots:Array}}
 */
export function findFeatures(segs, outline, tol, findRects) {
  if (!outline) return { pockets: [], slots: [], rslots: [] };
  const m = 3 * tol, inside = (x, y) => x > outline.x0 + m && x < outline.x1 - m && y > outline.y0 + m && y < outline.y1 - m;
  const inner = segs.filter(s => inside(s.x1, s.y1) && inside(s.x2, s.y2));
  const onLine = (x, y) => inner.some(o => { const q = ptSeg(x, y, o); return q.d <= tol * 1.5 && q.u >= -0.05 && q.u <= 1.05; });

  // 1) прямоугольники целиком внутри контура
  const pockets = (findRects(inner, tol) || [])
    .filter(r => inside(r.x0, r.y0) && inside(r.x1, r.y1))
    .sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0));
  // вложенные друг в друга (одна сторона общая и т. п.) — оставляем только непересекающиеся, большие первыми
  const P = [];
  for (const r of pockets) if (!P.some(p => r.x0 < p.x1 && r.x1 > p.x0 && r.y0 < p.y1 && r.y1 > p.y0)) P.push(r);

  // 2) пазы: две параллельные равные стороны + полуокружности на торцах (точки на 45°, 90°, 135°)
  const slots = [];
  const axisSegs = ax => inner.filter(s => ax === 'h' ? Math.abs(s.y2 - s.y1) <= Math.min(tol, 0.02 * len(s) + tol / 2) : Math.abs(s.x2 - s.x1) <= Math.min(tol, 0.02 * len(s) + tol / 2)).filter(s => len(s) > tol * 4);
  for (const ax of ['h', 'v']) {
    const L = axisSegs(ax).map(s => ax === 'h' ? { a: Math.min(s.x1, s.x2), b: Math.max(s.x1, s.x2), at: (s.y1 + s.y2) / 2 } : { a: Math.min(s.y1, s.y2), b: Math.max(s.y1, s.y2), at: (s.x1 + s.x2) / 2 });
    for (let i = 0; i < L.length; i++) for (let j = 0; j < L.length; j++) {
      const p = L[i], q = L[j]; if (q.at <= p.at + tol) continue;
      if (!near(p.a, q.a, 2 * tol) || !near(p.b, q.b, 2 * tol)) continue;
      const w = q.at - p.at, r = w / 2, mid = (p.at + q.at) / 2, a = (p.a + q.a) / 2, b = (p.b + q.b) / 2;
      if (b - a < tol * 2 || w < tol * 4) continue;
      const pt = (u, v) => ax === 'h' ? [u, v] : [v, u];
      const arcOK = (c, sgn) => [45, 90, 135].every(deg => { const t = deg * Math.PI / 180; const [x, y] = pt(c + sgn * r * Math.sin(t), mid - r * Math.cos(t)); return onLine(x, y); });
      if (!arcOK(a, -1) || !arcOK(b, 1)) continue;
      if (P.some(k => { const [x, y] = pt((a + b) / 2, mid); return x > k.x0 && x < k.x1 && y > k.y0 && y < k.y1; })) continue;
      if (slots.some(s => s.ax === ax && near(s.mid, mid, tol * 2) && near(s.a, a, tol * 2))) continue;
      slots.push({ ax, a, b, mid, w });
    }
  }
  // 3) пазы под углом (не по осям): две параллельные равные стороны под одним углом + полуокружности на торцах
  const rslots = [];
  const D0 = inner.filter(s => len(s) > tol * 3).map(s => { let a = Math.atan2(s.y2 - s.y1, s.x2 - s.x1); if (a <= -Math.PI / 2) a += Math.PI; if (a > Math.PI / 2) a -= Math.PI; return { s, a }; })
    .filter(({ a }) => { const m = Math.abs(a) % (Math.PI / 2); return Math.min(m, Math.PI / 2 - m) > 1.5 * Math.PI / 180; });
  // сторона паза бывает разрезана выносной или осевой линией (на фото — ещё и на куски): склеить куски на одной прямой
  const D = [], used = new Set();
  for (let i = 0; i < D0.length; i++) {
    if (used.has(i)) continue; const a = D0[i].a, ux = Math.cos(a), uy = Math.sin(a), off = s => -s.x1 * uy + s.y1 * ux, o0 = off(D0[i].s);
    const G = D0.map((d, j) => j).filter(j => !used.has(j) && (() => { let da = Math.abs(D0[j].a - a); da = Math.min(da, Math.PI - da); return da < 1.5 * Math.PI / 180 && Math.abs(off(D0[j].s) - o0) <= tol; })());
    const iv = G.map(j => { const s = D0[j].s, p = s.x1 * ux + s.y1 * uy, q = s.x2 * ux + s.y2 * uy; return [Math.min(p, q), Math.max(p, q), j]; }).sort((x, y) => x[0] - y[0]);
    let cur = null; const flush = () => { if (cur && cur[1] - cur[0] > tol * 4) { const nx = -uy, ny = ux; D.push({ a, s: { x1: cur[0] * ux + o0 * nx, y1: cur[0] * uy + o0 * ny, x2: cur[1] * ux + o0 * nx, y2: cur[1] * uy + o0 * ny } }); } };
    for (const [p, q, j] of iv) { used.add(j); if (cur && p <= cur[1] + 8 * tol) cur[1] = Math.max(cur[1], q); else { flush(); cur = [p, q]; } }
    flush();
  }
  for (let i = 0; i < D.length; i++) for (let j = i + 1; j < D.length; j++) {
    let da = Math.abs(D[i].a - D[j].a); da = Math.min(da, Math.PI - da); if (da > 1.5 * Math.PI / 180) continue;
    const a = (D[i].a + D[j].a) / 2, ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux, si = D[i].s, sj = D[j].s;
    const pr = (x, y) => [x * ux + y * uy, x * nx + y * ny];
    const [p1, q1] = [pr(si.x1, si.y1), pr(si.x2, si.y2)], [p2, q2] = [pr(sj.x1, sj.y1), pr(sj.x2, sj.y2)];
    const a1 = Math.min(p1[0], q1[0]), b1 = Math.max(p1[0], q1[0]), a2 = Math.min(p2[0], q2[0]), b2 = Math.max(p2[0], q2[0]);
    const n1 = (p1[1] + q1[1]) / 2, n2 = (p2[1] + q2[1]) / 2, w = Math.abs(n2 - n1), r = w / 2, nm = (n1 + n2) / 2;
    const tE = Math.max(2 * tol, 0.15 * w);                                   // на фото концы сторон у дуг неточны
    if (!near(a1, a2, tE) || !near(b1, b2, tE)) continue;
    if (w < tol * 4 || (b1 + b2) / 2 - (a1 + a2) / 2 < tol * 2) continue;
    const at = (t, v) => [t * ux + v * nx, t * uy + v * ny];                 // из координат «вдоль, поперёк» в x, y
    const arcOK = (c, sg) => [45, 90, 135].every(deg => { const th = deg * Math.PI / 180, [x, y] = at(c + sg * r * Math.sin(th), nm - r * Math.cos(th)); return onLine(x, y); });
    // центр торца: где дуга действительно проходит через точки на 45°, 90°, 135° (ищем около концов сторон)
    const endC = (c0, sg) => { let best = null; for (let d = 0; d <= tE; d += tol / 2) for (const c of [c0 + d, c0 - d]) if (arcOK(c, sg)) { best = c; break; } return best; };
    const sa = endC((a1 + a2) / 2, -1), sb = endC((b1 + b2) / 2, 1);
    if (sa == null || sb == null) continue;
    const c1 = at(sa, nm), c2 = at(sb, nm);
    if (rslots.some(o => Math.hypot(o.c1[0] - c1[0], o.c1[1] - c1[1]) < 2 * tol && Math.hypot(o.c2[0] - c2[0], o.c2[1] - c2[1]) < 2 * tol)) continue;
    rslots.push({ c1, c2, w, ang: a * 180 / Math.PI });
  }
  return { pockets: P, slots, rslots };
}

/** Опорные точки элементов по оси: [{axis:'x'|'y', at, id, feat, role}] (at — координата рисунка). */
export function keypoints(feats) {
  const K = [];
  feats.pockets.forEach((p, i) => {
    const f = 'pk' + i;
    K.push({ axis: 'x', at: p.x0, id: f + ':x0', feat: f, role: 'левая сторона' }, { axis: 'x', at: p.x1, id: f + ':x1', feat: f, role: 'правая сторона' },
      { axis: 'y', at: p.y0, id: f + ':y0', feat: f, role: 'нижняя сторона' }, { axis: 'y', at: p.y1, id: f + ':y1', feat: f, role: 'верхняя сторона' });
  });
  feats.slots.forEach((s, i) => {
    const f = 'sl' + i, A = s.ax === 'h' ? 'x' : 'y', B = s.ax === 'h' ? 'y' : 'x', r = s.w / 2;
    K.push({ axis: A, at: s.a, id: f + ':c1', feat: f, role: 'центр торца 1' }, { axis: A, at: s.b, id: f + ':c2', feat: f, role: 'центр торца 2' },
      { axis: A, at: s.a - r, id: f + ':e1', feat: f, role: 'край торца 1' }, { axis: A, at: s.b + r, id: f + ':e2', feat: f, role: 'край торца 2' },
      { axis: B, at: s.mid - r, id: f + ':s0', feat: f, role: 'сторона 1' }, { axis: B, at: s.mid + r, id: f + ':s1', feat: f, role: 'сторона 2' },
      { axis: B, at: s.mid, id: f + ':m', feat: f, role: 'ось паза' });
  });
  (feats.rslots || []).forEach((s, i) => {
    const f = 'rs' + i, cx = (s.c1[0] + s.c2[0]) / 2, cy = (s.c1[1] + s.c2[1]) / 2;
    K.push({ axis: 'x', at: cx, id: f + ':cx', feat: f, role: 'центр паза X' }, { axis: 'y', at: cy, id: f + ':cy', feat: f, role: 'центр паза Y' },
      { axis: 'x', at: s.c1[0], id: f + ':c1x', feat: f, role: 'центр торца 1 X' }, { axis: 'y', at: s.c1[1], id: f + ':c1y', feat: f, role: 'центр торца 1 Y' },
      { axis: 'x', at: s.c2[0], id: f + ':c2x', feat: f, role: 'центр торца 2 X' }, { axis: 'y', at: s.c2[1], id: f + ':c2y', feat: f, role: 'центр торца 2 Y' });
  });
  return K;
}
