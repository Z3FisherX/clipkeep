import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Thumbnails, imageType } from '../electron/files/thumbnails';
import { parseProgress } from '../electron/commands';
import { sanitizeMetadata } from '../electron/sources/metadata';
import { add, fixture, url } from './fixtures/queue';

test('YouTube displays AV1, VP9, multiple frame rates and Opus without exposing remote assets', () => {
  const info = sanitizeMetadata({ id: 'abcdefghijk', title: 'test', thumbnail: 'https://example.com/private',
    subtitles: { en: [{ ext: 'vtt', url: 'https://example.com/private' }] },
    formats: [
      { format_id: '1', vcodec: 'av01.0', height: 1440, fps: 60, acodec: 'none' },
      { format_id: '2', vcodec: 'vp09.0', height: 2160, fps: 59.94, acodec: 'none' },
      { format_id: '3', vcodec: 'vp9', height: 2160, fps: 30, acodec: 'none' },
      { format_id: '4', vcodec: 'none', acodec: 'opus' },
    ] }, url());
  assert.equal(info.qualities.length, 3);
  assert.match(info.qualities[0].label, /2160p 4K 60fps · VP9/);
  assert.match(info.qualities[2].label, /1440p 2K 60fps · AV1/);
  assert.equal(info.audioId, '4');
  assert.deepEqual(info.subtitleLanguages, ['en']);
  assert.ok(!JSON.stringify(info).includes('private'));
});

test('media options survive restart and range errors cannot enqueue', async () => {
  const { queue, create } = await fixture();
  await queue.preferences({ subtitles: 'embed', embedMetadata: true, audioFormat: 'flac' });
  await assert.rejects(add(queue, url(), { clip: { start: 1, end: 4 } }), { code: 'INPUT' });
  await assert.rejects(add(queue, url(), { encoding: 'original', clip: { start: 1, end: 3 } }), { code: 'INPUT' });
  const task = await add(queue, url(), { mode: 'both', clip: { start: 1, end: 3 }, subtitles: 'bilingual' });
  const restored = create(); await restored.initialize();
  const value = restored.task(task.id);
  assert.deepEqual(value.clip, task.clip);
  assert.equal(value.subtitles, 'bilingual'); assert.equal(value.audioFormat, 'flac'); assert.equal(value.embedMetadata, true);
});

test('structured progress uses estimated total only if real total missing', () => {
  const stats = parseProgress('CLIP_PROGRESS:248| 50.0%|1.2MiB/s|00:10|1048576|NA|2097152');
  assert.equal(stats?.transferredText, '1.0 MB / 2.0 MB');
  assert.equal(stats?.etaText, '00:10'); assert.equal(stats.speedText, '1.2MiB/s');
  assert.equal(parseProgress('CLIP_PROGRESS:248| 50.0%|1.2MiB/s|00:10|secret|NA|2097152'), undefined);
});

test('thumbnail cache rejects private URLs, traversal, oversized or modified data and evicts stale entries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'clipkeep-thumbs-'));
  const png = await readFile('assets/brand/clipkeep-mark-128.png');
  let requests = 0;
  const cache = new Thumbnails(root, async () => { requests++; throw new Error('unexpected request'); }, png.length + 1);
  for (const url of ['file:///private', 'http://example.org', 'https://127.0.0.1/', 'https://a:b@example.org/'])
    assert.equal(await cache.fetch(url, new AbortController().signal), undefined);
  assert.equal(requests, 0);
  assert.equal(imageType(Buffer.concat([png, Buffer.alloc(2097152)])), undefined);
  assert.equal(await cache.store(Buffer.from('<html>fake image</html>')), undefined);
  const name = (await cache.store(png))!;
  assert.deepEqual((await cache.read(name))?.bytes, png);
  assert.equal(await cache.read('../' + name), undefined);
  await utimes(join(root, 'thumbs', name), 1, 1);
  const next = (await cache.store(Buffer.concat([png, Buffer.from('x')])))!;
  assert.equal(await cache.read(name), undefined);
  await writeFile(join(root, 'thumbs', next), png);
  assert.equal(await cache.read(next), undefined);
});
