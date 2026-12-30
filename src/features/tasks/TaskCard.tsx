import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { isAccessPlatform } from '../../../shared/access';
import type { Quality, Reply, VideoInfo } from '../../../shared/contracts';
import { audioExtension, formatBytes, outputExtension } from '../../../shared/files';
import { platformName } from '../../../shared/platforms';
import { canRetryNetwork, isReorderable, type TaskAction, type TaskRecord } from '../../../shared/tasks';
import { Icon } from '../../Icons';
import { Thumbnail } from '../../Thumbnail';
import type { Controller } from '../../useDownloader';
import { TaskFileRecovery, useTaskFiles } from './useTaskFiles';
import { TaskProgress } from './TaskProgress';
import { TaskFileManagement } from './TaskFileManagement';
import './tasks.css';

const authCodes = ['SESSION_REQUIRED', 'SESSION_LOGIN_REQUIRED', 'SOURCE_EXPIRED', 'LOGIN_REQUIRED', 'BOT_CHECK'];
const formatCodes = ['FORMAT', 'FORMAT_EXPIRED', 'ORIGINAL_QUALITY'];
type FileActions = ReturnType<typeof useTaskFiles>;

function useTaskRepair(task: TaskRecord, c: Controller) {
  const [waiting, setWaiting] = useState<string>();
  const [draft, setDraft] = useState<{ info: VideoInfo; useSession: boolean }>();
  const [quality, setQuality] = useState('');
  const selected = task.info.qualities.find(option => option.id === task.qualityId);
  const session = c.state.access?.find(value => value.platform === task.info.platform
    && (value.platform === 'wechat' || value.platformAuthorized || value.publicUrl === task.info.url));
  const authorization = session?.authorization;

  function matchQuality(info: VideoInfo) {
    return info.qualities.find(option => selected && option.id === selected.id && option.height === selected.height
      && option.width === selected.width && (!selected.codec || option.codec === selected.codec)
      && (!selected.fps || option.fps === selected.fps));
  }
  function restore(info: VideoInfo, useSession: boolean, option?: Quality): Promise<Reply<TaskRecord>> {
    if (!info.inspectionId) return Promise.resolve({ ok: false, error: { code: 'NO_INFO', message: '请重新读取视频后继续任务' } });
    return window.desktop.enqueue({
      inspectionId: info.inspectionId, requestId: crypto.randomUUID(), taskId: task.id,
      mode: task.mode, qualityId: option?.id, useBrowser: false, useSession,
      originalConfirmed: !!option && option.height === 0, startNow: true, allowDuplicate: true,
      encoding: task.encoding, audioFormat: task.audioFormat, subtitles: task.subtitles ?? 'none',
      embedMetadata: task.embedMetadata ?? false, clip: task.clip,
    });
  }
  function inspect(useSession: boolean) {
    return window.desktop.inspect({ url: task.info.url, videoIndex: task.info.videoIndex, useBrowser: false, useSession });
  }
  function openDraft(info: VideoInfo, useSession: boolean) {
    setQuality(matchQuality(info)?.id ?? '');
    setDraft({ info, useSession });
  }
  function recovered() { setDraft(undefined); c.focusTask(task.id); }

  useEffect(() => {
    if (!waiting || c.queuePending || c.busy) return;
    if (authorization?.requestId !== waiting) {
      setWaiting(undefined);
      return;
    }
    if (!session?.ready || !authorization.confirmed) return;
    void c.act<void>(async () => {
      setWaiting(undefined);
      const read = await inspect(true);
      if (!read.ok) return read;
      const match = matchQuality(read.value);
      if (task.mode !== 'audio' && !match || task.mode !== 'video' && !read.value.audioId) {
        openDraft(read.value, true);
        return { ok: true, value: undefined };
      }
      const result = await restore(read.value, true, match);
      if (!result.ok) return result;
      recovered();
      return { ok: true, value: undefined };
    });
  }, [waiting, authorization, session?.ready, c.queuePending, c.busy]);

  return {
    waiting, draft, quality, setQuality, close: () => setDraft(undefined),
    authorize: () => void c.act(() => window.desktop.openAccess({ url: task.info.url }), ({ requestId }) => {
      if (task.info.captured) {
        c.prepare(task, true);
        c.setAccessUrl(task.info.url);
      } else setWaiting(requestId);
    }),
    readFormats: () => {
      if (task.recovery !== 'public' && (task.recovery !== 'session' || !session?.ready) || task.info.captured) c.prepare(task, true);
      else {
        const useSession = task.recovery === 'session';
        void c.act(() => inspect(useSession), info => openDraft(info, useSession));
      }
    },
    confirm: () => {
      if (!draft) return;
      const option = draft.info.qualities.find(value => value.id === quality);
      if (task.mode !== 'audio' && !option) return;
      void c.act(() => restore(draft.info, draft.useSession, option), recovered);
    },
  };
}

function TaskIssue({ task, c, network, trashName, remove, confirmRemaining }: {
  task: TaskRecord; c: Controller; network: () => void; trashName: string; remove(): void; confirmRemaining(): void;
}) {
  const repair = useTaskRepair(task, c);
  const networkFailure = canRetryNetwork(task);
  const paused = task.status === 'interrupted' || task.status === 'cancelled';
  const partialDeletion = task.error?.code === 'OUTPUT_DELETE_PARTIAL';
  const format = formatCodes.includes(task.error?.code ?? '');
  const directoryIssue = ['DIRECTORY', 'PERMISSION', 'ENOSPC'].includes(task.error?.code ?? '');
  const authorize = !directoryIssue && task.status === 'awaitingInput' && isAccessPlatform(task.info.platform)
    && (!format && (task.recovery === 'session' || task.info.platform === 'wechat' || authCodes.includes(task.error?.code ?? '')));
  const title = directoryIssue ? '请检查保存位置' : task.trashed ? `成品已移入${trashName}`
    : partialDeletion ? `部分成品已移入${trashName}` : authorize ? '需要网页授权'
    : networkFailure ? '网络中断' : format ? '需要确认画质'
      : paused ? '已暂停' : task.status === 'awaitingInput' ? '需要重新准备来源' : '下载未完成';
  const message = repair.waiting ? '在网页登录窗口完成授权后，将自动准备此任务。'
    : task.trashed ? '可用保留的恢复文件再次发布。' : task.error?.message || (paused ? '恢复后将尽量使用本地断点。' : task.detail);
  const disabled = c.queuePending || c.busy;
  const retry = (action: 'retryNow' | 'retry') => void c.act(() => window.desktop.taskAction({ id: task.id, action }), () => c.focusTask(task.id));
  return <section className="task-issue">
    <div className="task-issue-content">
      <div><strong>{title}</strong>{message && <p>{message}</p>}</div>
      <div className="task-buttons">
        {directoryIssue && !task.outputs.length && <button className="primary" disabled={disabled}
          onClick={() => void c.act(() => window.desktop.retryInDirectory(task.id), changed => { if (changed) c.focusTask(task.id); })}>
          更换保存位置并继续</button>}
        {partialDeletion ? <button disabled={disabled} onClick={confirmRemaining}>将剩余成品移入{trashName}</button>
          : directoryIssue ? <button disabled={disabled} onClick={() => retry('retryNow')}>重试原位置</button>
          : authorize ? <button className="primary" disabled={disabled} onClick={repair.authorize}>
          {task.info.platform === 'wechat' ? '授权元宝并继续' : '网页授权并继续'}
        </button> : format ? <button className="primary" disabled={disabled} onClick={repair.readFormats}>重新选择画质</button>
          : task.status === 'awaitingInput' ? <button className="primary" disabled={disabled} onClick={() => c.prepare(task, true)}>重新准备来源</button>
            : <button className="primary" disabled={c.queuePending} onClick={() => retry('retryNow')}>{paused || networkFailure ? '断点续传' : '立即重试'}</button>}
        {networkFailure && <button onClick={network}>检查代理</button>}
        {paused && <button onClick={() => retry('retry')} disabled={c.queuePending}>重新排队</button>}
        {!partialDeletion && !authorize && !format && task.status === 'failed' && !networkFailure &&
          <button disabled={disabled} onClick={() => c.prepare(task, true)}>重新准备来源</button>}
        {task.status !== 'done' && <button className="ghost" disabled={c.queuePending} onClick={remove}>移除</button>}
      </div>
    </div>
    {repair.draft && <div className="task-format-repair">
      {task.mode !== 'audio' && <label>恢复画质<select value={repair.quality} onChange={e => repair.setQuality(e.target.value)}>
        <option value="">请选择画质</option>
        {repair.draft.info.qualities.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select></label>}
      <button className="primary" disabled={disabled || (task.mode !== 'audio' && !repair.quality) ||
        (task.mode !== 'video' && !repair.draft.info.audioId)} onClick={repair.confirm}>确认画质并继续</button>
      <button className="ghost" disabled={disabled} onClick={() => c.prepare(task, true)}>调整输出选项</button>
      <button className="ghost" onClick={repair.close}>取消</button>
    </div>}
  </section>;
}

function TaskMenu({ children }: { children: (close: () => void) => ReactNode }) {
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  const close = () => {
    if (menu.current?.matches(':popover-open')) menu.current.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (menu.current && event.target instanceof Node && menu.current.contains(event.target)) return;
      if (menu.current?.matches(':popover-open')) menu.current.hidePopover();
    };
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    return () => { window.removeEventListener('resize', dismiss); window.removeEventListener('scroll', dismiss, true); };
  }, [open]);
  function toggle() {
    const popup = menu.current, anchor = trigger.current;
    if (!popup || !anchor) return;
    if (popup.matches(':popover-open')) { close(); return; }
    popup.showPopover();
    const rect = anchor.getBoundingClientRect();
    const width = popup.offsetWidth, height = popup.offsetHeight;
    const top = rect.bottom + height + 8 < window.innerHeight ? rect.bottom + 5 : Math.max(6, rect.top - height - 5);
    popup.style.left = `${Math.max(6, rect.right - width)}px`;
    popup.style.top = `${top}px`;
    popup.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }
  return <>
    <button ref={trigger} className="ghost task-overflow" aria-label="更多操作" title="更多操作" aria-controls={id}
      aria-expanded={open} onClick={toggle}>···</button>
    <div ref={menu} id={id} className="task-menu" popover="auto" role="group" aria-label="任务操作"
      onToggle={e => setOpen(e.currentTarget.matches(':popover-open'))} onKeyDown={e => { if (e.key === 'Escape') close(); }}>
      {children(close)}
    </div>
  </>;
}

function TaskOutputActions({ task, c, files, index, windows, trashName, confirm, remove }: {
  task: TaskRecord; c: Controller; files: FileActions; index: number; windows: boolean;
  trashName: string; confirm(): void; remove(): void;
}) {
  const showInFolder = windows ? '在资源管理器中显示' : '在 Finder 中显示';
  return <>
    {index >= 0 && <>
      <button className="soft" onClick={() => void files.file({ output: index })}><Icon name="play" size={14} />播放</button>
      <button title={showInFolder} onClick={() => void files.file({ output: index, operation: 'reveal' })}>{windows ? '打开位置' : 'Finder'}</button>
    </>}
    <TaskMenu>{close => <>
      {index >= 0 && <button className="ghost" onClick={() => { close(); void files.file({ output: index, operation: 'copy' }); }}>复制文件路径</button>}
      {!task.trashed && task.outputs.map((path, output) => output !== index && <button className="ghost" key={path}
        onClick={() => { close(); void files.file({ output }); }}>{path.endsWith('.srt') ? `打开字幕 ${path.split('.').at(-2) ?? ''}` : '播放音频'}</button>)}
      <button className="ghost" onClick={() => { close(); void files.file({ source: true }); }}>查看来源</button>
      <button className="ghost" disabled={c.busy} onClick={() => { close(); c.prepare(task); }}>重新下载</button>
      {task.directory && <>
        <button className="ghost" onClick={() => { close(); void files.file(); }}>打开文件夹</button>
        {task.outputs.length > 0 && <button className="ghost" onClick={() => { close(); void files.relink(); }}>关联移动后的文件夹</button>}
        <button className="ghost" onClick={() => { close(); void files.clear(); }}>清理此任务恢复文件</button>
      </>}
      {!task.trashed && task.outputs.length > 0 && <button className="ghost task-danger" onClick={() => { close(); confirm(); }}>成品移入{trashName}</button>}
      <button className="ghost" onClick={() => { close(); remove(); }}>删除记录</button>
    </>}</TaskMenu>
  </>;
}

export function TaskCard({ task, c, network }: { task: TaskRecord; c: Controller; network: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const files = useTaskFiles(task.id, c);
  const windows = c.state.platform === 'win32';
  const trashName = windows ? '回收站' : '废纸篓';
  const active = ['running', 'cancelling'].includes(task.status) || c.state.queue?.activeIds?.includes(task.id);
  const queued = task.status === 'queued';
  const done = task.status === 'done' && !task.trashed;
  const issue = !active && !queued && !done;
  const media = task.trashed ? -1 : task.outputs.findIndex(path => !path.endsWith('.srt'));
  const quality = task.info.qualities.find(q => q.id === task.qualityId);
  const verified = done && task.outputs.length > 0 && task.outputs.every(path => !!task.checksums?.[path.split(/[/\\]/).at(-1) ?? '']);
  const waiting = c.state.queue?.tasks.filter(isReorderable) ?? [], position = waiting.findIndex(value => value.id === task.id);
  const action = (input: Omit<TaskAction, 'id'>) => void c.act(() => window.desktop.taskAction({ ...input, id: task.id }));
  const remove = () => action({ action: 'remove' });
  return <article tabIndex={-1} className={`task-card ${task.status}`} data-task-id={task.id}>
    <Thumbnail info={task.info} mode={task.mode} />
    <div className="task-body">
      <div className="task-heading">
        <div className="task-heading-copy">
          <h3 title={task.info.title}>{task.info.title}</h3>
          <div className="task-meta">
            <span className="task-platform">{platformName(task.info.platform)}</span>
            {task.info.uploader && <span className="task-author" title={task.info.uploader}>{task.info.uploader}</span>}
            {task.mode !== 'audio' && <span className="task-chip" title={task.actual?.height ? `${task.actual.width ?? '—'} × ${task.actual.height}` : undefined}>{quality?.label ?? '原始画质'}</span>}
            <span className="task-chip">{outputExtension(task).toUpperCase()}{task.mode === 'both' ? ` + ${audioExtension(task).toUpperCase()}` : ''}</span>
            {task.subtitleTracks?.length ? <span className="task-chip" title={task.subtitleTracks.join('、')}>{task.subtitles === 'embed' ? '内封字幕' : 'SRT 字幕'}</span> : null}
            {task.outputBytes ? <span>{formatBytes(task.outputBytes)}</span> : null}
            {verified && <span className="task-verified"><Icon name="check" size={13} />已校验</span>}
          </div>
        </div>
        <div className="task-actions">
          {active ? <button className="soft" disabled={task.status !== 'running' || c.queuePending} onClick={() => action({ action: 'pause' })}>
            {task.status === 'cancelling' ? '正在暂停' : '暂停'}
          </button> : queued ? <>
            <span className="task-state" role="status">{task.held ? '等候开始' : '排队中'}</span>
            <button className="soft" disabled={position <= 0 || c.queuePending} onClick={() => action({ action: 'move', position: 0 })}>优先</button>
            <button className="ghost" disabled={c.queuePending} onClick={remove}>移除</button>
          </> : <>
            {issue && <span className="task-state" role="status">需处理</span>}
            {(done || task.outputs.length > 0 || task.directory && task.status !== 'awaitingInput') &&
              <TaskOutputActions task={task} c={c} files={files} index={media} windows={windows} trashName={trashName}
                confirm={() => setConfirm(true)} remove={remove}/>}
          </>}
        </div>
      </div>
      {active && <TaskProgress task={task} />}
      {issue && <TaskIssue task={task} c={c} network={network} trashName={trashName} remove={remove} confirmRemaining={() => setConfirm(true)} />}
      {files.fileIssue && <TaskFileRecovery issue={files.fileIssue} openFolder={() => void files.file()} relink={() => void files.relink()} />}
      {confirm && <TaskFileManagement trashName={trashName} disabled={c.queuePending} onCancel={() => setConfirm(false)}
        onConfirm={keep => void files.trash(keep, () => setConfirm(false))} />}
      {files.message && <p className="task-note" role="status">{files.message}</p>}
    </div>
  </article>;
}
