// SHA-256 без crypto.subtle (для http-адресов, где subtle нет): совпадает с node:crypto
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha256js } from '../../src/storage/idb.js';
const hex = u => [...u].map(b => b.toString(16).padStart(2, '0')).join('');
test('sha256js = node:crypto на разных длинах', () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, 100000]) {
    const b = new Uint8Array(n).map((_, i) => (i * 131 + 7) & 255);
    assert.equal(hex(sha256js(b)), createHash('sha256').update(b).digest('hex'), 'длина ' + n);
  }
});
