import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HistoryPage, TaskRecord } from '../../../shared/tasks';
import { canRetryNetwork } from '../../../shared/tasks';
import { PLATFORMS, platformFromInput } from '../../../shared/platforms';
import { Icon } from '../../Icons';
import type { Controller } from '../../useDownloader';
import { TaskCard } from './TaskCard';
import type { QuickDownloads } from '../quick/useQuickDownloads';
import type { QuickItem } from '../quick/quickModel';
import { IssueRow } from '../quick/QuickStatus';
import './tasks.css';

export const views = ['全部任务','下载中','需处理','已完成'] as const;
export type View = typeof views[number];
function category(task: TaskRecord): View {
  if (task.status === 'done' && !task.trashed) return '已完成';
  return ['queued','running','cancelling'].includes(task.status) ? '下载中' : '需处理';
}
export function useLibrary(c: Controller, quick: QuickDownloads) {
  const [view, setView] = useState<View>('全部任务');
  const [text, search] = useState(''), [platform, filter] = useState('');
  const queue = c.state.queue;
  const [history, setHistory] = useState<HistoryPage>();
  const [request, setRequest] = useState(0);
  const pageRef = useRef(0);
  const pendingLocate = useRef<string | undefined>(undefined);
  const pageToReveal = useRef<HistoryPage | undefined>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const pendingPage = useRef(false);
  const changePage = (page: number, reveal = false) => {
    pendingLocate.current = undefined;
    pendingPage.current = reveal;
    pageRef.current = page;
    setRequest(count => count + 1);
  };
  useLayoutEffect(() => {
    if (!history || history !== pageToReveal.current) return;
    pageToReveal.current = undefined;
    const first = history.items[0];
    const row = first && list.current?.querySelector<HTMLElement>('[data-task-id="' + first.id + '"]');
    row?.scrollIntoView({ block: 'start' });
    row?.focus({ preventScroll: true });
  }, [history]);
  const group = view === '已完成' ? 'completed' : view === '需处理' ? 'attention' : view === '下载中' ? 'active' : undefined;
  useEffect(() => {
    if (!queue) return;
    let cancelled = false;
    const id = pendingLocate.current;
    const page = pageRef.current;
    const timer = window.setTimeout(async () => {
      const result = await window.desktop.history({ page, ...(id ? { id } : {}), archived: true, category: group, text, platform });
      if (cancelled) return;
      if (result.ok) {
        if (id && pendingLocate.current === id) pendingLocate.current = undefined;
        pageRef.current = result.value.page;
        if (pendingPage.current) pageToReveal.current = result.value;
        pendingPage.current = false;
        setHistory(result.value);
      }
      else c.setError(result.error);
    }, text ? 150 : 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [queue?.historyVersion, group, text, platform, request]);
  const reset = () => { search(''); filter(''); changePage(0); };
  useEffect(() => {
    if (!c.location) return;
    search(''); filter(''); setView('全部任务');
    pendingPage.current = false;
    pageRef.current = 0;
    pendingLocate.current = c.location.id;
    setRequest(count => count + 1);
  }, [c.location]);
  const token = useRef<number>(0);
  useEffect(() => {
    if (!c.location || c.location.token === token.current) return;
    const target = document.querySelector<HTMLElement>('[data-task-id="' + c.location.id + '"]');
    if (target) {
      token.current = c.location.token;
      target.scrollIntoView({ block: 'nearest' }); target.focus({ preventScroll: true });
    }
  }, [view, platform, text, c.location, history, queue?.historyVersion]);
  const match = (id: string | undefined, title: string) => (!platform || platform === id) && title.toLowerCase().includes(text.trim().toLowerCase());
  const map = new Map((queue?.tasks ?? []).map(t => [t.id, t]));
  const archived = (history?.items ?? []).filter(t => !map.has(t.id) && match(t.info.platform, t.info.title + ' ' + t.info.uploader)
    && (view === '全部任务' || category(t) === view));
  const tasks = [...map.values()].filter(t => match(t.info.platform, t.info.title + ' ' + t.info.uploader));
  const issues = quick.issues.filter(item => match(platformFromInput(item.url), item.info?.title ?? item.url));
  const byView = (v: View) => tasks.filter(t => v === '全部任务' || category(t) === v);
  const showIssues = (v: View) => v === '全部任务' || v === '需处理';
  const completed = history?.completed ?? 0, attention = history?.attention ?? 0;
  const counts = { '全部任务': completed + attention, '下载中': 0, '需处理': attention, '已完成': completed };
  return { view, setView: (next: View) => { setView(next); changePage(0); },
    text, search: (value: string) => { search(value); changePage(0); },
    platform, filter: (value: string) => { filter(value); changePage(0); }, reset,
    tasks: [...byView(view), ...archived], issues: showIssues(view) ? issues : [], history, list, changePage: (page: number) => changePage(page, true),
    count: (v: View) => byView(v).length + counts[v] + (showIssues(v) ? issues.length : 0) };
}

interface Props {
  c: Controller; quick: QuickDownloads; library: ReturnType<typeof useLibrary>;
  playlist(item: QuickItem): void; network(): void;
}
export function TaskPanel({ c, quick, library: l, playlist, network }: Props) {
  const queue = c.state.queue;
  const resume = queue?.paused && queue.autoStartBlocked;
  const retry = l.tasks.filter(t => canRetryNetwork(t) && queue?.tasks.some(item => item.id === t.id)
    && !queue.activeIds?.includes(t.id)).slice(0,1000);
  return <section className="task-panel" aria-label="任务管理">
    <div className="task-toolbar"><h2>{l.view}</h2>
      <button className="queue-toggle" onClick={() => void c.act(() => window.desktop.taskAction({ action: resume ? 'run' : 'pause' }))}>
        <Icon size={15} name={resume ? 'resume' : 'pause'}/>{resume ? '继续队列' : '暂停队列'}</button>
      <label className="search"><Icon size={15} name="search"/><input type="search" maxLength={300} aria-label="搜索任务" placeholder="搜索标题或作者" value={l.text} onChange={e => l.search(e.target.value)}/></label>
      <select aria-label="平台筛选" value={l.platform} onChange={e => l.filter(e.target.value)}><option value="">全部平台</option>
        {PLATFORMS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
    </div>
    {!!retry.length && <div className="notice warning">{retry.length} 条任务网络中断
      <button onClick={() => void c.act(() => window.desktop.taskAction({ action: 'retryNetwork', ids: retry.map(t => t.id) }))}>全部断点续传</button>
      <button className="ghost" onClick={network}>检查代理</button></div>}
    <div ref={l.list} className="task-list" tabIndex={0}>
      {l.issues.map(item => <IssueRow key={item.id} {...{item, c, quick, playlist}}/>)}
      {l.tasks.map(task => <TaskCard key={task.id + ':' + task.revision} {...{task,c,network}}/>)}
      {l.history && l.history.total > 30 && <nav aria-label="历史记录分页" className="history-pages">
        <button disabled={!l.history.page} onClick={() => l.changePage((l.history?.page ?? 0) - 1)}>上一页</button>
        <span>历史记录 {l.history.page + 1} / {Math.ceil(l.history.total / 30)}</span>
        <button disabled={(l.history.page + 1) * 30 >= l.history.total} onClick={() => l.changePage((l.history?.page ?? 0) + 1)}>下一页</button>
      </nav>}
      {!l.count(l.view) && <div className="empty-tasks"><Icon name="layers" size={36}/>
        <h3>{l.text || l.platform ? '没有匹配的任务' : l.view === '全部任务' ? '从一条链接开始' : '暂无' + l.view + '的任务'}</h3>
        {l.text || l.platform ? <button className="ghost" onClick={l.reset}>清除筛选</button> :
          l.view === '全部任务' && <p>粘贴分享文案或拖入链接，一次最多添加 50 条。</p>}
      </div>}
    </div>
  </section>;
}
