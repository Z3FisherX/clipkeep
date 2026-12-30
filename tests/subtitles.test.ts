import test from 'node:test';
import assert from 'node:assert/strict';
import { link, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Job, Tools } from '../shared/contracts';
import { checkDownloadWorkspace, normalizeSubtitle, prepareSubtitles, subtitleArgs, subtitleLanguages, verifySubtitleFile } from '../electron/downloads/subtitles';

const info: Job['info'] = {
  id: 'my-id', platform: 'youtube', title: '测试视频', uploader: '测试作者', url: 'https://example.org/video',
  qualities: [], subtitleLanguages: ['es', 'zh-Hans', 'zh-Hant', 'en-orig'],
};
const job: Job = { id: 'task', info, directory: '', mode: 'both', status: 'running', phase: '', detail: '', percent: 0,
  outputs: [], attempt: 1, subtitles: 'bilingual', clip: { start: 5, end: 7 } };
const tools: Tools = { ytdlp: '', ffmpeg: '', ffprobe: '', node: '' };
const signal = new AbortController().signal;
const neverSpawn = async (): Promise<string> => assert.fail('Subtitle normalization must run locally with no child process');
const english = 'WEBVTT\n\nNOTE this comment is discarded\n\n1\n00:02.500 --> 00:05.550 align:start position:0%\n<c>Hello</c>\n\n00:06.000 --> 00:10.000\n<i>World</i>\n';
const chinese = '1\r\n00:00:06,000 --> 00:00:07,000\r\n你好\r\n';
const englishClip = '1\n00:00:00,000 --> 00:00:00,550\nHello\n\n2\n00:00:01,000 --> 00:00:02,000\nWorld\n';
const chineseClip = '1\n00:00:01,000 --> 00:00:02,000\n你好\n';

test('subtitle metadata retains only safe language tags with supported formats', () => {
  const result = subtitleLanguages({
    subtitles: { 'zh-Hans': [{ ext: 'srt', url: 'https://example.org/private' }], 'en': [{ ext: 'ttml' }],
      'bad/../host': [{ ext: 'vtt' }], 'es': [{ ext: 'vtt' }] },
    automatic_captions: { en: [{ ext: 'vtt' }], 'en-orig': [{ ext: 'vtt' }], 'ES': [{ ext: 'srt' }] },
  });
  assert.deepEqual(result, ['zh-Hans', 'es', 'en-orig']);
  assert.deepEqual(subtitleArgs(job), ['--write-subs', '--write-auto-subs', '--sub-langs',
    '(?-i:zh-Hans),(?-i:en-orig)', '--sub-format', 'srt/vtt']);
  assert.deepEqual(subtitleArgs({ ...job, mode: 'audio' }), []);
  assert.deepEqual(subtitleArgs({ ...job, subtitles: 'none' }), []);
  assert.deepEqual(subtitleArgs({ ...job, info: { ...info, subtitleLanguages: ['all', '.*'] } })[3], '(?-i:all)');
});

test('WebVTT and SRT are converted to local SRT with overlapping cues rebased onto the clip', () => {
  assert.equal(normalizeSubtitle(Buffer.from(english), 'vtt', job.clip), englishClip);
  assert.equal(normalizeSubtitle(Buffer.from(chinese), 'srt', job.clip), chineseClip);
  assert.equal(normalizeSubtitle(Buffer.from(chinese), 'srt', { start: 10, end: 11 }), '');
  assert.equal(normalizeSubtitle(Buffer.from('1\n00:00:09,999 --> 00:00:10,000\n末尾\n'), 'srt', { start: 0, end: 10 }),
    '1\n00:00:09,999 --> 00:00:10,000\n末尾\n');
});

test('subtitle parser rejects binary, disguised playlist, invalid timing and oversized input', () => {
  for (const bytes of [Buffer.from([0xf8, 0xff]), Buffer.from('text\u0000'), Buffer.from('#EXTM3U\nhttps://example.org/'),
    Buffer.from('1\n00:00:60,000 --> 00:01:10,000\nInvalid\n'), Buffer.alloc(2 * 1024 ** 2 + 1)]) {
    assert.throws(() => normalizeSubtitle(bytes, 'srt'), { code: 'SUBTITLE_FILE' });
  }
});

test('subtitle preparation respects the exact local filename set and can reuse published tracks', async t => {
  const work = await mkdtemp(join(tmpdir(), 'clipkeep-subs-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  assert.deepEqual(await prepareSubtitles(job, work, tools, neverSpawn, signal), []);
  await writeFile(join(work, 'download.en-orig.vtt'), english);
  await writeFile(join(work, 'download.zh-Hans.srt'), chinese);
  await writeFile(join(work, 'download.es.srt'), 'This unused track must never be parsed');
  await writeFile(join(work, 'download.en-orig.txt'), 'This unexpected extension must never be parsed');
  const selected = await prepareSubtitles(job, work, tools, neverSpawn, signal);
  assert.deepEqual(selected.map(track => track.language), ['zh-hans', 'en-orig']);
  assert.equal(await readFile(selected[0].path, 'utf8'), chineseClip);
  assert.equal(await readFile(selected[1].path, 'utf8'), englishClip);
  for (const track of selected) {
    const published = join(work, `published.${track.language}.srt`);
    await link(track.path, published);
    await verifySubtitleFile(published);
  }
  assert.deepEqual(await prepareSubtitles(job, work, tools, neverSpawn, signal), selected);
});

test('subtitle preparation rejects hardlinked source and downloader scratch paths', async t => {
  const work = await mkdtemp(join(tmpdir(), 'clipkeep-subs-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const existing = join(work, 'still-owned-by-user.vtt');
  await writeFile(existing, english);
  const partial = join(work, 'download.en-orig.vtt.part');
  await link(existing, partial);
  await assert.rejects(checkDownloadWorkspace(work), { code: 'FILE' });
  await link(existing, join(work, 'download.en-orig.vtt'));
  await assert.rejects(prepareSubtitles(job, work, tools, neverSpawn, signal), { code: 'SUBTITLE_FILE' });
  assert.equal(await readFile(existing, 'utf8'), english);
});
