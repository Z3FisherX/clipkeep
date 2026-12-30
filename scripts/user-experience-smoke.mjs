import { testTool } from './test-tools.ts';
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, unlink, readFile, appendFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
const output = resolve('evidence/clipkeep-v1/experience');
await mkdir(output, { recursive: true });
const root = await mkdtemp(join(output, 'ui-'));
execFileSync(testTool('ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-n', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'fixture.mp4')]);
await writeFile(join(root, 'access-fixture'), 'fixture');
const env = { ...process.env, CLIPKEEP_TEST_MODE: '1', CLIPKEEP_TEST_ROOT: root }; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.'], env });
app.process().stderr.on('data', chunk => { void appendFile(join(output, 'electron-stderr.log'), chunk); });
const watchdog = setTimeout(() => app.process().kill('SIGKILL'), 180000);
const page = await app.firstWindow(); page.setDefaultTimeout(12000);
const checks = [], errors = [];
page.on('pageerror', error => errors.push(error.message));
const mark = text => { checks.push(text); console.log(`PASS ${text}`); };
const snapshot = () => page.evaluate(async () => (await window.desktop.snapshot()).value);
const shot = name => page.screenshot({ path: join(output, `${name}.png`) });
async function until(predicate) {
  for (let i = 0; i < 200; i++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw new Error('Experience condition timed out');
}
async function settled(status) { await until(async () => { const state = await snapshot(); return state.job?.status === status && !state.queue.activeId; }); }
async function read(id) {
  await page.getByLabel('视频链接', { exact: true }).fill(`https://www.youtube.com/watch?v=${id}`);
  await page.getByRole('button', { name: '预览选项', exact: true }).click(); await page.locator('.video-preview').waitFor();
}
async function results() {
  await read('abcdefghijk'); await page.getByRole('button', { name: '开始下载', exact: true }).click(); await settled('done');
  const card = page.locator('.task-card.done'); await card.getByRole('button', { name: '播放', exact: true }).click();
  assert.equal(await card.count(), 1); await shot('01-result'); mark('successful result remains visible and opens its verified file');
  await read('abcdefghijk');
  await page.getByRole('button', { name: '仅加入队列', exact: true }).click();
  await page.getByRole('button', { name: '定位已有', exact: true }).click();
  await until(async () => await card.evaluate(element => element === window.document.activeElement)); mark('duplicate link directly focuses existing result');
  await page.getByRole('button', { name: '忽略', exact: true }).click();
  await writeFile(join(root, 'fail-download'), '1'); await read('bcdefghijkl');
  await page.getByRole('button', { name: '开始下载', exact: true }).click(); await settled('failed');
  await page.getByRole('button', { name: '需处理', exact: true }).click();
  const failed = page.locator('.task-card.failed');
  await failed.getByText('网络连接中断（本地模拟）。请重试。', { exact: true }).waitFor();
  await failed.getByRole('button', { name: '检查代理', exact: true }).click();
  await page.getByRole('dialog', { name: '偏好设置', exact: true }).getByRole('heading', { name: '网络代理', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await unlink(join(root, 'fail-download'));
  const id = (await snapshot()).queue.tasks.find(task => task.status === 'failed').id;
  const original = page.locator(`[data-task-id="${id}"]`);
  await original.getByRole('button', { name: '断点续传', exact: true }).click();
  await page.getByRole('button', { name: '下载中', exact: true }).click();
  await page.getByRole('button', { name: '暂停队列', exact: true }).click();
  await original.getByRole('button', { name: '暂停', exact: true }).click();
  await settled('interrupted');
  await page.getByRole('button', { name: '需处理', exact: true }).click();
  await original.getByRole('button', { name: '重新排队', exact: true }).click();
  await until(async () => (await snapshot()).queue.tasks.some(task => task.id === id && task.status === 'queued'));
  await until(async () => await page.getByRole('button', { name: '全部任务', exact: true }).getAttribute('aria-current') === 'page');
  assert.equal((await snapshot()).queue.paused, true);
  await page.getByRole('button', { name: '继续队列', exact: true }).click(); await settled('done');
  assert.equal((await snapshot()).job.id, id);
  await shot('02-retry'); mark('network failure opens proxy settings and can resume, pause, requeue and finish the original task');
}

const taskWithId = id => snapshot().then(state => state.queue.tasks.find(task => task.info.url.endsWith(id)));
const link = id => `https://www.youtube.com/watch?v=${id}`;
const startDownload = () => page.getByRole('button', { name: '开始下载', exact: true }).click();

async function batch() {
  await writeFile(join(root, 'slow-read'), '1');
  const [first, second, third] = ['cdefghijklm', 'defghijklmn', 'efghijklmno'];
  await page.getByLabel('视频链接', { exact: true }).fill([first, second, third].map(link).join('\n'));
  await startDownload();
  await page.locator('.waiting-item').filter({ hasText: '第 3 条' }).getByRole('button', { name: '移除', exact: true }).click();
  await until(() => taskWithId(first));
  const stop = page.getByRole('button', { name: '停止读取', exact: true });
  await stop.click(); await stop.waitFor({ state: 'hidden' });
  const issue = page.locator('.issue-card');
  await issue.getByRole('button', { name: '重新读取', exact: true }).waitFor();
  await page.getByRole('button', { name: '下载中', exact: true }).click();
  await page.getByRole('button', { name: '需处理', exact: true }).click();
  assert.equal(await issue.count(), 1);
  await unlink(join(root, 'slow-read'));
  await issue.getByRole('button', { name: '重新读取', exact: true }).click();
  await until(() => taskWithId(second)); await issue.waitFor({ state: 'hidden' });
  assert.equal(await taskWithId(third), undefined);
  await page.getByRole('button', { name: '双份', exact: true }).click();
  await page.getByLabel('默认清晰度', { exact: true }).selectOption('720');
  await page.getByLabel('视频链接', { exact: true }).fill(['efghijklmno', 'fghijklmnop'].map(link).join('\n'));
  await startDownload(); await until(() => taskWithId(third)); await until(() => taskWithId('fghijklmnop'));
  for (const id of [third, 'fghijklmnop']) {
    const task = await taskWithId(id);
    assert.equal(task.mode, 'both');
    assert.equal(task.settings.quality, '720');
  }
  await until(async () => {
    const state = await snapshot();
    return !state.queue.activeIds.length && state.queue.tasks.filter(task => [third, 'fghijklmnop'].some(id => task.info.url.endsWith(id))).every(task => task.status === 'done');
  });
  await shot('03-batch');
  mark('batch auto-enqueues each read, supports stopping, removing waiting entries, retrying a stopped entry and uniform defaults');
}

async function toolsAndSettings() {
  await writeFile(join(root, 'missing-tool'), '1');
  await page.getByRole('button', { name: '偏好设置', exact: true }).click();
  const modal = page.getByRole('dialog', { name: '偏好设置', exact: true });
  await modal.getByLabel('应用外观', { exact: true }).selectOption('dark');
  await until(async () => await page.locator('.app-shell').getAttribute('data-theme') === 'dark');
  await modal.getByLabel('应用外观', { exact: true }).selectOption('system');
  await until(async () => await page.locator('.app-shell').getAttribute('data-theme') === 'system');
  await modal.getByRole('button', { name: '引擎与更新', exact: true }).click();
  await modal.getByRole('button', { name: '重新检测', exact: true }).click();
  await until(async () => (await snapshot()).tools.some(tool => !tool.ready));
  await modal.getByRole('button', { name: '选择 ffmpeg', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  const onboarding = page.getByRole('main', { name: '首次准备' });
  await onboarding.getByText('部分组件需要检查', { exact: true }).waitFor();
  await onboarding.getByRole('progressbar', { name: '组件准备进度' }).waitFor();
  const card = onboarding.locator('.onboarding-card'), directory = onboarding.locator('.onboarding-directory');
  const [cardBounds, directoryBounds] = await Promise.all([card.boundingBox(), directory.boundingBox()]);
  assert.ok(cardBounds && directoryBounds && directoryBounds.x + directoryBounds.width < cardBounds.x + cardBounds.width);
  await shot('onboarding-missing-tool');
  await unlink(join(root, 'missing-tool'));
  await onboarding.getByRole('button', { name: '重新检查', exact: true }).click();
  await until(async () => (await snapshot()).tools.every(tool => tool.ready));
  await onboarding.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '偏好设置', exact: true }).click();
  await modal.getByRole('button', { name: '存储与隐私', exact: true }).click();
  await modal.getByText(/成品 .*恢复文件 .*清理预计释放/).waitFor();
  await modal.getByRole('button', { name: '清空历史与备份', exact: true }).waitFor();
  await modal.getByRole('button', { name: '引擎与更新', exact: true }).click();
  await modal.getByRole('button', { name: '导出脱敏诊断', exact: true }).click();
  await modal.getByText('已导出版本、工具状态、任务数量及故障代码。', { exact: true }).waitFor();
  const diagnostics = await readFile(join(root, 'diagnostics.json'), 'utf8');
  assert.equal(diagnostics.includes(root), false); assert.equal(diagnostics.includes('youtube.com'), false);
  await shot('04-settings'); await page.keyboard.press('Escape');
  mark('missing tools show onboarding, recheck restores workspace, and theme, disk and redacted diagnostics update in settings');
}
async function authorization() {
  await page.getByLabel('视频链接', { exact: true }).fill('https://weixin.qq.com/sph/Abc123xyz');
  await page.getByRole('button', { name: '双份', exact: true }).click();
  await page.getByRole('button', { name: '预览选项', exact: true }).click(); await page.locator('.read-recovery').waitFor();
  await page.locator('.read-recovery').getByRole('button', { name: '授权元宝并继续', exact: true }).click();
  await until(() => app.windows().some(window => window.url() === 'app://clipkeep/access.html'));
  const toolbar = app.windows().find(window => window.url() === 'app://clipkeep/access.html');
  await until(() => app.windows().some(window => window.url().startsWith('https://yuanbao.tencent.com')));
  const remote = app.windows().find(window => window.url().startsWith('https://yuanbao.tencent.com'));
  await remote.getByRole('button', { name: '模拟登录', exact: true }).click();
  await toolbar.getByRole('button', { name: '使用此会话', exact: true }).click();
  await toolbar.getByRole('button', { name: '返回拾片', exact: true }).click();
  await page.getByRole('heading', { name: '视频号测试影片', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: '双份', exact: true }).getAttribute('aria-pressed'), 'true');
  await shot('05-auth-return'); mark('explicit Yuanbao authorization automatically resumes original link and retains dual-output selection');
}
async function layout() {
  for (const density of ['standard', 'comfortable']) {
    await page.evaluate(value => window.desktop.preferences({ density: value }), density);
    for (const [width, height] of [[820, 640], [1000, 700], [1280, 850]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), [width, height]);
      await until(() => page.evaluate(([w, h]) => window.innerWidth === w && window.innerHeight === h, [width, height]));
      const dimensions = await page.evaluate(() => [window.document.documentElement.scrollWidth, window.document.documentElement.scrollHeight]);
      assert.deepEqual(dimensions, [width, height], `Document scroll dimensions at ${density} density`);
      const button = await page.getByRole('button', { name: '开始下载', exact: true }).boundingBox(); assert.ok(button && button.y + button.height <= height);
      await page.locator('.workspace').evaluate(element => element.scrollTop = element.scrollHeight);
      await page.getByRole('button', { name: '偏好设置', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: '偏好设置', exact: true });
      await dialog.getByRole('button', { name: '存储与隐私', exact: true }).click();
      const clearHistory = dialog.getByRole('button', { name: '清空历史与备份', exact: true });
      await clearHistory.scrollIntoViewIfNeeded();
      const bounds = await clearHistory.boundingBox();
      assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= height);
      await page.keyboard.press('Escape');
      await shot(`layout-${density}-${width}`);
    }
  }
  await page.keyboard.press(process.platform === 'win32' ? 'Control+l' : 'Meta+l'); assert.equal(await page.getByLabel('视频链接', { exact: true }).evaluate(element => element === window.document.activeElement), true);
  mark('standard and comfortable density fit three window sizes, with scrolling and keyboard focus');
}
try {
  await until(async () => (await snapshot()).tools.length === 4);
  await results(); await batch(); await toolsAndSettings(); await authorization(); await layout();
  assert.deepEqual(errors, []);
  await writeFile(join(output, 'ui-results.json'), JSON.stringify({ passed: true, at: new Date().toISOString(), root, checks, errors }, null, 2));
} catch (error) {
  await shot('ui-failure'); await writeFile(join(output, 'ui-failure.json'), JSON.stringify({ message: error.message, state: await snapshot(), text: await page.locator('body').innerText(), errors }, null, 2)); throw error;
} finally { await app.close(); clearTimeout(watchdog); }
