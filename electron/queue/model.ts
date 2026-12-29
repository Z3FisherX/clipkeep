import type { Snapshot, VideoInfo, AccessInput } from '../../shared/contracts';
import { isFinished } from '../../shared/tasks';
import type { TaskRecord } from '../../shared/tasks';
import { TaskStore } from '../storage/store';
import type { StoredState } from '../storage/schema';
import { DownloadService, type ServiceOptions } from '../service';
import { AppError } from '../errors';
import { ToolCache } from '../tool-cache';
export interface Prepared {
  worker: DownloadService; info: VideoInfo; identity: string; needsLink: boolean;
  access: AccessInput; createdAt: number;
}
export interface QueueOptions extends ServiceOptions { dataDirectory: string }
export class QueueModel {
  state: StoredState;
  store: TaskStore;
  drafts = new Map<string, Prepared>();
  runtime = new Map<string, Prepared>();
  reading?: DownloadService;
  readingPlatform?: string;
  readingSession = false;
  active?: { id: string; worker: DownloadService };
  lastInspection?: string;
  runState: 'idle' | 'running' | 'held' = 'idle';
  revoking = 0;
  get paused() { return this.runState !== 'running' || this.stopping || this.revoking > 0; }
  get autoStartBlocked() {
    return this.paused && (this.runState === 'held' || this.stopping || this.storageUnavailable || this.revoking > 0
      || this.state.tasks.some(task => task.status === 'queued' || task.status === 'interrupted'));
  }
  stopping = false;
  pumping = false;
  message?: string;
  storageUnavailable = false;
  visible = new Set<string>();
  historyVersion = 0;
  toolsCache: ToolCache;
  private commands: Promise<unknown> = Promise.resolve();
  constructor(readonly options: QueueOptions) {
    this.toolsCache = new ToolCache(options.detect);
    this.store = new TaskStore(options.dataDirectory);
    this.state = { schemaVersion: 1, preferences: { mode: 'video', quality: '1080', directory: options.saveDirectory }, tasks: [] };
  }
  async initialize() {
    try { this.state = await this.store.load(this.options.saveDirectory); }
    catch (error) {
      if (error instanceof AppError) { this.message = error.message; this.storageUnavailable = true; return; }
      throw error;
    }
    this.message = this.store.message;
    this.state.tasks = this.state.tasks.map(task => ['running', 'cancelling'].includes(task.status)
      ? { ...task, status: 'interrupted', phase: '等待恢复' } : task);
    await this.save();
  }
  serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.commands.then(operation);
    this.commands = result.catch(() => {}); return result;
  }
  snapshot(): Snapshot {
    const tasks = this.state.tasks;
    const latest = tasks.reduce<TaskRecord | undefined>((current, task) =>
      !current || task.updatedAt > current.updatedAt ? task : current, undefined);
    return { job: tasks.find(t => t.id === this.active?.id) ?? latest, inspecting: !!this.reading,
      tools: this.optionsTools, saveDirectory: this.state.preferences.directory, mock: this.options.mock,
      preferences: this.state.preferences, access: this.options.accessSnapshot?.(),
      queue: { tasks: tasks.filter(t => !isFinished(t) || this.visible.has(t.id) || t.id === this.active?.id), activeId: this.active?.id,
        paused: this.paused, autoStartBlocked: this.autoStartBlocked, message: this.message, historyVersion: this.historyVersion } };
  }
  optionsTools: Snapshot['tools'] = [];
  emit() { this.options.changed(this.snapshot()); }
  async save(tasks = this.state.tasks) {
    try { await this.store.save({ ...this.state, tasks }); this.historyVersion++; }
    catch (error) { this.runState = 'held'; this.message = '任务保存需要恢复，请检查磁盘空间与权限'; this.emit(); throw error; }
  }
  async commitTasks(tasks: TaskRecord[], autoStart = false) {
    await this.save(tasks);
    // Check the previous queue after persistence so new work cannot resume a held queue.
    if (autoStart && this.runState === 'idle' && !this.autoStartBlocked) this.runState = 'running';
    this.state.tasks = tasks;
  }
  task(id?: string): TaskRecord {
    const task = this.state.tasks.find(t => t.id === id);
    if (!task) throw new AppError('TASK', '请选择列表中的任务');
    return task;
  }
  worker(): DownloadService {
    return new DownloadService({ ...this.options, detect: () => this.toolsCache.get(), invalidateTools: () => this.toolsCache.invalidate(),
      saveDirectory: this.state.preferences.directory, changed: snapshot => {
      if (snapshot.tools.length) this.optionsTools = snapshot.tools;
      if (snapshot.job) {
        const target = this.state.tasks.find(t => t.id === snapshot.job?.id);
        if (target) Object.assign(target, snapshot.job, { updatedAt: Date.now() });
      }
      this.emit();
    } });
  }
}
