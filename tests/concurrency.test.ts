import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { add, completed, fixture, until, url } from './fixtures/queue';

test('default pool dispatches two independent copies and pausing stops further claims', async () => {
  const { queue, control } = await fixture();
  control.hold = true;
  const info = await queue.inspect(url(), false);
  const tasks = await Promise.all(Array.from({ length: 3 }, () => queue.enqueue({
    inspectionId: info.inspectionId!, requestId: randomUUID(), mode: 'video', qualityId: '137', useBrowser: false, allowDuplicate: true,
  })));
  await queue.action({ action: 'run' });
  await until(() => control.active === 2);
  const state = queue.snapshot().queue!;
  assert.deepEqual(state.activeIds, tasks.slice(0, 2).map(t => t.id));
  assert.equal(state.activeId, tasks[0].id);
  await queue.action({ action: 'pause' });
  await queue.action({ action: 'pause', id: tasks[0].id });
  control.hold = false;
  await completed(queue);
  assert.deepEqual(tasks.map(t => t.status), ['interrupted', 'done', 'queued']);
  assert.equal(tasks[0].error, undefined);
  assert.equal(tasks[0].detail, '已暂停，可继续下载');
  await queue.action({ action: 'run' }); await completed(queue);
  assert.equal(control.maximum, 2); assert.equal(queue.history({ status: 'done' }).total, 3);
});

test('growing and shrinking the pool keeps active workers, cancelling one leaves others running', async () => {
  const { queue, control, calls } = await fixture();
  control.hold = true;
  await queue.preferences({ concurrency: 1 });
  const tasks = [];
  for (const id of ['abcdefghijk','bcdefghijkl','cdefghijklm','defghijklmn']) tasks.push(await add(queue, url(id)));
  await queue.action({ action: 'run' }); await until(() => control.active === 1);
  await queue.preferences({ concurrency: 3 }); await until(() => control.active === 3);
  await queue.preferences({ concurrency: 1 });
  await queue.action({ action: 'cancel', id: tasks[1].id });
  control.hold = false;
  await completed(queue);
  assert.equal(control.maximum, 3); assert.equal(calls.length, 4);
  assert.deepEqual(tasks.map(task => task.status), ['done', 'cancelled', 'done', 'done']);
});

test('shutdown drains all three tasks and restart waits for explicit resume', async () => {
  const { queue, control, create, calls } = await fixture();
  control.hold = true;
  await queue.preferences({ concurrency: 3 });
  for (const id of ['abcdefghijk','bcdefghijkl','cdefghijklm']) await add(queue, url(id));
  await queue.action({ action: 'run' }); await until(() => control.active === 3);
  await queue.shutdown();
  control.hold = false;
  assert.equal(control.active, 0); assert.deepEqual(queue.snapshot().queue?.activeIds, []);
  const restarted = create(); await restarted.initialize();
  assert.deepEqual(restarted.snapshot().queue?.tasks.map(t => t.status), Array(3).fill('interrupted'));
  assert.equal(calls.length, 3);
  await restarted.action({ action: 'run' }); await completed(restarted);
  assert.equal(restarted.history({ status: 'done' }).total, 3);
});

test('revoking a platform cancels all its session workers and leaves a concurrent public worker intact', async () => {
  const { create, control, runner } = await fixture();
  const queue = create({ resolveAccess: async () => ({ runner }) }); await queue.initialize();
  control.hold = true;
  await queue.preferences({ concurrency: 3 });
  for (const id of ['6961737553342991651', '7696307124208422159']) {
    const info = await queue.inspect('https://www.douyin.com/video/' + id, false, undefined, { useSession: true });
    await queue.enqueue({ inspectionId: info.inspectionId!, requestId: randomUUID(), mode: 'video', qualityId: info.qualities[0].id,
      useSession: true, useBrowser: false });
  }
  const publicJob = await add(queue);
  await queue.action({ action: 'run' }); await until(() => control.active === 3);
  await queue.revoke('douyin');
  control.hold = false;
  await completed(queue);
  assert.equal(publicJob.status, 'done');
  assert.deepEqual(queue.snapshot().queue!.tasks.map(t => t.status), ['awaitingInput', 'awaitingInput', 'done']);
});

test('queue-only requests remain held even when other workers can start immediately', async () => {
  const { queue, control, calls } = await fixture();
  control.hold = true;
  await add(queue, url(), { autoStart: true });
  await until(() => control.active === 1);
  const held = await add(queue, url('bcdefghijkl'), { held: true });
  control.hold = false;
  await completed(queue);
  assert.equal(held.status, 'queued');
  assert.equal(calls.length, 1);
  await queue.action({ action: 'run' });
  await completed(queue);
  assert.equal(held.status, 'done');
});

test('a playlist read is cancellable and isolated from ordinary inspection and shutdown', async () => {
  const { create } = await fixture();
  let started = false;
  const queue = create({ runner: async (_tool, _args, options) => new Promise((_resolve, reject) => {
    started = true;
    options?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }) });
  await queue.initialize();
  const pending = queue.inspectPlaylist('https://www.youtube.com/playlist?list=PLclipkeepDemo01', false);
  await until(() => started);
  assert.ok(queue.snapshot().inspecting);
  await assert.rejects(queue.inspect(url(), false), { code: 'BUSY' });
  const stopped = assert.rejects(pending, /aborted/);
  await queue.shutdown(); await stopped;
  assert.equal(queue.busy, false);
});

test('the mock playlist bridge enqueues chosen Bilibili parts with distinct persisted identities', async () => {
  const { mockRunner, MOCK_BILIBILI_PLAYLIST_URL } = await import('../electron/mock');
  const { create, root } = await fixture();
  const queue = create({ runner: mockRunner(root) });
  await queue.initialize();
  const entries = await queue.inspectPlaylist(MOCK_BILIBILI_PLAYLIST_URL, false);
  assert.ok(entries.length >= 3);
  for (const index of [1, 3]) await add(queue, entries.find(entry => entry.index === index)!.url);
  const restarted = create(); await restarted.initialize();
  const tasks = restarted.snapshot().queue!.tasks;
  assert.deepEqual(tasks.map(t => t.info.videoIndex), [1, 3]);
  assert.notEqual(tasks[0].identity, tasks[1].identity);
});

test('running worker progress cannot replace the result of a manual engine check', async () => {
  const { create, control } = await fixture();
  control.hold = true;
  let ready = true;
  const queue = create({ detect: async () => ['yt-dlp', 'ffmpeg', 'ffprobe', 'node'].map(name => ({ name, ready, path: '/mock/' + name })) });
  await queue.initialize();
  await add(queue);
  await queue.action({ action: 'run' });
  await until(() => control.active === 1);
  ready = false;
  await queue.checkTools();
  control.hold = false;
  await completed(queue);
  assert.equal(queue.snapshot().tools.filter(tool => tool.ready).length, 0);
});
