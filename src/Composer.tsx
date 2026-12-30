import { useRef } from 'react';
import { extractLinks } from '../shared/batch';
import { readClip } from '../shared/media';
import { platformFromInput, platformName } from '../shared/platforms';
import { Icon } from './Icons';
import { DefaultOptions, Privacy } from './Options';
import { ReadRecovery } from './ReadRecovery';
import { VideoPreview } from './Status';
import { WebAccess } from './access/WebAccess';
import { quickItems, mayHavePlaylist, type QuickItem } from './features/quick/quickModel';
import type { QuickDownloads } from './features/quick/useQuickDownloads';
import type { Controller } from './useDownloader';
import './composer.css';

interface Props {
  c: Controller;
  quick: QuickDownloads;
  playlist(item: QuickItem): void;
}

export function Composer({ c, quick, playlist }: Props) {
  const reading = useRef(false);
  const links = c.url.match(/https?:\/\//gi)?.length ?? 0;
  const multi = links > 1;
  const empty = !c.url.trim();
  const platform = c.info?.platform ?? platformFromInput(c.url);
  const unavailable = c.state.tools.length !== 4 || !c.state.tools.every(tool => tool.ready);
  const locked = c.busy || quick.busy;
  const manual = !!c.recovering || c.useBrowser || c.useSession;
  const allowPreview = !empty && !multi && !c.info;
  const allowDownload = !c.info && !manual;
  const download = () => quick.start(empty ? undefined : c.url);
  const preview = async () => {
    if (locked || unavailable || reading.current) return;
    reading.current = true;
    try {
      // Preserve service-side link errors for a single malformed link.
      let url: string | undefined;
      try { [url] = extractLinks(c.url); } catch { /* handled by standard inspection */ }
      const prefs = c.state.preferences;
      if (url && prefs && !c.recovering && !c.useSession && mayHavePlaylist(url)) {
        const entries = await c.inspectPlaylist(url);
        if (!entries) return;
        if (entries.length) {
          const [item] = quickItems(url, { ...prefs, mode: c.mode, encoding: c.encoding });
          playlist({ ...item, entries, problem: 'choose', state: 'ready' });
          return;
        }
      }
      c.read();
    } finally { reading.current = false; }
  };

  const showParts = async () => {
    const prefs = c.state.preferences;
    if (!c.info || !prefs || locked) return;
    const quality = c.mode === 'audio' ? undefined : c.info.qualities.find(option => option.id === c.quality);
    if (c.mode !== 'audio' && !quality) {
      c.setError({ code: 'FORMAT', message: '请先选择预览清晰度' });
      return;
    }
    let clip: ReturnType<typeof readClip>;
    try { clip = readClip(c.clip); }
    catch (error) {
      c.setError({ code: 'CLIP', message: error instanceof Error ? error.message : '请检查起止时间' });
      return;
    }
    const url = new URL(c.info.url);
    url.searchParams.delete('p');
    const entries = await c.inspectPlaylist(url.href);
    if (!entries) return;
    if (!entries.length) { c.setError({ code: 'PLAYLIST_EMPTY', message: '当前视频没有其他分P' }); return; }
    const [item] = quickItems(c.url, {
      ...prefs, mode: c.mode, encoding: c.encoding, subtitles: c.subtitles ?? prefs.subtitles ?? 'none',
    });
    playlist({ ...item, entries, clip, requestedQuality: quality, useBrowser: c.useBrowser, problem: 'choose', state: 'ready' });
  };

  return <section className="composer" aria-label="新建下载"
    onDragOver={event => {
      if (event.dataTransfer.types.includes('text/uri-list') || event.dataTransfer.types.includes('text/plain')) {
        event.preventDefault();
        event.dataTransfer.dropEffect = locked ? 'none' : 'copy';
      }
    }}
    onDrop={event => {
      event.preventDefault();
      const url = event.dataTransfer.getData('text/uri-list').split(/\r?\n/).filter(line => line && !line.startsWith('#')).join('\n')
        || event.dataTransfer.getData('text/plain');
      if (!locked && /https?:\/\//i.test(url)) c.setUrl(url);
    }}>
    <form className="composer-row" onSubmit={event => {
      event.preventDefault();
      if (allowDownload && !locked && !unavailable) void download();
    }}>
      <label className="composer-link" htmlFor="url"><Icon name="link" size={17} />
        {!multi && platform && (platform !== 'generic' || c.info) && <span>{platformName(platform)}</span>}
      </label>
      <textarea id="url" aria-label="视频链接" rows={multi ? Math.min(3, links) : 1} value={c.url}
        onChange={event => c.setUrl(event.target.value)} disabled={locked} placeholder="粘贴链接或分享文案，最多 50 条"
        autoComplete="off" spellCheck={false} onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (locked || unavailable) return;
          if (allowPreview && (event.altKey || manual)) void preview();
          else if (allowDownload) void download();
        }} />
      {allowPreview && <button type="button" className="ghost" disabled={locked || unavailable} onClick={() => void preview()}>
        {c.state.inspecting && !quick.busy ? '正在读取…' : '预览选项'}
      </button>}
      {allowDownload && <button className="primary" type="submit" disabled={locked || unavailable}>
        <Icon name="download" size={17} />{empty ? '粘贴并下载' : '开始下载'}
      </button>}
    </form>
    <DefaultOptions c={c} disabled={locked} />
    {!!c.url.trim() && !multi && <details className="source-access"
      open={platform === 'wechat' || c.useBrowser || c.useSession || !!c.accessUrl || undefined}>
      <summary>登录与访问</summary>
      <WebAccess c={c} />
      <Privacy c={c} />
    </details>}
    {c.state.inspecting && !quick.busy && <div className="composer-inline-actions composer-reading" role="status">
      正在读取视频信息
      <button className="ghost" onClick={() => void c.cancelRead()}>取消读取</button>
    </div>}
    {c.recovering && <div className="composer-inline-actions composer-reading">
      正在更新任务来源
      <button className="ghost" onClick={c.clearRecovery} disabled={locked}>改为新任务</button>
    </div>}
    <VideoPreview c={c} showParts={platform === 'bilibili' && !c.recovering && /[?&]p=/.test(c.url)
      ? showParts : undefined} />
    <ReadRecovery c={c} />
  </section>;
}
