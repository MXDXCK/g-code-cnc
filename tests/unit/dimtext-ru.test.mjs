// Русские размерные надписи (ГОСТ 2.307) — разбор текста. Ожидания — по смыслу надписи, не по ответу программы.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDimText as P } from '../../src/drawing/dimtext.js';

const pick = r => { const o = { kind: r.kind }; for (const k of ['value', 'count', 'pitch']) if (r[k] !== undefined) o[k] = r[k]; if (r.tol) o.tol = r.tol; return o; };
const CASES = [
  ['Ø10H7', { kind: 'dia', value: 10, tol: { fit: 'H7', upper: null, lower: null } }],
  ['12h9', { kind: 'linear', value: 12, tol: { fit: 'h9', upper: null, lower: null } }],
  ['4 отв. Ø8', { kind: 'dia', value: 8, count: 4 }],
  ['Толщина 10', { kind: 'thick', value: 10 }],
  ['Карман глубина 5', { kind: 'depth', value: 5 }],
  ['Глубина 5', { kind: 'depth', value: 5 }],
  ['Сквозное', { kind: 'through' }],
  ['R8', { kind: 'rad', value: 8 }],
  ['C1×45°', { kind: 'chamfer', value: 1 }],
  ['С1х45°', { kind: 'chamfer', value: 1 }],          // кириллические «С» и «х» — так пишут и так читает OCR
  ['2×45°', { kind: 'chamfer', value: 2 }],
  ['Фаска 1×45°', { kind: 'chamfer', value: 1 }],
  ['М6', { kind: 'thread', value: 6 }],               // кириллическая «М»
  ['M6×0,75', { kind: 'thread', value: 6, pitch: 0.75 }],
  ['3 отв. М6-7Н', { kind: 'thread', value: 6, count: 3 }],
  ['50 +0,2 -0,1', { kind: 'linear', value: 50, tol: { upper: 0.2, lower: -0.1 } }],
  ['20 -0,1', { kind: 'linear', value: 20, tol: { upper: 0, lower: -0.1 } }],
  ['30±0,05', { kind: 'linear', value: 30, tol: { upper: 0.05, lower: -0.05 } }],
  ['Ø20 +0,021', { kind: 'dia', value: 20, tol: { upper: 0.021, lower: 0 } }],
  ['Ø20 +0,021 -0,002', { kind: 'dia', value: 20, tol: { upper: 0.021, lower: -0.002 } }],
  ['Ø10H7 +0,015', { kind: 'dia', value: 10, tol: { fit: 'H7', upper: 0.015, lower: 0 } }],
];
for (const [t, e] of CASES) test(`«${t}»`, () => assert.deepEqual(pick(P(t)), e));

test('шум OCR вокруг числа («25;», «15,», «|60») не мешает, а скобки сохраняются', () => {
  assert.equal(P('25;').value, 25); assert.equal(P('15,').value, 15); assert.equal(P('|60').value, 60);
  assert.equal(P('(25)').kind, 'text');                // справочный размер в скобках — не превращаем в обычный
});
test('надпись со словами не становится размером: «4 отв. 98» (Ø прочитан как «9»), «Ra 3,2», «2 паза»', () => {
  for (const t of ['4 отв. 98', 'Ra 3,2', 'Неуказанные радиусы']) assert.ok(!['linear', 'dia', 'rad'].includes(P(t).kind), t);
});
