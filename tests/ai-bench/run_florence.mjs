// Компактная Vision-модель для iPhone (Safari, WebGPU/WASM): Florence-2-base (MIT, ~0,23 млрд параметров) через Transformers.js.
// Здесь — замер в Node на CPU (не телефон): качество на надписях (те же картинки, что у Tesseract) и на эталонных чертежах.
// node run_florence.mjs <out-dir> [dtype=q8]   (нужно: npm i @huggingface/transformers@3)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(path.join(process.cwd(), 'x.js'));
const T = require('@huggingface/transformers');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const PH = path.join(ROOT, 'tests', 'fixtures', 'ocr-phrases'), DRAW = path.join(ROOT, 'tests', 'fixtures', 'drawings');
const out = process.argv[2] || 'results', dtype = process.argv[3] || 'q8'; fs.mkdirSync(out, { recursive: true });
const norm = s => String(s).toLowerCase().replace(/[⌀∅]/g, 'ø').replace(/[×хx]/g, 'x').replace(/,/g, '.').replace(/\s+/g, '').replace(/[«»"'`]/g, '');
const nums = s => (String(s).match(/\d+(?:[.,]\d+)?/g) || []).map(x => +x.replace(',', '.'));
const words = s => (String(s).toLowerCase().match(/[а-яё]{3,}/g) || []);

let peak = 0; const tick = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 50);
const id = 'onnx-community/Florence-2-base-ft';
let t = Date.now();
const model = await T.Florence2ForConditionalGeneration.from_pretrained(id, { dtype });
const processor = await T.AutoProcessor.from_pretrained(id), tokenizer = await T.AutoTokenizer.from_pretrained(id);
const load = Date.now() - t;
async function run(file, task) {
  const image = await T.RawImage.read(file);
  const text_inputs = tokenizer(processor.construct_prompts(task)), vision_inputs = await processor(image);
  const ids = await model.generate({ ...text_inputs, ...vision_inputs, max_new_tokens: 200 });
  const txt = tokenizer.batch_decode(ids, { skip_special_tokens: false })[0];
  return processor.post_process_generation(txt, task, image.size)[task];
}
const rows = [], E = JSON.parse(fs.readFileSync(path.join(PH, 'expected.json'), 'utf8'));
const items = E.items.filter(i => ['clean', 'blur', 'shadow-noise', 'small'].includes(i.variant));
t = Date.now();
for (const it of items) {
  const got = String(await run(path.join(PH, it.file), '<OCR>')).trim(), ne = nums(it.text), ng = nums(got), we = words(it.text), wg = words(got);
  rows.push({ file: it.file, variant: it.variant, text: it.text, got, exact: norm(got) === norm(it.text), nums: ne.length === ng.length && ne.every((n, i) => n === ng[i]),
    words: we.length ? we.filter(w => wg.includes(w)).length / we.length : null, invented: ng.filter(n => !ne.includes(n)) });
}
const msPer = Math.round((Date.now() - t) / items.length);
const dr = [];
for (const d of fs.readdirSync(DRAW).sort()) {
  const img = path.join(DRAW, d, 'drawing.png'); if (!fs.existsSync(img)) continue;
  const X = JSON.parse(fs.readFileSync(path.join(DRAW, d, 'expected.json'), 'utf8')), dims = X.dims || [];
  const t1 = Date.now(), r = await run(img, '<OCR_WITH_REGION>'), labels = (r && r.labels || []).map(s => s.replace(/<\/?s>/g, '').trim());
  const g = labels.map(norm), hit = dims.filter(x => g.some(y => y === norm(x) || y.includes(norm(x)))).length;
  dr.push({ drawing: d, recall: dims.length ? +(hit / dims.length).toFixed(3) : null, ms: Date.now() - t1, labels });
}
clearInterval(tick);
fs.writeFileSync(path.join(out, `florence-${dtype}.json`), JSON.stringify({ rows, dr }, null, 1));
const n = rows.length, by = {};
for (const r of rows) { (by[r.variant] ||= [0, 0])[0] += r.nums ? 1 : 0; by[r.variant][1]++; }
console.log(`Florence-2-base ${dtype}: загрузка ${load} мс, пик ОЗУ ${Math.round(peak / 2 ** 20)} МБ, ${msPer} мс/надпись`);
console.log(`надписи: точно ${rows.filter(r => r.exact).length}/${n}, числа ${rows.filter(r => r.nums).length}/${n}, слова ${Math.round(100 * rows.filter(r => r.words !== null).reduce((s, r) => s + r.words, 0) / Math.max(1, rows.filter(r => r.words !== null).length))} %, лишние числа в ${rows.filter(r => r.invented.length).length}`);
console.log(Object.entries(by).map(([k, [a, b]]) => `${k}:${a}/${b}`).join(' '));
for (const r of rows.filter(r => r.variant === 'clean')) console.log(`  «${r.text}» → «${r.got}»`);
for (const r of dr) console.log(`чертёж ${r.drawing}: надписей ${r.recall === null ? '—' : Math.round(100 * r.recall) + ' %'}, ${r.ms} мс`);
