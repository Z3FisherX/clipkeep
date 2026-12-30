import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Job, Tools } from '../shared/contracts';
import { AppError } from './validation';
import type { PlatformId } from '../shared/platforms';
import { subtitleArgs } from './downloads/subtitles';
import { formatBytes } from '../shared/files';
import { LOCAL_POSTPROCESSOR_ARGS } from './downloads/local-input';
export function sourceArgs(platform: PlatformId, index?: number): string[] {
  const selected = ['generic', 'weibo', 'twitter'].includes(platform) ? ['--playlist-items', String(index ?? 1)] : [];
  return ['generic', 'wechat'].includes(platform) ? [...selected, '--downloader', 'native', '--fixup', 'never',
    '--postprocessor-args', LOCAL_POSTPROCESSOR_ARGS] : selected;
}
export function baseArgs(tools: Tools, useBrowser: boolean): string[] {
  return ['--ignore-config', '--no-update', '--no-cache-dir', '--no-plugin-dirs', '--no-playlist',
    '--js-runtimes', `node:${tools.node}`, '--ffmpeg-location', dirname(tools.ffmpeg),
    '--socket-timeout', '30', '--retries', '3', '--fragment-retries', '3',
    '--abort-on-unavailable-fragments',
    ...(useBrowser ? ['--cookies-from-browser', process.platform === 'win32' ? 'chrome:Default' : `chrome:${join(homedir(), 'Library/Application Support/Google/Chrome/Default')}`]
      : ['--no-cookies', '--no-cookies-from-browser'])];
}
export function playlistArgs(tools: Tools, useBrowser: boolean, limit: number, url: string): string[] {
  return [...baseArgs(tools, useBrowser), '--yes-playlist', '--playlist-items', `1:${limit}`,
    '--flat-playlist', '--dump-single-json', '--skip-download', '--no-warnings', '--', url];
}
export function formatSelector(job: Job): string {
  const quality = job.info.qualities.find(q => q.id === job.qualityId);
  const format = job.mode === 'audio' ? job.info.audioId
    : quality?.hasAudio || (quality && !job.info.audioId) ? quality.id : quality && job.info.audioId ? `${quality.id}+${job.info.audioId}` : undefined;
  if (!format) throw new AppError('FORMAT', '所选输出格式不可用，请重新读取链接并选择可用格式。');
  return format;
}
export function downloadArgs(job: Job, tools: Tools, useBrowser: boolean, target: string, requestUrl = job.info.url): string[] {
  return [...baseArgs(tools, useBrowser), ...sourceArgs(job.info.captured ? 'generic' : job.info.platform, job.info.videoIndex), '--no-overwrites', '--continue', '--newline', '--no-warnings',
    '--no-simulate', '--progress', '--print', 'after_move:CLIP_FILE:%(filepath)j',
    '--progress-delta', '1', '--progress-template', 'download:CLIP_PROGRESS:%(info.format_id)s|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s',
    ...subtitleArgs(job),
    '-f', formatSelector(job), '--merge-output-format', 'mkv', '-o', `${target.replace(/%/g, '%%')}.%(ext)s`, '--', requestUrl];
}
export function parseProgress(line: string): { formatId: string; percent: number; detail: string; speedText?: string; etaText?: string; transferredText?: string } | undefined {
  const suffix = line.match(/\|(\d+|NA)\|(\d+|NA)\|(\d+|NA)$/);
  const match = (suffix ? line.slice(0, suffix.index) : line).match(/^CLIP_PROGRESS:([\w.-]+)\|\s*(\d+(?:\.\d+)?)%\s*\|\s*([\d.]+\s*[KMGT]?i?B\/s|Unknown(?: B\/s)?|N\/?A)\s*\|\s*([\d:]+|Unknown|N\/?A)\s*$/);
  if (!match || line.length > 256) return;
  const total = suffix && (Number(suffix[2]) || Number(suffix[3]));
  const stats = suffix ? { speedText: match[3], etaText: match[4],
    transferredText: suffix[1] === 'NA' ? undefined : formatBytes(Number(suffix[1])) + (total ? ' / ' + formatBytes(total) : '') } : {};
  return { ...stats, formatId: match[1], percent: Math.min(100, Math.max(0, Number(match[2]))),
    detail: `${/Unknown|N\/?A/.test(match[3]) ? '计算速度中' : match[3]} · 当前流剩余 ${/\d/.test(match[4]) ? match[4] : '计算中'}` };
}
