import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { QuickShortcut, readClipboardLinks } from '../electron/quick-shortcut';

const temporary = () => mkdtemp(join(tmpdir(), 'clipkeep-shortcut-'));
function fixture(root: string) {
  const state = { conflicts: false, registrations: 0, releases: 0, triggers: 0 };
  let handler: (() => void) | undefined;
  const registry = {
    register: (key: string, callback: () => void) => {
      assert.equal(key, 'CommandOrControl+Shift+D');
      state.registrations++;
      if (state.conflicts) return false;
      handler = callback;
      return true;
    },
    unregister: (key: string) => {
      assert.equal(key, 'CommandOrControl+Shift+D');
      state.releases++;
      handler = undefined;
    },
  };
  const shortcut = new QuickShortcut(root, registry, () => { state.triggers++; });
  return { shortcut, state, press: () => handler?.() };
}

test('快捷键默认关闭，显式启用后重启恢复，禁用后不再触发', async () => {
  const root = await temporary();
  const initial = fixture(root);
  await initial.shortcut.load(); initial.press();
  assert.equal(initial.shortcut.get(), false);
  assert.equal(initial.state.registrations, 0);
  const enabling = initial.shortcut.set(true);
  initial.press();
  await assert.rejects(initial.shortcut.set(false), { code: 'BUSY' });
  assert.equal(initial.state.triggers, 0);
  assert.equal(await enabling, true);
  assert.equal(await initial.shortcut.set(true), true);
  assert.equal(initial.state.registrations, 1);
  initial.press();
  assert.equal(initial.state.triggers, 1);
  initial.shortcut.dispose(); initial.shortcut.dispose(); initial.press();
  assert.equal(initial.state.releases, 1);
  assert.equal(initial.state.triggers, 1);
  const reopened = fixture(root);
  await reopened.shortcut.load();
  assert.equal(reopened.shortcut.get(), true);
  reopened.press();
  assert.equal(reopened.state.triggers, 1);
  assert.equal(await reopened.shortcut.set(false), false);
  reopened.press();
  assert.equal(reopened.state.triggers, 1);
  const disabled = fixture(root);
  await disabled.shortcut.load();
  assert.equal(disabled.state.registrations, 0);
});

test('注册冲突不写入启用状态，启动加载失败可以修复', async () => {
  const root = await temporary();
  const { shortcut, state } = fixture(root);
  state.conflicts = true;
  await assert.rejects(shortcut.set(true), { code: 'SHORTCUT_CONFLICT' });
  assert.equal(shortcut.get(), false);
  assert.deepEqual(await readdir(root), []);
  await writeFile(join(root, 'quick-shortcut.json'), '{"enabled":true}');
  await shortcut.load();
  assert.throws(() => shortcut.get(), { code: 'SHORTCUT_CONFLICT' });
  assert.equal(await shortcut.set(false), false);
  assert.equal(state.releases, 0);
  await writeFile(join(root, 'quick-shortcut.json'), '{"enabled":"true"}');
  const corrupt = fixture(root);
  await corrupt.shortcut.load();
  assert.throws(() => corrupt.shortcut.get(), { code: 'SHORTCUT_SETTINGS' });
  assert.equal(corrupt.state.registrations, 0);
  assert.equal(await corrupt.shortcut.set(true), true);
  corrupt.shortcut.dispose();
});

test('保存失败撤销新注册，保留上次已启用的状态', async () => {
  const root = await temporary();
  const path = join(root, 'quick-shortcut.json');
  const { shortcut, state, press } = fixture(root);
  await mkdir(path);
  await assert.rejects(shortcut.set(true), { code: 'SHORTCUT_SETTINGS' });
  assert.equal(shortcut.get(), false);
  assert.equal(state.releases, 1);
  assert.deepEqual(await readdir(root), ['quick-shortcut.json']);
  await rename(path, join(root, 'moved'));
  await shortcut.set(true);
  await rename(path, join(root, 'copy'));
  await mkdir(path);
  await assert.rejects(shortcut.set(false), { code: 'SHORTCUT_SETTINGS' });
  assert.equal(shortcut.get(), true);
  press();
  assert.equal(state.triggers, 1);
  shortcut.dispose();
});

test('剪贴板只传递视频链接，检查大小、条数、空值和访问错误', async () => {
  const link = 'https://youtu.be/abcdefghijk';
  assert.equal(await readClipboardLinks(async () => `分享内容 ${link} ${link}`), link);
  await assert.rejects(readClipboardLinks(async () => '  '), { code: 'CLIPBOARD' });
  await assert.rejects(readClipboardLinks(async () => '普通文字'), { code: 'INPUT' });
  await assert.rejects(readClipboardLinks(async () => `${'字'.repeat(22000)} ${link}`), /64 KiB/);
  await assert.rejects(readClipboardLinks(async () => Array.from({ length: 51 }, (_, i) => link + i).join(' ')), /50/);
  await assert.rejects(readClipboardLinks(async () => { throw new Error('test'); }), { code: 'CLIPBOARD' });
});

test('测试环境只能读模拟文本，缺失时也不能访问系统剪贴板', async () => {
  const root = await temporary();
  let called = false;
  const read = async () => { called = true; return ''; };
  await assert.rejects(readClipboardLinks(read, root), { code: 'CLIPBOARD' });
  const original = '分享 https://youtu.be/abcdefghijk';
  const path = join(root, 'quick-clipboard.txt');
  await writeFile(path, original);
  assert.equal(await readClipboardLinks(read, root), 'https://youtu.be/abcdefghijk');
  assert.equal(await readFile(path, 'utf8'), original);
  assert.equal(called, false);
});
