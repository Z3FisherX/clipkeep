import type { Controller } from '../../useDownloader';
import type { Preferences } from '../../../shared/tasks';
import { outputExtension } from '../../../shared/files';
import { SettingRow, SettingSelect, SettingSwitch } from './PreferenceControls';

export function FormatSettings({ c }: { c: Controller }) {
  const prefs = c.state.preferences, pending = c.queuePending;
  const save = (value: Partial<Preferences>) => void c.act(() => window.desktop.preferences(value));
  const ymd = new Date().toISOString().slice(0, 10), sep = c.state.platform === 'win32' ? '\\' : '/';
  const grouping = { task: '', platform: 'YouTube', author: '作者名', date: ymd }[prefs?.organization ?? 'task'];
  const filename = (prefs?.naming === 'date' ? ymd + ' ' : '') + '视频标题 [来源标识].' + outputExtension({
    mode: prefs?.mode ?? 'video', encoding: prefs?.encoding, audioFormat: prefs?.audioFormat,
  });
  const directory = c.state.saveDirectory.replace(/[\\/]+$/, '');
  const pathPreview = [directory, grouping, '拾片-…', filename].filter(Boolean).join(sep);
  const legacyAudio = prefs?.encoding === 'original' && !prefs.audioFormat;
  const audioOptions = [['m4a', 'M4A（AAC）'], ['mp3', 'MP3（320 kbps）'], ['flac', 'FLAC（无损）']] as const;
  return <>
    <section className="settings-section">
      <h3>下载与格式</h3>
      <SettingRow title="同时下载数">
        <SettingSelect label="同时下载数" value={String(prefs?.concurrency ?? 2)} disabled={pending}
          options={ [['1', '1 路'], ['2', '2 路（推荐）'], ['3', '3 路']] } change={value => save({ concurrency: value === '1' ? 1 : value === '3' ? 3 : 2 })} />
      </SettingRow>
      <SettingRow title="编码策略" note="原编码保留更多画质。兼容播放遇到其他编码时会转换。">
        <SettingSelect label="编码策略" value={prefs?.encoding ?? 'compatible'} disabled={pending}
          options={ [['compatible', '兼容播放 · MP4'], ['original', '原编码直存 · MKV']] } change={value => save({ encoding: value })} />
      </SettingRow>
      <SettingRow title="纯音频格式">
        <SettingSelect label="纯音频格式" value={prefs?.audioFormat ?? (legacyAudio ? 'legacy' : 'm4a')} disabled={pending}
          options={legacyAudio ? [['legacy', '保留原音轨 · MKA'], ...audioOptions] : audioOptions}
          change={value => { if (value !== 'legacy') save({ audioFormat: value }); }} />
      </SettingRow>
      <SettingRow title="默认字幕" note="有中英文字幕时优先保存。">
        <SettingSelect label="默认字幕" value={prefs?.subtitles ?? 'none'} disabled={pending}
          options={ [['none', '不保存'], ['bilingual', '中英字幕 · SRT 文件'], ['embed', '内封可开关字幕']] } change={value => save({ subtitles: value })} />
      </SettingRow>
      <SettingRow title="写入封面与作者元数据" note="有可用封面时，支持的播放器可以显示封面与作者。">
        <SettingSwitch label="写入封面与作者元数据" checked={prefs?.embedMetadata ?? false} disabled={pending} change={value => save({ embedMetadata: value })} />
      </SettingRow>
    </section>
    <section className="settings-section">
      <h3>文件保存</h3>
      <SettingRow title="文件夹组织">
        <SettingSelect label="文件夹组织" value={prefs?.organization ?? 'task'} disabled={pending}
          options={ [['task', '每个任务独立文件夹'], ['platform', '按平台'], ['author', '按作者'], ['date', '按日期']] }
          change={value => save({ organization: value })} />
      </SettingRow>
      <SettingRow title="文件命名">
        <SettingSelect label="文件命名" value={prefs?.naming ?? 'title'} disabled={pending}
          options={ [['title', '标题 + 来源标识'], ['date', '日期 + 标题 + 来源标识']] }
          change={value => save({ naming: value })} />
      </SettingRow>
      <div className="settings-path"><span>保存路径示例</span><code title={pathPreview}>{pathPreview}</code></div>
    </section>
  </>;
}
