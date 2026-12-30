import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, resolve } from 'node:path';
import type { Tools } from '../shared/contracts';

export function testTool(name: 'ffmpeg' | 'ffprobe' | 'yt-dlp' | 'node') {
  const windows = process.platform === 'win32';
  const bundled = resolve(import.meta.dirname, '../vendor', name + (windows ? '.exe' : ''));
  if (existsSync(bundled) || windows || name === 'yt-dlp') return bundled;
  if (name === 'node') return process.execPath;
  return (process.env.PATH ?? '').split(delimiter).filter(path => isAbsolute(path))
    .map(path => resolve(path, name)).find(path => existsSync(path)) ?? name;
}

export function testTools(): Tools {
  return { ytdlp: testTool('yt-dlp'), ffmpeg: testTool('ffmpeg'), ffprobe: testTool('ffprobe'), node: testTool('node') };
}
