import { useRef, useState } from 'react';
import type { OutputMode, Snapshot, VideoInfo } from '../../../shared/contracts';
import type { EncodingPolicy, MediaOptions, TaskRecord } from '../../../shared/tasks';
import { draftQuality } from './draftQuality';
import type { useAsyncAction } from '../../useAsyncAction';
import { platformFromInput } from '../../../shared/platforms';
export function useDraftState() {
  const [url, setUrl] = useState('');
  const [info, setInfo] = useState<VideoInfo>();
  const [mode, setMode] = useState<OutputMode>('video');
  const [encoding, setEncoding] = useState<EncodingPolicy>('compatible');
  const [subtitles, setSubtitles] = useState<MediaOptions['subtitles']>();
  const [clip, setClip] = useState('');
  const [quality, setQuality] = useState('');
  const [useBrowser, setBrowser] = useState(false);
  const [accessUrl, setAccessUrl] = useState('');
  const [useSession, setSession] = useState(false);
  const [candidateId, setCandidate] = useState<string>();
  const [originalConfirmed, setOriginalConfirmed] = useState(false);
  const [recovering, setRecovering] = useState<TaskRecord>();
  const requestId = useRef(crypto.randomUUID());
  const downloadNow = useRef(false);
  return { url, setUrl, info, setInfo, mode, setMode, encoding, setEncoding, quality, setQuality, useBrowser, setBrowser, accessUrl, setAccessUrl,
    useSession, setSession, candidateId, setCandidate, originalConfirmed, setOriginalConfirmed, recovering, setRecovering, requestId, downloadNow, subtitles, setSubtitles, clip, setClip };
}
export type Draft = ReturnType<typeof useDraftState>;
export type Actions = ReturnType<typeof useAsyncAction>;
function clipTime(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}
export function useDraftActions(state: Snapshot, d: Draft, a: Actions) {
  const read = (browser: boolean, videoIndex?: number, session = d.useSession, candidate = d.candidateId) => {
    if (a.pending || state.inspecting) return;
    if (platformFromInput(d.url) === 'wechat') { browser = false; session = true; candidate = undefined; }
    const sameAccess = browser === d.useBrowser && session === d.useSession && candidate === d.candidateId;
    const previous = sameAccess ? d.info : undefined;
    const current = previous ?? (d.recovering?.info.url === d.url ? d.recovering.info : undefined);
    const index = videoIndex ?? (current?.videoCount ? current.videoIndex : undefined);
    d.setInfo(undefined); d.setOriginalConfirmed(false); d.setBrowser(browser); d.setSession(session); d.setCandidate(candidate);
    void a.act(() => window.desktop.inspect({ url: d.url, useBrowser: browser, videoIndex: index, useSession: session, candidateId: candidate }), value => {
      d.setInfo(value);
      d.setQuality(draftQuality(value, d.recovering?.settings.quality ?? state.preferences?.quality ?? '1080', previous, d.quality));
      d.requestId.current = crypto.randomUUID();
    });
  };
  const changeUrl = (value: string) => {
    d.setUrl(value); d.setInfo(undefined); d.setBrowser(false); d.setSession(false); d.setAccessUrl('');
    d.setCandidate(undefined); d.setQuality(''); d.setOriginalConfirmed(false);
    d.setSubtitles(d.recovering?.subtitles);
    d.setClip(d.recovering?.clip ? `${clipTime(d.recovering.clip.start)} - ${clipTime(d.recovering.clip.end)}` : '');
    d.setEncoding(d.recovering?.encoding ?? state.preferences?.encoding ?? 'compatible'); a.setError(undefined);
  };
  return { setUrl: changeUrl,
    prepare: (task: TaskRecord, retry = false) => {
      changeUrl(task.info.url);
      d.setRecovering(retry ? task : undefined);
      d.setMode(task.mode); d.setEncoding(task.encoding ?? 'compatible'); d.setSubtitles(task.subtitles);
      d.setClip(task.clip ? `${clipTime(task.clip.start)} - ${clipTime(task.clip.end)}` : '');
      requestAnimationFrame(() => document.getElementById('url')?.focus());
    },
    clearRecovery: () => { d.setRecovering(undefined); d.setOriginalConfirmed(false); },
    closePreview: () => {
      d.setInfo(undefined); d.setQuality(''); d.setOriginalConfirmed(false); a.setError(undefined);
      if (!d.recovering) {
        d.setClip(''); d.setSubtitles(undefined); d.setEncoding(state.preferences?.encoding ?? 'compatible');
      }
    },
    resetComposer: () => {
      changeUrl(''); d.setRecovering(undefined); d.setMode(state.preferences?.mode ?? 'video');
      d.setEncoding(state.preferences?.encoding ?? 'compatible'); d.setClip(''); d.setSubtitles(undefined);
    },
    setPreviewEncoding: d.setEncoding,
    setMode: (value: OutputMode) => { d.setMode(value); if (!d.recovering) void a.act(() => window.desktop.preferences({ mode: value })); },
    setEncoding: (value: EncodingPolicy) => { d.setEncoding(value); if (!d.recovering) void a.act(() => window.desktop.preferences({ encoding: value })); },
    setBrowser: (value: boolean) => {
      d.setBrowser(value); d.setSession(false); d.setCandidate(undefined); d.setInfo(undefined);
      d.setQuality(''); d.setOriginalConfirmed(false);
    },
    read: () => read(d.useBrowser, undefined, d.useSession || (!d.useBrowser && !!state.access?.some(
      item => item.platform === platformFromInput(d.url) && item.ready && item.platformAuthorized))), readWithBrowser: () => read(true, undefined, false, undefined),
    readWithSession: (id?: string) => read(false, undefined, true, id), selectVideo: (index: number) => read(d.useBrowser, index),
  };
}
