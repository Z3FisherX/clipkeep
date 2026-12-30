import { useEffect, useState } from 'react';
import type { PlaylistEntry, Snapshot } from '../shared/contracts';
import type { QualityPolicy } from '../shared/tasks';
import { preferredQuality } from '../shared/tasks';
import { useAsyncAction } from './useAsyncAction';
import { platformFromInput } from '../shared/platforms';
import { isAccessPlatform } from '../shared/access';
import { useDraftState, useDraftActions } from './features/tasks/useDraft';
import { useSubmission } from './features/tasks/useSubmission';
const initial: Snapshot = { inspecting: false, tools: [], saveDirectory: '', mock: false };
export function useDownloader() {
  const [state, setState] = useState(initial);
  const d = useDraftState(), a = useAsyncAction();
  const queueActions = useAsyncAction();
  const [location, setLocation] = useState<{ id: string; token: number }>();
  const focusTask = (id: string) => setLocation(previous => ({ id, token: (previous?.token ?? 0) + 1 }));
  const draftActions = useDraftActions(state, d, a), submit = useSubmission(d, a, focusTask, draftActions.resetComposer, state.saveDirectory);
  const [accessResume, setAccessResume] = useState<{ url: string; requestId: string }>();
  const platform = platformFromInput(d.url);
  const session = state.access?.find(value => value.platform === platform);
  const authorization = session?.authorization;
  useEffect(() => {
    if (!accessResume || a.pending || state.inspecting) return;
    if (accessResume.url !== d.url || authorization?.requestId !== accessResume.requestId) {
      setAccessResume(undefined);
      return;
    }
    if (session?.ready && authorization.confirmed) {
      setAccessResume(undefined);
      draftActions.readWithSession();
    }
  }, [accessResume, authorization, d.url, session?.ready, a.pending, state.inspecting]);
  useEffect(() => {
    const off = window.desktop.onChange(setState);
    void window.desktop.snapshot().then(result => { if (result.ok) setState(result.value); });
    return off;
  }, []);
  useEffect(() => { if (state.preferences && !d.recovering) d.setMode(state.preferences.mode); }, [state.preferences?.mode]);
  useEffect(() => { if (state.preferences && !d.recovering) d.setEncoding(state.preferences.encoding ?? 'compatible'); }, [state.preferences?.encoding]);
  useEffect(() => { queueActions.setError(undefined); }, [d.url]);
  return { ...d, ...a, ...draftActions, state, location, focusTask, busy: a.pending || state.inspecting,
    act: queueActions.act, queuePending: queueActions.pending, error: queueActions.error ?? a.error,
    setPolicy: (value: QualityPolicy) => a.act(() => window.desktop.preferences({ quality: value }), () => {
      if (d.info) d.setQuality(preferredQuality(d.info, value)?.id ?? '');
    }),
    setDefaultSubtitles: (subtitles: 'none' | 'bilingual' | 'embed') => a.act(() => window.desktop.preferences({ subtitles })),
    inspectPlaylist: async (url: string): Promise<PlaylistEntry[] | undefined> => {
      let entries: PlaylistEntry[] | undefined;
      await a.act(() => window.desktop.inspectPlaylist({ url, useBrowser: d.useBrowser }), result => { entries = result; });
      return entries;
    },
    openAccess: () => a.act(() => window.desktop.openAccess({ url: d.url }), ({ requestId }) => {
      d.setAccessUrl(d.url);
      setAccessResume({ url: d.url, requestId });
    }, false),
    readWithSession: (id?: string) => { setAccessResume(undefined); draftActions.readWithSession(id); },
    clearAccess: () => {
      d.setSession(false); d.setCandidate(undefined); d.setInfo(undefined); const platform = platformFromInput(d.url);
      if (isAccessPlatform(platform)) void a.act(() => window.desktop.clearAccess({ platform }));
    },
    cancel: () => a.act(() => window.desktop.cancel()),
    cancelRead: async () => { const result = await window.desktop.cancelInspection(); if (!result.ok) a.setError(result.error); },
    choose: () => a.act(() => window.desktop.chooseDirectory()), check: () => a.act(() => window.desktop.checkTools()),
    start: () => submit(true), add: (duplicate = false) => submit(false, duplicate),
    confirmDuplicate: () => submit(d.downloadNow.current, true),
    retry: () => a.act(() => window.desktop.retry({ useBrowser: false })),
    open: () => a.act(() => window.desktop.openFolder()), openVideo: () => a.act(() => window.desktop.openVideo({ url: d.url }), undefined, false),
  };
}
export type Controller = ReturnType<typeof useDownloader>;
