import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { stateSchema, proxySchema, clipSchema } from '../electron/storage/schema';
import { preferenceInputSchema } from '../electron/queue/validation';
import { safeStem } from '../electron/validation';
import { inside } from '../electron/queue/files';
import { resolve, parse } from 'node:path';
import { parseClip } from '../shared/media';

test('0.9.0 records retain identity, history and original media settings through a v1 round trip', () => {
  const preferences = { mode: 'both', directory: '/movie', quality: '1080', encoding: 'original' };
  const task = {
    id: randomUUID(), requestId: randomUUID(), identity: 'youtube:abcdefghijk:1', settings: preferences,
    info: { platform: 'youtube', id: 'abcdefghijk', title: '原视频', url: 'https://youtu.be/abcdefghijk', uploader: '作者', qualities: [] },
    directory: '/movie/example', status: 'done', phase: '完成', outputs: ['/movie/example/a.mkv'], detail: '', percent: 100,
    mode: 'both', encoding: 'original', revision: 1, attempt: 1, recovery: 'public', createdAt: 1, updatedAt: 2,
  };
  const data = { schemaVersion: 1, tasks: [task], preferences };
  assert.deepEqual(stateSchema.parse(JSON.parse(JSON.stringify(stateSchema.parse(data)))), data);
  assert.equal(preferenceInputSchema.safeParse({ concurrency: 4 }).success, false);
  assert.equal(clipSchema.safeParse({ start: 10, end: 10 }).success, false);
  for (const value of ['http://user@localhost:80','http://localhost:80/path','http://localhost:65536','https://localhost:123','http://bad host:80'])
    assert.equal(proxySchema.safeParse(value).success, false);
  assert.equal(proxySchema.parse('http://127.0.0.1:7890'), 'http://127.0.0.1:7890');
});


test('volume roots accept child folders but reject siblings, parent paths and reserved device names', () => {
  const root = parse(resolve('.')).root;
  assert.ok(inside(root, resolve(root, 'Movies')));
  assert.ok(!inside(resolve('task'), resolve('task-other')));
  assert.ok(!inside(resolve('task'), resolve('task/..')));
  for (const name of ['CON', '..NUL.txt', 'aux.', 'com1.mp4', 'LPT9']) assert.ok(safeStem(name).startsWith('_'));
});

test('strict clip input handles hours, blank and out of bounds values', () => {
  assert.deepEqual(parseClip('01:20', '01:00:00', 3600), { start: 80, end: 3600 });
  assert.equal(parseClip('', ''), undefined);
  for (const start of ['00:60', '1:00', '-1:00', '00:05 ', '', '00:20']) assert.throws(() => parseClip(start, '00:20'));
  assert.throws(() => parseClip('00:10', '00:21', 20));
});
