import type { AccessInput, Job, OutputMode, VideoInfo } from './contracts';
export type QualityPolicy = 'best' | '1080' | '720';
export type EncodingPolicy = 'compatible' | 'original';
export interface MediaOptions {
  subtitles?: 'none' | 'bilingual' | 'embed';
  audioFormat?: 'm4a' | 'mp3' | 'flac';
  embedMetadata?: boolean;
}
export interface ClipRange { start: number; end: number }
export interface Preferences extends MediaOptions {
  theme?: 'system' | 'light' | 'dark'; background?: boolean; initialized?: boolean;
  concurrency?: 1 | 2 | 3; proxyMode?: 'system' | 'custom' | 'direct'; proxyUrl?: string;
  mode: OutputMode; quality: QualityPolicy; directory: string;
  encoding?: EncodingPolicy; retentionDays?: number; organization?: 'task' | 'platform' | 'author' | 'date';
  naming?: 'title' | 'date'; density?: 'standard' | 'comfortable'; notifications?: boolean;
}
export interface TaskRecord extends Job {
  held?: boolean; requestId: string; identity: string; recovery: 'public' | 'link' | 'browser' | 'session';
  settings: Preferences; createdAt: number; updatedAt: number; endedAt?: number;
  revision: number; actual?: { width?: number; height?: number; audio: boolean };
}
export interface QueueState {
  tasks: TaskRecord[]; paused: boolean; autoStartBlocked?: boolean; activeId?: string; activeIds?: string[]; message?: string; historyVersion?: number;
}
export interface EnqueueInput extends AccessInput, MediaOptions {
  clip?: ClipRange | null; startNow?: boolean;
  inspectionId: string; requestId: string; mode: OutputMode; qualityId?: string;
  originalConfirmed?: boolean; allowDuplicate?: boolean; taskId?: string;
  encoding?: EncodingPolicy; autoStart?: boolean; held?: boolean; expectedDirectory?: string;
}
export interface TaskAction {
  action: 'run' | 'pause' | 'cancel' | 'retry' | 'retryNow' | 'retryNetwork' | 'remove' | 'clearHistory' | 'move' | 'edit';
  id?: string; ids?: string[]; position?: number; mode?: OutputMode; quality?: QualityPolicy; directory?: string;
}
export interface HistoryQuery {
  archived?: boolean; platform?: string; category?: 'completed' | 'attention' | 'active';
  text?: string; status?: 'done' | 'failed' | 'cancelled'; page?: number; id?: string }
export interface HistoryPage { items: TaskRecord[]; total: number; page: number; completed?: number; attention?: number }
export const isFinished = (task: Job) => ['done', 'failed', 'cancelled'].includes(task.status);
export const isReorderable = (task: Job) => !isFinished(task) && !['running', 'cancelling'].includes(task.status);
export function canRetryNetwork(task: TaskRecord) {
  return task.status === 'failed' && task.error?.code === 'NETWORK' && !task.trashed && !task.info.captured
    && (!task.accessMode || task.accessMode === 'public') && (task.recovery === 'public' || task.recovery === 'link');
}
export function preferredQuality(info: VideoInfo, policy: QualityPolicy) {
  return [...info.qualities].filter(q => q.height > 0)
    .sort((a, b) => Math.min(b.width ?? b.height, b.height) - Math.min(a.width ?? a.height, a.height))
    .find(q => policy === 'best' || Math.min(q.width ?? q.height, q.height) <= Number(policy));
}
