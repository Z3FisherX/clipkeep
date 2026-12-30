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
  readonly active = new Map<string, DownloadService>();
  playlist?: AbortController;
  get concurrency() { return this.state.preferences.concurrency ?? 2; }
  lastInspection?: string;
  runState: 'idle' | 'running' | 'held' = 'idle';
  // Explicit starts can run while the rest of the queue stays paused. Never persist this permission.
  readonly requested = new Set<string>();
  requestStart(id: string) {
    if (this.runState !== 'running') this.requested.add(id);
  }
  canClaim(task: TaskRecord) {
    return task.status === 'queued' && !task.held && (!this.paused || this.requested.has(task.id));
  }
  get canDispatch() {
    return !this.stopping && !this.revoking && !this.storageUnavailable
      && (!this.paused || this.state.tasks.some(task => this.canClaim(task)));
  }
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
  private historyStamp = '';
  refreshHistory(tasks: TaskRecord[]) {
    const stamp = tasks.filter(isFinished).map(t =>
      [t.id, t.status, t.updatedAt, t.revision, t.trashed].join(':')).join('|');
    if (stamp !== this.historyStamp) { this.historyStamp = stamp; this.historyVersion++; }
  }
  toolsCache: ToolCache;
  private commands: Promise<unknown> = Promise.resolve();
  constructor(readonly options: QueueOptions) {
    this.toolsCache = new ToolCache(async () => {
      const tools = await options.detect();
      this.optionsTools = tools;
      return tools;
    });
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
    const activeIds = [...this.active.keys()], activeId = activeIds[0];
    const latest = tasks.reduce<TaskRecord | undefined>((current, task) =>
      !current || task.updatedAt > current.updatedAt ? task : current, undefined);
    return { platform: process.platform === 'win32' ? 'win32' : 'darwin', job: tasks.find(t => t.id === activeId) ?? latest, inspecting: !!this.reading || !!this.playlist,
      tools: this.optionsTools, saveDirectory: this.state.preferences.directory, mock: this.options.mock,
      preferences: this.state.preferences, access: this.options.accessSnapshot?.(),
      queue: { tasks: tasks.filter(t => !isFinished(t) || this.visible.has(t.id) || this.active.has(t.id)), activeId, activeIds,
        paused: this.paused, autoStartBlocked: this.autoStartBlocked, message: this.message, historyVersion: this.historyVersion } };
  }
  optionsTools: Snapshot['tools'] = [];
  emit() { this.options.changed(this.snapshot()); }
  async save(tasks = this.state.tasks) {
    try { await this.store.save({ ...this.state, tasks }); this.refreshHistory(tasks); }
    catch (error) { this.requested.clear(); this.runState = 'held'; this.message = '任务保存需要恢复，请检查磁盘空间与权限'; this.emit(); throw error; }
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
      if (snapshot.job) {
        const target = this.state.tasks.find(t => t.id === snapshot.job?.id);
        if (target) Object.assign(target, snapshot.job, { updatedAt: Date.now() });
      }
      this.emit();
    } });
  }
}
