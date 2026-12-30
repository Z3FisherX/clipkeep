import { basename } from 'node:path';
import type { TaskRecord } from '../../shared/tasks';
import { AppError } from '../errors';
import { outputPath } from '../queue/files';
import { outputIdentity, verifyOutputIdentity } from './output-identity';
import { cleanTaskRecovery } from './recovery';

interface TrashOptions {
  keepRecovery: boolean;
  trashName: string;
  move(path: string): Promise<void>;
  save(): Promise<void>;
}

const names = (paths: string[]) => paths.map(path => `「${basename(path)}」`).join('、');

export async function trashTaskOutputs(task: TaskRecord, { keepRecovery, trashName, move, save }: TrashOptions) {
  if (!task.outputs.length) throw new AppError('FILE', '没有可移动的成品。');
  const outputs: Awaited<ReturnType<typeof verifyOutputIdentity>>[] = [];
  // Verify all recorded outputs before moving any of them.
  for (const [index, output] of task.outputs.entries()) {
    try { outputs.push(await verifyOutputIdentity(task, index)); }
    catch (error) {
      if (!(error instanceof AppError)) throw error;
      throw new AppError(error.code, `校验${names([output])}时遇到问题。${error.message} 本次未移动任何成品。`);
    }
  }

  const moved: string[] = [];
  for (const [index, { path, identity }] of outputs.entries()) {
    try {
      if (path !== await outputPath(task, index) || identity !== await outputIdentity(path)) break;
      await move(path);
    }
    catch { break; }
    moved.push(path);
  }
  if (!moved.length) throw new AppError('OUTPUT_DELETE', `无法将${names(task.outputs.slice(0, 1))}移入${trashName}，本次未移动任何成品。`);

  const movedMessage = `已将${names(moved)}移入${trashName}。`;
  let issue: AppError | undefined;
  task.updatedAt = Date.now();
  if (moved.length < outputs.length) {
    const remaining = task.outputs.slice(moved.length);
    issue = new AppError('OUTPUT_DELETE_PARTIAL', `${movedMessage} 拾片未移走${names(remaining)}。`);
    task.outputs = remaining;
    if (task.checksums) {
      const remainingNames = new Set(remaining.map(path => basename(path)));
      task.checksums = Object.fromEntries(Object.entries(task.checksums).filter(([name]) => remainingNames.has(name)));
    }
    if (task.subtitles === 'bilingual')
      task.subtitleTracks = task.subtitleTracks?.filter(language => remaining.some(path => path.endsWith(`.${language}.srt`)));
    task.outputBytes = undefined;
    task.status = 'failed';
    task.phase = '部分成品已移走';
    task.error = { code: issue.code, message: issue.message };
  } else {
    task.trashed = true;
    task.phase = '成品已移走';
    if (task.error?.code === 'OUTPUT_DELETE_PARTIAL') task.error = undefined;
    if (!keepRecovery) {
      try { await cleanTaskRecovery(task); }
      catch { issue = new AppError('OUTPUT_DELETE_RECOVERY', `${movedMessage} 恢复文件清理未完成，可在存储与隐私中重试。`); }
    }
  }

  try { await save(); }
  catch {
    throw new AppError('OUTPUT_DELETE_RECORD', `${issue?.message ?? movedMessage} 任务记录暂未保存，请检查保存权限。`);
  }
  if (issue) throw issue;
}
