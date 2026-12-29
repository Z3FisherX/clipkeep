import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, unlink } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const output = resolve('evidence/quick-download');
await mkdir(output, { recursive: true });
const root = await mkdtemp(join(output, 'ui-'));
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-n', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=3',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'fixture.mp4')]);
await writeFile(join(root, 'access-fixture'), 'fixture');
const env = { ...process.env, CLIPKEEP_TEST_MODE: '1', CLIPKEEP_TEST_ROOT: root };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.'], env });
const page = await app.firstWindow();
const checks = [], errors = [];
page.setDefaultTimeout(10000);
page.on('pageerror', error => errors.push(error.message));
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const input = page.getByLabel('视频链接', { exact: true });
const snapshot = () => page.evaluate(async () => (await window.desktop.snapshot()).value);
const url = index => 'https://www.youtube.com/watch?v=abcdefghij' + index;
const fixture = (name, text = '1') => writeFile(join(root, name), text);
const remove = name => unlink(join(root, name));
const mark = text => { checks.push(text); console.log('PASS', text); };
const shot = name => page.screenshot({ path: join(root, name + '.png'), animations: 'disabled' });
const shortcut = () => app.evaluate(({ app }) => app.emit('clip:test-quick-paste'));
const issues = page.getByRole('dialog', { name: '待处理与重复项' });
async function waitForState(predicate) {
  for (let i = 0; i < 250; i++) {
    const state = await snapshot();
    if (predicate(state.queue, state)) return state.queue;
    await sleep(70);
  }
  throw new Error('状态等待超时 ' + String(predicate));
}
const settled = n => waitForState(q => !q.activeId && q.paused && q.tasks.length === n && q.tasks.every(t => t.status === 'done'));
async function paste(text) {
  await fixture('quick-clipboard.txt', text);
  await button('粘贴并下载').click();
}
async function preview() {
  const quality = page.getByLabel('清晰度', { exact: true });
  const read = async () => {
    await button('读取视频').click();
    await page.locator('.video-preview').waitFor();
    await page.waitForFunction(() => !window.document.querySelector('.download-button').disabled);
  };
  await input.fill(url(0)); await read();
  await quality.selectOption('136'); await read(); assert.equal(await quality.inputValue(), '136');
  await input.fill(url(1)); await read(); assert.equal(await quality.inputValue(), '137');
  await input.fill('');
  mark('同内容重读保留 720p，换链接恢复最高 1080p');
}
async function single() {
  await paste('没有链接');
  await page.getByRole('alert').filter({ hasText: '包含视频链接' }).waitFor();
  assert.equal((await snapshot()).queue.tasks.length, 0);
  await paste('文案 ' + url(0));
  const task = (await settled(1)).tasks[0];
  assert.equal(task.qualityId, '137');
  const hash = createHash('sha256').update(await readFile(task.outputs[0])).digest('hex');
  assert.deepEqual(Object.values(task.checksums), [hash]);
  await shot('single');
  mark('无效剪贴板可恢复，单次粘贴即下载，真实 FFmpeg 输出与校验和一致');
}
async function streaming() {
  await fixture('slow-read');
  await input.fill([url(1), url(1), url(2)].join('\n'));
  await button('开始下载').click();
  await waitForState((q, s) => q.tasks.length === 2 && !!q.activeId && s.inspecting);
  await shot('streaming');
  await remove('slow-read');
  await settled(3);
  assert.equal(await readFile(join(root, 'download-count'), 'utf8'), '3');
  mark('主输入框多行去重，后续仍在读取时首条已运行，全批一次触发');
}
async function exceptions() {
  await paste([url(0), 'https://weixin.qq.com/sph/Abc123xyz', 'https://media.example.com/movie.mp4', url(3)].join('\n'));
  await settled(4);
  await button('查看待处理与重复项').click();
  await button('定位已有记录', issues).waitFor();
  await button('登录元宝后下载', issues).waitFor();
  await shot('issues');
  await issues.getByLabel('选择帖子视频').selectOption('2');
  const done = await settled(5);
  assert.equal(done.tasks.at(-1).info.videoIndex, 2);
  assert.equal(await issues.locator('.quick-issue').count(), 2);
  await button('关闭', issues).click();
  mark('已有记录、登录要求和多视频分别待处理，普通链接成功，选中第 2 条后自动保存');
}
async function original() {
  await fixture('original-quality');
  await paste([url(4), url(5)].join('\n'));
  const confirm = button('确认本批 2 条使用原始画质');
  await confirm.waitFor();
  assert.equal((await snapshot()).queue.tasks.length, 5);
  await remove('original-quality');
  await confirm.click();
  const result = await settled(7);
  assert(result.tasks.slice(-2).every(t => t.qualityId === 'raw'));
  mark('尺寸未知不自动提交，本批统一确认后保留原始选档');
}
async function retry() {
  await fixture('fail-download');
  await paste([url(6), url(7)].join('\n'));
  await waitForState(q => q.paused && !q.activeId && q.tasks.filter(t => t.status === 'failed').length === 2);
  await remove('fail-download');
  await button('重试这 2 条').click();
  const result = await settled(9);
  assert(result.tasks.slice(-2).every(t => t.attempt === 2));
  assert(result.tasks.slice(0, -2).every(t => t.attempt === 1));
  mark('一键重试本轮网络失败项，成功任务不重跑');
}
async function shortcuts() {
  assert.equal(await shortcut(), false);
  await button('设置与帮助').click();
  const toggle = page.getByRole('checkbox', { name: /启用全局快捷键/ });
  await toggle.check();
  await page.waitForFunction(() => !window.document.querySelector('.settings-section input[type=checkbox]').disabled);
  assert.equal((await page.evaluate(() => window.desktop.getQuickShortcut())).value, true);
  await page.keyboard.press('Escape');
  await fixture('slow-read');
  await fixture('quick-clipboard.txt', url(8));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
  assert.equal(await shortcut(), true);
  await waitForState((q, s) => s.inspecting);
  await fixture('quick-clipboard.txt', url('Y'));
  assert.equal(await shortcut(), true);
  await page.getByText('另有 1 批等待读取').waitFor();
  await remove('slow-read');
  const results = await settled(11);
  assert.deepEqual(results.tasks.slice(-2).map(task => task.info.id), ['abcdefghij8', 'abcdefghijY']);
  assert(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()));
  await button('设置与帮助').click();
  await page.waitForFunction(() => window.document.querySelector('.settings-section input[type=checkbox]').checked);
  await toggle.uncheck();
  await page.waitForFunction(() => !window.document.querySelector('.settings-section input[type=checkbox]').disabled);
  await page.keyboard.press('Escape');
  assert.equal(await shortcut(), false);
  mark('快捷键默认关闭，显式启用后模拟连续触发可唤醒、顺序保存，禁用后解绑');
}
async function login() {
  const count = (await snapshot()).queue.tasks.length;
  await button('查看待处理与重复项').click();
  await button('登录元宝后下载', issues).click();
  await waitForState(() => app.windows().some(w => w.url().startsWith('https://yuanbao.tencent.com')));
  const remote = app.windows().find(w => w.url().startsWith('https://yuanbao.tencent.com'));
  const toolbar = app.windows().find(w => w.url() === 'app://clipkeep/access.html');
  await button('模拟登录', remote).click();
  assert.equal((await snapshot()).queue.tasks.length, count);
  await button('使用此会话', toolbar).click();
  await button('返回拾片', toolbar).click();
  const result = await settled(count + 1);
  assert.equal(result.tasks.at(-1).accessMode, 'session');
  await button('关闭', issues).click();
  mark('视频号需显式授权，模拟授权后自动继续原来的链接');
}
async function repeatFromHistory() {
  const initial = (await snapshot()).queue.tasks;
  const first = initial[0];
  await button('视频 + 音频 MP4 + M4A').click();
  await waitForState((q, state) => state.preferences.mode === 'both');
  await page.getByRole('tab', { name: '历史', exact: true }).click();
  await button('重新下载', page.locator('[data-task-id="' + first.id + '"]')).click();
  assert.equal(await button('带声视频 MP4').getAttribute('aria-pressed'), 'true');
  await button('开始下载').click();
  await page.getByText('已跳过重复 2 条').waitFor();
  await button('查看待处理与重复项').click();
  await issues.getByRole('button', { name: '仍然添加' }).last().click();
  const outcome = await settled(initial.length + 1);
  assert.equal(outcome.tasks.at(-1).mode, first.mode);
  assert.equal(outcome.tasks.at(-1).outputs.length, 1);
  await button('关闭', issues).click();
  mark('重新下载先确认重复，沿用界面显示的视频模式而非全局双输出');
}
async function paused() {
  const count = (await snapshot()).queue.tasks.length;
  await fixture('slow-read');
  await paste(url(9));
  await waitForState((q, s) => s.inspecting);
  await button('停止读取').click();
  await waitForState((q, s) => !s.inspecting);
  await remove('slow-read');
  assert.equal((await snapshot()).queue.tasks.length, count);
  await input.fill(url(9)); await button('读取视频').click();
  await button('加入队列').click();
  await waitForState(q => q.tasks.length === count + 1);
  await input.fill('');
  await paste(url('Z'));
  const queue = await waitForState(q => q.tasks.length === count + 2);
  assert.equal(queue.autoStartBlocked, true);
  assert(queue.paused && !queue.activeId && queue.tasks.slice(-2).every(t => t.status === 'queued'));
  await page.getByText('已加入 1 条，等待继续队列').waitFor();
  mark('停止读取不入队，手动等待任务不被快速下载唤醒');
}
try {
  const ready = await waitForState((q, s) => s.mock && s.tools.length === 4 && s.tools.every(t => t.ready));
  assert.equal(ready.tasks.length, 0);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(820, 640));
  await shot('empty');
  await preview(); await single(); await streaming(); await exceptions(); await original();
  await retry(); await shortcuts(); await login(); await repeatFromHistory(); await paused();
  assert.deepEqual(errors, []);
  await writeFile(join(root, 'result.json'), JSON.stringify({ passed: true, checks, errors }, null, 2));
  console.log(root);
} catch (error) {
  await shot('failure');
  console.log(root, errors, (await snapshot()).queue.tasks.map(t => [t.status, t.error?.code]));
  throw error;
} finally { await app.close(); }
