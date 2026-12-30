import { randomUUID } from 'node:crypto';
import type { AccessInput, StartInput } from '../../shared/contracts';
import type { EnqueueInput, HistoryQuery, Preferences, TaskAction, TaskRecord } from '../../shared/tasks';
import { isFinished } from '../../shared/tasks';
import { AppError } from '../errors';
import { QueueModel, type QueueOptions } from './model';
import { Scheduler } from './scheduler';
import { inspect, enqueue } from './drafts';
import { checkDirectory, outputPath } from './files';
import { perform } from './actions';
import { cleanRecovery } from '../files/recovery';
import { inspectPlaylist } from '../sources/playlist';
import type { ProxyFactory } from '../network/runner';
import { requireTools } from '../tools';
export class QueueService {
  private playlistRead?: Promise<unknown>;
  readonly model: QueueModel;
  private scheduler: Scheduler;
  constructor(options: QueueOptions) { this.model = new QueueModel(options); this.scheduler = new Scheduler(this.model); }
  async initialize() {
    await this.model.initialize();
    if (!this.model.storageUnavailable) await cleanRecovery(this.model.state.tasks, this.model.state.preferences.retentionDays ?? 7, true)
      .catch(() => { this.model.message = '部分恢复文件需要检查，请在设置中查看'; });
  }
  snapshot() { return this.model.snapshot(); }
  refreshAccess() { this.model.emit(); }
  get busy() { return this.model.pumping || this.model.active.size > 0 || !!this.model.reading || !!this.model.playlist; }
  async checkTools() { this.model.optionsTools = await this.model.toolsCache.get(true); this.model.emit(); return this.model.optionsTools; }
  async inspectPlaylist(url: string, useBrowser: boolean, createProxy?: ProxyFactory) {
    const model = this.model;
    if (model.playlist || model.reading || model.stopping) throw new AppError('BUSY', '请等待当前读取结束');
    const controller = new AbortController();
    model.playlist = controller; model.emit();
    const pending = model.toolsCache.get().then(tools => inspectPlaylist(url, requireTools(tools), model.options.runner,
      controller.signal, useBrowser, { createProxy, redirectProbe: model.options.redirectProbe }));
    this.playlistRead = pending;
    try { return await pending; }
    finally { model.playlist = undefined; this.playlistRead = undefined; model.emit(); }
  }
  inspect(url: string, useBrowser: boolean, videoIndex?: number, access: Omit<AccessInput, 'useBrowser'> = {}) {
    return inspect(this.model, url, { ...access, useBrowser }, videoIndex);
  }
  enqueue(input: EnqueueInput) {
    return this.model.serial(async () => {
      const task = await enqueue(this.model, input); this.scheduler.kick(); return task;
    });
  }
  async start(input: StartInput) {
    const id = this.model.lastInspection;
    if (!id) throw new AppError('NO_INFO', '请先读取视频信息');
    const task = await this.enqueue({ ...input, inspectionId: id, requestId: randomUUID(), originalConfirmed: true, allowDuplicate: true, startNow: true });
    return task;
  }
  async retry(access: AccessInput) {
    const task = this.snapshot().job;
    if (!task) throw new AppError('TASK', '请选择需要重试的任务');
    if (access.useBrowser && task.accessMode !== 'browser') throw new AppError('AUTH_SCOPE', '请重新授权并读取任务来源');
    await this.action({ action: 'retryNow', id: task.id }); return task;
  }
  action(input: TaskAction) {
    return this.model.serial(async () => {
      const before = structuredClone(this.model.state.tasks), runtime = new Map(this.model.runtime);
      try { await perform(this.model, this.scheduler, input); }
      catch (error) {
        if (error instanceof AppError && error.code === 'STORAGE' && input.action !== 'cancel') {
          this.model.state.tasks = before.map(task => this.model.active.has(task.id) || ['running', 'cancelling'].includes(task.status)
            ? this.model.state.tasks.find(current => current.id === task.id) ?? task : task);
          this.model.runtime = runtime; this.model.emit();
        }
        throw error;
      }
    });
  }
  async preferences(patch: Partial<Preferences>) {
    return this.model.serial(async () => {
      const before = this.model.state.preferences;
      const directory = patch.directory ? await checkDirectory(patch.directory) : before.directory;
      const next = { ...before, ...patch, directory };
      if (next.proxyMode === 'custom' && !next.proxyUrl) throw new AppError('INPUT', '请填写 HTTP 代理地址和端口');
      this.model.state.preferences = next;
      try { await this.model.save(); } catch (error) { this.model.state.preferences = before; throw error; }
      if (patch.concurrency) this.scheduler.kick();
      this.model.emit(); return this.model.state.preferences;
    });
  }
  async setDirectory(directory: string) { return (await this.preferences({ directory })).directory; }
  history(query: HistoryQuery) {
    const text = (query.text ?? '').trim().toLowerCase();
    const matches = this.model.state.tasks.filter(t => isFinished(t) && !this.model.active.has(t.id) && (!query.status || t.status === query.status)
      && (!query.archived || !this.model.visible.has(t.id)) && (!query.platform || query.platform === t.info.platform)
      && `${t.info.title} ${t.info.uploader}`.toLowerCase().includes(text));
    const done = (t: TaskRecord) => t.status === 'done' && !t.trashed;
    const completed = query.archived ? matches.filter(done).length : 0;
    const tasks = matches.filter(t => !query.category || query.category === (done(t) ? 'completed' : 'attention')).sort((a, b) => b.updatedAt - a.updatedAt);
    const located = query.id ? tasks.findIndex(task => task.id === query.id) : -1;
    const page = Math.max(0, Math.min(located >= 0 ? Math.floor(located / 30) : query.page ?? 0, Math.max(0, Math.ceil(tasks.length / 30) - 1)));
    return { items: tasks.slice(page * 30, page * 30 + 30), total: tasks.length, page,
      ...(query.archived ? { completed, attention: matches.length - completed } : {}) };
  }
  task(id: string) { return this.model.task(id); }
  taskPath(id: string, output?: number) { return outputPath(this.model.task(id), output); }
  async cancelInspection() { this.model.playlist?.abort();
    await Promise.allSettled([this.playlistRead, this.model.reading?.cancel()]); }
  async cancel() {
    const first = this.model.active.keys().next().value;
    if (first) await this.scheduler.cancel(first);
    else await this.cancelInspection();
  }
  async revoke(platform: string, clear?: () => Promise<void>) {
    this.model.revoking++;
    try { await this.revokeAccess(platform); await clear?.(); }
    finally { this.model.revoking--; this.model.emit(); this.scheduler.kick(); }
  }
  private async revokeAccess(platform: string) {
    if (this.model.readingSession && this.model.readingPlatform === platform) await this.cancelInspection();
    const active = this.model.state.tasks.filter(t => this.model.active.has(t.id) && t.info.platform === platform && t.accessMode === 'session').map(t => t.id);
    await Promise.all(active.map(id => this.scheduler.cancel(id)));
    await this.scheduler.settle(active);
    // Let cancellation finish outside the lock, then include enqueues already committing.
    await this.model.serial(async () => {
      for (const task of this.model.state.tasks) {
        if (task.info.platform !== platform || task.accessMode !== 'session') continue;
        if (isFinished(task) && !(active.includes(task.id) && task.status === 'cancelled')) continue;
        this.model.runtime.delete(task.id);
        task.status = 'awaitingInput'; task.phase = '等待网页授权'; task.detail = '请重新授权并读取来源';
      }
      this.model.drafts.forEach((draft, id) => { if (draft.info.platform === platform && draft.access.useSession) this.model.drafts.delete(id); });
      await this.model.save();
    });
  }
  async shutdown() {
    this.model.stopping = true;
    await Promise.all([this.cancelInspection(), ...[...this.model.active.keys()].map(id => this.scheduler.cancel(id))]);
    await this.scheduler.settle();
    await this.model.serial(async () => { if (!this.model.storageUnavailable) await this.model.save(); });
    this.model.emit();
  }
}
