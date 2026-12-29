import type { DesktopApi, Fault, VideoInfo } from '../../../shared/contracts';
import { extractLinks } from '../../../shared/batch';
import { platformFromInput } from '../../../shared/platforms';
import { preferredQuality, type Preferences } from '../../../shared/tasks';
import { batchReady, type BatchItem } from '../tasks/batchModel';

export interface QuickItem extends BatchItem {
  settings: Preferences;
  batchId: string;
  number: number;
  problem?: 'choose' | 'original' | 'format' | 'duplicate' | 'failed' | 'stopped';
}

export function quickItems(text: string, settings: Preferences): QuickItem[] {
  const batchId = crypto.randomUUID();
  return extractLinks(text).map((url, index) => ({
    id: crypto.randomUUID(), batchId, number: index + 1, url, settings, mode: settings.mode, state: 'waiting',
  }));
}

export function originalItems(items: QuickItem[], batchId?: string) {
  return items.filter(item => item.batchId === batchId && item.problem === 'original');
}

export function selectQuickOutput(item: QuickItem, info: VideoInfo): QuickItem {
  const quality = preferredQuality(info, item.settings.quality);
  const draft: QuickItem = { ...item, info, state: 'ready', qualityId: quality?.id, original: false,
    taskId: undefined, problem: undefined, error: undefined };
  if ((info.videoCount && !item.selected) || (item.selected && info.videoIndex !== item.selected))
    return { ...draft, selected: undefined, problem: 'choose', error: '请选择帖子中的视频' };
  if (batchReady(draft)) return draft;
  if (item.mode !== 'video' && !info.audioId)
    return { ...draft, problem: 'format', error: '当前视频没有可用音轨，请单独选择保存格式' };
  const only = info.qualities.length === 1 ? info.qualities[0] : undefined;
  if (only && !only.height)
    return { ...draft, qualityId: only.id, problem: 'original', error: '只有原始画质，无法预先确定尺寸' };
  return { ...draft, problem: 'format', error: '没有符合默认画质的档位，请单独选择' };
}

function failed(item: QuickItem, error: Fault): QuickItem {
  return { ...item, state: 'failed', error: error.message, taskId: error.taskId,
    problem: error.code === 'DUPLICATE' ? 'duplicate' : 'failed' };
}

export function stopped(item: QuickItem): QuickItem {
  return { ...item, state: 'skipped', problem: 'stopped', error: '已停止，可重新读取' };
}

type QuickApi = Pick<DesktopApi, 'inspect' | 'enqueue'>;
export async function processQuickItem(api: QuickApi, item: QuickItem, cancelled: () => boolean, confirmDuplicate = false): Promise<QuickItem> {
  if (cancelled()) return stopped(item);
  const allowDuplicate = confirmDuplicate && item.problem === 'duplicate';
  let draft = item;
  if (!allowDuplicate && !(item.problem === 'original' && item.original)) {
    const useSession = platformFromInput(item.url) === 'wechat' || !!item.useSession;
    const result = await api.inspect({ url: item.url, videoIndex: item.selected, useBrowser: false, useSession });
    if (cancelled()) return stopped(item);
    if (!result.ok) return failed(item, result.error);
    draft = selectQuickOutput({ ...item, useSession }, result.value);
    if (draft.problem) return draft;
  }
  if (cancelled()) return stopped(item);
  const inspectionId = draft.info?.inspectionId;
  if (!inspectionId || !batchReady(draft)) return failed(draft, { code: 'NO_INFO', message: '请重新读取来源' });
  const result = await api.enqueue({
    inspectionId, requestId: draft.id, mode: draft.mode, qualityId: draft.qualityId,
    useBrowser: false, useSession: draft.useSession, allowDuplicate, originalConfirmed: !!draft.original,
    autoStart: true, encoding: draft.settings.encoding ?? 'compatible', expectedDirectory: draft.settings.directory,
  });
  return result.ok ? { ...draft, state: 'added', taskId: result.value.id, error: undefined, problem: undefined }
    : failed(draft, result.error);
}
