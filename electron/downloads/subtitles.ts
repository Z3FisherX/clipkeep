import { constants } from 'node:fs';
import { lstat, open, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Job, Tools } from '../../shared/contracts';
import type { ClipRange } from '../../shared/tasks';
import { AppError } from '../errors';
import type { Runner } from '../process';

const languageCode = /^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{2,8}){0,3}$/;
const limit = 2 * 1024 ** 2;
const supported = ['srt', 'vtt'] as const;
type SubtitleFormat = typeof supported[number];

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function canReadTrack(value: unknown) {
  return Array.isArray(value) && value.some((format: unknown) => {
    const { ext } = record(format);
    return ext === 'srt' || ext === 'vtt';
  });
}

/** Keep only displayable language codes. Manual tracks take precedence over automatic tracks for the same code. */
export function subtitleLanguages(value: unknown): string[] {
  const metadata = record(value);
  const manual = record(metadata.subtitles);
  const automatic = record(metadata.automatic_captions);
  const used = new Set<string>();
  return [...Object.entries(manual), ...Object.entries(automatic)]
    .filter(([code, track]) => {
      const key = code.toLowerCase();
      if (!languageCode.test(code) || used.has(key)) return false;
      used.add(key);
      return canReadTrack(track);
    })
    .map(([code]) => code)
    .slice(0, 500);
}

function languageFamily(language: string) {
  const primary = language.split('-')[0].toLowerCase();
  return ['cmn', 'yue'].includes(primary) ? 'zh' : primary;
}

function selectedLanguages(job: Pick<Job, 'mode' | 'subtitles' | 'info'>) {
  if (job.mode === 'audio' || !job.subtitles || job.subtitles === 'none') return [];
  const available = job.info.subtitleLanguages?.filter(code => languageCode.test(code)) ?? [];
  const preferred = ['zh', 'en'].flatMap(code => {
    const match = available.find(language => languageFamily(language) === code);
    return match ? [match] : [];
  });
  const selected = new Map<string, string>();
  for (const language of [...preferred, ...available]) {
    const family = languageFamily(language);
    if (!selected.has(family)) selected.set(family, language);
    if (selected.size === 2) break;
  }
  return [...selected.values()];
}

export function subtitleArgs(job: Pick<Job, 'mode' | 'subtitles' | 'info'>): string[] {
  const languages = selectedLanguages(job);
  // yt-dlp normally matches case-insensitively and treats "all" as a special alias.
  const patterns = languages.map(language => `(?-i:${language})`);
  return patterns.length ? ['--write-subs', '--write-auto-subs', '--sub-langs', patterns.join(','), '--sub-format', 'srt/vtt'] : [];
}

function invalidSubtitle() {
  return new AppError('SUBTITLE_FILE', '字幕文件无法安全读取，请重试或关闭字幕后重新下载。');
}

export async function checkDownloadWorkspace(work: string) {
  const invalidWorkspace = () => new AppError('FILE', '断点文件位置已变化，请重新准备来源');
  if (!(await lstat(work)).isDirectory()) throw invalidWorkspace();
  for (const entry of await readdir(work)) {
    if (!entry.toLowerCase().startsWith('download.')) continue;
    const stat = await lstat(join(work, entry));
    if (!stat.isFile() || stat.nlink !== 1) throw invalidWorkspace();
  }
}

async function readTrack(path: string, requireUnique = true): Promise<Buffer | undefined> {
  const before = await lstat(path).catch(error => {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return;
    throw invalidSubtitle();
  });
  if (!before) return;
  if (!before.isFile() || requireUnique && before.nlink !== 1 || before.size > limit || before.size < 1) throw invalidSubtitle();
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await file.stat();
    if (!stat.isFile() || requireUnique && stat.nlink !== 1 || stat.size !== before.size || stat.ino !== before.ino || stat.dev !== before.dev) throw invalidSubtitle();
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== stat.size) throw invalidSubtitle();
    return bytes.subarray(0, length);
  } finally { await file.close(); }
}

function timestamp(value: string, format: SubtitleFormat) {
  const match = (format === 'srt' ? /^(\d{2}):([0-5]\d):([0-5]\d),(\d{3})$/
    : /^(?:(\d{2}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/).exec(value);
  if (!match) throw invalidSubtitle();
  const [, hours = '0', minutes, seconds, millis] = match;
  return ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(millis);
}

function srtTimestamp(value: number): string {
  const pad = (time: number, digits = 2) => time.toString().padStart(digits, '0');
  const seconds = Math.floor(value / 1000);
  return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)},${pad(value % 1000, 3)}`;
}

/** Rebuild local SRT from a bounded UTF-8 SRT or WebVTT input without using a media downloader. */
export function normalizeSubtitle(bytes: Buffer, format: SubtitleFormat, clip?: ClipRange) {
  if (bytes.length === 0 || bytes.length > limit) throw invalidSubtitle();
  let input: string;
  try { input = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw invalidSubtitle(); }
  for (const char of input) {
    const code = char.codePointAt(0)!;
    if (code < 32 && code !== 9 && code !== 10 && code !== 13 || code === 127) throw invalidSubtitle();
  }
  const blocks = input.replace(/\r\n?/g, '\n').trimEnd().split(/\n(?:[\t ]*\n)+/);
  if (format === 'vtt' && !/^WEBVTT(?:[\t ][^\n]*)?(?:\n|$)/.test(blocks.shift() ?? '')) throw invalidSubtitle();
  if (blocks.length > 50_000) throw invalidSubtitle();
  const start = (clip?.start ?? 0) * 1000;
  const end = clip ? clip.end * 1000 : Infinity;
  const cues: string[] = [];
  for (const block of blocks) {
    if (!block.trim() || format === 'vtt' && /^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(block)) continue;
    const lines = block.split('\n');
    const index = format === 'srt' ? Number(/^\d+$/.test(lines[0].trim())) : Number(!lines[0].includes('-->'));
    const range = /^([^\s]+)[\t ]+-->[\t ]+([^\t ]+)(?:[\t ].*)?$/.exec(lines[index] ?? '');
    if (!range) throw invalidSubtitle();
    const from = timestamp(range[1], format);
    const to = timestamp(range[2], format);
    if (to < from) throw invalidSubtitle();
    const fromInClip = Math.max(from, start), toInClip = Math.min(to, end);
    if (fromInClip >= toInClip) continue;
    const body = lines.slice(index + 1).map(line => line.replace(/<\/?[a-z][^<>\n]*>|<\d{2}:\d{2}(?::\d{2})?\.\d{3}>|\{\\[^{}\n]*}/gi, '').trim())
      .filter(Boolean).join('\n');
    if (!body) continue;
    cues.push(`${cues.length + 1}\n${srtTimestamp(fromInClip - start)} --> ${srtTimestamp(toInClip - start)}\n${body}\n`);
  }
  const srt = cues.join('\n');
  if (Buffer.byteLength(srt) > limit) throw invalidSubtitle();
  return srt;
}

export async function prepareSubtitles(job: Job, work: string, _tools: Tools, _runner: Runner, signal: AbortSignal): Promise<{ path: string; language: string }[]> {
  const tracks: { path: string; language: string }[] = [];
  for (const code of selectedLanguages(job)) {
    for (const format of supported) {
      if (signal.aborted) throw new AppError('CANCELLED', '已取消，临时文件已保留。');
      const bytes = await readTrack(join(work, `download.${code}.${format}`));
      if (!bytes) continue;
      const srt = normalizeSubtitle(bytes, format, job.clip);
      if (!srt) break;
      const language = code.toLowerCase();
      const path = join(work, `subtitle-${language}.srt`);
      try { await writeFile(path, srt, { flag: 'wx', mode: 0o600 }); }
      catch (error) {
        if (typeof error !== 'object' || error === null || !('code' in error) || error.code !== 'EEXIST') throw error;
        const previous = await readTrack(path, false);
        if (previous?.toString('utf8') !== srt) throw invalidSubtitle();
      }
      tracks.push({ path, language });
      break;
    }
  }
  return tracks;
}

export async function verifySubtitleFile(path: string) {
  if (!path.endsWith('.srt')) throw invalidSubtitle();
  const bytes = await readTrack(path, false);
  if (!bytes || !normalizeSubtitle(bytes, 'srt')) throw invalidSubtitle();
}
