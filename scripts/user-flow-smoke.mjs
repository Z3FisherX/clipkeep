import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { _electron as electron } from 'playwright';
import { add, fixture, url } from '../tests/fixtures/queue.ts';
import { testTool } from './test-tools.ts';

const { root, create } = await fixture();
const queue = create({ dataDirectory: join(root, 'user-data') });
await queue.initialize();
const held = await add(queue, url(), { held: true });
const clipped = await add(queue, url('bcdefghijkl'), { clip: { start: 1, end: 2 } });
clipped.status = 'awaitingInput';
const offline = await add(queue, url('cdefghijklm'));
offline.settings.directory = join(root, 'unavailable');
offline.status = 'awaitingInput'; offline.error = { code: 'DIRECTORY', message: '保存位置需要重新确认' };
const partial = await add(queue, url('efghijklmno'));
partial.status = 'failed'; partial.outputs = [join(root, 'remaining.m4a')];
partial.error = { code: 'OUTPUT_DELETE_PARTIAL', message: '仍有未移动的成品' };
const expiredVimeo = await add(queue, 'https://vimeo.com/76979873');
expiredVimeo.recovery = 'session';
expiredVimeo.accessMode = 'session';
expiredVimeo.qualityId = 'expired-id';
expiredVimeo.status = 'awaitingInput';
expiredVimeo.error = { code: 'FORMAT_EXPIRED', message: '清晰度已失效，请重新选择画质' };
const history = Array.from({ length: 65 }, (_, index) => ({
  ...held, id: randomUUID(), requestId: randomUUID(), identity: 'archive-' + index,
  held: undefined, status: 'done', updatedAt: Date.now() - index, info: { ...held.info, title: '历史样本 ' + index },
}));
history[35] = {
  ...history[35],
  identity: 'youtube:fghijklmnop:1',
  info: { ...history[35].info, id: 'fghijklmnop', url: url('fghijklmnop'), title: '历史样本 35' },
};
queue.model.state.tasks.push(...history);
await queue.model.save();
await writeFile(join(root, 'access-fixture'), 'fixture');
execFileSync(testTool('ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n', '-f', 'lavfi', '-i',
  'testsrc2=size=640x360:rate=24:duration=3', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '3',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'fixture.mp4')]);
const env = { ...process.env, CLIPKEEP_TEST_MODE: '1', CLIPKEEP_TEST_ROOT: root };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.'], env });
try {
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const card = id => page.locator('[data-task-id="' + id + '"]');
  const tasks = () => page.evaluate(async () => (await window.desktop.snapshot()).value.queue.tasks);
  await button('已完成').click();
  await button('下一页').click();
  await page.getByText('历史记录 2 / 3').waitFor();
  const first = card(history[30].id);
  assert.ok(await first.evaluate(el => el.ownerDocument.activeElement === el &&
    Math.abs(el.getBoundingClientRect().top - el.closest('.task-list').getBoundingClientRect().top) < 8));
  await button('下一页').click();
  await page.getByText('历史记录 3 / 3').waitFor();
  assert.equal(await page.locator('.task-card').count(), 5);
  await page.getByLabel('搜索任务').fill('历史样本 13');
  await card(history[13].id).waitFor();
  await page.getByLabel('搜索任务').fill('');
  console.log('PASS history page starts, final partial page and cross-page search');

  await page.getByLabel('视频链接', { exact: true }).fill(url('fghijklmnop'));
  await button('预览选项').click();
  await button('开始下载').click();
  await button('定位已有').click();
  await page.getByText('历史记录 2 / 3').waitFor();
  await card(history[35].id).waitFor();
  await page.waitForFunction(id => window.document.activeElement?.getAttribute('data-task-id') === id, history[35].id);
  await button('忽略').click();
  await card(history[35].id).getByRole('button', { name: '更多操作', exact: true }).click();
  await card(history[35].id).getByRole('button', { name: '删除记录', exact: true }).click();
  await card(history[35].id).waitFor({ state: 'detached' });
  await page.getByText('历史记录 2 / 3').waitFor();
  console.log('PASS locating archived history keeps its resolved page across later refreshes');

  await button('需处理').click();
  const partialCard = card(partial.id);
  await partialCard.getByRole('button', { name: /将剩余成品移入/ }).click();
  await partialCard.getByRole('button', { name: '保留成品' }).click();
  assert.equal(await partialCard.getByRole('button', { name: '立即重试' }).count(), 0);
  assert.equal((await tasks()).some(task => task.id === partial.id), false);
  console.log('PASS partial deletion offers confirmation instead of restarting the download');
  await button('重新准备来源').click(); await button('预览选项').click();
  const clip = page.getByLabel('时间片段', { exact: true });
  assert.equal(await clip.inputValue(), '00:00:01 - 00:00:02');
  await clip.fill(''); await button('更新任务来源').click();
  await card(clipped.id).getByText('等候开始').waitFor();
  assert.equal((await tasks()).find(t => t.id === clipped.id).clip, undefined);
  await page.getByLabel('视频链接', { exact: true }).fill(url('defghijklmn'));
  await button('预览选项').click(); await button('开始下载').click();
  await page.waitForFunction(async () => (await window.desktop.snapshot()).value.queue.tasks.some(t =>
    t.info.id === 'defghijklmn' && t.status === 'done'));
  await button('更换保存位置并继续').click();
  await card(offline.id).getByRole('button', { name: '播放', exact: true }).waitFor();
  const current = await tasks();
  for (const id of [held.id, clipped.id]) {
    const task = current.find(t => t.id === id);
    assert.equal(task.status, 'queued'); assert.equal(task.attempt, 0); assert.equal(task.held, true);
  }
  assert.deepEqual(errors, []);
  console.log('PASS cleared range, single start isolation and directory recovery');

  await button('偏好设置').click();
  const settings = page.getByRole('dialog', { name: '偏好设置' });
  await settings.getByRole('button', { name: '网络与会话' }).click();
  await settings.getByRole('button', { name: '登录Vimeo', exact: true }).click();
  let accessToolbar;
  for (let index = 0; index < 200; index++) {
    accessToolbar = app.windows().find(win => win.url() === 'app://clipkeep/access.html');
    if (accessToolbar) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(accessToolbar, 'Access toolbar did not open');
  await accessToolbar.getByRole('button', { name: '使用此会话', exact: true }).click();
  await page.waitForFunction(() => window.desktop.snapshot().then(result =>
    result.value.access?.some(session => session.platform === 'vimeo' && session.platformAuthorized && session.ready)));
  await settings.getByRole('button', { name: '完成', exact: true }).click();
  await button('需处理').click();
  const expiredCard = card(expiredVimeo.id);
  await expiredCard.getByRole('button', { name: '重新选择画质', exact: true }).click();
  const formatRepair = expiredCard.locator('.task-format-repair');
  await formatRepair.waitFor();
  assert.equal(await page.getByText('正在更新任务来源').count(), 0);
  await formatRepair.getByLabel('恢复画质').selectOption({ index: 1 });
  await formatRepair.getByRole('button', { name: '确认画质并继续', exact: true }).click();
  await page.waitForFunction(id => window.desktop.snapshot().then(result =>
    result.value.queue.tasks.some(task => task.id === id && task.status === 'done' && task.accessMode === 'session')), expiredVimeo.id);
  const afterRepair = await tasks();
  for (const id of [held.id, clipped.id]) {
    const task = afterRepair.find(t => t.id === id);
    assert.equal(task.status, 'queued'); assert.equal(task.attempt, 0); assert.equal(task.held, true);
  }
  assert.deepEqual(errors, []);
  console.log('PASS platform-authorized session repairs expired formats inline without releasing held tasks');
} finally { await app.close(); }
