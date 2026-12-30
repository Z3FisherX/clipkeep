import type { DesktopApi, Fault, PlaylistEntry, Quality, VideoInfo } from '../../../shared/contracts';
import { extractLinks } from '../../../shared/batch';
import { platformFromInput } from '../../../shared/platforms';
import { preferredQuality, type ClipRange, type Preferences } from '../../../shared/tasks';
import { batchReady, type BatchItem } from '../tasks/batchModel';

export interface QuickItem extends BatchItem {
  entries?: PlaylistEntry[];
  requestedQuality?: Quality;
  clip?: ClipRange;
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
  const requested = item.requestedQuality;
  const sameQuality = (option: Quality) => requested && option.height === requested.height
    && (!requested.width || option.width === requested.width)
    && (!requested.fps || option.fps === requested.fps)
    && (!requested.codec || option.codec === requested.codec);
  const quality = requested && item.mode !== 'audio'
    ? info.qualities.find(option => option.id === requested.id && sameQuality(option)) ?? info.qualities.find(sameQuality)
    : preferredQuality(info, item.settings.quality);
  const draft: QuickItem = { ...item, info, state: 'ready', qualityId: quality?.id, original: false,
    taskId: undefined, problem: undefined, error: undefined };
  if ((info.videoCount && !item.selected) || (item.selected && info.videoIndex !== item.selected))
    return { ...draft, selected: undefined, problem: 'choose', error: '请选择帖子中的视频' };
  if (batchReady(draft)) return draft;
  if (item.mode !== 'video' && !info.audioId)
    return { ...draft, problem: 'format', error: '当前视频没有可用音轨，请单独选择保存格式' };
  if (requested && !quality && item.mode !== 'audio')
    return { ...draft, problem: 'format', error: `这个分P没有所选的 ${requested.label}，请单独选择清晰度` };
  if (quality && !quality.height)
    return { ...draft, problem: 'original', error: '原始画质的尺寸未知，请确认后下载' };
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

type QuickApi = Pick<DesktopApi, 'inspect' | 'enqueue'> & Partial<Pick<DesktopApi, 'inspectPlaylist'>>;
export function mayHavePlaylist(url: string) {
  const platform = platformFromInput(url);
  return platform === 'bilibili' && !/[?&]p=/.test(url) || platform === 'youtube' && /[?&]list=/.test(url);
}
export function playlistClipError(item: QuickItem, selected: number[]) {
  if (!item.clip) return;
  if (item.settings.encoding === 'original' && (item.mode !== 'audio' || !item.settings.audioFormat))
    return '当前编码无法精准裁剪。可保存全片，或返回预览切换到兼容播放。';
  const end = item.clip.end;
  const tooShort = item.entries?.filter(entry => selected.includes(entry.index) && entry.duration !== undefined && entry.duration < end);
  if (tooShort?.length)
    return `片段结束时间超过第 ${tooShort.map(entry => entry.index).join('、')} P 的时长。请调整勾选或选择保存全片。`;
}

export function selectedItems(item: QuickItem, selected: number[], applyClip?: boolean) {
  const entries = item.entries?.filter(entry => selected.includes(entry.index)) ?? [];
  if (!entries.length || (item.clip && applyClip === undefined) || (applyClip && playlistClipError(item, selected))) return [];
  return quickItems(entries.map(entry => entry.url).join('\n'), item.settings).map(entry => ({
    ...entry, requestedQuality: item.requestedQuality, useBrowser: item.useBrowser,
    clip: applyClip ? item.clip : undefined,
  }));
}
export async function processQuickItem(api: QuickApi, item: QuickItem, cancelled: () => boolean, confirmDuplicate = false): Promise<QuickItem> {
  if (cancelled()) return stopped(item);
  const allowDuplicate = confirmDuplicate && item.problem === 'duplicate';
  let draft = item;
  if (!allowDuplicate && !(item.problem === 'original' && item.original)) {
    if (api.inspectPlaylist && mayHavePlaylist(item.url)) {
      const list = await api.inspectPlaylist({ url: item.url, useBrowser: !!item.useBrowser });
      if (cancelled()) return stopped(item);
      if (!list.ok) return failed(item, list.error);
      if (list.value.length) return { ...item, state: 'ready', problem: 'choose', entries: list.value, error: '请选择要下载的视频' };
    }
    const useSession = platformFromInput(item.url) === 'wechat' || !!item.useSession;
    const result = await api.inspect({ url: item.url, videoIndex: item.selected, useBrowser: !!item.useBrowser, useSession });
    if (cancelled()) return stopped(item);
    if (!result.ok) return failed(item, result.error);
    draft = selectQuickOutput({ ...item, useSession }, result.value);
    if (item.clip && (result.value.duration === undefined || item.clip.end > result.value.duration))
      return { ...draft, problem: 'format', error: result.value.duration === undefined
        ? '无法确认这个分P的时长，请单独预览并调整时间片段'
        : '片段结束时间超过这个分P的时长，请单独调整时间片段' };
    if (draft.problem) return draft;
  }
  if (cancelled()) return stopped(item);
  const inspectionId = draft.info?.inspectionId;
  if (!inspectionId || !batchReady(draft)) return failed(draft, { code: 'NO_INFO', message: '请重新读取来源' });
  const result = await api.enqueue({
    inspectionId, requestId: draft.id, mode: draft.mode, qualityId: draft.qualityId,
    useBrowser: !!draft.useBrowser, useSession: draft.useSession, allowDuplicate, originalConfirmed: !!draft.original,
    ...(draft.settings.audioFormat && { audioFormat: draft.settings.audioFormat }),
    ...(draft.settings.subtitles && { subtitles: draft.settings.subtitles }),
    ...(draft.settings.embedMetadata !== undefined && { embedMetadata: draft.settings.embedMetadata }),
    ...(draft.clip && { clip: draft.clip }),
    autoStart: true, encoding: draft.settings.encoding ?? 'compatible', expectedDirectory: draft.settings.directory,
  });
  return result.ok ? { ...draft, state: 'added', taskId: result.value.id, error: undefined, problem: undefined }
    : failed(draft, result.error);
}
