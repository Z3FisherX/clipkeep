import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import type { AccessInput, VideoInfo } from '../../shared/contracts';
import type { EnqueueInput, TaskRecord } from '../../shared/tasks';
import { isFinished } from '../../shared/tasks';
import { AppError } from '../errors';
import { safeStem } from '../validation';
import { checkSelection } from './validation';
import { parseSource } from '../sources/urls';
import type { QueueModel } from './model';
export async function inspect(model: QueueModel, url: string, access: AccessInput, videoIndex?: number): Promise<VideoInfo> {
  if (access.useSession && model.revoking) throw new AppError('BUSY', '正在撤销授权，请稍后重新读取');
  if (model.playlist || model.reading || model.stopping) throw new AppError('BUSY', '正在读取视频，请等待当前读取结束');
  const platform = parseSource(url).platform;
  const worker = model.worker(); model.reading = worker; model.readingPlatform = platform; model.readingSession = !!access.useSession; model.emit();
  try {
    const info = await worker.inspect(url, access.useBrowser, videoIndex, access);
    const id = randomUUID(), reference = worker.reference();
    if (model.drafts.size >= 100) model.drafts.delete(model.drafts.keys().next().value!);
    model.drafts.set(id, { worker, info, ...reference, access, createdAt: Date.now() }); model.lastInspection = id;
    return { ...info, inspectionId: id };
  } finally { model.reading = undefined; model.readingPlatform = undefined; model.readingSession = false; model.emit(); }
}
export async function enqueue(model: QueueModel, input: EnqueueInput): Promise<TaskRecord> {
  const previous = model.state.tasks.find(t => t.requestId === input.requestId);
  if (previous) return previous;
  if (model.stopping || (input.useSession && model.revoking)) throw new AppError('BUSY', '当前正在退出或撤销会话');
  if (input.expectedDirectory !== undefined && input.expectedDirectory !== model.state.preferences.directory)
    throw new AppError('DIRECTORY', '保存位置已更改，请确认当前保存位置后重新添加');
  const draft = model.drafts.get(input.inspectionId);
  if (!draft) throw new AppError('SOURCE_EXPIRED', '请重新读取视频后加入队列');
  if (draft.access.useBrowser !== input.useBrowser || !!draft.access.useSession !== !!input.useSession)
    throw new AppError('AUTH_SCOPE', '访问方式已更新，请重新读取视频');
  checkSelection(draft.info, input);
  const old = input.taskId ? model.task(input.taskId) : undefined;
  if (old && (model.active.has(old.id) || ['running', 'cancelling'].includes(old.status) || old.identity !== draft.identity))
    throw new AppError('IDENTITY', '请为这个任务读取原视频及对应条目');
  const duplicate = model.state.tasks.find(t => t.identity === draft.identity && t.id !== old?.id);
  if (duplicate && !input.allowDuplicate) throw new AppError('DUPLICATE', `${isFinished(duplicate) ? '历史中已有' : '队列中已有'}「${duplicate.info.title}」，可定位记录或选择仍然添加`, duplicate.id);
  const defaults = model.state.preferences;
  const encoding = input.encoding ?? old?.encoding ?? defaults.encoding ?? 'compatible';
  const clip = input.clip === undefined ? old?.clip : input.clip ?? undefined;
  const media = { audioFormat: input.audioFormat ?? (old ? old.audioFormat : defaults.audioFormat),
    subtitles: input.mode === 'audio' ? 'none' as const : input.subtitles ?? old?.subtitles ?? defaults.subtitles ?? 'none',
    embedMetadata: input.embedMetadata ?? old?.embedMetadata ?? defaults.embedMetadata ?? false };
  if (clip && draft.info.duration !== undefined && clip.end > draft.info.duration)
    throw new AppError('INPUT', '结束时间不能超过视频时长');
  if (clip && encoding === 'original' && (input.mode !== 'audio' || !media.audioFormat))
    throw new AppError('INPUT', '精确裁剪需要重新编码，请选择兼容播放');
  const time = Date.now();
  const record: TaskRecord = { id: old?.id ?? randomUUID(), requestId: input.requestId, identity: draft.identity,
    recovery: input.useSession ? 'session' : input.useBrowser ? 'browser' : draft.needsLink ? 'link' : 'public',
    info: draft.info, mode: input.mode, qualityId: input.qualityId, accessMode: input.useSession ? 'session' : input.useBrowser ? 'browser' : 'public',
    encoding, ...media, clip,
    outputStem: old?.outputStem ?? `${model.state.preferences.naming === 'date' ? new Date(time).toISOString().slice(0, 10) + ' ' : ''}${safeStem(draft.info.title)} [${safeStem(draft.info.id)}]`,
    settings: { ...defaults, mode: input.mode, encoding, ...media }, directory: old?.directory ?? '', status: 'queued',
    held: input.held, phase: input.held ? '等待手动开始' : '等待下载', percent: 0, detail: '', outputs: [...old?.outputs ?? []],
    checksums: old?.checksums ? { ...old.checksums } : undefined, trashed: old?.trashed, attempt: old?.attempt ?? 0,
    createdAt: old?.createdAt ?? time, updatedAt: time, revision: (old?.revision ?? 0) + 1 };
  if (old) {
    record.info = { ...draft.info, title: old.info.title };
    const relocate = !old.outputs.length && input.expectedDirectory && input.expectedDirectory !== old.settings.directory
      && ['DIRECTORY', 'PERMISSION', 'ENOSPC'].includes(old.error?.code ?? '');
    if (relocate) record.directory = '';
    else record.settings.directory = old.settings.directory;
    // A newly selected source uses a separate working generation; published files stay visible.
    record.revision = old.revision + 1;
    record.workName = `.work-${record.revision}`;
  }
  const before = model.state.tasks;
  await model.commitTasks(old ? before.map(t => t.id === old.id ? record : t) : [...before, record], input.autoStart || input.startNow);
  if (input.startNow && !record.held) model.requestStart(record.id);
  model.visible.add(record.id); model.runtime.set(record.id, { ...draft, worker: draft.worker.forkPrepared() }); model.emit(); return record;
}
export function sourceFingerprint(info: VideoInfo) {
  return createHash('sha256').update(JSON.stringify([info.id, info.videoIndex, info.audioId, info.qualities.map(q => [q.id, q.width, q.height, q.hasAudio])])).digest('hex');
}
