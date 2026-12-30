import { useEffect, useRef, useState } from 'react';
import { platformFromInput } from '../../../shared/platforms';
import type { Controller } from '../../useDownloader';
import { processQuickItem, quickItems, stopped, type QuickItem } from './quickModel';

interface Progress { batchId?: string; total: number; read: number; added: number }
const EMPTY: Progress = { total: 0, read: 0, added: 0 };
const CONNECTION = '无法连接本地下载服务，请重新尝试';

export function useQuickDownloads(c: Controller, available: boolean) {
  const [issues, setIssues] = useState<QuickItem[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const [upcoming, setUpcoming] = useState<QuickItem[]>([]);
  const skipped = useRef(new Set<string>());
  const skip = (id: string) => { skipped.current.add(id); setUpcoming(items => items.filter(item => item.id !== id)); };
  const pending = useRef<Promise<QuickItem[]>[]>([]);
  const [progress, setProgress] = useState<Progress>(EMPTY);
  const control = useRef({ running: false, stop: false, reading: false });
  const latest = useRef(c);
  latest.current = c;
  const remove = (id: string) => setIssues(current => current.filter(value => value.id !== id));

  const process = async (item: QuickItem, duplicate: boolean) => {
    const status = control.current;
    if (status.stop) return stopped(item);
    try {
      status.reading = true;
      const authorized = latest.current.state.access?.some(session => session.platform === platformFromInput(item.url)
        && session.ready && session.platformAuthorized);
      return await processQuickItem(window.desktop, authorized && !item.info ? { ...item, useSession: true } : item, () => status.stop, duplicate);
    } catch {
      return { ...item, state: 'failed', problem: 'failed', error: CONNECTION } satisfies QuickItem;
    } finally { status.reading = false; }
  };

  const run = async (items: QuickItem[], duplicate: boolean) => {
    const requestIds = items.map(item => item.id);
    let added = 0, duplicateCount = 0, grouped = false;
    setProgress({ ...EMPTY, batchId: items[0]?.batchId, total: items.length });
    try {
      if (items.length > 1) grouped = (await window.desktop.quickGroup({ action: 'begin', requestIds })).ok;
      for (const [index, item] of items.entries()) {
        setUpcoming(items.slice(index + 1).filter(entry => !skipped.current.has(entry.id)));
        if (skipped.current.has(item.id)) continue;
        const result = await process(item, duplicate);
        if (result.state === 'added') {
          remove(item.id);
          if (!added && result.taskId) latest.current.focusTask(result.taskId);
          added++;
        } else {
          if (result.problem === 'duplicate') duplicateCount++;
          setIssues(current => [...current.filter(value => value.id !== item.id), result]);
        }
        setProgress({ batchId: item.batchId, total: items.length, read: index + 1, added });
      }
    } finally {
      setUpcoming([]); skipped.current.clear();
      if (grouped) await window.desktop.quickGroup({ action: 'end', requestIds, duplicateCount, pendingCount: items.length - added - duplicateCount });
    }
  };

  const prepare = async (source?: string | QuickItem[]): Promise<QuickItem[]> => {
    try {
      if (Array.isArray(source)) return source;
      const { state, encoding, mode, url, info, setUrl } = latest.current;
      if (!state.preferences) { setMessage('正在读取保存设置，请稍后重试'); return []; }
      if (source === undefined) {
        const result = await window.desktop.readClipboard();
        if (!result.ok) { setMessage(result.error.message); return []; }
        return quickItems(result.value, state.preferences);
      }
      const items = quickItems(source, { ...state.preferences, mode, encoding });
      if (source === url && !info) setUrl('');
      return items;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : CONNECTION);
      return [];
    }
  };

  const start = async (source?: string | QuickItem[], duplicate = false, shortcut = false) => {
    const status = control.current;
    if (status.running) {
      // Capture each explicit shortcut immediately, before the next copy replaces its links.
      if (shortcut && !status.stop) {
        pending.current.push(prepare());
        setWaiting(pending.current.length);
      }
      return;
    }
    if (latest.current.busy || !available) {
      setMessage('请等待当前读取或工具准备完成后重试');
      return;
    }
    status.running = true; status.stop = false;
    setBusy(true); setMessage(''); setProgress(EMPTY);
    try {
      let next: Promise<QuickItem[]> | undefined = prepare(source);
      while (next) {
        const items = await next;
        try { if (items.length) await run(items, duplicate); }
        catch { setMessage(CONNECTION); }
        duplicate = false;
        next = pending.current.shift();
        setWaiting(pending.current.length);
      }
    } finally { status.running = false; setBusy(false); }
  };

  const stop = async () => {
    control.current.stop = true;
    if (control.current.reading) {
      try { await window.desktop.cancelInspection(); } catch { setMessage(CONNECTION); }
    }
  };
  const trigger = useRef(start);
  trigger.current = start;
  useEffect(() => window.desktop.onQuickPaste(() => { void trigger.current(undefined, false, true); }), []);
  const confirmOriginal = (group: QuickItem[]) => start(group.map(item => ({ ...item, original: true })));
  const confirmDuplicate = (item: QuickItem) => start([item], true);
  const retryInCurrentDirectory = (item: QuickItem) => start([{ ...item, settings: { ...item.settings, directory: c.state.saveDirectory } }]);
  const retry = (item: QuickItem, selected?: number) => start([{ ...item, selected: selected ?? item.selected }]);
  return { start, upcoming, skip, confirmDuplicate, retryInCurrentDirectory, busy, waiting, progress, issues, message, stop, remove, retry, confirmOriginal,
    dismiss: () => { setMessage(''); setProgress(EMPTY); } };
}
export type QuickDownloads = ReturnType<typeof useQuickDownloads>;
