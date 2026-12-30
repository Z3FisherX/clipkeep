import type { MediaOptions, QualityPolicy } from '../shared/tasks';
import type { Controller } from './useDownloader';
import { formatBytes, estimateSpace } from '../shared/files';
import { Icon } from './Icons';
import { platformFromInput, supportsBrowserAuth } from '../shared/platforms';

const modes = [['video', '视频'], ['audio', '纯音频'], ['both', '双份']] as const;

export function ModeControl({ c, disabled }: { c: Controller; disabled: boolean }) {
  return <div className="mode-segments" role="group" aria-label="保存内容">
    {modes.map(([mode, label]) => <button className={c.mode === mode ? 'soft' : 'ghost'} key={mode} aria-pressed={c.mode === mode}
      disabled={disabled || (!!c.info && ((mode !== 'video' && !c.info.audioId) || (mode !== 'audio' && !c.info.qualities.length)))}
      onClick={() => c.setMode(mode)}>{label}</button>)}
  </div>;
}
type SubtitlePolicy = NonNullable<MediaOptions['subtitles']>;
function SubtitleSelect({ label, value, onChange, disabled }: {
  label: string; value: SubtitlePolicy; onChange(value: SubtitlePolicy): void; disabled: boolean;
}) {
  return <select aria-label={label} value={value} onChange={event => onChange(event.target.value as SubtitlePolicy)} disabled={disabled}>
    <option value="none">不下载</option><option value="bilingual">中英外挂 SRT</option><option value="embed">内封字幕</option>
  </select>;
}
export function DefaultOptions({ c, disabled }: { c: Controller; disabled: boolean }) {
  const full = c.state.saveDirectory;
  const name = full.split(/[\\/]/).filter(Boolean).at(-1) || '正在准备';
  return <div className="composer-defaults">
    <ModeControl c={c} disabled={disabled} />
    <label className="composer-default">画质
      <select aria-label="默认清晰度" value={c.state.preferences?.quality ?? '1080'} disabled={disabled || c.mode === 'audio' || !!c.recovering}
        onChange={event => void c.setPolicy(event.target.value as QualityPolicy)}>
        <option value="best">最高可用（含 4K）</option><option value="1080">最高 1080p</option><option value="720">最高 720p</option>
      </select>
    </label>
    <label className="composer-default">字幕
      <SubtitleSelect label="默认字幕" value={c.state.preferences?.subtitles ?? 'none'} onChange={value => void c.setDefaultSubtitles(value)}
        disabled={disabled || c.mode === 'audio'} />
    </label>
    <button className="ghost composer-directory" aria-label="更换目录" title={full} onClick={() => void c.choose()} disabled={disabled}>
      <Icon name="folder" size={16} />存至 <span>{name === 'Downloads' ? '下载' : name}</span>
    </button>
  </div>;
}

export function OutputOptions({ c }: { c: Controller }) {
  const info = c.info;
  if (!info) return null;
  const subtitles = c.subtitles ?? c.state.preferences?.subtitles ?? 'none';
  const selected = info.qualities.find(q => q.id === c.quality);
  const original = c.encoding === 'original';
  const audioFormat = c.recovering?.audioFormat ?? c.state.preferences?.audioFormat;
  return <div className="preview-fields">
    <label>清晰度
      <select aria-label="清晰度" value={c.quality} onChange={e => { c.setQuality(e.target.value); c.setOriginalConfirmed(false); }} disabled={c.busy || c.mode === 'audio'}>
        <option value="">选择清晰度</option>
        {info.qualities.map(q => <option key={q.id} value={q.id}>{q.label}{q.needsConversion && !original ? ' · 本机转换' : ''}</option>)}
      </select>
    </label>
    <label>编码
      <select aria-label="输出编码" value={c.encoding} onChange={e => c.setPreviewEncoding(e.target.value === 'original' ? 'original' : 'compatible')} disabled={c.busy}>
        <option value="compatible">兼容播放{c.mode !== 'audio' ? ' · MP4' : ''}</option>
        <option value="original">保留原编码{c.mode !== 'audio' ? ' · MKV' : audioFormat ? '' : ' · MKA'}</option>
      </select>
    </label>
    <label title={info.subtitleLanguages?.join(' · ')}>字幕
      <SubtitleSelect label="字幕" value={subtitles} disabled={c.busy || c.mode === 'audio'} onChange={c.setSubtitles} />
    </label>
    {info.videoCount && <label>帖子视频
      <select aria-label="帖子视频" disabled={c.busy} value={info.videoIndex ?? 1} onChange={event => c.selectVideo(Number(event.target.value))}>
        {Array.from({ length: info.videoCount }, (_, index) => <option key={index} value={index + 1}>第 {index + 1} 条视频</option>)}
      </select>
    </label>}
    <label><span className="clip-field-caption">时间片段 <small>留空保存全片</small></span>
      <input aria-label="时间片段" aria-invalid={c.error?.code === 'CLIP' ? true : undefined} disabled={c.busy} value={c.clip} maxLength={28}
        onChange={e => { c.setClip(e.target.value); if (c.error?.code === 'CLIP') c.setError(undefined); }} placeholder="01:20 - 04:50" />
    </label>
    {selected && !selected.height && c.mode !== 'audio' && <label className="original-choice">
      <input type="checkbox" checked={c.originalConfirmed} disabled={c.busy} onChange={e => c.setOriginalConfirmed(e.target.checked)} />
      确认使用原始画质，尺寸以成品为准
    </label>}
  </div>;
}

export function previewSize(c: Controller) {
  const info = c.info;
  if (!info) return undefined;
  const bytes = info.qualities.find(q => q.id === c.quality)?.bytes;
  return bytes && c.mode !== 'audio' ? `所选画面约 ${formatBytes(bytes)}`
    : `预计预留 ${formatBytes(estimateSpace({ info, mode: c.mode, qualityId: c.quality, encoding: c.encoding }))}`;
}
export function Privacy({ c }: { c: Controller }) {
  const platform = platformFromInput(c.url);
  if (platform === 'wechat') return null;
  return <div className="composer-privacy">
    {c.state.platform === 'win32' && <p>Windows 推荐在拾片内登录平台。新版 Chrome 可能无法共享登录状态。</p>}
    <label><input className="switch" role="switch" type="checkbox" checked={c.useBrowser}
      onChange={e => c.setBrowser(e.target.checked)} disabled={c.busy || c.state.mock || !supportsBrowserAuth(platform)} />
      使用本地 Chrome 登录态</label>
    <details><summary>隐私说明</summary>
      <p>显式选择后，这一次读取和下载可使用 Chrome 默认配置的登录状态。更换链接后会关闭此选项。</p>
    </details>
  </div>;
}
