import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import type { Job, Tools } from '../../shared/contracts';
import { audioExtension, outputExtension } from '../../shared/files';
import { expectedDuration } from '../../shared/media';
import { AppError } from '../errors';
import { verifyMedia } from '../media';
import type { Runner } from '../process';
import { LOCAL_INPUT_ARGS, LOCAL_SUBTITLE_INPUT_ARGS } from './local-input';
import { conversionProgress } from './progress';
import type { Update } from './source';

interface MediaExtras {
  cover?: string;
  subtitles?: ReadonlyArray<{ path: string; language: string }>;
}
type AudioExtension = ReturnType<typeof audioExtension>;
const FFMPEG_ARGS = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n'];
const tracksSchema = z.object({ streams: z.array(z.object({
  codec_type: z.string().optional(), codec_name: z.string().optional(),
  disposition: z.object({ attached_pic: z.number().optional() }).optional(),
})) });

async function readTracks(raw: string, tools: Tools, runner: Runner, signal: AbortSignal) {
  try {
    const text = await runner(tools.ffprobe, ['-v', 'error', ...LOCAL_INPUT_ARGS, '-show_entries',
      'stream=codec_type,codec_name:stream_disposition=attached_pic', '-of', 'json', raw],
    { signal, timeout: 30_000, maxOutput: 100_000, failOnStderr: true });
    const parsed = tracksSchema.safeParse(JSON.parse(text));
    if (parsed.success) return parsed.data.streams;
  } catch (error) {
    if (error instanceof AppError && error.code !== 'TOOL_FAILED') throw error;
  }
  throw new AppError('INVALID_MEDIA', '媒体轨道读取失败，源文件已保留供检查，原任务可重试下载。');
}

const coverInputs = {
  '.jpg': { format: 'jpeg_pipe', matches: (prefix: Buffer) => prefix.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) },
  '.png': { format: 'png_pipe', matches: (prefix: Buffer) => prefix.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
  '.webp': { format: 'webp_pipe', matches: (prefix: Buffer) => prefix.toString('ascii', 0, 4) === 'RIFF' && prefix.toString('ascii', 8, 12) === 'WEBP' },
};
async function coverInput(path: string) {
  const suffix = extname(path);
  const format = suffix === '.jpg' || suffix === '.png' || suffix === '.webp' ? coverInputs[suffix] : undefined;
  if (!format || !isAbsolute(path)) return;
  const entry = await lstat(path);
  if (!entry.isFile() || entry.size < 12 || entry.size > 2 * 1024 ** 2) return;
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const check = await file.stat();
    if (!check.isFile() || check.size !== entry.size || check.ino !== entry.ino || check.dev !== entry.dev) return;
    const prefix = Buffer.alloc(12);
    if ((await file.read(prefix, 0, prefix.length, 0)).bytesRead === prefix.length && format.matches(prefix)) return format.format;
  } finally { await file.close(); }
}

// Standardize validated input images to a local JPEG for the different output containers.
export async function prepareCover(path: string | undefined, work: string, tools: Tools, runner: Runner, signal: AbortSignal) {
  if (!path) return;
  const target = join(work, `cover-${randomUUID()}.jpg`);
  let ready = false;
  try {
    const format = await coverInput(path);
    if (!format) return;
    await runner(tools.ffmpeg, [...FFMPEG_ARGS, '-protocol_whitelist', 'file,pipe', '-format_whitelist', format, '-f', format,
      '-max_pixels', '16777216', '-i', path, '-map', '0:v:0', '-frames:v', '1', '-vf', "scale='min(iw,1600)':-2",
      '-c:v', 'mjpeg', '-f', 'image2', '-update', '1', target], { signal, timeout: 30_000 });
    ready = !!await coverInput(target);
    if (ready) return target;
  } catch (error) {
    if (signal.aborted || error instanceof AppError && ['TOOL_MISSING', 'ENOSPC'].includes(error.code)) throw error;
  } finally {
    if (!ready) await unlink(target).catch(() => {});
  }
}

function coverArgs(cover: string | undefined, ext: string, video: boolean) {
  if (!cover) return { inputs: [], mapping: [] };
  if (ext === 'mkv' || ext === 'mka') return { inputs: [], mapping: ['-attach', cover, '-metadata:s:t:0', 'mimetype=image/jpeg',
    '-metadata:s:t:0', 'filename=cover.jpg'] };
  const track = video ? 'v:1' : 'v:0';
  return {
    inputs: ['-protocol_whitelist', 'file,pipe', '-format_whitelist', 'jpeg_pipe', '-f', 'jpeg_pipe', '-i', cover],
    mapping: ['-map', '1:v:0', `-c:${track}`, 'copy', `-disposition:${track}`, 'attached_pic',
      `-metadata:s:${track}`, 'title=Cover', `-metadata:s:${track}`, 'comment=Cover (front)'],
  };
}

function outputAudioCodec(ext: AudioExtension, codec: string | undefined, trim: boolean) {
  if (ext === 'mp3') return ['libmp3lame', '-b:a', '320k'];
  if (ext === 'flac') return codec === 'flac' && !trim ? ['copy'] : ['flac'];
  if (ext === 'm4a') return codec === 'aac' && !trim ? ['copy'] : ['aac', '-b:a', '192k'];
  return ['copy'];
}

function subtitleArgs(subtitles: MediaExtras['subtitles'], coverInputCount: number, ext: string) {
  if (!subtitles?.length) return { inputs: [], mapping: ['-sn'] };
  const inputs = subtitles.flatMap(({ path }) => [...LOCAL_SUBTITLE_INPUT_ARGS, '-i', path]);
  const mapping = subtitles.flatMap(({ language }, index) => {
    const base = language.toLowerCase().split(/[-_]/)[0];
    const tag = base === 'zh' ? 'zho' : base === 'en' ? 'eng' : /^[a-z]{3}$/.test(base) ? base : 'und';
    return ['-map', `${1 + coverInputCount + index}:s:0`, `-metadata:s:s:${index}`, `language=${tag}`,
      `-metadata:s:s:${index}`, `title=${language}`];
  });
  return { inputs, mapping: [...mapping, '-c:s', ext === 'mp4' ? 'mov_text' : 'srt'] };
}

function metadataArgs(job: Job) {
  if (!job.embedMetadata) return [];
  return ['-map_metadata', '-1', '-metadata', `title=${job.info.title.replaceAll('\0', '')}`,
    '-metadata', `artist=${job.info.uploader.replaceAll('\0', '')}`];
}

function containerArgs(ext: string) {
  return ext === 'mp4' || ext === 'm4a' ? ['-movflags', '+faststart'] : [];
}

function trimArgs(job: Job, raw = true) {
  return raw && job.clip
    ? { input: ['-ss', String(job.clip.start)], output: ['-t', String(job.clip.end - job.clip.start)] }
    : { input: [], output: [] };
}

export function checkClip(job: Job) {
  const clip = job.clip;
  if (!clip) return;
  const { start, end } = clip;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > 359999 || start >= end
    || (job.info.duration !== undefined && end > job.info.duration))
    throw new AppError('FORMAT', '结束时间应晚于开始时间，且不能超过视频时长');
  if (job.encoding === 'original' && (job.mode !== 'audio' || audioExtension(job) === 'mka'))
    throw new AppError('FORMAT', job.mode === 'audio' ? '精确裁剪需要选择 M4A、MP3 或 FLAC' : '精确裁剪需要切换到兼容播放');
}

export async function normalizeMedia(raw: string, target: string, job: Job, tools: Tools,
  runner: Runner, signal: AbortSignal, update: Update, extras: MediaExtras = {}): Promise<void> {
  checkClip(job);
  const tracks = await readTracks(raw, tools, runner, signal);
  const audio = tracks.find(track => track.codec_type === 'audio');
  const video = tracks.find(track => track.codec_type === 'video' && !track.disposition?.attached_pic);
  const needsVideo = job.mode !== 'audio';
  const allowSilent = job.mode === 'video' && job.info.hasAudio !== true;
  if ((!audio && !allowSilent) || (needsVideo && !video)) throw new AppError('INVALID_MEDIA', '视频或音轨读取失败，请重新读取视频信息。');
  update({ info: { ...job.info, hasAudio: !!audio } });
  const ext = outputExtension(job);
  const convertVideo = needsVideo && job.encoding !== 'original' && (video?.codec_name !== 'h264' || !!job.clip);
  const audioExt = needsVideo ? job.encoding === 'original' ? 'mka' : 'm4a' : audioExtension(job);
  const audioCodec = audio && outputAudioCodec(audioExt, audio.codec_name, !!job.clip);
  const converting = convertVideo || audioCodec && audioCodec[0] !== 'copy';
  update({ stageIndex: 1, phase: converting ? '转换保存格式' : needsVideo ? '整理音视频' : '提取独立音频', percent: 86,
    detail: job.clip ? '裁剪所选时间片段' : converting ? '转换所选格式，处理时间取决于媒体长度与清晰度' : '复制已有音视频轨，整理保存格式' });
  const temporary = join(dirname(target), `normalized-${job.attempt}.${ext}`);
  const cover = coverArgs(extras.cover, ext, needsVideo);
  const subtitles = subtitleArgs(needsVideo ? extras.subtitles : undefined, cover.inputs.length ? 1 : 0, ext);
  const trim = trimArgs(job);
  const videoMap = tracks.some(track => track.disposition?.attached_pic) ? '0:V:0' : '0:v:0';
  const videoArgs = needsVideo ? ['-map', videoMap, '-c:v', convertVideo ? 'libx264' : 'copy',
    ...(convertVideo ? ['-preset', 'fast', '-crf', '20', '-pix_fmt:v:0', 'yuv420p', '-filter:v:0', 'pad=ceil(iw/2)*2:ceil(ih/2)*2'] : [])]
    : cover.inputs.length ? [] : ['-vn'];
  const audioArgs = audioCodec ? ['-map', '0:a:0', '-c:a', ...audioCodec] : ['-an'];
  await runner(tools.ffmpeg, [...FFMPEG_ARGS, ...LOCAL_INPUT_ARGS, ...trim.input, '-i', raw,
    ...cover.inputs, ...subtitles.inputs, ...trim.output, ...videoArgs, ...audioArgs, ...cover.mapping, ...subtitles.mapping,
    ...metadataArgs(job), '-dn', ...containerArgs(ext), '-progress', 'pipe:1', '-stats_period', '1', temporary],
  { signal, onLine: conversionProgress(job, update) });
  update({ stageIndex: 2, phase: '验证媒体', percent: 90, detail: '扫描完整文件的音视频轨与时长' });
  const actual = await verifyMedia(temporary, expectedDuration(job), needsVideo, tools.ffprobe, runner, signal, allowSilent,
    job.encoding, stagePercent => update({ stagePercent }),
    { clipped: !!job.clip, subtitles: extras.subtitles?.length, cover: !!extras.cover });
  update({ actual });
  await rename(temporary, target);
}

export async function extractAudio(source: string, target: string, job: Job, tools: Tools,
  runner: Runner, signal: AbortSignal, update: Update, cover?: string, raw?: string) {
  const ext = audioExtension(job);
  const audio = job.audioFormat ? (await readTracks(raw ?? source, tools, runner, signal)).find(track => track.codec_type === 'audio') : undefined;
  const codec = job.audioFormat ? outputAudioCodec(ext, audio?.codec_name, !!raw && !!job.clip) : ['copy'];
  const trim = trimArgs(job, !!raw);
  const picture = coverArgs(cover, ext, false);
  update({ stageIndex: 1, phase: '提取独立音频', percent: 94, detail: '复用已下载音轨' });
  await runner(tools.ffmpeg, [...FFMPEG_ARGS, ...LOCAL_INPUT_ARGS, ...trim.input, '-i', raw ?? source, ...picture.inputs,
    ...trim.output, '-map', '0:a:0', ...(picture.inputs.length ? [] : ['-vn']), '-c:a', ...codec, ...picture.mapping,
    ...metadataArgs(job), '-sn', '-dn', ...containerArgs(ext), target], { signal });
  update({ stageIndex: 2, phase: '验证音频', percent: 97, detail: '扫描完整文件的音轨与时长' });
  await verifyMedia(target, expectedDuration(job), false, tools.ffprobe, runner, signal, false, job.encoding,
    stagePercent => update({ stagePercent }), { clipped: !!job.clip, cover: !!cover });
}
