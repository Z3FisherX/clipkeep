import assert from 'node:assert/strict';
import test from 'node:test';
import type { DesktopApi, VideoInfo } from '../shared/contracts';
import type { EnqueueInput, Preferences } from '../shared/tasks';
import type { QueueService } from '../electron/queue/service';
import { enqueueSchema } from '../electron/queue/validation';
import { friendlyError, inspectSchema } from '../electron/validation';
import { originalItems, playlistClipError, processQuickItem, quickItems, selectedItems, selectQuickOutput } from '../src/features/quick/quickModel';
import { completed, fixture, url } from './fixtures/queue';

const SETTINGS: Preferences = { mode: 'video', quality: '1080', directory: '/test/downloads' };
const POST = 'https://m.weibo.cn/status/4189191225395228';
const ACTIVE = () => false;

function bridge(queue: QueueService) {
  const reads: Parameters<DesktopApi['inspect']>[0][] = [];
  const writes: EnqueueInput[] = [];
  const api: Pick<DesktopApi, 'inspect' | 'enqueue'> = {
    async inspect(input) {
      const request = inspectSchema.parse(input);
      reads.push(request);
      try { return { ok: true, value: await queue.inspect(request.url, request.useBrowser, request.videoIndex, request) }; }
      catch (error) { return { ok: false, error: friendlyError(error) }; }
    },
    async enqueue(input) {
      const request = enqueueSchema.parse(input);
      writes.push(request);
      try { return { ok: true, value: await queue.enqueue(request) }; }
      catch (error) { return { ok: false, error: friendlyError(error) }; }
    },
  };
  return { api, reads, writes, settings: queue.snapshot().preferences! };
}

test('quick paste extracts one or many links in order, deduplicates before the limit and isolates batches', () => {
  const [single] = quickItems(`分享 [视频](${url()})。`, SETTINGS);
  assert.equal(single.url, url());
  const items = quickItems(`${url()}，${POST} ${url()}`, SETTINGS);
  assert.deepEqual(items.map(item => item.url), [url(), POST]);
  assert.equal(items[0].batchId, items[1].batchId);
  assert.notEqual(single.batchId, items[0].batchId);
  assert.equal(new Set([single, ...items].map(item => item.id)).size, 3);
  const links = Array.from({ length: 50 }, (_, index) => url(String(index).padStart(11, '0')));
  assert.equal(quickItems([...links, links[0]].join(' '), SETTINGS).length, 50);
  assert.throws(() => quickItems([...links, url()].join(' '), SETTINGS), /50/);
  assert.throws(() => quickItems('没有链接', SETTINGS), /链接/);
  assert.throws(() => quickItems('文'.repeat(22000) + url(), SETTINGS), /64 KiB/);
});

test('quick output never silently picks another entry, exceeds the quality limit, or substitutes video for audio', () => {
  const [item] = quickItems(POST, SETTINGS);
  const info: VideoInfo = { id: 'post', platform: 'weibo', url: POST, title: '示例', uploader: '作者',
    qualities: [{ id: 'high', height: 2160, label: '2160p', hasAudio: false }] };
  const multi = { ...info, videoCount: 3, videoIndex: 1 };
  assert.equal(selectQuickOutput(item, multi).problem, 'choose');
  assert.equal(selectQuickOutput({ ...item, selected: 2 }, multi).problem, 'choose');
  assert.equal(selectQuickOutput({ ...item, selected: 2 }, { ...info, videoIndex: 1 }).problem, 'choose');
  assert.equal(selectQuickOutput(item, info).problem, 'format');
  const unknown = { ...info, qualities: [{ id: 'raw', height: 0, label: '原始画质', hasAudio: false }] };
  assert.equal(selectQuickOutput(item, unknown).problem, 'original');
  assert.equal(selectQuickOutput({ ...item, mode: 'both' }, unknown).problem, 'format');
  assert.equal(selectQuickOutput({ ...item, mode: 'audio' }, unknown).problem, 'format');
  assert.equal(selectQuickOutput({ ...item, mode: 'audio' }, { ...unknown, audioId: 'track' }).problem, undefined);
});

test('a single user selection reads and starts the chosen post entry with the original request ID', async () => {
  const { queue, calls } = await fixture();
  const { api, reads, writes, settings } = bridge(queue);
  const [item] = quickItems(POST, { ...settings, encoding: 'original' });
  const pending = await processQuickItem(api, item, ACTIVE);
  assert.equal(pending.problem, 'choose');
  assert.equal(writes.length, 0);
  const result = await processQuickItem(api, { ...pending, selected: 2 }, ACTIVE);
  assert.equal(result.state, 'added');
  assert.ok(result.taskId);
  assert.deepEqual(reads.map(read => read.videoIndex), [undefined, 2]);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0], {
    inspectionId: result.info?.inspectionId, requestId: item.id, qualityId: 'muxed', mode: 'video',
    useBrowser: false, useSession: false, originalConfirmed: false, allowDuplicate: false,
    autoStart: true, encoding: 'original', expectedDirectory: settings.directory,
  });
  await completed(queue);
  assert.equal(queue.task(result.taskId).info.videoIndex, 2);
  assert.equal(queue.task(result.taskId).status, 'done');
  assert.equal(calls.length, 1);
});

test('unknown size requires fresh confirmation per inspection and accepts that exact inspection without rereading', async () => {
  const { create, runner, calls } = await fixture();
  const address = 'https://www.xiaohongshu.com/explore/674051740000000007027a15';
  const queue = create({ runner: async (binary, args, options) => {
    if (args.includes('--dump-single-json')) return JSON.stringify({ id: '674051740000000007027a15',
      title: '视频笔记', duration: 3, formats: [{ format_id: 'direct', ext: 'mp4' }] });
    return runner(binary, args, options);
  } });
  await queue.initialize();
  const { api, reads, writes, settings } = bridge(queue);
  const [item] = quickItems(address, settings);
  const first = await processQuickItem(api, { ...item, original: true }, ACTIVE);
  assert.equal(first.problem, 'original');
  assert.equal(first.original, false);
  const pending = await processQuickItem(api, first, ACTIVE);
  assert.notEqual(first.info?.inspectionId, pending.info?.inspectionId);
  assert.equal(writes.length, 0);
  const result = await processQuickItem(api, { ...pending, original: true }, ACTIVE);
  assert.equal(result.state, 'added');
  assert.equal(reads.length, 2);
  assert.equal(writes[0].inspectionId, pending.info?.inspectionId);
  assert.equal(writes[0].originalConfirmed, true);
  assert.equal(writes[0].qualityId, 'direct');
  await completed(queue);
  assert.equal(calls.length, 1);
});

test('stopping before or during inspection prevents unattended enqueue', async () => {
  const { queue } = await fixture();
  const { api, reads, writes, settings } = bridge(queue);
  const [item] = quickItems(url(), settings);
  assert.equal((await processQuickItem(api, item, () => true)).problem, 'stopped');
  assert.equal(reads.length, 0);
  assert.equal((await processQuickItem(api, item, () => reads.length > 0)).problem, 'stopped');
  assert.equal(reads.length, 1);
  assert.equal(writes.length, 0);
});

test('repeating a request is idempotent and a separate duplicate needs explicit approval', async () => {
  const { queue, calls } = await fixture();
  const { api, reads, writes, settings } = bridge(queue);
  const [item] = quickItems(url(), settings);
  const first = await processQuickItem(api, item, ACTIVE);
  await completed(queue);
  const repeated = await processQuickItem(api, item, ACTIVE);
  assert.equal(first.state, 'added');
  assert.equal(first.taskId, repeated.taskId);
  assert.equal(writes[0].encoding, 'compatible');
  const [newRequest] = quickItems(url(), settings);
  const duplicate = await processQuickItem(api, newRequest, ACTIVE);
  assert.equal(duplicate.problem, 'duplicate');
  assert.equal(duplicate.taskId, first.taskId);
  const retried = await processQuickItem(api, duplicate, ACTIVE);
  assert.equal(retried.problem, 'duplicate');
  assert.equal(calls.length, 1);
  assert.ok(writes.every(input => !input.allowDuplicate));
  const count = reads.length;
  const copy = await processQuickItem(api, retried, ACTIVE, true);
  assert.equal(reads.length, count);
  assert.equal(writes.at(-1)?.allowDuplicate, true);
  assert.equal(writes.at(-1)?.requestId, newRequest.id);
  assert.equal(copy.state, 'added');
  assert.notEqual(copy.taskId, first.taskId);
  await completed(queue);
  assert.equal(calls.length, 2);
});

test('session-only sources cannot fall back to browser cookies or anonymous downloads', async () => {
  const { queue, calls } = await fixture();
  const { api, reads, writes, settings } = bridge(queue);
  const [wechat] = quickItems('https://weixin.qq.com/sph/Abc123xyz', settings);
  const [douyin] = quickItems('https://www.douyin.com/video/6961737553342991651', settings);
  assert.equal((await processQuickItem(api, wechat, ACTIVE)).problem, 'failed');
  assert.equal((await processQuickItem(api, { ...douyin, useSession: true }, ACTIVE)).problem, 'failed');
  assert.equal(reads.length, 2);
  assert.ok(reads.every(input => input.useSession && !input.useBrowser));
  assert.equal(writes.length, 0);
  assert.deepEqual(calls, []);
});

test('quick paste keeps raw confirmations scoped to their original batch', () => {
  const first = quickItems(url() + ' ' + POST, SETTINGS).map(item => ({ ...item, problem: 'original' as const }));
  const [next] = quickItems(url(), SETTINGS);
  assert.deepEqual(originalItems(first, next.batchId), []);
  assert.deepEqual(originalItems([...first, { ...next, problem: 'original' }], first[0].batchId), first);
});

test('a public video does not inherit a different video’s authorization', async () => {
  const { queue } = await fixture();
  const { api, reads, settings } = bridge(queue);
  const items = quickItems('https://www.douyin.com/video/6961737553342991651 https://www.douyin.com/video/6961737553342991652', settings);
  await processQuickItem(api, { ...items[0], useSession: true }, ACTIVE);
  await processQuickItem(api, items[1], ACTIVE);
  assert.deepEqual(reads.map(read => read.useSession), [true, false]);
  await completed(queue);
});

test('playlist drafts wait for a selection and never enqueue unselected entries', async () => {
  const [item] = quickItems('https://www.youtube.com/playlist?list=PLclipkeepDemo01', SETTINGS);
  const result = await processQuickItem({
    inspect: async () => assert.fail('no individual inspection before selection'),
    enqueue: async () => assert.fail('no automatic playlist download'),
    inspectPlaylist: async () => ({ ok: true, value: [
      { title: 'first', index: 1, url: url() }, { title: 'second', index: 2, url: url('bcdefghijkl') },
    ] }),
  }, item, () => false);
  assert.equal(result.problem, 'choose');
  assert.deepEqual(selectedItems(result, [2]).map(entry => entry.url), [url('bcdefghijkl')]);
  assert.deepEqual(selectedItems(result, []), []);
});

test('opening Bilibili parts from a preview preserves the requested options and checks each part before enqueue', async () => {
  const { queue } = await fixture();
  await queue.action({ action: 'pause' });
  const { api, reads, writes, settings } = bridge(queue);
  const bili = 'https://www.bilibili.com/video/BV1M34y1j7Aa';
  const [item] = quickItems(bili + '?p=1', { ...settings, subtitles: 'embed', mode: 'both', encoding: 'compatible', audioFormat: 'm4a' });
  const clip = { start: 1, end: 2 };
  const parts = {
    ...item, clip, requestedQuality: { id: '136', height: 720, label: '720p', hasAudio: false },
    entries: [
      { index: 1, title: 'first', url: bili + '?p=1', duration: 3 },
      { index: 2, title: 'second', url: bili + '?p=2', duration: 1 },
      { index: 3, title: 'third', url: bili + '?p=3' },
    ],
  };
  assert.match(playlistClipError(parts, [2]) ?? '', /第 2 P/);
  assert.deepEqual(selectedItems(parts, [1]), []);
  assert.deepEqual(selectedItems(parts, [2], true), []);
  assert.equal(selectedItems(parts, [2], false)[0].clip, undefined);
  assert.equal(selectedItems({ ...parts, settings: { ...parts.settings, encoding: 'original' } }, [1], true).length, 0);
  const [first, third] = selectedItems(parts, [1, 3], true);
  const result = await processQuickItem(api, first, ACTIVE);
  assert.equal(result.state, 'added');
  assert.equal(reads[0].url, parts.entries[0].url);
  assert.deepEqual(writes.map(({ mode, qualityId, clip, subtitles, encoding, audioFormat }) =>
    ({ mode, qualityId, clip, subtitles, encoding, audioFormat })),
    [{ mode: 'both', qualityId: '136', clip, subtitles: 'embed', encoding: 'compatible', audioFormat: 'm4a' }]);

  for (const duration of [1, undefined]) {
    const rejected = await processQuickItem({
      inspect: async () => ({ ok: true, value: { ...result.info!, duration } }),
      enqueue: async () => assert.fail('an unverified clip must not enter the queue'),
    }, third, ACTIVE);
    assert.equal(rejected.problem, 'format');
    assert.match(rejected.error ?? '', /时长/);
  }
  const info = result.info!;
  const remapped = { ...info, qualities: info.qualities.map(option => option.id === '136' ? { ...option, id: 'new-720' } : option) };
  assert.equal(selectQuickOutput(third, remapped).qualityId, 'new-720');
  assert.equal(selectQuickOutput(third, { ...info, qualities: info.qualities.filter(option => option.id !== '136') }).problem, 'format');
});
