import type { AccessPlatform, AccessSessionState } from './access';
import type { PlatformId } from './platforms';
import type { ClipRange, MediaOptions, EnqueueInput, HistoryPage, HistoryQuery, Preferences, QueueState, TaskAction, TaskRecord } from './tasks';
import type { StorageUsage } from './files';
import type { HelpTopic, MaintenanceReport, ToolName } from './maintenance';
export type OutputMode = 'video' | 'audio' | 'both';
export type JobStatus = 'running' | 'cancelling' | 'cancelled' | 'failed' | 'done' | 'queued' | 'awaitingInput' | 'interrupted';
export interface Quality { codec?: string; fps?: number; bytes?: number; id: string; height: number; width?: number; label: string; hasAudio: boolean; needsConversion?: boolean }
export interface PlaylistEntry { index: number; title: string; duration?: number; url: string }
export interface VideoInfo {
  thumbnail?: string; subtitleLanguages?: string[]; entries?: PlaylistEntry[];
  id: string; platform: PlatformId; url: string; title: string; duration?: number; uploader: string;
  qualities: Quality[]; audioId?: string; audioFromVideo?: boolean;
  videoIndex?: number; videoCount?: number;
  hasAudio?: boolean; captured?: boolean;
  inspectionId?: string;
}
export interface ToolInfo { integrity?: 'sha256' | 'developer-id'; name: string; path?: string; version?: string; ready: boolean; architecture?: string; issue?: string }
export interface Tools { ytdlp: string; ffmpeg: string; ffprobe: string; node: string }
export interface Fault { code: string; message: string; taskId?: string }
export interface Job extends MediaOptions {
  clip?: ClipRange; stageIndex?: 0 | 1 | 2; speedText?: string; transferredText?: string; etaText?: string;
  id: string; info: VideoInfo; mode: OutputMode; qualityId?: string;
  directory: string; status: JobStatus; phase: string; percent: number;
  accessMode?: 'public' | 'browser' | 'session';
  detail: string; outputs: string[]; attempt: number; error?: Fault;
  workName?: string; actual?: { width?: number; height?: number; audio: boolean };
  encoding?: 'compatible' | 'original'; startedAt?: number; phaseStartedAt?: number; stagePercent?: number;
  checksums?: Record<string, string>;
  subtitleTracks?: string[]; outputBytes?: number; outputStem?: string;
  trashed?: boolean;
}
export interface Snapshot { platform?: "win32" | "darwin"; job?: Job; inspecting: boolean; tools: ToolInfo[]; saveDirectory: string; mock: boolean; access?: AccessSessionState[]; queue?: QueueState; preferences?: Preferences }
export interface AccessInput { useBrowser: boolean; useSession?: boolean; candidateId?: string }
export interface StartInput extends AccessInput { mode: OutputMode; qualityId?: string }
export type Reply<T> = { ok: true; value: T } | { ok: false; error: Fault };
export interface QuickGroup {
  action: 'begin' | 'end'; requestIds: string[]; duplicateCount?: number; pendingCount?: number;
}
export interface DesktopApi {
  testProxy(): Promise<Reply<{ latencyMs: number }>>;
  quickGroup(input: QuickGroup): Promise<Reply<void>>;
  readClipboard(): Promise<Reply<string>>;
  getQuickShortcut(): Promise<Reply<boolean>>;
  setQuickShortcut(enabled: boolean): Promise<Reply<boolean>>;
  onQuickPaste(listener: () => void): () => void;
  storage(): Promise<Reply<StorageUsage>>;
  cleanRecovery(input: { expiredOnly: boolean; id?: string }): Promise<Reply<void>>;
  deleteOutputs(input: { id: string; keepRecovery: boolean }): Promise<Reply<void>>;
  relinkTask(input: { id: string }): Promise<Reply<boolean>>;
  openHelp(topic: HelpTopic): Promise<Reply<void>>;
  selectTool(name: ToolName): Promise<Reply<ToolInfo[]>>;
  maintenance(action: 'status' | 'check' | 'upgrade' | 'rollback' | 'prepareApp'): Promise<Reply<MaintenanceReport>>;
  exportDiagnostics(): Promise<Reply<boolean>>;
  enqueue(input: EnqueueInput): Promise<Reply<TaskRecord>>;
  taskAction(input: TaskAction): Promise<Reply<void>>;
  preferences(input: Partial<Preferences>): Promise<Reply<Preferences>>;
  history(input: HistoryQuery): Promise<Reply<HistoryPage>>;
  taskFile(input: { id: string; output?: number; source?: boolean; operation?: 'copy' | 'reveal' }): Promise<Reply<void>>;
  cancelInspection(): Promise<Reply<void>>;
  snapshot(): Promise<Reply<Snapshot>>;
  checkTools(): Promise<Reply<ToolInfo[]>>;
  retryInDirectory(id: string): Promise<Reply<boolean>>;
  chooseDirectory(): Promise<Reply<string>>;
  inspectPlaylist(input: { url: string; useBrowser: boolean }): Promise<Reply<PlaylistEntry[]>>;
  inspect(input: AccessInput & { url: string; videoIndex?: number }): Promise<Reply<VideoInfo>>;
  start(input: StartInput): Promise<Reply<Job>>;
  retry(input: AccessInput): Promise<Reply<Job>>;
  cancel(): Promise<Reply<void>>;
  openFolder(): Promise<Reply<void>>;
  openVideo(input: { url: string }): Promise<Reply<void>>;
  login(platform: AccessPlatform): Promise<Reply<void>>;
  openAccess(input: { url: string }): Promise<Reply<{ requestId: string }>>;
  clearAccess(input: { platform: AccessPlatform }): Promise<Reply<void>>;
  onChange(callback: (state: Snapshot) => void): () => void;
}
declare global { interface Window { desktop: DesktopApi } }
