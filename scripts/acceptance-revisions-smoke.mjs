import { testTool } from './test-tools.ts';
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, writeFile, unlink } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
const output = resolve('evidence/clipkeep-v1/acceptance-revisions');
await mkdir(output, { recursive: true });
const root = await mkdtemp(join(output, 'ui-'));
execFileSync(testTool('ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-n', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'fixture.mp4')]);
await mkdir(join(root, 'user-data/tools/previous'), { recursive: true });
const parser = testTool('yt-dlp');
await copyFile(parser, join(root, 'user-data/tools/previous', basename(parser)));
const env = { ...process.env, CLIPKEEP_TEST_MODE: '1', CLIPKEEP_TEST_ROOT: root }; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.'], env }), page = await app.firstWindow(); page.setDefaultTimeout(12000);
const watchdog = setTimeout(() => app.process().kill('SIGKILL'), 150000), errors = [], checks = [];
page.on('pageerror', error => errors.push(error.message));
const snapshot = () => page.evaluate(async () => (await window.desktop.snapshot()).value);
const mark = text => { checks.push(text); console.log(`PASS ${text}`); };
async function until(predicate) {
  for (let i = 0; i < 200; i++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw new Error('Revision condition timed out');
}
async function read(id, start = false) {
  await page.getByLabel('视频链接', { exact: true }).fill(`https://www.youtube.com/watch?v=${id}`);
  await page.getByRole('button', { name: '预览选项', exact: true }).click(); await page.locator('.video-preview').waitFor();
  await page.getByRole('button', { name: start ? '开始下载' : '仅加入队列', exact: true }).click();
  await until(async () => (await snapshot()).queue.tasks.some(task => task.info.url.endsWith(id)));
  if (start) await until(async () => { const state = await snapshot(); return state.job.status === 'done' && !state.queue.activeId; });
}
async function instrument() {
  await app.evaluate(({ ipcMain }) => {
    globalThis.revisionEvidence = { storage: 0, maintenance: 0, failRead: false, inspected: [] };
    for (const [name, field, message] of [['storage', 'storage', '磁盘状态复验提示'], ['maintenance', 'maintenance', '版本状态复验提示'], ['inspect', 'inspected', '']]) {
      const channel = `clip:${name}`, original = ipcMain._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (event, input) => {
        const state = globalThis.revisionEvidence;
        if (name === 'inspect') state.inspected.push(input.url); else state[field]++;
        if (name !== 'inspect' && state.failRead) return { ok: false, error: { code: 'FIXTURE_READ', message } };
        return original(event, input);
      });
    }
  });
}
async function ordering() {
  await read('abcdefghijk', true); await read('bcdefghijkl', true);
  await read('cdefghijklm'); await read('defghijklmn');
  const waiting = async () => (await snapshot()).queue.tasks.filter(task => task.status === 'queued').map(task => task.id);
  const [first, second] = await waiting(), a = page.locator(`[data-task-id="${first}"]`), b = page.locator(`[data-task-id="${second}"]`);
  const priority = card => card.getByRole('button', { name: '优先', exact: true });
  assert.equal(await priority(a).isDisabled(), true);
  assert.equal(await priority(b).isEnabled(), true);
  await priority(b).click();
  await until(async () => (await waiting())[0] === second);
  assert.equal(await priority(b).isDisabled(), true);
  await priority(a).click();
  await until(async () => (await waiting())[0] === first);
  const move = await page.evaluate(id => window.desktop.taskAction({ action: 'move', id, position: 99 }), first);
  assert.equal(move.ok, true);
  assert.equal((await waiting())[1], first);
  for (const id of [first, second]) await page.evaluate(id => window.desktop.taskAction({ action: 'cancel', id }), id);
  mark('R02 mixed completed results and waiting tasks use waiting positions with both boundaries and move-to-front');
}
async function settings() {
  const modal = page.getByRole('dialog', { name: '偏好设置', exact: true });
  const open = () => page.getByRole('button', { name: '偏好设置', exact: true }).click();
  const tools = () => modal.getByRole('button', { name: '引擎与更新', exact: true }).click();
  const storage = () => modal.getByRole('button', { name: '存储与隐私', exact: true }).click();
  const counts = () => app.evaluate(() => ({ storage: globalThis.revisionEvidence.storage, maintenance: globalThis.revisionEvidence.maintenance }));
  await open(); await tools();
  await modal.getByText(/拾片 1\.0\.0 · (macOS|Windows)/).waitFor();
  await modal.getByRole('button', { name: '回退解析工具', exact: true }).waitFor();
  const afterTools = await counts(); assert.ok(afterTools.maintenance > 0); assert.equal(afterTools.storage, 0);
  await storage();
  const usage = modal.getByText(/成品 .*恢复文件 .*清理预计释放/); await usage.waitFor();
  const before = await usage.innerText(); assert.doesNotMatch(before, /恢复文件 0\.0 MB/);
  const beforeCleanup = await counts(); assert.equal(beforeCleanup.maintenance, afterTools.maintenance); assert.ok(beforeCleanup.storage > 0);
  await modal.getByRole('button', { name: '清理全部恢复文件', exact: true }).click();
  await modal.getByRole('button', { name: '确认清理恢复文件', exact: true }).click();
  await until(async () => (await usage.innerText()).includes('恢复文件 0.0 MB'));
  assert.ok((await counts()).storage > beforeCleanup.storage);
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });

  await app.evaluate(() => { globalThis.revisionEvidence.failRead = true; });
  await open(); await storage();
  await modal.getByRole('alert').filter({ hasText: '磁盘状态复验提示' }).waitFor();
  await tools(); await modal.getByRole('alert').filter({ hasText: '版本状态复验提示' }).waitFor();
  await page.keyboard.press('Escape');
  await app.evaluate(() => { globalThis.revisionEvidence.failRead = false; });
  await open(); await tools(); await modal.getByRole('button', { name: '回退解析工具', exact: true }).waitFor();
  await storage(); await usage.waitFor();
  assert.equal(await modal.getByRole('alert').count(), 0);
  await page.keyboard.press('Escape');
  mark('R04 independent settings reads show version and initial rollback, refresh storage after cleanup, and recover from visible read failures');
}
const text = () => page.getByLabel('视频链接', { exact: true });
const submit = () => page.getByRole('button', { name: '开始下载', exact: true }).click();
const card = () => page.locator('.issue-card');
const stopButton = () => page.getByRole('button', { name: '停止读取', exact: true });
const settledRead = () => stopButton().waitFor({ state: 'hidden' });
const url = id => `https://www.youtube.com/watch?v=${id}`;
const queued = id => snapshot().then(state => state.queue.tasks.find(task => task.info.url.endsWith(id)));
async function invalidBatch() {
  const cases = [['普通分享文案', /包含视频链接/], [Array.from({ length: 51 }, (_, i) => url('abcdefgh' + String(i).padStart(3, '0'))).join('\n'), /50 个链接/], ['x'.repeat(65537), /64 KiB/]];
  for (const [input, message] of cases) {
    await text().fill(input); await submit(); await page.getByRole('alert').filter({ hasText: message }).waitFor();
  }
  await page.getByRole('button', { name: '暂停队列', exact: true }).click();
  await text().fill(url('efghijklmno')); await submit();
  await until(() => queued('efghijklmno')); await settledRead();
  await page.locator(`[data-task-id="${(await queued('efghijklmno')).id}"]`).getByRole('button', { name: '移除', exact: true }).click();
  await until(async () => !await queued('efghijklmno'));
  assert.deepEqual(errors, []);
  mark('R03 plain text, 51 links and oversized input show recoverable inline alerts and a corrected input can be removed after enqueue');
}
async function removal() {
  await text().fill('https://localhost/video'); await submit();
  await card().getByRole('button', { name: '忽略', exact: true }).click();
  await card().waitFor({ state: 'hidden' });
  await writeFile(join(root, 'slow-read'), 'fixture');
  const ids = ['fghijklmnop', 'ghijklmnopq', 'hijklmnopqr'];
  await text().fill(ids.map(url).join('\n')); await submit();
  await page.locator('.waiting-item').filter({ hasText: '第 3 条' }).getByRole('button', { name: '移除', exact: true }).click();
  await until(() => queued(ids[0]));
  await stopButton().click(); await settledRead();
  const stopped = card().filter({ has: page.getByRole('button', { name: '重新读取', exact: true }) });
  await stopped.getByRole('button', { name: '忽略', exact: true }).click(); await card().waitFor({ state: 'hidden' });
  assert.equal(await app.evaluate((_electron, id) => globalThis.revisionEvidence.inspected.some(url => url.endsWith(id)), ids[2]), false);
  assert.equal(await queued(ids[1]), undefined); assert.equal(await queued(ids[2]), undefined);
  await unlink(join(root, 'slow-read'));
  const fresh = ['ijklmnopqrs', 'jklmnopqrst'];
  await text().fill(fresh.map(url).join('\n')); await submit();
  await until(() => queued(fresh[0])); await until(() => queued(fresh[1])); await settledRead();
  mark('R06 failed and stopped entries can be dismissed, removed waiting entries are never read or enqueued, and corrected batches enqueue both entries');
}
try {
  await until(async () => (await snapshot()).tools.length === 4); await instrument();
  await ordering(); await settings(); await invalidBatch(); await removal();
  assert.deepEqual(errors, []); await page.screenshot({ path: join(output, 'revision-ui.png') });
  await writeFile(join(output, 'ui-results.json'), JSON.stringify({ passed: true, root, checks, errors, at: new Date().toISOString() }, null, 2));
} catch (error) {
  await page.screenshot({ path: join(output, 'ui-failure.png') });
  await writeFile(join(output, 'ui-failure.json'), JSON.stringify({ message: error.message, snapshot: await snapshot(), text: await page.locator('body').innerText(), errors }, null, 2)); throw error;
} finally { await app.close(); clearTimeout(watchdog); }
