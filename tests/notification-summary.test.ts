import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NotificationSummary, type DownloadNotice } from '../electron/notification-summary';
import type { JobStatus, QuickGroup, Snapshot } from '../shared/contracts';
import type { TaskRecord } from '../shared/tasks';
import { fixture, add, completed, url } from './fixtures/queue';

const settings = { mode: 'video', quality: '1080', directory: '/test' } as const;
function task(id: string, status: JobStatus = 'done', attempt = 1): TaskRecord {
  return {
    id, requestId: id, identity: id, status, attempt, settings, recovery: 'public', mode: 'video',
    info: { id, title: id, platform: 'youtube', uploader: '', url: '', qualities: [] },
    directory: '', phase: '', detail: '', percent: 0, outputs: [], createdAt: 1, updatedAt: 1, revision: 1,
  };
}
function state(tasks: TaskRecord[], activeId?: string): Snapshot {
  return { inspecting: false, tools: [], mock: true, saveDirectory: '', preferences: settings,
    job: tasks.find(item => item.id === activeId) ?? tasks.at(-1), queue: { tasks, activeId, paused: !activeId } };
}
const begin: QuickGroup = { action: 'begin', requestIds: ['a', 'b'] };
const end: QuickGroup = { action: 'end', requestIds: ['b', 'a'] };

test('a fast download completing before the batch closes stays silent until all queued work settles', async () => {
  const { create, control } = await fixture();
  const notices: DownloadNotice[] = [];
  const summary = new NotificationSummary();
  const queue = create({ changed: snapshot => notices.push(...summary.update(snapshot)) });
  await queue.initialize();
  const requestIds = [randomUUID(), randomUUID()];
  summary.update(queue.snapshot(), { action: 'begin', requestIds });
  await add(queue, url(), { requestId: requestIds[0] });
  await queue.action({ action: 'run' }); await completed(queue);
  assert.deepEqual(notices, []);
  control.failUrl = url('bcdefghijkl');
  await add(queue, control.failUrl, { requestId: requestIds[1] });
  assert.deepEqual(summary.update(queue.snapshot(), { action: 'end', requestIds }), []);
  await queue.action({ action: 'run' }); await completed(queue);
  assert.deepEqual(notices, [{ title: '拾片 · 本批处理结束', body: '成功 1 条，失败 1 条' }]);
  assert.deepEqual(summary.update(queue.snapshot()), []);
});

test('duplicate begin / end and repeated progress signals deliver a single notice even when nothing was queued', () => {
  const summary = new NotificationSummary();
  const empty = state([]);
  assert.deepEqual(summary.update(empty, begin), []);
  assert.deepEqual(summary.update(empty, begin), []);
  assert.equal(summary.update(empty, { ...end, pendingCount: 1, duplicateCount: 1 })[0].body, '跳过重复 1 条，待处理 1 条');
  assert.deepEqual(summary.update(empty, end), []);
  assert.deepEqual(summary.update(empty, begin), []);
  assert.deepEqual(summary.update(empty, end), []);
  assert.deepEqual(summary.update(empty), []);
});

test('independent groups can finish out of order without swallowing earlier or later notices', () => {
  const summary = new NotificationSummary();
  summary.update(state([]), begin);
  const tasks = [task('a', 'queued'), task('b')];
  assert.deepEqual(summary.update(state(tasks), end), []);
  const requestIds = ['c', 'd'];
  summary.update(state(tasks), { action: 'begin', requestIds });
  assert.equal(summary.update(state([...tasks, task('c')]), { action: 'end', requestIds, duplicateCount: 1 })[0].body,
    '成功 1 条，跳过重复 1 条');
  assert.equal(summary.update(state([task('a'), task('b'), task('c')]))[0].body, '成功 2 条');
  assert.deepEqual(summary.update(state([task('a'), task('b'), task('c')])), []);
});

test('active faults wait for classification, removed and cancelled jobs do not block the rest', () => {
  const summary = new NotificationSummary();
  const requestIds = ['a', 'b', 'c', 'd'];
  summary.update(state([]), { action: 'begin', requestIds });
  const tasks = [task('a', 'queued'), task('b', 'cancelled'), task('c', 'failed')];
  assert.deepEqual(summary.update(state(tasks, 'c'), { action: 'end', requestIds, pendingCount: 1 }), []);
  assert.deepEqual(summary.update(state(tasks.slice(1), 'c')), []);
  assert.equal(summary.update(state([task('b', 'cancelled'), task('c', 'awaitingInput')]))[0].body,
    '待处理 2 条，已取消 1 条，已移除 1 条');
});

test('retry in a group replaces the previous failure, later retries and manual tasks keep their own notice', () => {
  const summary = new NotificationSummary();
  summary.update(state([]), begin);
  const tasks = [task('a', 'failed'), task('b', 'queued')];
  assert.deepEqual(summary.update(state(tasks), end), []);
  assert.equal(summary.update(state([...tasks, task('manual')]))[0].body, 'manual');
  assert.deepEqual(summary.update(state([task('a', 'running', 2), task('b')], 'a')), []);
  assert.equal(summary.update(state([task('a', 'done', 2), task('b')]))[0].body, '成功 2 条');
  assert.deepEqual(summary.update(state([task('a', 'done', 2), task('b')])), []);
  assert.equal(summary.update(state([task('a', 'done', 2), task('b', 'failed', 2)]))[0].title, '拾片 · 任务需要处理');
});

test('turning notifications back on never replays a muted batch or muted single', () => {
  const summary = new NotificationSummary();
  summary.update(state([]), begin);
  const done = state([task('a'), task('b')]);
  const preferences = { ...settings, notifications: false };
  assert.deepEqual(summary.update({ ...done, preferences }, end), []);
  assert.deepEqual(summary.update(done), []);
  const manual = state([task('manual')]);
  assert.deepEqual(summary.update({ ...manual, preferences }), []);
  assert.deepEqual(summary.update(manual), []);
});

function parallel(tasks: TaskRecord[], activeIds: string[], legacyId = activeIds[0]): Snapshot {
  const snapshot = state(tasks, legacyId);
  return { ...snapshot, queue: { tasks, activeIds, activeId: legacyId, paused: activeIds.length === 0 } };
}

test('individual notices include completions outside the legacy job and wait for each worker to finish', () => {
  const summary = new NotificationSummary();
  const running = task('a', 'running');
  const success = task('b');
  const failure = task('c', 'failed');
  assert.deepEqual(summary.update(parallel([running, success, failure], ['a', 'b', 'c'])), []);
  assert.deepEqual(summary.update(parallel([running, success, failure], ['a'])), [
    { title: '拾片 · 下载完成', body: 'b' },
    { title: '拾片 · 任务需要处理', body: 'c' },
  ]);
  assert.deepEqual(summary.update(parallel([running, success, failure], ['a'])), []);
  assert.deepEqual(summary.update(parallel([task('a'), success, failure], [], 'a')), [
    { title: '拾片 · 下载完成', body: 'a' },
  ]);
});

test('batch notifications wait for all active IDs and do not consume an unrelated completion', () => {
  const summary = new NotificationSummary();
  summary.update(parallel([], []), begin);
  const jobs = [task('a', 'done'), task('b', 'failed'), task('manual', 'running')];
  assert.deepEqual(summary.update(parallel(jobs, ['manual', 'a', 'b']), end), []);
  assert.deepEqual(summary.update(parallel(jobs, ['manual', 'b'])), []);
  assert.deepEqual(summary.update(parallel([task('a'), task('b', 'awaitingInput'), task('manual')], [])), [
    { title: '拾片 · 本批处理结束', body: '成功 1 条，待处理 1 条' },
    { title: '拾片 · 下载完成', body: 'manual' },
  ]);
  assert.deepEqual(summary.update(parallel([task('a'), task('b', 'awaitingInput'), task('manual')], [])), []);
});
