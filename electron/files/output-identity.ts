import { basename } from 'node:path';
import { lstat } from 'node:fs/promises';
import type { TaskRecord } from '../../shared/tasks';
import { outputPath } from '../queue/files';
import { hashFile } from './checksum';
import { AppError } from '../errors';
export async function outputIdentity(path: string) {
  const entry = await lstat(path);
  if (!entry.isFile()) throw new AppError('FILE', '文件位置已变化，请打开任务文件夹检查。');
  return [entry.dev, entry.ino, entry.size, entry.mtimeMs, entry.ctimeMs].join(':');
}

export async function verifyOutputIdentity(task: TaskRecord, index: number) {
  const path = await outputPath(task, index), checksum = task.checksums?.[basename(path)];
  const identity = await outputIdentity(path);
  if (checksum && checksum !== await hashFile(path)) throw new AppError('FILE_IDENTITY', '成果内容已更新，请在文件夹中管理此文件');
  if (identity !== await outputIdentity(path)) throw new AppError('FILE_IDENTITY', '成果在校验期间发生变化，请重新检查');
  return { path, identity };
}

export async function protectedOutputPath(task: TaskRecord, index: number) {
  return (await verifyOutputIdentity(task, index)).path;
}
