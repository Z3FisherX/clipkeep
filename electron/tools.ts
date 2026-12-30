import { access, readdir, stat, lstat } from 'node:fs/promises';
import manifest from '../vendor/tools.json';
import { hashFile } from './files/checksum';
import { constants } from 'node:fs';
import { homedir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import type { ToolInfo, Tools } from '../shared/contracts';
import { run, type Runner } from './process';
import { executableName, posixToolDirectories } from './process/platform';
import { AppError } from './validation';
import type { ToolName } from '../shared/maintenance';
export async function findExecutable(candidates: string[]): Promise<string | undefined> {
  for (const candidate of candidates) {
    try { if ((await stat(candidate)).isFile()) { await access(candidate, constants.X_OK); return candidate; } } catch { /* Next known path. */ }
  }
}
export interface ToolDiscovery {
  bundledDirectory?: string;
  packaged?: boolean;
  platform?: NodeJS.Platform;
  architecture?: NodeJS.Architecture;
}
function windowsDirectories() {
  const { ProgramFiles, LOCALAPPDATA } = process.env;
  return [
    ...(ProgramFiles ? [win32.join(ProgramFiles, 'nodejs')] : []),
    ...(LOCALAPPDATA ? [win32.join(LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links')] : []),
  ];
}
// An explicit user selection or an already verified managed update has its own lifecycle.
async function integrity(name: ToolName, path: string, target: string, runner: Runner): Promise<ToolInfo['integrity']> {
  const spec = manifest[target as keyof typeof manifest]?.[name];
  if (!spec || !(await lstat(path)).isFile()) return;
  if (await hashFile(path) === spec.sha256) return 'sha256';
  // Developer ID re-signing replaces the original Mach-O signature. Verify both
  // the sealed bundle (including this resource) and the nested signed tool.
  if (target === 'darwin-arm64') {
    const app = posix.resolve(path, '../../..');
    if (!app.endsWith('.app')) return;
    for (const file of [app, path]) await runner('/usr/bin/codesign', ['--verify', '--strict', '-R',
      'anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists', file], { timeout: 120_000 });
    return 'developer-id';
  }
}
export async function detectTools(bundledYtdlp: string, runner: Runner = run, finder = findExecutable,
  selected: Partial<Record<ToolName, string>> = {}, discovery: ToolDiscovery = {}): Promise<ToolInfo[]> {
  const platform = discovery.platform ?? process.platform;
  const pathsForPlatform = platform === 'win32' ? win32 : posix;
  const bundledDirectory = discovery.bundledDirectory ?? pathsForPlatform.dirname(bundledYtdlp);
  const dirs = platform === 'win32' ? windowsDirectories() : posixToolDirectories(platform, discovery.architecture);
  const versions = join(homedir(), '.local/share/fnm/node-versions');
  const nodeVersions = platform === 'win32' ? [] : await readdir(versions).catch(() => [] as string[]);
  const bundled = (name: ToolName) => pathsForPlatform.join(bundledDirectory, executableName(name, platform));
  const candidates = (name: ToolName) => dirs.map(dir => pathsForPlatform.join(dir, executableName(name, platform)));
  const nodes = platform === 'darwin' ? dirs.filter(dir => dir.startsWith('/opt/') || dir === '/usr/local/bin')
    .map(dir => posix.join(dir, '../opt/node@24/bin/node')) : [];
  const specs: { name: ToolName; paths: string[] }[] = [
    { name: 'yt-dlp', paths: [bundledYtdlp, bundled('yt-dlp'), ...candidates('yt-dlp')] },
    { name: 'ffmpeg', paths: [bundled('ffmpeg'), ...candidates('ffmpeg')] },
    { name: 'ffprobe', paths: [bundled('ffprobe'), ...candidates('ffprobe')] },
    { name: 'node', paths: [bundled('node'), ...nodes, ...candidates('node'), ...nodeVersions.reverse().map(v => join(versions, v, 'installation/bin/node'))] },
  ];
  return Promise.all(specs.map(async ({ name, paths }): Promise<ToolInfo> => {
    const custom = selected[name];
    if (discovery.packaged && !custom && (name !== 'yt-dlp' || bundledYtdlp === bundled(name))) {
      const path = bundled(name);
      const target = platform + '-' + (discovery.architecture ?? process.arch);
      const verified = await integrity(name, path, target, runner).catch(() => undefined);
      if (!verified) return { name, ready: false, issue: '组件缺失或校验不通过，请重新解压完整安装包' };
      return { ...await verifyTool(name, path, runner), integrity: verified };
    }
    let remaining = custom ? [custom] : [...new Set(paths)], issue: ToolInfo | undefined;
    while (remaining.length) {
      const path = await finder(remaining);
      if (!path) break;
      const tool = await verifyTool(name, path, runner);
      if (tool.ready) return tool;
      issue ??= tool; remaining = remaining.slice(remaining.indexOf(path) + 1);
    }
    return issue ?? { name, ready: false };
  }));
}
export async function verifyTool(name: ToolName, path: string, runner: Runner = run): Promise<ToolInfo> {
  try {
    const flag = ['yt-dlp', 'node'].includes(name) ? '--version' : '-version';
    const args = name === 'yt-dlp' ? ['--ignore-config', '--no-plugin-dirs', flag] : [flag];
    const text = await runner(path, args, { timeout: name === 'yt-dlp' ? 30_000 : 12_000, maxOutput: 100_000 });
    const version = text.split('\n')[0].match(/\d[\w.+-]*/)?.[0] ?? '';
    const major = Number.parseInt(version, 10);
    const ready = name === 'node' ? major >= 24 && major < 27 : name === 'yt-dlp' ? /^20\d{2}\.\d{2}\.\d{2}$/.test(version) : major >= 6;
    return { name, path, version, ready, architecture: `${process.platform}/${process.arch}`, issue: ready ? undefined : '需要 Node.js 24–26、FFmpeg 6+ 或正式版 yt-dlp' };
  } catch { return { name, path, ready: false, issue: '请检查执行权限与系统架构' }; }
}
export function requireTools(info: ToolInfo[]): Tools {
  const get = (name: string) => {
    const tool = info.find(t => t.name === name && t.ready && t.path);
    if (!tool?.path) throw new AppError('TOOL_MISSING', `缺少可运行的 ${name}。请在「引擎与更新」里重新检测工具。`);
    return tool.path;
  };
  return { ytdlp: get('yt-dlp'), ffmpeg: get('ffmpeg'), ffprobe: get('ffprobe'), node: get('node') };
}
