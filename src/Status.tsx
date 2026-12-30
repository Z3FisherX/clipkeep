import type { Controller } from './useDownloader';
import { platformName } from '../shared/platforms';
import { OutputOptions, previewSize } from './Options';
import { Thumbnail, durationText } from './Thumbnail';

export function VideoPreview({ c, showParts }: { c: Controller; showParts?: () => Promise<void> }) {
  if (!c.info) return null;
  const info = c.info;
  const selected = info.qualities.find(q => q.id === c.quality);
  const clipConflict = !!c.clip.trim() && c.encoding === 'original'
    && (c.mode !== 'audio' || !(c.recovering?.audioFormat ?? c.state.preferences?.audioFormat));
  const disabled = clipConflict || c.busy || (c.mode === 'audio' ? !info.audioId
    : !selected || !selected.height && !c.originalConfirmed || c.mode === 'both' && !info.audioId);
  return <section className="video-preview" aria-label="视频信息">
    <div className="preview-overview">
      <Thumbnail info={info} mode={c.mode} />
      <div className="preview-copy">
        <h2 title={info.title}>{info.title}</h2>
        <p>{[platformName(info.platform), info.uploader, durationText(info.duration), previewSize(c)].filter(Boolean).join(' · ')}</p>
      </div>
      <button className="ghost preview-dismiss" type="button" onClick={c.closePreview} aria-label="关闭预览" disabled={c.busy}>×</button>
    </div>
    <OutputOptions c={c} />
    <div className="preview-actions">
      {clipConflict ? <small role="alert">精准裁剪需选择「兼容播放」或清空时间片段</small>
        : c.encoding === 'original' && c.mode !== 'audio' && <small>保留原编码以 MKV 保存</small>}
      {showParts && <button className="soft" type="button" disabled={c.busy} onClick={() => void showParts()}>查看全部分P</button>}
      <button className="ghost" type="button" disabled={c.busy} onClick={c.read}>重新读取</button>
      <button type="button" disabled={disabled} onClick={() => void c.add()}>{c.recovering ? '更新任务来源' : '仅加入队列'}</button>
      <button className="primary" type="button" disabled={disabled} onClick={() => void c.start()}>开始下载</button>
    </div>
  </section>;
}
