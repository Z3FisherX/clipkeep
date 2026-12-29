import { useEffect, useState } from 'react';
import { isAccessPlatform } from '../../../shared/access';
import { platformFromInput, platformName } from '../../../shared/platforms';
import type { Controller } from '../../useDownloader';
import type { QuickDownloads } from './useQuickDownloads';
import { originalItems, type QuickItem } from './quickModel';
import './quick.css';

interface StatusProps { quick: QuickDownloads; c: Controller; open: () => void }

export function QuickStatus({ quick, c, open }: StatusProps) {
  const { progress, busy, message, issues } = quick;
  const duplicates = issues.filter(item => item.problem === 'duplicate').length;
  const originals = originalItems(issues, progress.batchId);
  const paused = c.state.queue?.autoStartBlocked && c.state.queue.tasks.some(task => task.status === 'queued');
  if (!message && !busy && !issues.length && !progress.added) return null;
  return <section className="quick-status" aria-label="快速下载">
    <div role="status" className="quick-counts">
      {busy && <span>正在处理 {progress.read} / {progress.total}</span>}
      {quick.waiting > 0 && <span>另有 {quick.waiting} 批等待读取</span>}
      {progress.added > 0 && <span>已加入 {progress.added} 条{paused && '，等待继续队列'}</span>}
      {duplicates > 0 && <span>已跳过重复 {duplicates} 条</span>}
      {issues.length > duplicates && <span>待处理 {issues.length - duplicates} 条</span>}
    </div>
    {message && <span role="alert">{message}</span>}
    {busy && <button onClick={() => void quick.stop()}>停止读取</button>}
    {!busy && originals.length > 0 && <div className="quick-original">
      <span>原始画质尺寸未知，可能超过默认清晰度</span>
      <button disabled={c.busy} onClick={() => void quick.confirmOriginal(originals)}>确认本批 {originals.length} 条使用原始画质</button>
    </div>}
    {!busy && issues.length > 0 && <button onClick={open}>查看待处理与重复项</button>}
    {!busy && !issues.length && <button onClick={quick.dismiss}>收起</button>}
  </section>;
}

interface IssueProps { quick: QuickDownloads; c: Controller; close: () => void }

export function QuickIssues({ quick, c, close }: IssueProps) {
  const [authId, setAuthId] = useState<string>();
  const current = quick.issues.find(item => item.id === authId);
  const ready = c.state.access?.some(access => access.platform === platformFromInput(current?.url ?? '') && access.ready);
  useEffect(() => {
    if (current && ready && !quick.busy && !c.busy) {
      setAuthId(undefined);
      void quick.retry({ ...current, useSession: true });
    }
  }, [ready, authId, quick.busy, c.busy]);
  const authorize = (item: QuickItem) => c.act(() => window.desktop.openAccess({ url: item.url }), () => setAuthId(item.id));
  const disabled = quick.busy || c.busy || c.queuePending;
  const groups = [...new Set(quick.issues.map(item => item.batchId))];
  return <section className="quick-issues">
    {!quick.issues.length && <p role="status">所有条目已处理</p>}
    {quick.message && <p role="alert">{quick.message}</p>}
    {c.error && <p role="alert">{c.error.message}</p>}
    {groups.map((id, index) => {
      const originals = originalItems(quick.issues, id);
      return <section key={id} className="issue-group">
        {groups.length > 1 && <h3>批次 {index + 1}</h3>}
        {originals.length > 1 && <button className="secondary" disabled={disabled}
          onClick={() => void quick.confirmOriginal(originals)}>确认本组 {originals.length} 条使用原始画质</button>}
        {quick.issues.filter(item => item.batchId === id).map(item =>
          <IssueRow key={item.id} item={item} quick={quick} c={c} close={close} disabled={disabled} authorize={authorize} />)}
      </section>;
    })}
  </section>;
}

interface IssueRowProps extends IssueProps {
  item: QuickItem;
  disabled: boolean;
  authorize: (item: QuickItem) => void;
}

function IssueRow({ item, quick, c, close, disabled, authorize }: IssueRowProps) {
  const prepare = () => { c.setUrl(item.url); quick.remove(item.id); close(); };
  const platform = platformFromInput(item.url);
  const duplicate = item.problem === 'duplicate';
  const choose = item.problem === 'choose' && !!item.info?.videoCount;
  return <article className="quick-issue">
    <strong>第 {item.number} 条 · {item.info?.title ?? (platform ? platformName(platform) : '视频链接')}</strong>
    <p>{item.error}</p>
    <div className="task-buttons">
      {choose && <select aria-label="选择帖子视频" value="" disabled={disabled}
        onChange={event => void quick.retry(item, Number(event.target.value))}>
        <option value="" disabled>选择视频后下载</option>
        {Array.from({ length: item.info?.videoCount ?? 0 }, (_, i) => <option key={i} value={i + 1}>第 {i + 1} 条</option>)}
      </select>}
      {duplicate && item.taskId && <button className="secondary" onClick={() => { c.focusTask(item.taskId!); close(); }}>定位已有记录</button>}
      {duplicate && <button className="secondary" disabled={disabled} onClick={() => void quick.confirmDuplicate(item)}>仍然添加</button>}
      {item.problem === 'original' && <button className="secondary" disabled={disabled} onClick={() => void quick.confirmOriginal([item])}>确认原始画质并下载</button>}
      {item.problem === 'failed' && isAccessPlatform(platform) && <button className="secondary" disabled={disabled}
        onClick={() => void authorize(item)}>{platform === 'wechat' ? '登录元宝后下载' : '网页登录后下载'}</button>}
      {['failed', 'stopped'].includes(item.problem ?? '') && (item.settings.directory !== c.state.saveDirectory
        ? <button className="secondary" disabled={disabled} onClick={() => void quick.retryInCurrentDirectory(item)}>确认保存到当前目录并重试</button>
        : <button className="secondary" disabled={disabled} onClick={() => void quick.retry(item)}>重新读取并下载</button>)}
      {!duplicate && <button className="secondary" disabled={disabled || !!c.recovering || !!c.url.trim()} onClick={prepare}>转到单条设置</button>}
      <button className="text-button" disabled={disabled} onClick={() => quick.remove(item.id)}>忽略</button>
    </div>
  </article>;
}
