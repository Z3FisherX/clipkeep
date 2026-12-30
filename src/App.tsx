import { useEffect, useRef, useState } from 'react';
import { useDownloader } from './useDownloader';
import { Icon } from './Icons';
import { Composer } from './Composer';
import { TaskPanel, useLibrary, views } from './features/tasks/TaskPanel';
import { useQuickDownloads } from './features/quick/useQuickDownloads';
import type { QuickItem } from './features/quick/quickModel';
import { Playlist, QuickStatus } from './features/quick/QuickStatus';
import { Onboarding, Settings } from './features/settings/Settings';
import { platformName } from '../shared/platforms';
import appIcon from '../assets/brand/clipkeep-mark-128.png';

type Panel = 'general' | 'format' | 'network' | 'storage' | 'tools';
const symbols = ['layers', 'download', 'alert', 'done'] as const;
export function App() {
  const c = useDownloader();
  const { tools, mock, platform, preferences: prefs, access, queue } = c.state;
  const windows = platform === 'win32';
  const [panel, settings] = useState<Panel>();
  const [list, playlist] = useState<QuickItem>();
  const ready = tools.length === 4 && tools.every(t => t.ready);
  const onboarding = !ready || (!mock && !prefs?.initialized);
  const quick = useQuickDownloads(c, !onboarding);
  const library = useLibrary(c, quick);
  const network = () => settings('network');
  const shown = useRef(new Set<string>());
  useEffect(() => {
    const item = quick.issues.find(value => value.entries?.length && value.batchId === quick.progress.batchId && !shown.current.has(value.id));
    if (!quick.busy && item && quick.progress.total === 1 && !panel && !list) {
      shown.current.add(item.id); playlist(item);
    }
  }, [quick.issues, quick.busy, panel, list]);
  useEffect(() => {
    if (quick.busy) { library.setView('全部任务'); library.reset(); }
  }, [quick.busy]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!event.metaKey && !event.ctrlKey || document.querySelector('dialog[open]')) return;
      if (event.key === ',') { event.preventDefault(); settings('general'); }
      if (event.key === 'l') { event.preventDefault(); document.getElementById('url')?.focus(); }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, []);
  const proxy = prefs?.proxyMode === 'custom' ? '自定义代理' : prefs?.proxyMode === 'direct' ? '直连' : '系统代理';
  return <div className={'app-shell density-' + (prefs?.density ?? 'standard')} data-platform={platform} data-theme={prefs?.theme ?? 'system'}>
    <div className="drag-region">{mock && <small>本地模拟 · 不访问真实账号</small>}</div>
    {onboarding ? <Onboarding c={c} settings={() => settings('tools')}/> : <>
      <aside className="sidebar">
        <div className="identity"><img width="35" height="35" src={appIcon} alt=""/><div><h1>拾片</h1><small>Clipkeep 1.0</small></div></div>
        <nav>{views.map((view, i) => <button key={view} aria-label={view} aria-current={library.view === view ? 'page' : undefined} onClick={() => library.setView(view)}>
          <Icon name={symbols[i]} size={17}/>{view}
          <span className={i === 2 && library.count(view) ? 'attention' : ''}>{library.count(view)}</span>
        </button>)}</nav>
        <section className="sessions"><header>网页会话<button className="ghost" onClick={network}>管理</button></header>
          {(['wechat','douyin','vimeo','twitter'] as const).map(p => {
            const active = access?.find(a => a.platform === p)?.ready;
            return <button className="ghost" key={p} onClick={network}><i className={active ? 'online' : ''}/>
              {p === 'wechat' ? '微信元宝' : platformName(p)}<small>{active ? '已授权' : '未授权'}</small></button>;
          })}
        </section>
        <button className="engine ghost" onClick={() => settings('tools')}><i className="online"/>引擎就绪 · {proxy}<span>›</span></button>
        <button className="preferences ghost" aria-label="偏好设置" onClick={() => settings('general')}><Icon name="settings" size={17}/>偏好设置<kbd>{windows ? 'Ctrl+,' : '⌘,'}</kbd></button>
      </aside>
      <main className="workspace">
        <Composer c={c} quick={quick} playlist={playlist}/>
        <div className="messages">
          {queue?.message && <div className="notice warning" role="alert">{queue.message}</div>}
          <QuickStatus quick={quick} c={c}/>
          {quick.upcoming.map(item => <div className="notice waiting-item" key={item.id}><span>等待读取 · 第 {item.number} 条</span>
            <button className="ghost" onClick={() => quick.skip(item.id)}>移除</button></div>)}
        </div>
        <TaskPanel {...{c,quick,library,playlist,network}}/>
      </main>
    </>}
    {panel && <Settings c={c} initial={panel} close={() => settings(undefined)}/>}
    {list && <Playlist item={list} quick={quick} submitted={() => { if (c.url.includes(list.url)) c.setUrl(''); }} close={() => playlist(undefined)}/>}
  </div>;
}
