import { readClip } from '../../../shared/media';
import type { EnqueueInput } from '../../../shared/tasks';
import type { Actions, Draft } from './useDraft';

export function useSubmission(d: Draft, a: Actions, focus: (id: string) => void, reset: () => void, directory: string) {
  return (run: boolean, allowDuplicate = false) => a.act(async () => {
    d.downloadNow.current = run;
    if (!d.info?.inspectionId) return { ok: false, error: { code: 'NO_INFO', message: '请先读取视频' } };
    let clip: EnqueueInput['clip'];
    try { clip = readClip(d.clip, d.info.duration); }
    catch (error) {
      return { ok: false, error: { code: 'CLIP', message: error instanceof Error ? error.message : '请检查起止时间' } };
    }
    const input: EnqueueInput = { inspectionId: d.info.inspectionId, requestId: d.requestId.current, mode: d.mode, qualityId: d.quality || undefined,
      useBrowser: d.useBrowser, useSession: d.useSession, originalConfirmed: d.originalConfirmed, allowDuplicate, taskId: d.recovering?.id,
      encoding: d.encoding, subtitles: d.subtitles, clip: clip ?? null, startNow: run, held: !run, expectedDirectory: directory };
    const result = await window.desktop.enqueue(input);
    if (result.ok) {
      focus(result.value.id);
      d.requestId.current = crypto.randomUUID();
      reset();
    }
    return result;
  });
}
