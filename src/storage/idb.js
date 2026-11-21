// Хранилище Fresa в IndexedDB — для больших данных (чертежи, фото, позже модели).
//
// Правила безопасности (docs/STORAGE_MIGRATION.md):
//  1. localStorage остаётся основным хранилищем проекта. Этот модуль его НИКОГДА не меняет и не удаляет.
//  2. «Миграция» = резервная копия ключей fcam* в IndexedDB с проверкой чтением; повторный запуск безопасен.
//  3. Нет IndexedDB (приватный режим, запрет, ошибка) — Fresa работает как раньше, только без новых функций.
// Без сборщика: обычный ES-модуль, типы — в JSDoc.

const DB_NAME = 'fresa';
const DB_VERSION = 1;
const STORES = ['kv', 'blobs', 'drawings', 'meta'];
const LS_PREFIX = 'fcam';
export const MIGRATION_ID = 'ls-backup-1';

/** @type {Promise<IDBDatabase|null>|null} */
let dbp = null;
/** @type {{available:boolean, reason?:string, persisted?:boolean}} */
export const status = { available: false };

const req2p = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const tx2p = t => new Promise((ok, no) => { t.oncomplete = () => ok(); t.onerror = () => no(t.error); t.onabort = () => no(t.error || new Error('transaction aborted')); });

/** Открыть базу. Никогда не бросает исключение: при проблеме возвращает null и пишет причину в status. */
export function open() {
  if (dbp) return dbp;
  dbp = new Promise(resolve => {
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) { status.reason = 'IndexedDB нет в этом браузере'; return resolve(null); }
      const r = indexedDB.open(DB_NAME, DB_VERSION);
      r.onupgradeneeded = () => { const db = r.result; for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s); };
      r.onsuccess = () => { status.available = true; resolve(r.result); };
      r.onerror = () => { status.reason = String(r.error && r.error.message || r.error); resolve(null); };
      r.onblocked = () => { status.reason = 'база занята другой вкладкой'; resolve(null); };
    } catch (e) { status.reason = String(e && e.message || e); resolve(null); }
  });
  return dbp;
}

async function store(name, mode) {
  const db = await open();
  if (!db) throw new Error('IndexedDB недоступна: ' + (status.reason || ''));
  const t = db.transaction(name, mode);
  return { t, s: t.objectStore(name) };
}

// Файлы (Blob/File) хранятся как ArrayBuffer с типом и именем: Safari в режиме «Частный доступ» (и WebKit в тестах)
// не умеет класть Blob в IndexedDB — запись падала с ошибкой без текста. Старые записи с Blob читаются как раньше.
const isBlob = v => typeof Blob !== 'undefined' && v instanceof Blob;
async function pack(v) {
  if (isBlob(v)) return { __fresaBlob: await v.arrayBuffer(), type: v.type || '', name: v.name || '', lastModified: v.lastModified || 0 };
  if (v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype) {
    const o = {}; for (const [k, x] of Object.entries(v)) o[k] = isBlob(x) ? await pack(x) : x; return o;
  }
  return v;
}
function unpack(v) {
  if (v && typeof v === 'object' && v.__fresaBlob instanceof ArrayBuffer)
    return v.name && typeof File === 'function' ? new File([v.__fresaBlob], v.name, { type: v.type, lastModified: v.lastModified }) : new Blob([v.__fresaBlob], { type: v.type });
  if (v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype) {
    let ch = false; const o = {}; for (const [k, x] of Object.entries(v)) { o[k] = x && x.__fresaBlob instanceof ArrayBuffer ? (ch = true, unpack(x)) : x; } return ch ? o : v;
  }
  return v;
}
/** Прочитать значение. */
export async function get(name, key) { const { s } = await store(name, 'readonly'); return unpack(await req2p(s.get(key))); }
/** Записать значение и дождаться завершения транзакции (файлы внутри значения — см. pack). */
export async function put(name, key, value) { const v = await pack(value); const { t, s } = await store(name, 'readwrite'); s.put(v, key); await tx2p(t); }
/** Удалить значение (только из IndexedDB). */
export async function del(name, key) { const { t, s } = await store(name, 'readwrite'); s.delete(key); await tx2p(t); }
/** Все ключи хранилища. */
export async function keys(name) { const { s } = await store(name, 'readonly'); return req2p(s.getAllKeys()); }

/** SHA-256 строки или Blob → hex. */
export async function sha256(data) {
  const buf = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(await data.arrayBuffer());
  // crypto.subtle есть только на https (и не во всех браузерах на http://адрес-в-сети) — тогда считаем сами
  const h = globalThis.crypto && crypto.subtle ? new Uint8Array(await crypto.subtle.digest('SHA-256', buf)) : sha256js(buf);
  return [...h].map(b => b.toString(16).padStart(2, '0')).join('');
}
/** SHA-256 без crypto.subtle (FIPS 180-4). */
export function sha256js(m) {
  const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d,
    0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const n = m.length, L = ((n + 9 + 63) >> 6) << 6, p = new Uint8Array(L); p.set(m); p[n] = 0x80;
  const dv = new DataView(p.buffer); dv.setUint32(L - 8, Math.floor(n / 0x20000000)); dv.setUint32(L - 4, (n << 3) >>> 0);
  const w = new Uint32Array(64), r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < L; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + 4 * i);
    for (let i = 16; i < 64; i++) { const a = w[i - 15], b = w[i - 2]; w[i] = (w[i - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + w[i - 7] + (r(b, 17) ^ r(b, 19) ^ (b >>> 10))) >>> 0; }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32), ov = new DataView(out.buffer); H.forEach((v, i) => ov.setUint32(4 * i, v)); return out;
}

/** Сохранить файл (Blob) с контрольной суммой. Возвращает запись без самого Blob. */
export async function putBlob(id, blob, meta = {}) {
  const rec = { blob, type: blob.type, size: blob.size, sha256: await sha256(blob), name: meta.name || '', t: Date.now() };
  await put('blobs', id, rec);
  const back = await get('blobs', id);                      // проверка чтением
  if (!back || back.size !== rec.size || (await sha256(back.blob)) !== rec.sha256) throw new Error('файл в хранилище не совпал после записи');
  const { blob: _, ...info } = rec; return info;
}
export async function getBlob(id) { const r = await get('blobs', id); return r ? r.blob : null; }

/**
 * Резервная копия localStorage (ключи fcam*) в IndexedDB.
 * localStorage только читается. Копия проверяется чтением; запись о результате — в meta.
 * @returns {Promise<{ok:boolean, copied:number, unchanged:number, keys:string[], reason?:string}>}
 */
export async function backupLocalStorage() {
  const db = await open();
  if (!db) return { ok: false, copied: 0, unchanged: 0, keys: [], reason: status.reason };
  const lsKeys = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(LS_PREFIX)) lsKeys.push(k); }
  let copied = 0, unchanged = 0;
  for (const k of lsKeys.sort()) {
    const v = localStorage.getItem(k);
    if (v == null) continue;
    const h = await sha256(v), old = await get('kv', 'ls:' + k);
    if (old && old.sha256 === h) { unchanged++; continue; }
    await put('kv', 'ls:' + k, { v, sha256: h, t: Date.now() });
    const back = await get('kv', 'ls:' + k);
    if (!back || back.v !== v) return { ok: false, copied, unchanged, keys: lsKeys, reason: 'копия ключа ' + k + ' не совпала' };
    copied++;
  }
  await put('meta', MIGRATION_ID, { at: Date.now(), keys: lsKeys, ok: true });
  return { ok: true, copied, unchanged, keys: lsKeys };
}

/** Восстановить один ключ из резервной копии — только по явному действию пользователя. */
export async function restoreKey(k) {
  const r = await get('kv', 'ls:' + k);
  if (!r) return false;
  localStorage.setItem(k, r.v);
  return true;
}

/** Попросить браузер не очищать хранилище (Safari/Chrome решают сами, окно не показывается). */
export async function requestPersist() {
  try { if (navigator.storage && navigator.storage.persist) status.persisted = await navigator.storage.persist(); } catch (e) { /* не критично */ }
  return status.persisted;
}

/** Сколько места занято/доступно (если браузер сообщает). */
export async function estimate() {
  try { return navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null; } catch (e) { return null; }
}
