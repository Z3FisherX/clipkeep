import assert from 'node:assert/strict';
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
const history = Array.from({ length: 65 }, (_, index) => ({
  ...held, id: randomUUID(), requestId: randomUUID(), identity: 'archive-' + index,
  held: undefined, status: 'done', updatedAt: Date.now() - index, info: { ...held.info, title: '历史样本 ' + index },
}));
queue.model.state.tasks.push(...history);
await queue.model.save();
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
} finally { await app.close(); }
