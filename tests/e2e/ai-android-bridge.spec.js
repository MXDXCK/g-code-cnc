// Страница + мост FresaAI тестовой сборки Android. Мост здесь ПОДМЕНЁН (имитация в браузере): проверяется логика страницы —
// модель не скачивается без двух нажатий, отмена, удаление, ответ модели — только подсказки. Настоящий мост и llama.cpp
// проверяются в android-ai.yml (ПК и эмулятор), на телефоне — не проверялось.
const { test, expect } = require('playwright/test');
const { openApp, fixture } = require('../helpers');

async function withBridge(page) {
  await page.addInitScript(() => {
    const S = { download: 'idle', done: 0, total: 1480 * 2 ** 20, bytes: 1480 * 2 ** 20, ready: false, calls: [] };
    window.__bridge = S;
    window.FresaAI = {
      status: () => JSON.stringify({ ok: S.ready, reason: S.ready ? 'модель на телефоне, готова' : 'модель не скачана', native: true, modelReady: S.ready, download: S.download,
        done: S.done, total: S.total, bytes: S.bytes, freeDisk: 20e9, ramTotal: 8e9, ramAvail: 5e9, error: S.error || '' }),
      download: () => { S.calls.push('download'); S.download = 'downloading'; S.done = 100 * 2 ** 20; setTimeout(() => window.__fresaAI.onEvent({ type: 'download', state: 'downloading', done: S.done, total: S.total }), 10); return window.FresaAI.status(); },
      cancelDownload: () => { S.calls.push('cancel'); S.download = 'cancelled'; S.error = 'загрузка отменена (скачанное сохранено — продолжится с этого места)'; window.__fresaAI.onEvent({ type: 'download', state: 'cancelled' }); },
      deleteModel: () => { S.calls.push('delete'); S.ready = false; S.download = 'idle'; return window.FresaAI.status(); },
      run: (b64, prompt, ctx, max, job) => { S.calls.push('run:' + ctx); setTimeout(() => window.__fresaAI.onEvent({ type: 'result', job, text: '{"plate":{"w":120,"h":80},"holes":[{"x":15,"y":15,"d":10},{"x":999,"y":5,"d":10}],"dims":["120","80"]}', ms: 900 }), 20); return JSON.stringify({ ok: true, job }); },
      stop: () => S.calls.push('stop'), unload: () => S.calls.push('unload'),
    };
  });
}

test('Android ТЕСТ: модель скачивается только после подтверждения; отмена; ответ — подсказки, неверное отбрасывается', async ({ page }) => {
  await withBridge(page);
  const errors = await openApp(page);
  await page.evaluate(() => { const s = __fcam.st(); Object.assign(s.stock, { shape: 'rect', x: 120, y: 80, z: 10, rr: 0, rch: 0, origin: 'corner' }); });
  await page.getByRole('button', { name: 'Меню', exact: true }).click();
  await page.locator('#shBody').getByRole('button', { name: /По чертежу/ }).click();
  await page.locator('#plateFile').setInputFiles(fixture('drawings', '01-plate-4-holes', 'plate.pdf'));
  await page.locator('#aiProv').selectOption('android');
  await expect(page.locator('#aiStatus')).toContainText('модель не скачана');
  await expect(page.locator('#aiRun')).toBeDisabled();
  // первое нажатие — только вопрос с размером; загрузки нет
  await page.locator('#aiDl').click();
  await expect(page.locator('#aiDl')).toContainText('Подтвердить: скачать 1480 МБ');
  expect(await page.evaluate(() => window.__bridge.calls)).toEqual([]);
  await page.locator('#aiDl').click();
  await expect(page.locator('#aiCfg')).toContainText('Скачано 100 МБ из 1480 МБ');
  await page.locator('#aiCancel').click();
  await expect(page.locator('#aiCfg')).toContainText('загрузка отменена');
  expect(await page.evaluate(() => window.__bridge.calls)).toEqual(['download', 'cancel']);
  // модель «скачана» — запуск; ответ проходит сверку с рисунком
  await page.evaluate(() => { window.__bridge.ready = true; window.__bridge.download = 'done'; });
  await page.locator('#aiProv').selectOption('none'); await page.locator('#aiProv').selectOption('android');
  await expect(page.locator('#aiStatus')).toContainText('готова');
  await page.locator('#aiRun').click();
  await expect(page.locator('#aiOut')).toContainText('которых нет на рисунке, — не используются: (999, 5)', { timeout: 15000 });
  expect(await page.evaluate(() => window.__bridge.calls.filter(c => c.startsWith('run')))).toEqual(['run:4096']);
  // в поля ничего не подставлено
  await expect(page.locator('#plateForm [name=x0]')).not.toHaveValue('999');
  expect(errors).toEqual([]);
});
