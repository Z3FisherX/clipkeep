import { useEffect, useRef, useState } from 'react';
import { isAccessPlatform } from '../../../shared/access';
import { platformFromInput, platformName } from '../../../shared/platforms';
import type { Controller } from '../../useDownloader';
import type { QuickDownloads } from './useQuickDownloads';
import { originalItems, playlistClipError, selectedItems, type QuickItem } from './quickModel';
import { durationText, Thumbnail } from '../../Thumbnail';

interface Props { quick: QuickDownloads; c: Controller }
export function QuickStatus({ quick, c }: Props) {
  const { progress, busy, message, issues } = quick;
  const duplicates = issues.filter(item => item.problem === 'duplicate').length;
  const originals = originalItems(issues, progress.batchId);
  const paused = c.state.queue?.autoStartBlocked && c.state.queue.tasks.some(task => task.status === 'queued');
  if (!message && !busy && (!progress.total || !progress.added && !issues.length)) return null;
  return <div className="notice quick-status" role="status">
    {busy && <span>正在处理 {progress.read} / {progress.total}</span>}
    {quick.waiting > 0 && <span>另有 {quick.waiting} 批等待读取</span>}
    {progress.added > 0 && <span>已加入 {progress.added} 条{paused && '，等待继续队列'}</span>}
    {duplicates > 0 && <span>已跳过重复 {duplicates} 条</span>}
    {issues.length > duplicates && <span>需处理 {issues.length - duplicates} 条</span>}
    {message && <span role="alert">{message}</span>}
    {!busy && originals.length > 1 && <button disabled={c.busy} onClick={() => void quick.confirmOriginal(originals)}>确认本批 {originals.length} 条使用原始画质</button>}
    {busy ? <button onClick={() => void quick.stop()}>停止读取</button> : <button className="ghost" onClick={quick.dismiss}>收起</button>}
  </div>;
}

export function IssueRow({ item, quick, c, playlist }: Props & {item: QuickItem; playlist(item: QuickItem): void}) {
  const platform = platformFromInput(item.url);
  const duplicate = item.problem === 'duplicate';
  const disabled = quick.busy || c.busy || c.queuePending;
  const [authorizing, setAuthorizing] = useState<string>();
  const [preview, setPreview] = useState(false);
  const session = c.state.access?.find(session => session.platform === platform);
  const authorization = session?.authorization;
  useEffect(() => {
    if (!authorizing || disabled) return;
    if (authorization?.requestId !== authorizing) {
      setAuthorizing(undefined);
      return;
    }
    if (authorization.confirmed && session?.ready) {
      setAuthorizing(undefined);
      void quick.retry({ ...item, useSession: true });
    }
  }, [authorizing, authorization, session?.ready, disabled]);
  useEffect(() => {
    if (preview && c.url === item.url && !disabled) {
      setPreview(false); c.read(); quick.remove(item.id);
    }
  }, [preview, c.url, disabled]);
  return <article className="issue-card" data-issue-id={item.id}>
    {item.info && <Thumbnail info={item.info} mode={item.mode}/>}
    <div>
      <h3 title={item.info?.title}>{item.info?.title ?? (platform ? platformName(platform) : '视频链接') + ' · 第 ' + item.number + ' 条'}</h3>
      <p>{item.error}</p>
      <div className="issue-actions">
        {item.entries?.length ? <button className="primary" disabled={disabled} onClick={() => playlist(item)}>选择视频</button> :
          item.problem === 'choose' && <select aria-label="选择帖子视频" value="" disabled={disabled} onChange={e => void quick.retry(item, Number(e.target.value))}>
            <option value="" disabled>选择视频后下载</option>
            {Array.from({ length: item.info?.videoCount ?? 0 }, (_, i) => <option key={i} value={i + 1}>第 {i + 1} 条</option>)}
          </select>}
        {duplicate && item.taskId && <button onClick={() => c.focusTask(item.taskId!)}>定位已有</button>}
        {duplicate && <button disabled={disabled} onClick={() => void quick.confirmDuplicate(item)}>仍然下载</button>}
        {item.problem === 'original' && <button className="primary" disabled={disabled} onClick={() => void quick.confirmOriginal([item])}>确认原始画质并下载</button>}
        {item.problem === 'failed' && isAccessPlatform(platform) && <button className="primary" disabled={disabled}
          onClick={() => void c.act(() => window.desktop.openAccess({ url: item.url }), ({ requestId }) => setAuthorizing(requestId))}>
          {platform === 'wechat' ? '授权元宝并继续' : '授权并继续'}</button>}
        {['failed','stopped'].includes(item.problem ?? '') && (item.settings.directory !== c.state.saveDirectory
          ? <button disabled={disabled} onClick={() => void quick.retryInCurrentDirectory(item)}>确认保存到当前目录并重试</button>
          : <button disabled={disabled} onClick={() => void quick.retry(item)}>重新读取</button>)}
        {!duplicate && !item.entries && <button disabled={disabled || !!c.url.trim() || !!c.recovering}
          onClick={() => { c.setUrl(item.url); setPreview(true); }}>预览选项</button>}
        <button className="ghost" disabled={disabled} onClick={() => quick.remove(item.id)}>忽略</button>
      </div>
    </div>
  </article>;
}

export function Playlist({ item, quick, close, submitted }: {item: QuickItem; quick: QuickDownloads; submitted(): void; close(): void}) {
  const entries = item.entries ?? [];
  const indices = entries.map(entry => entry.index);
  const [selected, set] = useState(indices);
  const [range, setRange] = useState<'clip' | 'full'>();
  const rangeError = range === 'clip' ? playlistClipError(item, selected) : undefined;
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const toggle = (id: number) => set(values => values.includes(id) ? values.filter(value => value !== id) : [...values, id]);
  return <dialog ref={ref} className="playlist" aria-label="选择视频" onCancel={close}>
    <h2>{platformFromInput(item.url) === 'bilibili' ? '选择分P' : '选择视频'} · 共 {indices.length} 集</h2>
    <div className="episodes">{entries.map(entry => <label key={entry.index}>
      <input type="checkbox" aria-label={'第 ' + entry.index + ' 集'} checked={selected.includes(entry.index)} onChange={() => toggle(entry.index)}/>
      <span>{entry.index}</span><strong>{entry.title}</strong><time>{durationText(entry.duration)}</time>
    </label>)}</div>
    {item.clip && <fieldset className="playlist-range">
      <legend>时间片段</legend>
      <label><input type="radio" name="playlist-range" checked={range === 'clip'} onChange={() => setRange('clip')} />
        对所选分P使用 {durationText(item.clip.start) || '00:00'} - {durationText(item.clip.end)}</label>
      <label><input type="radio" name="playlist-range" checked={range === 'full'} onChange={() => setRange('full')} />保存所选分P的全片</label>
      {rangeError && <p role="alert">{rangeError}</p>}
    </fieldset>}
    <footer><button className="ghost" onClick={() => set(indices)}>全选</button>
      <button className="ghost" onClick={() => set(indices.filter(id => !selected.includes(id)))}>反选</button>
      <span>已选 {selected.length} / {indices.length} 集</span><button onClick={close}>取消</button>
      <button disabled={!selected.length || quick.busy || (!!item.clip && !range) || !!rangeError} className="primary" onClick={() => {
        void quick.start(selectedItems(item, selected, range === 'clip')); quick.remove(item.id); submitted(); close();
      }}>加入队列</button></footer>
  </dialog>;
}
