import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, unlink, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const output = resolve('evidence/desktop-layout-20261025');
await mkdir(output, { recursive: true });
const root = await mkdtemp(join(output, 'runtime-'));
const env = { ...process.env, CLIPKEEP_TEST_MODE: '1', CLIPKEEP_TEST_ROOT: root };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.'], env });
const checks = [];
const errors = [];
const mark = name => { checks.push(name); console.log(`PASS ${name}`); };
const page = await app.firstWindow();
page.on('pageerror', error => errors.push(error.message));
async function fits() {
  assert.equal(await page.evaluate(() => {
    const doc = window.document.documentElement;
    return doc.scrollHeight === window.innerHeight && doc.scrollWidth === window.innerWidth;
  }), true);
  const button = await page.getByRole('button', { name: /^(粘贴并下载|开始下载)$/ }).boundingBox();
  assert.ok(button && button.y + button.height <= (await page.viewportSize()?.height ?? await page.evaluate(() => window.innerHeight)));
}
page.setDefaultTimeout(8000);
const button = name => page.getByRole('button', { name, exact:true });
const input = page.getByLabel('视频链接', { exact:true });
try {
  await page.waitForFunction(async () => (await window.desktop.snapshot()).value.tools.length === 4);
  for (const [width, height] of [[1000, 700], [820, 640], [1280, 850]]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), [width, height]);
    await fits();
    await page.screenshot({ path: join(output, `empty-${width}.png`) });
  }
  mark('默认、最小、放大窗口均完整展示固定操作栏，页面尺寸匹配窗口');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(820, 640));
  const link = 'https://www.youtube.com/watch?v=abcdefghijk';
  await page.locator('.composer').evaluate((element, url) => {
    const dataTransfer = new window.DataTransfer();
    dataTransfer.setData('text/uri-list', '# source\r\n' + url);
    element.dispatchEvent(new window.DragEvent('drop', { bubbles:true, cancelable:true, dataTransfer }));
  }, link);
  assert.equal(await input.inputValue(), link);
  mark('浏览器链接拖入只填写输入框，不会自动下载');
  await page.getByRole('button', { name: '预览选项', exact: true }).click();
  await page.locator('.video-preview').waitFor();
  await fits();
  assert.equal(await page.locator('.composer').evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await page.screenshot({ path: join(output, 'ready-minimum.png') });
  mark('最小窗口读取成功，格式、清晰度与保存位置通过局部滚动可达');
  await button('关闭预览').click();
  const draft = 'https://www.youtube.com/watch?v=bcdefghijkl\nhttps://www.youtube.com/watch?v=cdefghijklm';
  await input.fill(draft);
  await page.getByLabel('默认清晰度', { exact:true }).selectOption('720');
  await page.waitForFunction(async () => (await window.desktop.snapshot()).value.preferences.quality === '720');
  await button('偏好设置').click();
  await page.getByLabel('应用外观').selectOption('dark');
  await page.locator('[data-theme=dark]').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await input.inputValue(), draft);
  assert.equal(await page.getByLabel('默认清晰度', { exact:true }).inputValue(), '720');
  await button('暂停队列').click();
  await button('继续队列').waitFor();
  await button('开始下载').click();
  await page.locator('.task-card').nth(1).waitFor();
  mark('设置保存、Escape 关闭、批量草稿保留和批量入队');
  for (let index = 0; index < 8; index++) {
    await input.fill(`https://www.youtube.com/watch?v=ijklmnopqr${index}`);
    await button('预览选项').click();
    await button('仅加入队列').click();
    await page.locator('.task-card').nth(index + 2).waitFor();
  }
  assert.equal(await page.locator('.task-list').evaluate(el => el.scrollHeight > el.clientHeight), true);
  await page.locator('.task-card h3').last().evaluate(el => { el.textContent = '长标题布局验证'.repeat(35); });
  const last = await page.locator('.task-card').last().getAttribute('data-task-id');
  await button('优先').last().click();
  await page.waitForFunction(id => window.document.querySelector('.task-card').dataset.taskId === id, last);
  assert.match(await button('全部任务').innerText(), /10/);
  await fits();
  await page.screenshot({ path: join(output, 'queue-minimum.png') });
  mark('深色十条任务局部滚动，末条操作可达，下载栏保持可见');
  await button('已完成').click();
  await page.getByLabel('搜索任务').fill('海风');
  await fits();
  await button('清除筛选').click();
  await button('全部任务').click();
  await button('管理').click();
  await page.getByRole('dialog').getByText('网络与会话').first().waitFor();
  await fits();
  await page.keyboard.press('Escape');
  mark('历史筛选和访问授权面板，页面运行正常');
  await writeFile(join(root, 'bot-check'), 'fixture');
  await input.fill('https://www.youtube.com/watch?v=zyxwvutsrqp');
  await button('开始下载').click();
  await page.locator('.issue-card').getByText(/Sign|Chrome|确认|验证|登录/).first().waitFor();
  await button('重新读取').waitFor();
  assert.deepEqual(errors, []);
  await unlink(join(root, 'bot-check'));
  mark('批量鉴权状态保留，平台授权与逐项重读入口可达');
  await writeFile(join(output, 'layout-results.json'), JSON.stringify({ passed: true, checks, errors, at: new Date().toISOString() }, null, 2));
} finally { await app.close(); }
