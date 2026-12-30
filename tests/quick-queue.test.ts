import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '../electron/errors';
import { enqueueSchema, taskActionSchema } from '../electron/queue/validation';
import { canRetryNetwork } from '../shared/tasks';
import { add, completed, fixture, until, url } from './fixtures/queue';

const SECOND = url('bcdefghijkl');
const THIRD = url('cdefghijklm');
const QUICK = { autoStart: true };

test('quick requests run once on idle, append during execution and restart naturally after draining', async () => {
  const { queue, control, calls } = await fixture();
  control.delay = 65; await queue.preferences({ concurrency: 1 });
  assert.equal(queue.snapshot().queue?.autoStartBlocked, false);
  const info = await queue.inspect(url(), false);
  const input = enqueueSchema.parse({ inspectionId: info.inspectionId, requestId: randomUUID(), mode: 'video',
    qualityId: '137', useBrowser: false, autoStart: true, expectedDirectory: queue.snapshot().saveDirectory });
  const [first, repeated] = await Promise.all([queue.enqueue(input), queue.enqueue(input)]);
  assert.equal(first.id, repeated.id);
  await until(() => calls.length === 1);
  await add(queue, SECOND, QUICK);
  await completed(queue);
  assert.equal(queue.snapshot().queue?.autoStartBlocked, false);
  await queue.enqueue(input);
  await assert.rejects(add(queue, url(), QUICK), { code: 'DUPLICATE' });
  await add(queue, THIRD, QUICK);
  await completed(queue);
  assert.deepEqual(calls, [url(), SECOND, THIRD]);
  assert.equal(control.maximum, 1);
  assert.equal(queue.history({ status: 'done' }).total, 3);
});

test('quick enqueue checks the requested directory inside the same transaction', async () => {
  const { queue, root, calls } = await fixture();
  const info = await queue.inspect(url(), false);
  const input = { inspectionId: info.inspectionId!, requestId: randomUUID(), mode: 'video' as const,
    qualityId: '137', useBrowser: false, autoStart: true, expectedDirectory: queue.snapshot().saveDirectory };
  const other = join(root, 'other');
  await mkdir(other);
  const changed = queue.setDirectory(other);
  const rejected = assert.rejects(queue.enqueue(input), { code: 'DIRECTORY' });
  await Promise.all([changed, rejected]);
  assert.equal(queue.snapshot().queue?.tasks.length, 0);
  assert.deepEqual(calls, []);
  await queue.enqueue({ ...input, expectedDirectory: queue.snapshot().saveDirectory });
  await completed(queue);
  assert.deepEqual(calls, [url()]);
});

test('a manual queue and an explicit pause block quick startup even after the active job finishes', async () => {
  const { queue, control, calls } = await fixture();
  const first = await add(queue);
  assert.equal(queue.snapshot().queue?.autoStartBlocked, true);
  const next = await add(queue, SECOND, QUICK);
  assert.equal(next.status, 'queued');
  assert.deepEqual(calls, []);
  await queue.action({ action: 'remove', id: next.id });
  control.delay = 100;
  await queue.action({ action: 'run' });
  await until(() => calls.length === 1);
  await queue.action({ action: 'pause' });
  await completed(queue);
  assert.equal(first.status, 'done');
  assert.equal(queue.snapshot().queue?.autoStartBlocked, true);
  await add(queue, THIRD, QUICK);
  assert.equal(queue.snapshot().queue?.paused, true);
  assert.deepEqual(calls, [url()]);
});

test('a quick request after restart cannot resume a previous interrupted task', async () => {
  const { queue, create, control, calls } = await fixture();
  control.delay = 100;
  const previous = await add(queue, url(), QUICK);
  await until(() => calls.length === 1);
  await queue.shutdown();
  const reopened = create();
  await reopened.initialize();
  assert.equal(reopened.snapshot().queue?.autoStartBlocked, true);
  const next = await add(reopened, SECOND, QUICK);
  assert.equal(reopened.task(previous.id).status, 'interrupted');
  assert.equal(next.status, 'queued');
  assert.equal(reopened.busy, false);
  assert.deepEqual(calls, [url()]);
});

test('a disk error keeps the queue held and its message visible across further quick requests', async () => {
  const { create, runner } = await fixture();
  const queue = create({ runner: async (binary, args, options) => {
    if (args.includes('--no-simulate')) throw new AppError('ENOSPC', '空间不足');
    return runner(binary, args, options);
  } });
  await queue.initialize();
  await add(queue, url(), QUICK);
  await completed(queue);
  const next = await add(queue, SECOND, QUICK);
  assert.equal(next.status, 'queued');
  assert.equal(queue.snapshot().queue?.autoStartBlocked, true);
  assert.equal(queue.snapshot().queue?.message, '空间不足');
  assert.equal(queue.busy, false);
});

test('revoking access during a quick enqueue commit invalidates the session before dispatch', async t => {
  const { create, runner, calls } = await fixture();
  const queue = create({ resolveAccess: async () => ({ runner }) });
  await queue.initialize();
  const info = await queue.inspect('https://www.douyin.com/video/6961737553342991651', false, undefined, { useSession: true });
  const save = queue.model.store.save.bind(queue.model.store);
  let revoked: Promise<void> | undefined;
  t.mock.method(queue.model.store, 'save', async (state: Parameters<typeof save>[0]) => {
    revoked = queue.revoke('douyin');
    await save(state);
  }, { times: 1 });
  const task = await queue.enqueue({ inspectionId: info.inspectionId!, requestId: randomUUID(), mode: 'video',
    qualityId: info.qualities[0].id, useBrowser: false, useSession: true, autoStart: true });
  await revoked;
  assert.equal(queue.task(task.id).status, 'awaitingInput');
  assert.equal(queue.model.runtime.has(task.id), false);
  assert.deepEqual(calls, []);
});

test('failed quick persistence does not publish a phantom record or start on the next save', async t => {
  const { queue, calls } = await fixture();
  t.mock.method(queue.model.store, 'save', async () => { throw new AppError('STORAGE', '写入失败'); }, { times: 1 });
  await assert.rejects(add(queue, url(), QUICK), { code: 'STORAGE' });
  assert.equal(queue.snapshot().queue?.tasks.length, 0);
  assert.equal(queue.model.runtime.size, 0);
  assert.equal(queue.snapshot().queue?.autoStartBlocked, true);
  await add(queue, SECOND, QUICK);
  assert.deepEqual(calls, []);
  assert.equal(queue.snapshot().queue?.tasks.length, 1);
});

test('network retry validates the selection, deduplicates records and skips changed or protected tasks', async () => {
  const { queue, control, calls } = await fixture();
  control.failUrl = url();
  const first = await add(queue, url(), QUICK);
  await completed(queue);
  control.failUrl = SECOND;
  const next = await add(queue, SECOND, QUICK);
  await completed(queue);
  const cancelled = await add(queue, THIRD);
  await queue.action({ action: 'cancel', id: cancelled.id });
  control.failUrl = '';
  assert.equal(canRetryNetwork(first), true);
  assert.equal(canRetryNetwork({ ...first, info: { ...first.info, captured: true } }), false);
  assert.equal(canRetryNetwork({ ...first, accessMode: 'browser' }), false);
  assert.equal(canRetryNetwork({ ...first, status: 'awaitingInput' }), false);
  assert.equal(canRetryNetwork({ ...first, recovery: 'session' }), false);
  assert.equal(canRetryNetwork({ ...first, error: { code: 'TOOL_FAILED', message: '工具异常' } }), false);
  const request = taskActionSchema.parse({ action: 'retryNetwork', ids: [next.id, first.id, next.id, cancelled.id, randomUUID()] });
  await Promise.all([queue.action(request), queue.action(request)]);
  await completed(queue);
  assert.deepEqual(calls, [url(), SECOND, url(), SECOND]);
  assert.equal(queue.task(cancelled.id).status, 'cancelled');
  assert.equal(queue.task(first.id).status, 'done');
  assert.equal(queue.task(next.id).status, 'done');
});

test('network retry excludes history and respects pause and a failed save', async t => {
  const { queue, create, control, calls } = await fixture();
  control.failUrl = url();
  const failed = await add(queue, url(), QUICK);
  await completed(queue);
  control.failUrl = '';
  const request = taskActionSchema.parse({ action: 'retryNetwork', ids: [failed.id] });
  const reopened = create();
  await reopened.initialize();
  await reopened.action(request);
  assert.equal(reopened.task(failed.id).status, 'failed');
  await queue.action({ action: 'pause' });
  t.mock.method(queue.model.store, 'save', async () => { throw new AppError('STORAGE', '写入失败'); }, { times: 1 });
  await assert.rejects(queue.action(request), { code: 'STORAGE' });
  assert.equal(queue.task(failed.id).status, 'failed');
  assert.equal(queue.task(failed.id).error?.code, 'NETWORK');
  await queue.action(request);
  assert.equal(queue.task(failed.id).status, 'queued');
  assert.equal(queue.snapshot().queue?.autoStartBlocked, true);
  assert.deepEqual(calls, [url()]);
});

test('quick IPC rejects malformed flags and requires explicit network retry IDs', () => {
  const input = { inspectionId: randomUUID(), requestId: randomUUID(), mode: 'video', qualityId: '137', useBrowser: false };
  assert.equal(enqueueSchema.safeParse({ ...input, autoStart: 'true' }).success, false);
  assert.equal(enqueueSchema.safeParse({ ...input, expectedDirectory: '' }).success, false);
  for (const ids of [undefined, [], ['invalid'], Array(1001).fill(randomUUID())]) {
    assert.equal(taskActionSchema.safeParse({ action: 'retryNetwork', ids }).success, false);
  }
  assert.equal(taskActionSchema.safeParse({ action: 'run', ids: [randomUUID()] }).success, false);
});
