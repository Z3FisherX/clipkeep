import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { add, completed, fixture, until, url } from './fixtures/queue';
import { Thumbnails } from '../electron/files/thumbnails';
import { enqueueSchema } from '../electron/queue/validation';
import { readClip } from '../shared/media';

test('individual start and retry do not release held, interrupted or globally paused work', async () => {
  const { queue, calls } = await fixture();
  const held = await add(queue, url(), { held: true });
  const paused = await add(queue, url('bcdefghijkl')); paused.status = 'interrupted';
  await queue.action({ action: 'pause' });
  const waiting = await add(queue, url('cdefghijklm'));
  const selected = await add(queue, url('defghijklmn'), { startNow: true });
  await completed(queue);
  assert.equal(selected.status, 'done');
  assert.deepEqual(calls, [selected.info.url]);
  assert.ok(queue.snapshot().queue?.autoStartBlocked);
  await queue.action({ action: 'retryNow', id: paused.id }); await completed(queue);
  assert.equal(paused.status, 'done');
  assert.equal(held.held, true); assert.equal(waiting.attempt, 0);
  await queue.action({ action: 'run' }); await completed(queue);
  assert.equal(held.status, 'done'); assert.equal(waiting.status, 'done');
});

test('faulty destination can be replaced without changing the default directory or moving published files', async () => {
  const { queue, root } = await fixture();
  const t = await add(queue);
  t.settings.directory = join(root, 'offline');
  await queue.action({ action: 'run' }); await completed(queue);
  assert.equal(t.error?.code, 'DIRECTORY');
  const destination = await mkdtemp(join(root, 'new-'));
  await queue.action({ action: 'retryNow', directory: destination, id: t.id }); await completed(queue);
  assert.equal(t.status, 'done'); assert.equal(t.settings.directory, await realpath(destination));
  assert.equal(queue.snapshot().saveDirectory, root);
  await assert.rejects(queue.action({ action: 'retryNow', directory: root, id: t.id }), { code: 'DIRECTORY' });
  assert.equal(t.outputs.length, 1);
});

test('a missing clip inherits the original, but explicitly clearing it enables full original output', async () => {
  const { queue, create } = await fixture();
  const clip = readClip('00:01 - 00:02', 3);
  const t = await add(queue, url(), { clip });
  const kept = await add(queue, url(), { taskId: t.id });
  assert.deepEqual(kept.clip, clip);
  const inspection = await queue.inspect(url(), false);
  const cleared = await queue.enqueue(enqueueSchema.parse({ inspectionId: inspection.inspectionId, requestId: crypto.randomUUID(),
    taskId: t.id, mode: 'video', qualityId: '137', useBrowser: false, encoding: 'original', clip: readClip('') ?? null }));
  assert.equal(cleared.clip, undefined);
  const restarted = create(); await restarted.initialize();
  assert.equal(restarted.task(t.id).clip, undefined);
});

test('immediate cleanup preserves paused partials through restart, but cleans them after success', async () => {
  const { queue, control, create } = await fixture();
  await queue.preferences({ retentionDays: 0 }); control.delay = 250;
  const t = await add(queue, url(), { startNow: true });
  await until(() => control.active === 1);
  const work = join(t.directory, '.work');
  await mkdir(work, { recursive: true });
  const part = join(work, 'download.mp4.part'); await writeFile(part, 'partial');
  await queue.action({ action: 'pause', id: t.id }); await completed(queue);
  assert.equal(t.status, 'interrupted'); assert.equal(t.error, undefined);
  const restarted = create(); await restarted.initialize();
  assert.equal(await readFile(part, 'utf8'), 'partial');
  await restarted.action({ action: 'retry', id: t.id });
  const requeued = create(); await requeued.initialize();
  assert.equal(await readFile(part, 'utf8'), 'partial');
  await requeued.action({ action: 'run' }); await completed(requeued);
  assert.equal(requeued.task(t.id).status, 'done');
  await assert.rejects(readFile(part), { code: 'ENOENT' });
});

test('history cleanup removes unused covers while keeping shared covers of pending tasks', async () => {
  const { create, root } = await fixture();
  const thumbnails = new Thumbnails(root, async () => { throw new Error('no network'); });
  const queue = create({ thumbnails }); await queue.initialize();
  const png = await readFile('assets/brand/clipkeep-mark-128.png');
  const stale = (await thumbnails.store(png))!, keep = (await thumbnails.store(Buffer.concat([png, Buffer.from('second')])))!;
  const done = await add(queue); done.info.thumbnail = stale; done.status = 'done';
  const shared = await add(queue, url('bcdefghijkl')); shared.info.thumbnail = keep; shared.status = 'failed';
  const pending = await add(queue, url('cdefghijklm')); pending.info.thumbnail = keep;
  await queue.action({ action: 'clearHistory' });
  assert.equal(await thumbnails.read(stale), undefined);
  assert.ok(await thumbnails.read(keep));
  assert.equal(queue.task(pending.id).info.thumbnail, keep);
});
