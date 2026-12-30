import type { TaskRecord } from '../../shared/tasks';
import { AppError, friendlyError } from '../validation';
import type { QueueModel } from './model';
import type { DownloadService } from '../service';
import { prepareDirectory } from './files';
import { restoreContext } from './recovery';
import { cleanTaskRecovery } from '../files/recovery';
const INPUT_ERRORS = ['SESSION_REQUIRED', 'SESSION_LOGIN_REQUIRED', 'SOURCE_EXPIRED', 'LOGIN_REQUIRED', 'LOGIN_REQUIRED_WITH_BROWSER',
  'BOT_CHECK', 'BOT_CHECK_WITH_BROWSER', 'BROWSER_PERMISSION', 'BROWSER_AUTH_FAILED', 'DIRECTORY', 'PERMISSION', 'FORMAT', 'FORMAT_EXPIRED', 'EXISTS', 'FILE', 'SHARE_LINK_REQUIRED'];
export class Scheduler {
  private readonly pending = new Map<string, Promise<void>>();
  private readonly cancelled = new Set<string>();
  private readonly interrupted = new Set<string>();
  private dispatch?: Promise<void>;
  constructor(private model: QueueModel) {}

  kick() {
    const model = this.model;
    if (model.pumping || !model.canDispatch || model.active.size >= model.concurrency) return;
    model.pumping = true;
    this.dispatch = model.serial(async () => {
      while (model.canDispatch && model.active.size < model.concurrency) {
        const next = this.reserve();
        if (!next) break;
        const { task, worker } = next;
        const operation = this.execute(task, worker).catch(error => {
          model.runState = 'held'; model.message = friendlyError(error).message;
        }).finally(() => {
          if (this.pending.get(task.id) === operation) this.pending.delete(task.id);
          this.kick();
        });
        this.pending.set(task.id, operation);
      }
    }).finally(() => {
      model.pumping = false;
      model.emit();
      if (!model.active.size || model.state.tasks.some(task => model.canClaim(task))) this.kick();
    });
  }
  async cancel(id: string, pause = false) {
    const worker = this.model.active.get(id);
    if (!worker) return;
    this.cancelled.add(id);
    if (pause) this.interrupted.add(id);
    await worker.cancel();
  }
  async settle(ids?: string[]) {
    await this.dispatch;
    await Promise.all(ids ? ids.map(id => this.pending.get(id)) : this.pending.values());
  }
  private reserve() {
    if (!this.model.canDispatch) return;
    const task = this.model.state.tasks.find(value => this.model.canClaim(value));
    if (!task) { if (!this.model.active.size) this.model.runState = 'idle'; return; }
    this.model.requested.delete(task.id);
    const worker = this.model.runtime.get(task.id)?.worker ?? this.model.worker();
    this.model.active.set(task.id, worker);
    task.status = 'running'; task.phase = '准备下载'; task.error = undefined; task.attempt++;
    task.stageIndex = 0; task.speedText = task.transferredText = task.etaText = undefined;
    task.percent = 0; task.endedAt = undefined;
    task.startedAt = Date.now(); task.phaseStartedAt = task.startedAt; task.stagePercent = undefined;
    task.updatedAt = Date.now(); this.model.emit();
    return { task, worker };
  }
  private async execute(task: TaskRecord, worker: DownloadService) {
    const cancelled = () => this.model.stopping || this.cancelled.has(task.id);
    try {
      await this.model.serial(async () => {
        if (cancelled()) throw new AppError('CANCELLED', '任务已取消');
        await prepareDirectory(task);
        await this.model.save();
      });
      const localOnly = await restoreContext(this.model, task, worker, cancelled);
      if (cancelled()) throw new AppError('CANCELLED', '任务已取消');
      await worker.runPrepared(task, task.accessMode === 'browser', localOnly, cancelled);
    } catch (error) {
      const fault = friendlyError(error);
      return this.model.serial(async () => {
        task.status = fault.code === 'CANCELLED' ? 'cancelled' : 'failed'; task.error = fault;
        await this.finish(task);
      });
    }
    await this.model.serial(() => this.finish(task));
  }
  private async finish(task: TaskRecord) {
    if (task.error) this.classify(task, task.error);
    const done = task.status === 'done';
    if (done) task.trashed = false;
    if (!done) {
      if (this.model.stopping || this.interrupted.has(task.id)) {
        task.status = 'interrupted'; task.phase = '等待恢复';
        if (task.error?.code === 'CANCELLED') task.error = undefined;
        if (!task.error) task.detail = '已暂停，可继续下载';
      }
      else if (this.cancelled.has(task.id)) { task.status = 'cancelled'; task.phase = '已取消'; }
    }
    task.updatedAt = Date.now(); task.endedAt = task.updatedAt;
    if (task.status !== 'interrupted' && (this.model.state.preferences.retentionDays ?? 7) === 0) {
      try { await cleanTaskRecovery(task); } catch { this.model.message = '恢复文件清理需要检查，请打开设置查看占用'; }
    }
    try {
      if (done) this.model.runtime.delete(task.id);
      await this.model.save();
    } finally {
      this.model.active.delete(task.id); this.interrupted.delete(task.id); this.cancelled.delete(task.id);
      this.model.emit();
    }
  }
  private classify(task: TaskRecord, fault: { code: string; message: string }) {
    if (INPUT_ERRORS.includes(fault.code)) { task.status = 'awaitingInput'; task.phase = '需要处理'; }
    if (task.info.captured && ['NETWORK', 'UNAVAILABLE'].includes(fault.code)) {
      task.status = 'awaitingInput'; task.phase = '请重新识别播放来源';
    }
    if (['TOOL_MISSING', 'ENOSPC', 'STORAGE'].includes(fault.code)) {
      this.model.runState = 'held'; this.model.message = fault.message;
    }
    task.detail = fault.message;
  }
}
