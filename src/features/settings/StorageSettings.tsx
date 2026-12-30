import { useState } from 'react';
import type { Controller } from '../../useDownloader';
import { formatBytes, type StorageUsage } from '../../../shared/files';
import { useSettingsRead } from './useSettingsRead';
import { SettingRow, SettingSelect } from './PreferenceControls';

export function StorageSettings({ c, active }: { c: Controller; active: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const { value: usage, refresh, error, loading } = useSettingsRead<StorageUsage>(() => window.desktop.storage(), active, c.state.queue?.historyVersion);
  const cleanup = (expiredOnly: boolean) => void c.act(() => window.desktop.cleanRecovery({ expiredOnly }), () => { setConfirm(false); void refresh(); });
  const total = usage ? usage.outputBytes + usage.reclaimableBytes + usage.freeBytes : 0;
  const percent = (bytes: number) => total > 0 ? String(bytes * 100 / total) + '%' : '0%';
  return <section className="settings-section">
    <div className="settings-heading"><h3>磁盘与恢复文件</h3>
      <button className="ghost" disabled={loading} onClick={() => void refresh()}>刷新磁盘占用</button></div>
    {error && <p role="alert" className="settings-alert">{error}</p>}
    {loading && !usage && <p role="status">正在读取磁盘占用…</p>}
    {usage && <>
      <p role="status" className="storage-totals"><span>成品 {formatBytes(usage.outputBytes)}</span> · <span>恢复文件 {formatBytes(usage.recoveryBytes)}</span> · <span>清理预计释放 {formatBytes(usage.reclaimableBytes)}</span> · <span>可用 {formatBytes(usage.freeBytes)}</span></p>
      <div className="storage-bar" aria-hidden="true">
        <span className="storage-used" style={{ width: percent(usage.outputBytes) }} />
        <span className="storage-recovery" style={{ width: percent(usage.reclaimableBytes) }} />
      </div>
      <div className="storage-legend" aria-hidden="true"><span>已保存成品</span><span>可清理恢复文件</span><span>磁盘可用</span></div>
    </>}
    <SettingRow title="恢复文件保留" note="恢复文件可用于续传及补齐双输出。选择任务结束即清理时，暂停的任务仍保留断点。">
      <SettingSelect label="恢复文件保留" disabled={c.queuePending} value={String(c.state.preferences?.retentionDays ?? 7)}
        options={ [['0', '任务结束即清理'], ['7', '7 天'], ['30', '30 天']] }
        change={value => void c.act(() => window.desktop.preferences({ retentionDays: Number(value) }))} />
    </SettingRow>
    <div className="settings-actions">
      <button disabled={c.queuePending || confirm} onClick={() => cleanup(true)}>清理过期恢复文件</button>
      <button disabled={c.queuePending || confirm} onClick={() => setConfirm(true)}>清理全部恢复文件</button>
    </div>
    {confirm && <div className="settings-confirmation"><p>清理后保留成品，重试时需要重新下载。正在下载的任务不受影响。</p>
      <div className="settings-actions"><button className="settings-danger" disabled={c.queuePending} onClick={() => cleanup(false)}>确认清理恢复文件</button>
        <button className="ghost" onClick={() => setConfirm(false)}>保留恢复文件</button></div></div>}
  </section>;
}
