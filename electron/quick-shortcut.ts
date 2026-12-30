import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { extractLinks } from '../shared/batch';
import { AppError } from './errors';

const ACCELERATOR = 'CommandOrControl+Shift+D';
const SETTINGS = z.object({ enabled: z.boolean() }).strict();
interface ShortcutRegistry {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export async function readClipboardLinks(readText: () => Promise<string>, testRoot?: string) {
  let text: string;
  try { text = testRoot ? await readFile(join(testRoot, 'quick-clipboard.txt'), 'utf8') : await readText(); }
  catch { throw new AppError('CLIPBOARD', '无法读取剪贴板，请直接粘贴视频链接'); }
  if (!text.trim()) throw new AppError('CLIPBOARD', '剪贴板为空，请先复制视频链接');
  try { return extractLinks(text).join('\n'); }
  catch (error) { throw new AppError('INPUT', error instanceof Error ? error.message : '请先复制视频链接'); }
}

export class QuickShortcut {
  private readonly path: string;
  private enabled = false;
  private changing = false;
  private issue?: AppError;
  constructor(private root: string, private registry: ShortcutRegistry, private trigger: () => void) {
    this.path = join(root, 'quick-shortcut.json');
  }
  async load() {
    try {
      const settings = SETTINGS.parse(JSON.parse(await readFile(this.path, 'utf8')));
      if (settings.enabled) this.register();
    } catch (error) {
      if (error instanceof AppError) this.issue = error;
      else if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT'))
        this.issue = new AppError('SHORTCUT_SETTINGS', '全局快捷键设置读取失败，已停用。请重新设置');
    }
  }
  get() {
    if (this.changing) throw new AppError('BUSY', '正在保存快捷键设置');
    if (this.issue) throw this.issue;
    return this.enabled;
  }
  async set(enabled: boolean) {
    if (this.changing) throw new AppError('BUSY', '正在保存快捷键设置');
    if (!this.issue && enabled === this.enabled) return enabled;
    this.changing = true;
    try {
      if (enabled) this.register();
      await this.persist(enabled);
      if (!enabled) this.dispose();
      this.issue = undefined;
      return enabled;
    } catch (error) {
      if (enabled) this.dispose();
      if (error instanceof AppError) throw error;
      throw new AppError('SHORTCUT_SETTINGS', '快捷键设置未保存，请检查磁盘空间与权限后重试');
    } finally { this.changing = false; }
  }
  dispose() {
    if (!this.enabled) return;
    this.enabled = false;
    this.registry.unregister(ACCELERATOR);
  }
  private register() {
    const onPress = () => { if (this.enabled && !this.changing) this.trigger(); };
    try { this.enabled = this.registry.register(ACCELERATOR, onPress); }
    catch { this.enabled = false; }
    if (!this.enabled) throw new AppError('SHORTCUT_CONFLICT', '无法启用全局快捷键，请检查 ' + (process.platform === 'win32' ? 'Ctrl' : 'Command') + ' + Shift + D 是否已被其他应用占用');
  }
  private async persist(enabled: boolean) {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const temporary = join(this.root, `quick-shortcut.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify({ enabled }), { flag: 'wx', mode: 0o600 });
      await rename(temporary, this.path);
    } finally { await unlink(temporary).catch(() => {}); }
  }
}
