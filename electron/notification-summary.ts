import type { QuickGroup, Snapshot } from '../shared/contracts';
import type { QueueState, TaskRecord } from '../shared/tasks';

export function activeTaskIds(queue?: QueueState): ReadonlySet<string> {
  const ids = queue?.activeIds ?? (queue?.activeId ? [queue.activeId] : []);
  return new Set(ids);
}

export interface DownloadNotice { title: string; body: string }
interface Batch {
  requests: string[];
  seen: Set<string>;
  closed?: { duplicates: number; pending: number };
}
const RECENT_BATCH_LIMIT = 128;

function summarize(batch: Batch, tasks: TaskRecord[]): DownloadNotice {
  const { duplicates, pending } = batch.closed!;
  const count = (status: TaskRecord['status']) => tasks.filter(task => task.status === status).length;
  const skipped = batch.requests.length - batch.seen.size - duplicates - pending;
  const parts: [string, number][] = [
    ['成功', count('done')], ['跳过重复', duplicates], ['待处理', pending + count('awaitingInput')],
    ['失败', count('failed')], ['已取消', count('cancelled')], ['已移除', batch.seen.size - tasks.length],
    ['未提交', skipped],
  ];
  return { title: '拾片 · 本批处理结束',
    body: parts.filter(([, n]) => n > 0).map(([label, n]) => `${label} ${n} 条`).join('，') };
}

export class NotificationSummary {
  private batches = new Map<string, Batch>();
  private notified = new Map<string, number>();
  private recent: string[] = [];

  update(state: Snapshot, input?: QuickGroup): DownloadNotice[] {
    const notices: DownloadNotice[] = [];
    const activeIds = activeTaskIds(state.queue);
    const requests = input && [...new Set(input.requestIds)].sort();
    const key = requests?.join(',');
    if (input?.action === 'begin' && requests && key && !this.batches.has(key) && !this.recent.includes(key)) {
      this.batches.set(key, { requests, seen: new Set() });
    }
    if (state.queue) {
      const visible = new Set(state.queue.tasks.map(task => task.id));
      for (const id of this.notified.keys()) if (!visible.has(id)) this.notified.delete(id);
      if (this.batches.size) {
        const byRequest = new Map(state.queue.tasks.map(task => [task.requestId, task]));
        for (const [id, batch] of this.batches) {
          const end = input?.action === 'end' && key === id ? input : undefined;
          const result = this.collect(batch, byRequest, activeIds, end);
          if (result) {
            notices.push(result); this.batches.delete(id);
            this.recent.push(id);
            if (this.recent.length > RECENT_BATCH_LIMIT) this.recent.shift();
          }
        }
      }
    }
    if (!input) {
      const visible = state.queue?.tasks ?? (state.job ? [state.job] : []);
      for (const task of visible) {
        if (activeIds.has(task.id) || !['done', 'failed'].includes(task.status) || this.notified.get(task.id) === task.attempt) continue;
        this.notified.set(task.id, task.attempt);
        notices.push({ title: task.status === 'done' ? '拾片 · 下载完成' : '拾片 · 任务需要处理', body: task.info.title });
      }
    }
    return state.preferences?.notifications === false ? [] : notices;
  }

  private collect(batch: Batch, byRequest: Map<string, TaskRecord>, activeIds: ReadonlySet<string>, end?: QuickGroup) {
    // Close membership when reading finishes. A later manual submission is a separate download.
    if (!batch.closed) {
      for (const id of batch.requests) if (byRequest.has(id)) batch.seen.add(id);
      if (end) batch.closed = { duplicates: end.duplicateCount ?? 0, pending: end.pendingCount ?? 0 };
    }
    const tasks = [...batch.seen].map(id => byRequest.get(id)).filter(task => task !== undefined);
    let waiting = false;
    for (const task of tasks) {
      // The scheduler can still reclassify a failure while a worker is finishing.
      if (activeIds.has(task.id) || !['done', 'failed', 'awaitingInput', 'cancelled'].includes(task.status)) waiting = true;
      else this.notified.set(task.id, task.attempt);
    }
    if (batch.closed && !waiting) return summarize(batch, tasks);
  }

  clear() { this.batches.clear(); this.notified.clear(); this.recent = []; }
}
