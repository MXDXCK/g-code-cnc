# Сверить закреплённые в android/app/src/beta/.../BuildAi.java размер и SHA-256 файлов модели с хранилищем Hugging Face.
# Печатает настоящие значения. Код выхода 1 — если не совпало или ещё не закреплено (PIN_ME).
import json, re, sys, urllib.request
REPO = 'Qwen/Qwen3-VL-2B-Instruct-GGUF'
WANT = {'MODEL': 'Qwen3VL-2B-Instruct-Q4_K_M.gguf', 'MMPROJ': 'mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf'}
src = open('android/app/src/beta/java/ru/mxdxck/gcodecnc/BuildAi.java', encoding='utf-8').read()
pin = dict(re.findall(r'static final String (\w+) = "([^"]*)"', src))
tree = json.load(urllib.request.urlopen(f'https://huggingface.co/api/models/{REPO}/tree/main'))
by = {t['path']: t for t in tree}
bad = 0
for k, name in WANT.items():
    t = by.get(name)
    if not t: print('нет файла в хранилище:', name); bad = 1; continue
    sha, size = (t.get('lfs') or {}).get('oid'), (t.get('lfs') or {}).get('size', t.get('size'))
    print(f'{k}: {name} размер {size} SHA-256 {sha}')
    print(f'    static final String {k}_SHA256 = "{sha}";\n    static final String {k}_BYTES = "{size}";')
    if pin.get(k + '_SHA256') != sha or pin.get(k + '_BYTES') != str(size): print(f'  ✗ в BuildAi.java: {pin.get(k + "_SHA256")} / {pin.get(k + "_BYTES")}'); bad = 1
    else: print('  ✓ совпадает')
sys.exit(bad)
