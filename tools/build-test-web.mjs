// Тестовая веб-версия Fresa для iPhone (Safari/PWA): отдельная копия сайта из рабочей ветки.
// Запуск: node tools/build-test-web.mjs [папка=_site] [метка]
//
// Изоляция от рабочей Fresa (https://mxdxck.github.io/g-code-cnc/):
//  1) главное — ОТДЕЛЬНЫЙ АДРЕС (другой origin, например https://<организация>.github.io/fresa-test/): у разных origin
//     раздельные localStorage, IndexedDB, Cache Storage и service worker — тест физически не видит данные рабочей версии;
//  2) на случай, если копию всё же положат на тот же origin: ключи localStorage с префиксом «fresa-test:», своя база
//     IndexedDB «fresa-test», свой кэш «gcnc-test-…», свой service worker в своей папке, другой id и имя приложения.
// В копию попадают только файлы сайта (без tests/, docs/, android/, windows/). Перед записью — проверка на секреты.
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, '_site'));
const sha = (() => { try { return execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim(); } catch (e) { return 'нет-git'; } })();
const TAG = process.argv[3] || `web-test.${process.env.GITHUB_RUN_NUMBER || 'local'}+${sha}`;

// 0) свои чертежи владельца в сайт не попадают никогда (и вообще не должны лежать в git)
const priv = path.join(ROOT, 'tests', 'fixtures', 'private');
const privFiles = fs.existsSync(priv) ? fs.readdirSync(priv).filter(f => f !== 'README.md') : [];
if (privFiles.length) console.log(`Внимание: в tests/fixtures/private есть ${privFiles.length} файл(ов) — в сайт они не копируются.`);

// 1) только файлы сайта
const FILES = ['index.html', 'sw.js', 'manifest.webmanifest', 'privacy.html', 'terms.html', 'version.json'];
const DIRS = ['icons', 'src'];
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
for (const f of FILES) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
for (const d of DIRS) fs.cpSync(path.join(ROOT, d), path.join(OUT, d), { recursive: true });

const patch = (file, pairs) => {
  const p = path.join(OUT, file); let s = fs.readFileSync(p, 'utf8');
  // заменяется только первое вхождение (например, «<head>» есть и в шаблоне листа наладки внутри скрипта)
  for (const [a, b] of pairs) { const i = s.indexOf(a); if (i < 0) throw new Error(`${file}: не найдено «${a.slice(0, 60)}» — сборка устарела, поправь tools/build-test-web.mjs`); s = s.slice(0, i) + b + s.slice(i + a.length); }
  fs.writeFileSync(p, s);
};

// 2) страница: метка сборки, «ТЕСТ» в заголовке, не индексировать, service worker на любом https (не только github.io),
//    префикс ключей localStorage — до запуска основного скрипта
const SHIM = `<script>/* тестовая веб-версия: ключи localStorage отдельно от рабочей Fresa (на случай общего origin) */
(()=>{const P='fresa-test:',S=Storage.prototype,g=S.getItem,s=S.setItem,r=S.removeItem,k=S.key,L=Object.getOwnPropertyDescriptor(S,'length');
const mine=st=>{const o=[];for(let i=0;i<L.get.call(st);i++){const x=k.call(st,i);if(x&&x.startsWith(P))o.push(x.slice(P.length));}return o;};
S.getItem=function(x){return g.call(this,P+x)};S.setItem=function(x,v){return s.call(this,P+x,v)};S.removeItem=function(x){return r.call(this,P+x)};
S.key=function(i){const m=mine(this);return i>=0&&i<m.length?m[i]:null};S.clear=function(){for(const x of mine(this))r.call(this,P+x)};
Object.defineProperty(S,'length',{configurable:true,get(){return mine(this).length}});
window.FRESA_TEST_WEB=${JSON.stringify({ tag: TAG, commit: sha })};})();</script>`;
patch('index.html', [
  ["const BUILD_TAG='';", `const BUILD_TAG=${JSON.stringify(TAG)};`],
  ["if('serviceWorker' in navigator&&/github\\.io$/.test(location.hostname))", "if('serviceWorker' in navigator&&location.protocol==='https:')"],
  ['<head>', '<head>\n<meta name="robots" content="noindex,nofollow">\n' + SHIM],
]);
{ const p = path.join(OUT, 'index.html'); let s = fs.readFileSync(p, 'utf8'); s = s.replace(/<title>([^<]*)<\/title>/, '<title>$1 · ТЕСТ</title>'); fs.writeFileSync(p, s); }
// 3) свой кэш service worker и своя база IndexedDB
patch('sw.js', [["const C = 'gcnc-v1';", `const C = 'gcnc-test-${sha}';`]]);
patch('src/storage/idb.js', [["const DB_NAME = 'fresa';", "const DB_NAME = 'fresa-test';"]]);
// 4) приложение на экране «Домой» — отдельное (другой id и имя)
{ const p = path.join(OUT, 'manifest.webmanifest'), m = JSON.parse(fs.readFileSync(p, 'utf8'));
  Object.assign(m, { id: './?fresa-test', name: 'Fresa ТЕСТ — проверка новой версии', short_name: 'Fresa ТЕСТ', start_url: './', scope: './' });
  fs.writeFileSync(p, JSON.stringify(m, null, 2)); }
fs.writeFileSync(path.join(OUT, 'build.json'), JSON.stringify({ tag: TAG, commit: sha, built: new Date().toISOString(), note: 'Тестовая версия Fresa. Не рабочая. Данные отдельно от https://mxdxck.github.io/g-code-cnc/' }, null, 2));
fs.writeFileSync(path.join(OUT, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

// 5) проверка: нет секретов, нет приватных чертежей, нет лишнего
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const all = walk(OUT);
const SECRET = [/ghp_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{20,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /AKIA[0-9A-Z]{16}/, /xox[bap]-[A-Za-z0-9-]{10,}/, /sk-[A-Za-z0-9]{32,}/];
for (const f of all) {
  if (/\.(dxf|dwg|step|stp)$/i.test(f) || /fixtures/.test(f)) throw new Error('в сайт попал файл чертежа: ' + f);
  if (/\.(js|html|json|webmanifest|txt)$/.test(f)) { const t = fs.readFileSync(f, 'utf8'); for (const re of SECRET) if (re.test(t)) throw new Error(`похоже на секрет (${re}) в ${f}`); }
}
const size = all.reduce((t, f) => t + fs.statSync(f).size, 0);
console.log(`Тестовая веб-версия ${TAG}: ${all.length} файлов, ${(size / 2 ** 20).toFixed(1)} МБ → ${OUT}`);
