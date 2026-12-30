import { testTool } from './test-tools.ts';
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rename, access } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
const output = resolve('evidence/user-optimization-20261103'); await mkdir(output, { recursive: true });
const root = await mkdtemp(join(output, 'recovery-ui-'));
const windows = process.platform === 'win32';
const trash = windows ? '回收站' : '废纸篓';
const ffmpegPath = testTool('ffmpeg');
execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-n', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'fixture.mp4')]);
await writeFile(join(root, 'access-fixture'), 'fixture');
const env = { ...process.env, CLIPKEEP_TEST_MODE: '1', CLIPKEEP_TEST_ROOT: root }; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.'], env }), page = await app.firstWindow();
const watchdog = setTimeout(() => app.process().kill('SIGKILL'), 150000), checks = [], errors = [];
page.setDefaultTimeout(12000); page.on('pageerror', error => errors.push(error.message));
const snapshot = () => page.evaluate(async () => (await window.desktop.snapshot()).value);
const mark = name => { checks.push(name); console.log(`PASS ${name}`); };
async function until(predicate) {
  for (let i = 0; i < 200; i++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw new Error('Recovery condition timed out');
}
async function done() { await until(async () => { const state = await snapshot(); return state.job?.status === 'done' && !state.queue.activeId; }); }
async function background() {
  await app.evaluate(({ powerSaveBlocker, BrowserWindow, dialog }) => {
    globalThis.clipkeepEvidence = { blockers: [], progress: [] };
    const start = powerSaveBlocker.start.bind(powerSaveBlocker), progress = BrowserWindow.prototype.setProgressBar;
    powerSaveBlocker.start = type => { const id = start(type); globalThis.clipkeepEvidence.blockers.push(id); return id; };
    BrowserWindow.prototype.setProgressBar = function(value) { globalThis.clipkeepEvidence.progress.push(value); return progress.call(this, value); };
    dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
  });
  await page.getByLabel('视频链接', { exact: true }).fill('https://www.youtube.com/watch?v=abcdefghijk');
  await page.getByRole('button', { name: '预览选项', exact: true }).click(); await page.locator('.video-preview').waitFor();
  await page.getByRole('button', { name: '开始下载', exact: true }).click();
  await until(async () => !!(await snapshot()).queue.activeId);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await until(() => app.evaluate(({ BrowserWindow }, windows) => windows
    ? BrowserWindow.getAllWindows()[0].isMinimized() : !BrowserWindow.getAllWindows()[0].isVisible(), windows));
  await done();
  const result = await app.evaluate(({ app, BrowserWindow, powerSaveBlocker }) => {
    const evidence = globalThis.clipkeepEvidence;
    const window = BrowserWindow.getAllWindows()[0];
    if (window.isMinimized()) window.restore();
    window.show(); app.emit('activate');
    return { blockers: evidence.blockers, running: evidence.blockers.some(id => powerSaveBlocker.isStarted(id)), badge: app.dock?.getBadge() ?? '', progress: evidence.progress };
  });
  assert.ok(result.blockers.length); assert.equal(result.running, false); assert.equal(result.badge, '');
  assert.ok(result.progress.some(value => value > 0)); assert.equal(result.progress.at(-1), -1);
  await writeFile(join(output, 'background-results.json'), JSON.stringify(result, null, 2));
  mark('background close keeps download running; window restores; progress, badge and idle-sleep blocker release on completion');
}
async function files() {
  let task = (await snapshot()).job;
  const card = page.locator(`[data-task-id="${task.id}"]`);
  await card.getByRole('button', { name: '更多操作', exact: true }).click();
  await card.getByRole('button', { name: `成品移入${trash}`, exact: true }).click();
  await card.getByLabel('保留恢复文件用于再次发布成品').check();
  await card.getByRole('button', { name: `确认移入${trash}`, exact: true }).click();
  await until(async () => (await snapshot()).job.trashed);
  await assert.rejects(access(task.outputs[0])); await access(join(task.directory, '.work/source.mp4'));
  await card.getByRole('button', { name: '立即重试', exact: true }).click(); await done();
  assert.equal(await readFile(join(root, 'download-count'), 'utf8'), '1'); await access(task.outputs[0]);
  const moved = join(root, 'moved-task'); await rename(task.directory, moved);
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  });
  const canceled = await page.evaluate(id => window.desktop.relinkTask({ id }), task.id);
  assert.deepEqual(canceled, { ok: true, value: false });
  await card.getByRole('button', { name: '更多操作', exact: true }).click();
  await card.getByRole('button', { name: '关联移动后的文件夹', exact: true }).click();
  await card.getByText('已完成文件位置校验', { exact: true }).waitFor({ state: 'visible', timeout: 800 })
    .then(() => assert.fail('取消选择后显示了关联成功'), error => { if (error.name !== 'TimeoutError') throw error; });
  assert.equal((await snapshot()).job.directory, task.directory);
  mark('canceling folder selection keeps the original location and shows no success message');
  await app.evaluate(({ dialog }, directory) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] }); }, moved);
  await card.getByRole('button', { name: '更多操作', exact: true }).click();
  await card.getByRole('button', { name: '关联移动后的文件夹', exact: true }).click();
  await until(async () => (await snapshot()).job.directory === moved);
  task = (await snapshot()).job; await card.getByRole('button', { name: '播放', exact: true }).click();
  await card.getByRole('button', { name: '更多操作', exact: true }).click();
  await card.getByRole('button', { name: `成品移入${trash}`, exact: true }).click();
  await card.getByLabel('保留恢复文件用于再次发布成品').uncheck();
  await card.getByRole('button', { name: `确认移入${trash}`, exact: true }).click();
  await until(async () => (await snapshot()).job.trashed);
  await assert.rejects(access(join(task.directory, '.work')));
  await card.getByRole('button', { name: '立即重试', exact: true }).click(); await done();
  assert.equal(await readFile(join(root, 'download-count'), 'utf8'), '2');
  await page.getByRole('button', { name: '偏好设置', exact: true }).click();
  await page.getByRole('button', { name: '存储与隐私', exact: true }).click();
  await page.getByRole('button', { name: '清空历史与备份', exact: true }).click();
  await page.getByRole('button', { name: '确认清空历史与备份', exact: true }).click();
  await until(async () => JSON.parse(await readFile(join(root, 'user-data/tasks.backup.json'), 'utf8')).tasks.length === 0);
  await access(task.outputs[0]); await page.keyboard.press('Escape');
  mark('delete choices preserve or clear recovery; restored output reuses local source; moved folder verifies; history and backup clear together');
}
async function finishWechatAuthorization() {
  await until(() => app.windows().some(window => window.url() === 'app://clipkeep/access.html'));
  const toolbar = app.windows().find(window => window.url() === 'app://clipkeep/access.html');
  await until(() => app.windows().some(window => window.url().startsWith('https://yuanbao.tencent.com')));
  const remote = app.windows().find(window => window.url().startsWith('https://yuanbao.tencent.com'));
  await remote.getByRole('button', { name: '模拟登录', exact: true }).click(); await toolbar.getByRole('button', { name: '使用此会话', exact: true }).click();
  await toolbar.getByRole('button', { name: '返回拾片', exact: true }).click();
}
async function batchAuthorization() {
  await page.getByRole('button', { name: '双份', exact: true }).click();
  await until(async () => (await snapshot()).preferences.mode === 'both');
  await page.getByLabel('视频链接', { exact: true }).fill('https://www.youtube.com/watch?v=bcdefghijkl\nhttps://weixin.qq.com/sph/Abc123xyz');
  await page.getByRole('button', { name: '开始下载', exact: true }).click();
  await page.getByRole('button', { name: '授权元宝并继续', exact: true }).click();
  await finishWechatAuthorization();
  await until(async () => (await snapshot()).queue.tasks.some(task => task.mode === 'both' && task.accessMode === 'session'));
  await page.screenshot({ path: join(output, '06-batch-auth-return.png') });
  mark('batch platform authorization returns to the same item with dual-output selection and queues the authorized task');
}
async function restoreTaskAuthorization() {
  const url = 'https://weixin.qq.com/sph/Abc123xy2';
  const find = async () => (await snapshot()).queue.tasks.find(task => task.info.url === url);
  await done();
  await page.getByLabel('视频链接', { exact: true }).fill(url);
  await page.getByRole('button', { name: '预览选项', exact: true }).click();
  await page.locator('.video-preview').waitFor();
  await page.getByRole('button', { name: '仅加入队列', exact: true }).click();
  await until(async () => (await find())?.status === 'queued');
  const before = await find();
  const downloads = Number(await readFile(join(root, 'download-count'), 'utf8'));
  await page.getByRole('button', { name: '管理', exact: true }).click();
  await page.getByRole('button', { name: '撤销微信元宝授权', exact: true }).click();
  await until(async () => (await find())?.status === 'awaitingInput');
  await page.keyboard.press('Escape');
  const card = page.locator(`[data-task-id="${before.id}"]`);
  await card.getByRole('button', { name: '授权元宝并继续', exact: true }).click();
  await finishWechatAuthorization();
  await until(async () => (await find())?.status === 'done');
  const restored = await find();
  assert.equal(restored.id, before.id);
  assert.equal(restored.mode, 'both');
  assert.equal(restored.revision, before.revision + 1);
  assert.equal(restored.outputs.length, 2);
  assert.equal(Number(await readFile(join(root, 'download-count'), 'utf8')), downloads + 1);
  mark('revoked queued task resumes from its own card with the same ID, dual outputs and one media download');
}
try {
  await until(async () => (await snapshot()).tools.length === 4);
  await background(); await files(); await batchAuthorization(); await restoreTaskAuthorization(); assert.deepEqual(errors, []);
  await writeFile(join(output, 'recovery-ui-results.json'), JSON.stringify({ passed: true, root, checks, errors, at: new Date().toISOString() }, null, 2));
} catch (error) {
  await page.screenshot({ path: join(output, 'recovery-ui-failure.png') }); await writeFile(join(output, 'recovery-ui-failure.json'), JSON.stringify({ message: error.message, state: await snapshot(), text: await page.locator('body').innerText(), errors }, null, 2)); throw error;
} finally { await app.close(); clearTimeout(watchdog); }
