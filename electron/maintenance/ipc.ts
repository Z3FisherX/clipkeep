import { app, dialog, shell, type BrowserWindow } from 'electron';
import { writeFile, realpath, unlink } from 'node:fs/promises';
import { z } from 'zod';
import type { QueueService } from '../queue/service';
import { AppError } from '../errors';
import { TOOL_HELP, type MaintenanceReport } from '../../shared/maintenance';
import { storageUsage, cleanRecovery } from '../files/recovery';
import { trashTaskOutputs } from '../files/trash';
import { join } from 'node:path';
import { inside } from '../queue/files';
import type { ProxyFactory } from '../network/runner';
import { relinkTask } from '../files/relink';
import { requireTools } from '../tools';
import type { ToolSetup } from './tools';
import { readRelease } from './releases';
import { diagnosticReport } from './diagnostics';
import { stageApplication } from './application';
type Register = (name: string, action: (input: unknown) => unknown) => void;
interface Context { service: QueueService; tools: ToolSetup; window: () => BrowserWindow; testRoot?: string; createProxy?: ProxyFactory }
const idSchema = z.object({ id: z.string().uuid() }).strict();
export function registerMaintenanceIpc(handle: Register, c: Context) {
  const { service, window, testRoot } = c, model = service.model;
  handle('storage', () => storageUsage(model.state.tasks, model.state.preferences.directory, model.state.preferences.retentionDays ?? 7));
  handle('recovery-clean', input => model.serial(async () => {
    const value = z.object({ expiredOnly: z.boolean(), id: z.string().uuid().optional() }).strict().parse(input);
    await cleanRecovery(model.state.tasks.filter(task => !model.active.has(task.id)), model.state.preferences.retentionDays ?? 7, value.expiredOnly, value.id);
  }));
  handle('outputs-delete', input => model.serial(async () => {
    const value = idSchema.extend({ keepRecovery: z.boolean() }).parse(input), task = service.task(value.id);
    if (model.active.has(task.id)) throw new AppError('BUSY', '当前任务完成后可管理成品');
    await trashTaskOutputs(task, {
      keepRecovery: value.keepRecovery,
      trashName: process.platform === 'win32' ? '回收站' : '废纸篓',
      move: async path => {
        if (!testRoot) await shell.trashItem(path);
        else if (inside(await realpath(testRoot), path)) await unlink(path);
        else throw new AppError('FILE', '测试文件需要位于测试目录内。');
      },
      save: async () => { await model.save(); model.emit(); },
    });
  }));
  handle('task-relink', async input => {
    const value = idSchema.parse(input);
    const chosen = await dialog.showOpenDialog(window(), { title: '选择移动后的任务文件夹', properties: ['openDirectory'] });
    if (chosen.canceled) return false;
    await model.serial(async () => {
      const task = service.task(value.id), before = model.state.tasks;
      const candidate = await relinkTask(task, chosen.filePaths[0], requireTools(await service.checkTools()), model.options.runner);
      model.state.tasks = before.map(item => item.id === task.id ? candidate : item);
      try { await model.save(); } catch (error) { model.state.tasks = before; throw error; }
      model.emit();
    });
    return true;
  });
  registerToolIpc(handle, c);
  handle('maintenance', input => maintain(c, input));
  handle('diagnostics', async () => {
    const file = testRoot ? join(testRoot, 'diagnostics.json') : (await dialog.showSaveDialog(window(), { title: '导出脱敏诊断', defaultPath: 'Clipkeep-diagnostics.json', filters: [{ name: 'JSON', extensions: ['json'] }] })).filePath;
    if (file) await writeFile(file, JSON.stringify(diagnosticReport(service.snapshot(), model.state.tasks, app.getVersion()), null, 2), { mode: 0o600 });
    return !!file;
  });
}
async function maintain(c: Context, input: unknown): Promise<MaintenanceReport> {
  const action = z.enum(['status', 'check', 'upgrade', 'rollback', 'prepareApp']).parse(input);
  const report: MaintenanceReport = { applicationVersion: app.getVersion(), platform: process.platform, architecture: process.arch, packaged: app.isPackaged,
    parserManaged: !!await c.tools.managed(), rollbackAvailable: await c.tools.rollbackAvailable() };
  if (action === 'check') {
    const options = { createProxy: c.createProxy };
    const results = await Promise.allSettled([readRelease('application', options), readRelease('parser', options)]);
    if (results[0].status === 'fulfilled') { report.application = results[0].value; c.tools.applicationCandidate = report.application; }
    if (results[1].status === 'fulfilled') { report.parser = results[1].value; c.tools.candidate = report.parser; }
    report.message = results.some(value => value.status === 'rejected') ? '部分版本查询需要重试，可打开官方发行页查看' : '已核对官方发行信息';
  }
  if (action === 'upgrade' || action === 'rollback') {
    if (c.service.busy) throw new AppError('BUSY', '当前任务完成后可维护工具');
    await c.service.model.serial(() => action === 'upgrade' ? c.tools.upgrade() : c.tools.rollback());
    await c.service.checkTools();
    report.parserManaged = !!await c.tools.managed(); report.rollbackAvailable = await c.tools.rollbackAvailable();
    report.message = action === 'upgrade' ? '解析工具已通过 SHA256、版本与运行校验' : '解析工具已回退并重新校验';
  }
  if (action === 'prepareApp') {
    if (c.service.busy) throw new AppError('BUSY', '当前任务完成后可准备应用更新');
    const candidate = c.tools.applicationCandidate;
    if (!candidate) throw new AppError('UPDATE_CHECKSUM', '请先检查应用版本');
    const application = await c.tools.withLock(() => stageApplication(candidate, c.tools.root, c.service.model.options.runner, c.createProxy));
    if (!c.testRoot) shell.showItemInFolder(application);
    report.message = process.platform === 'win32'
      ? '安装包已通过 SHA256 和 Windows 数字签名校验。可在资源管理器中打开新版，保留旧版以便回退。'
      : '安装包已通过 SHA256、签名与公证校验。可在 Finder 中安装新版，保留旧版以便回退。';
  }
  return report;
}

function registerToolIpc(handle: Register, c: Context) {
  const { service, tools, window, testRoot } = c;
  handle('help', async input => {
    const topic = z.enum(['yt-dlp', 'ffmpeg', 'ffprobe', 'node', 'homebrew', 'application', 'licenses']).parse(input);
    if (!testRoot) await shell.openExternal(TOOL_HELP[topic]);
  });
  handle('tool-select', async input => {
    const name = z.enum(['yt-dlp', 'ffmpeg', 'ffprobe', 'node']).parse(input);
    if (service.busy) throw new AppError('BUSY', '当前任务完成后可更换工具');
    const result = await dialog.showOpenDialog(window(), { title: `选择 ${name} 可执行文件`, properties: ['openFile'] });
    if (!result.canceled) await tools.select(name, result.filePaths[0]);
    return service.checkTools();
  });

}
