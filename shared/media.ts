import type { ClipRange } from './tasks';
import type { Job } from './contracts';

export function parseTime(value: string) {
  if (!/^(?:\d{2}:)?[0-5]\d:[0-5]\d$/.test(value)) throw new Error('时间请用 01:20 或 00:01:20 格式');
  return value.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

export function parseClip(start: string, end: string, duration?: number): ClipRange | undefined {
  if (!start && !end) return;
  const range = { start: parseTime(start), end: parseTime(end) };
  if (range.start >= range.end || (duration !== undefined && range.end > duration))
    throw new Error('结束时间应晚于开始时间，且不能超过视频时长');
  return range;
}

export function expectedDuration(job: Pick<Job, 'clip' | 'info'>) {
  return job.clip ? job.clip.end - job.clip.start : job.info.duration;
}

export function readClip(value: string, duration?: number) {
  if (!value.trim()) return;
  const [start, end, extra] = value.trim().split(/\s*[-–—]\s*/);
  if (!start || !end || extra !== undefined) throw new Error('请填写起止时间，例如 01:20 - 04:50');
  return parseClip(start, end, duration);
}
