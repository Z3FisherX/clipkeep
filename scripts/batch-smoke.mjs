import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const output = resolve('evidence/batch-ui');
await mkdir(output, { recursive: true });
const root = await mkdtemp(join(output, 'runtime-'));
const env = { ...process.env, CLIPKEEP_TEST_MODE: '1', CLIPKEEP_TEST_ROOT: root };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.'], env });
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const watchdog = setTimeout(() => app.process().kill('SIGKILL'), 90_000);
const composer = page.locator('.composer');
const source = composer.getByLabel('视频链接', { exact: true });
const action = name => composer.getByRole('button', { name, exact: true });
const dialog = page.getByRole('dialog', { name: '选择视频', exact: true });
const issues = page.locator('.issue-card');
const botCheck = join(root, 'bot-check');
const tasks = () => page.evaluate(async () => (await window.desktop.snapshot()).value.queue.tasks);
async function waitCount(count) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const current = await tasks();
    if (current.length === count) return current;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Expected ${count} queued tasks`);
}
const bili = 'https://www.bilibili.com/video/BV1M34y1j7Aa';
const youtube = 'https://www.youtube.com/playlist?list=PLclipkeepDemo01';

async function openPlaylist(url, button = '开始下载') {
  await source.fill(url);
  await action(button).click();
  await dialog.waitFor({ state: 'visible' });
  assert.equal(await dialog.getByRole('checkbox').count(), 3);
}

try {
  await source.waitFor({ state: 'visible' });
  const paused = await page.evaluate(() => window.desktop.taskAction({ action: 'pause' }));
  assert.equal(paused.ok, true);

  await source.fill(bili + '?p=1');
  await action('预览选项').click();
  await action('查看全部分P').click();
  await dialog.waitFor();
  assert.equal(await dialog.getByRole('checkbox').count(), 3);
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await composer.getByLabel('输出编码').selectOption('original');
  await composer.getByLabel('时间片段', { exact: true }).fill('00:01 - 00:02');
  await composer.getByText(/精准裁剪需选择/).waitFor();
  assert.equal(await action('开始下载').isDisabled(), true);
  await composer.getByLabel('输出编码').selectOption('compatible');
  assert.equal(await action('开始下载').isEnabled(), true);
  await action('关闭预览').click();

  await writeFile(botCheck, 'fixture');
  await source.fill('https://www.youtube.com/watch?v=abcdefghijk\nhttps://www.youtube.com/watch?v=abcdefghijl');
  await action('开始下载').click();
  const retryRows = issues.getByRole('button', { name: '重新读取', exact: true });
  await retryRows.nth(1).waitFor();
  assert.equal(await retryRows.count(), 2);
  assert.equal((await tasks()).length, 0);
  assert.equal(await issues.getByRole('button', { name: '仍然下载', exact: true }).count(), 0);
  await unlink(botCheck);
  await retryRows.first().click();
  await waitCount(1);
  await retryRows.first().click();
  await waitCount(2);

  await openPlaylist(bili, '预览选项');
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await writeFile(botCheck, 'fixture');
  if (await source.inputValue() !== bili) await source.fill(bili);
  await action('预览选项').click();
  await composer.getByRole('alert').waitFor();
  assert.equal(await dialog.isVisible(), false);
  assert.equal((await tasks()).length, 2);
  await unlink(botCheck);
  await openPlaylist(bili, '预览选项');

  const first = dialog.getByRole('checkbox', { name: '第 1 集', exact: true });
  assert.equal(await first.isChecked(), true);
  await dialog.getByRole('button', { name: '反选', exact: true }).click();
  assert.equal(await first.isChecked(), false);
  assert.equal(await dialog.getByRole('button', { name: '加入队列', exact: true }).isDisabled(), true);
  await dialog.getByRole('button', { name: '全选', exact: true }).click();
  assert.equal(await first.isChecked(), true);
  await dialog.getByRole('checkbox', { name: '第 2 集', exact: true }).uncheck();
  await dialog.getByRole('button', { name: '加入队列', exact: true }).click();
  const biliTasks = await waitCount(4);
  assert.deepEqual(biliTasks.filter(task => task.info.platform === 'bilibili').map(task => task.info.videoIndex), [1, 3]);

  await openPlaylist(youtube);
  await dialog.getByRole('checkbox', { name: '第 1 集', exact: true }).uncheck();
  await dialog.getByRole('checkbox', { name: '第 3 集', exact: true }).uncheck();
  await dialog.getByRole('button', { name: '加入队列', exact: true }).click();
  const all = await waitCount(5);
  assert.equal(all.find(task => task.info.id === 'playlist002')?.status, 'queued');
  assert.ok(all.every(task => task.status === 'queued'));

  await source.fill(bili + '?p=2');
  await action('预览选项').click();
  await composer.getByLabel('清晰度', { exact: true }).selectOption('136');
  await composer.getByLabel('字幕', { exact: true }).selectOption('embed');
  await composer.getByLabel('时间片段', { exact: true }).fill('00:01 - 00:02');
  await action('查看全部分P').click();
  await dialog.getByRole('checkbox', { name: '第 1 集', exact: true }).uncheck();
  await dialog.getByRole('checkbox', { name: '第 3 集', exact: true }).uncheck();
  const addParts = dialog.getByRole('button', { name: '加入队列', exact: true });
  assert.equal(await addParts.isDisabled(), true);
  await dialog.getByRole('radio', { name: '保存所选分P的全片', exact: true }).check();
  assert.equal(await addParts.isEnabled(), true);
  await dialog.getByRole('radio', { name: '对所选分P使用 00:01 - 00:02', exact: true }).check();
  await addParts.click();
  const part = (await waitCount(6)).find(task => task.info.platform === 'bilibili' && task.info.videoIndex === 2);
  assert.equal(part?.qualityId, '136');
  assert.equal(part?.subtitles, 'embed');
  assert.deepEqual(part?.clip, { start: 1, end: 2 });
  assert.equal(part?.status, 'queued');
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(output, 'batch-recovery.png') });
  await writeFile(join(output, 'results.json'), JSON.stringify({ passed: true, errors,
    checks: ['统一投放栏识别多条链接和逐项失败', '失败后重新读取才能入队', '读取失败清除上次选集',
      'B站多P和 YouTube 播放列表只加入勾选项', 'B站分P继承预览清晰度、字幕和显式选中的片段', '暂停队列保持暂停'] }, null, 2));
  console.log('PASS unified batch recovery and playlist selection');
} catch (error) {
  await page.screenshot({ path: join(output, 'error.png') });
  await writeFile(join(output, 'error.json'), JSON.stringify({ tasks: await tasks(), text: await page.locator('body').innerText() }, null, 2));
  throw error;
} finally {
  await app.close(); clearTimeout(watchdog);
}
