import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Tools } from '../shared/contracts';
import { mockRunner, MOCK_BILIBILI_PLAYLIST_URL, MOCK_PLAYLIST_URL } from '../electron/mock';
import type { Runner } from '../electron/process';
import { inspectPlaylist } from '../electron/sources/playlist';
import { parseSource } from '../electron/sources/urls';

const tools: Tools = { ytdlp: '/test/yt-dlp', ffmpeg: '/test/ffmpeg', ffprobe: '/test/ffprobe', node: '/test/node' };
const signal = new AbortController().signal;
const biliId = parseSource(MOCK_BILIBILI_PLAYLIST_URL).id;
const playlistId = new URL(MOCK_PLAYLIST_URL).searchParams.get('list')!;
const reply = (value: unknown): Runner => async () => JSON.stringify(value);

test('playlist arguments are bounded and routed to the public proxy using the canonical YouTube URL', async () => {
  const entries = Array.from({ length: 54 }, (_, index) => ({
    id: `playlist${String(index).padStart(3, '0')}`, title: `条目 ${index + 1}`, duration: 37 + index,
    url: `https://www.youtube.com/watch?v=playlist${String(index).padStart(3, '0')}&signed_value=omit`,
    http_headers: { Cookie: 'not-part-of-the-response' },
  }));
  const runner: Runner = async (binary, args, options) => {
    assert.equal(binary, tools.ytdlp);
    assert.equal(args.at(-1), MOCK_PLAYLIST_URL);
    assert.equal(args.at(-2), '--');
    assert.equal(args[args.indexOf('--playlist-items') + 1], '1:50');
    assert.ok(args.indexOf('--yes-playlist') > args.indexOf('--no-playlist'));
    for (const flag of ['--flat-playlist', '--dump-single-json', '--skip-download', '--ignore-config'])
      assert.ok(args.includes(flag));
    assert.ok(!args.includes('--cookies-from-browser'));
    assert.equal(options?.network, 'public');
    assert.equal(options?.platform, 'youtube');
    assert.equal(options?.signal, signal);
    return JSON.stringify({ _type: 'playlist', id: playlistId, extractor_key: 'YoutubeTab', entries });
  };
  const items = await inspectPlaylist(`https://www.youtube.com/watch?v=abcdefghijk&list=${playlistId}&unused=hidden`, tools, runner, signal, false);
  assert.equal(items.length, 50);
  assert.deepEqual(items[0], { index: 1, url: 'https://www.youtube.com/watch?v=playlist000', title: '条目 1', duration: 37 });
  assert.equal(items[49].index, 50);
  assert.doesNotMatch(JSON.stringify(items), /signed_value|Cookie|hidden/);
});

test('playlist requests reject identity changes and skip forged or mismatched entry URLs', async () => {
  const base = { _type: 'playlist', id: playlistId, extractor_key: 'YoutubeTab', original_url: MOCK_PLAYLIST_URL };
  const entries = [
    { id: 'playlist001', ie_key: 'Vimeo', url: 'https://vimeo.com/1234' },
    { id: 'playlist002', ie_key: 'Youtube', url: 'https://www.youtube.com/watch?v=playlist003' },
    { id: 'playlist003', ie_key: 'Youtube', url: 'https://www.youtube.com.evil.com/watch?v=playlist003' },
    { id: 'playlist004', ie_key: 'Youtube', url: 'https://www.youtube.com/watch?v=playlist004', title: '可选视频' },
  ];
  const items = await inspectPlaylist(MOCK_PLAYLIST_URL, tools, reply({ ...base, entries }), signal, false);
  assert.deepEqual(items.map(item => item.index), [4]);
  for (const patch of [{ id: 'OTHER' }, { extractor_key: 'Generic' }, { original_url: 'https://unknown.example/?list=other' }]) {
    await assert.rejects(inspectPlaylist(MOCK_PLAYLIST_URL, tools, reply({ ...base, ...patch, entries }), signal, false),
      { code: 'PLAYLIST_METADATA' });
  }
  for (const input of [MOCK_PLAYLIST_URL + '&list=other', 'https://youtube.com.evil.com/playlist?list=PG', 'https://www.youtube.com/playlist?list=../../etc']) {
    await assert.rejects(inspectPlaylist(input, tools, async () => assert.fail('invalid source reached network'), signal, false), { code: 'INVALID_URL' });
  }
});

test('Bilibili source metadata stays bound to the original video and fills in official part details', async () => {
  const runner: Runner = async (_binary, args) => {
    assert.equal(args.at(-1), MOCK_BILIBILI_PLAYLIST_URL);
    return JSON.stringify({
      _type: 'playlist', extractor_key: 'BiliBili', id: biliId,
      entries: [
        { ie_key: 'BiliBili', url: `${MOCK_BILIBILI_PLAYLIST_URL}?p=1&utm_source=irrelevant` },
        { ie_key: 'BiliBili', url: 'https://www.bilibili.com/video/BV1xx411c7mD?p=2' },
        { ie_key: 'BiliBili', url: `${MOCK_BILIBILI_PLAYLIST_URL}?p=3` },
        { ie_key: 'BiliBili', url: `${MOCK_BILIBILI_PLAYLIST_URL}?p=3` },
      ],
    });
  };
  const createProxy = async () => assert.fail('metadata stub received configured proxy');
  const items = await inspectPlaylist(MOCK_BILIBILI_PLAYLIST_URL, tools, runner, signal, false, {
    createProxy, read: async (url, factory, options) => {
      assert.equal(url, `https://api.bilibili.com/x/player/pagelist?bvid=${biliId}`);
      assert.equal(factory, createProxy);
      assert.equal(options.allowUrl?.(new URL(url)), true);
      assert.equal(options.allowUrl?.(new URL('https://api.bilibili.com/private')), false);
      assert.equal(options.redirects, 0);
      return { status: 200, headers: {}, bytes: Buffer.from(JSON.stringify({ code: 0, data: [
        { page: 1, part: '开场', duration: 12 }, { page: 2, part: '非本次可选成员', duration: 14 }, { page: 3, part: '结束', duration: 17 },
      ] })) };
    },
  });
  assert.deepEqual(items, [
    { index: 1, title: '开场', duration: 12, url: `${MOCK_BILIBILI_PLAYLIST_URL}?p=1` },
    { index: 3, title: '结束', duration: 17, url: `${MOCK_BILIBILI_PLAYLIST_URL}?p=3` },
  ]);
});

test('single videos and explicit Bilibili parts bypass playlist extraction', async () => {
  const runner = async () => assert.fail('single video should not spawn playlist extractor');
  assert.deepEqual(await inspectPlaylist('https://youtu.be/abcdefghijk', tools, runner, signal, false), []);
  assert.deepEqual(await inspectPlaylist(`${MOCK_BILIBILI_PLAYLIST_URL}?p=1`, tools, runner, signal, false), []);
  assert.deepEqual(await inspectPlaylist('https://b23.tv/short', tools, runner, signal, false,
    { redirectProbe: async () => `${MOCK_BILIBILI_PLAYLIST_URL}?p=2` }), []);
  assert.deepEqual(await inspectPlaylist(MOCK_BILIBILI_PLAYLIST_URL, tools, reply({ id: biliId, title: '单集' }), signal, false), []);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(inspectPlaylist(MOCK_PLAYLIST_URL, tools, runner, controller.signal, false), { code: 'CANCELLED' });
});

test('legacy av links are checked against the original link before accepting converted BV identities', async () => {
  const av = 'https://www.bilibili.com/video/av123456';
  const raw = { _type: 'playlist', id: biliId, original_url: av, extractor_key: 'BiliBili',
    entries: [{ url: `${MOCK_BILIBILI_PLAYLIST_URL}?p=2`, ie_key: 'BiliBili' }] };
  const items = await inspectPlaylist(av, tools, reply(raw), signal, false);
  assert.deepEqual(items, [{ index: 2, title: '第 2 P', url: `${av}?p=2`, duration: undefined }]);
  await assert.rejects(inspectPlaylist(av, tools, reply({ ...raw, original_url: undefined }), signal, false), { code: 'PLAYLIST_METADATA' });
});

test('simulated playlist members resolve to the same single-video identity and concurrent downloads count reliably', async t => {
  const root = await mkdtemp(join(tmpdir(), 'clipkeep-playlist-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const runner = mockRunner(root);
  const youtube = await inspectPlaylist(MOCK_PLAYLIST_URL, tools, runner, signal, false);
  const bili = await inspectPlaylist(MOCK_BILIBILI_PLAYLIST_URL, tools, runner, signal, false);
  assert.equal(youtube.length, 3);
  assert.equal(bili.length, 3);
  for (const part of bili) {
    const actual = JSON.parse(await runner(tools.ytdlp, ['--dump-single-json', '--', part.url]));
    assert.equal(actual.title, part.title);
    assert.equal(parseSource(part.url).part, part.index);
  }
  await writeFile(join(root, 'fixture.mp4'), 'local sample bytes');
  await Promise.all(youtube.map(item => runner(tools.ytdlp, ['-f', '137', '-o', join(root, `sample-${item.index}.%(ext)s`), '--', item.url])));
  assert.equal(await readFile(join(root, 'download-count'), 'utf8'), '3');
});
