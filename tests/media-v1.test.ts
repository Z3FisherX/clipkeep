import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Job, Tools } from '../shared/contracts';
import type { TaskRecord } from '../shared/tasks';
import { executeJob } from '../electron/pipeline';
import { run, type Runner } from '../electron/process';
import { relinkTask } from '../electron/files/relink';
import { testTool } from '../scripts/test-tools';

const tools: Tools = { ytdlp: 'fixture-yt-dlp', ffmpeg: testTool('ffmpeg'), ffprobe: testTool('ffprobe'), node: process.execPath };
const ffmpeg = (args: string[]) => run(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args]);
const signal = () => new AbortController().signal;
const sampleSubtitles = '1\n00:00:00,500 --> 00:00:01,500\nOpening\n\n2\n00:00:02,100 --> 00:00:02,800\nSecond line\n';
const job = (directory: string, fields: Partial<Job>): Job => ({
  id: 'fixture', directory, mode: 'video', qualityId: 'video', status: 'running', phase: '', percent: 0,
  detail: '', outputs: [], attempt: 1, outputStem: 'Fixture', ...fields,
  info: { id: 'fixture', platform: 'generic', url: 'https://example.com/', title: 'Fixture Title', uploader: 'Fixture Author',
    duration: 4, qualities: [{ id: 'video', height: 180, label: '180p', hasAudio: true }],
    audioId: 'video', hasAudio: true, subtitleLanguages: ['en', 'zh-Hans'] },
});

test('real media processing clips and verifies MP4, subtitles, audio formats and covers', async t => {
  const root = await mkdtemp(join(tmpdir(), 'clipkeep-v1-media-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fixture = join(root, 'sample.webm');
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=12', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono',
    '-t', '4', '-c:v', 'libvpx-vp9', '-c:a', 'libopus', fixture]);
  const cover = join(root, 'cover.png');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=teal:size=160x90', '-frames:v', '1', '-update', '1', cover]);

  function setup(directory: string, fields: Partial<Job>, picture = cover) {
    const record = job(directory, fields);
    let downloads = 0;
    const usedInputs: string[] = [];
    const runner: Runner = async (binary, args, options) => {
      if (binary === tools.ytdlp) {
        downloads++;
        const template = args[args.indexOf('-o') + 1];
        const dest = template.replace('%(ext)s', 'webm');
        await copyFile(fixture, dest);
        if (args.includes('--write-subs')) {
          await writeFile(template.replace('%(ext)s', 'en.srt'), sampleSubtitles);
          await writeFile(template.replace('%(ext)s', 'zh-Hans.srt'), sampleSubtitles.replace('Opening', '开头'));
        }
        options?.onLine?.(`CLIP_FILE:${JSON.stringify(dest)}`);
        return '';
      }
      if (binary === tools.ffmpeg && args.includes('-i')) usedInputs.push(args[args.indexOf('-i') + 1]);
      return run(binary, args, options);
    };
    const execute = () => executeJob(record, tools, runner, signal(), false, patch => Object.assign(record, patch), record.info.url, picture);
    return { record, runner, execute, counts: () => downloads, usedInputs };
  }

  async function probe(path: string) {
    const text = await run(tools.ffprobe, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', path]);
    return JSON.parse(text) as { format: { duration: string; tags: Record<string, string> }; streams: Array<{
      codec_type: string; codec_name: string; bit_rate?: string; disposition: { attached_pic: number };
    }> };
  }

  await t.test('explicit M4A reuses the clipped MP4 audio track', async () => {
    const directory = await mkdtemp(join(root, 'm4a-copy-'));
    const { record, execute, usedInputs } = setup(directory, { mode: 'both', encoding: 'compatible',
      audioFormat: 'm4a', clip: { start: 1, end: 3 } });
    await execute();
    assert.equal(usedInputs.filter(path => basename(path) === 'download.webm').length, 1);
    assert.ok(usedInputs.some(path => basename(path) === 'source.mp4'));
    const audio = await probe(record.outputs[1]);
    assert.equal(audio.streams[0].codec_name, 'aac');
    assert.ok(Math.abs(Number(audio.format.duration) - 2) < 0.1);
  });

  await t.test('exact clip with embedded bilingual subtitles and FLAC from the original track', async () => {
    const directory = await mkdtemp(join(root, 'clip-'));
    const { record, execute, counts, usedInputs } = setup(directory, { mode: 'both', clip: { start: 1, end: 3 },
      audioFormat: 'flac', subtitles: 'embed', embedMetadata: true });
    await execute();
    assert.equal(counts(), 1);
    assert.deepEqual(record.outputs.map(path => extname(path)), ['.mp4', '.flac']);
    assert.deepEqual(new Set(record.subtitleTracks), new Set(['en', 'zh-hans']));
    assert.equal(usedInputs.filter(path => basename(path) === 'download.webm').length, 2);
    for (const path of record.outputs) {
      const result = await probe(path);
      assert.ok(Math.abs(Number(result.format.duration) - 2) < 0.1);
      assert.equal(result.format.tags.title, 'Fixture Title');
      assert.equal(result.format.tags.artist, 'Fixture Author');
      assert.equal(result.streams.filter(stream => stream.disposition.attached_pic === 1).length, 1);
      const video = path.endsWith('.mp4');
      assert.equal(result.streams.find(stream => stream.codec_type === 'audio')?.codec_name, video ? 'aac' : 'flac');
      assert.equal(result.streams.filter(stream => stream.codec_name === 'mov_text').length, video ? 2 : 0);
      assert.match(record.checksums?.[basename(path)] ?? '', /^[a-f0-9]{64}$/);
    }
  });

  await t.test('original VP9 with attached cover and bilingual sidecars survives relinking', async () => {
    const directory = await mkdtemp(join(root, 'original-'));
    const { record, execute } = setup(directory, { encoding: 'original', subtitles: 'bilingual', embedMetadata: true });
    await execute();
    assert.deepEqual(record.outputs.map(path => extname(path)), ['.mkv', '.srt', '.srt']);
    const result = await probe(record.outputs[0]);
    assert.equal(result.streams.find(stream => stream.codec_type === 'video' && !stream.disposition.attached_pic)?.codec_name, 'vp9');
    assert.equal(result.streams.filter(stream => stream.disposition.attached_pic === 1).length, 1);
    assert.ok((await readFile(join(directory, 'Fixture.zh-hans.srt'), 'utf8')).includes('开头'));
    const task: TaskRecord = { ...record, status: 'done', requestId: 'request', identity: 'fixture', recovery: 'public',
      settings: { mode: 'video', quality: 'best', directory: root }, revision: 1, createdAt: 1, updatedAt: 1 };
    const relinked = await relinkTask(task, directory, tools, run);
    assert.deepEqual(relinked.checksums, record.checksums);
  });

  await t.test('M4A and 320 kbps MP3 keep one audio track and do not mistake cover art for video', async () => {
    for (const audioFormat of ['m4a', 'mp3'] as const) {
      const directory = await mkdtemp(join(root, 'audio-'));
      const { record, execute } = setup(directory, { mode: 'audio', audioFormat, embedMetadata: true });
      await execute();
      const result = await probe(record.outputs[0]);
      assert.equal(extname(record.outputs[0]), '.' + audioFormat);
      const audio = result.streams.find(stream => stream.codec_type === 'audio');
      assert.equal(audio?.codec_name, audioFormat === 'm4a' ? 'aac' : 'mp3');
      if (audioFormat === 'mp3') assert.equal(audio?.bit_rate, '320000');
      assert.equal(result.streams.filter(stream => stream.disposition.attached_pic === 1).length, 1);
    }
  });

  await t.test('a clip cannot silently fall back to stream copy', async () => {
    const directory = await mkdtemp(join(root, 'clip-original-'));
    const { execute, counts } = setup(directory, { encoding: 'original', clip: { start: 1, end: 2 } });
    await assert.rejects(execute(), { code: 'FORMAT' });
    assert.equal(counts(), 0);
  });

  await t.test('resuming a sidecar collision preserves published video and audio', async () => {
    const directory = await mkdtemp(join(root, 'resume-'));
    const conflict = join(directory, 'Fixture.en.srt');
    const { execute, record, counts } = setup(directory, { mode: 'both', encoding: 'original', subtitles: 'bilingual' });
    await writeFile(conflict, 'Existing unrelated file', { flag: 'wx' });
    await assert.rejects(execute(), { code: 'EXISTS' });
    assert.equal(await readFile(conflict, 'utf8'), 'Existing unrelated file');
    assert.deepEqual(record.outputs.map(path => extname(path)), ['.mkv', '.mka', '.srt']);
    const existing = { ...record.checksums };
    await rm(conflict);
    record.attempt++;
    await execute();
    assert.equal(counts(), 1);
    assert.deepEqual(record.outputs.map(path => extname(path)), ['.mkv', '.mka', '.srt', '.srt']);
    for (const name of Object.keys(existing)) assert.equal(record.checksums?.[name], existing[name]);
    assert.equal(await readFile(conflict, 'utf8'), sampleSubtitles);
  });

  await t.test('unsupported cover bytes stay out of FFmpeg inputs', async () => {
    const directory = await mkdtemp(join(root, 'spoof-'));
    const notAnImage = join(root, 'missing-cover.png');
    await writeFile(notAnImage, '#EXTM3U\nhttps://example.com/media\n');
    const { execute, record, usedInputs } = setup(directory, { embedMetadata: true }, notAnImage);
    await execute();
    assert.ok(!usedInputs.includes(notAnImage));
    const result = await probe(record.outputs[0]);
    assert.ok(!result.streams.some(stream => stream.disposition.attached_pic));
    assert.equal(result.format.tags.title, 'Fixture Title');
  });
});
