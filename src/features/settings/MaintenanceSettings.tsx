import { useState } from 'react';
import type { Controller } from '../../useDownloader';
import type { MaintenanceReport } from '../../../shared/maintenance';
import { useSettingsRead } from './useSettingsRead';

export function MaintenanceSettings({ c, active }: { c: Controller; active: boolean }) {
  const [confirm, setConfirm] = useState(false), [exported, setExported] = useState(false);
  const { value: report, setValue: setReport, error, loading } = useSettingsRead<MaintenanceReport>(() => window.desktop.maintenance('status'), active);
  const busy = c.queuePending || c.busy || !!c.state.queue?.activeId;
  return <section className="settings-section">
    <div className="settings-heading"><div><h3>版本与更新</h3>
      {report && <p>拾片 {report.applicationVersion} · {report.platform === 'win32' ? 'Windows' : 'macOS'} {report.architecture}{!report.packaged && ' · 开发版'}</p>}
      {loading && <p role="status">正在读取版本…</p>}
    </div><button className="primary" disabled={busy} onClick={() => void c.act(() => window.desktop.maintenance('check'), setReport)}>检查更新</button></div>
    {error && <p role="alert" className="settings-alert">{error}</p>}
    {report?.message && <p role="status">{report.message}</p>}
    {report?.application && <details className="settings-details"><summary>应用 {report.application.version} 更新说明</summary>
      <p className="release-notes">{report.application.notes}</p>
      {report.application.sha256 && <button disabled={busy} onClick={() => void c.act(() => window.desktop.maintenance('prepareApp'), setReport)}>下载并校验应用安装包</button>}
    </details>}
    {report?.parser && <details className="settings-details"><summary>解析工具 {report.parser.version} 更新说明</summary>
      <p className="release-notes">{report.parser.notes}</p>
      <p className="checksum">{report.parser.sha256 && <code>SHA256 {report.parser.sha256}</code>}</p>
      <button disabled={busy || !report.parser.sha256} onClick={() => setConfirm(true)}>升级到 {report.parser.version}</button>
    </details>}
    {confirm && <div className="settings-confirmation"><p>校验官方文件和本机运行后切换，保留原版本以便回退。</p>
      <div className="settings-actions">
        <button className="primary" disabled={busy} onClick={() => void c.act(() => window.desktop.maintenance('upgrade'), value => { setReport(value); setConfirm(false); })}>确认升级解析工具</button>
        <button className="ghost" onClick={() => setConfirm(false)}>保留当前版本</button>
      </div>
    </div>}
    <div className="settings-actions">
      {report?.rollbackAvailable && <button disabled={busy} onClick={() => void c.act(() => window.desktop.maintenance('rollback'), setReport)}>回退解析工具</button>}
      <button onClick={() => void c.act(() => window.desktop.exportDiagnostics(), setExported)}>导出脱敏诊断</button>
      <button className="ghost" onClick={() => void c.act(() => window.desktop.openHelp('application'))}>官方发行页</button>
      <button className="ghost" onClick={() => void c.act(() => window.desktop.openHelp('licenses'))}>第三方许可</button>
    </div>
    {exported && <p role="status">已导出版本、工具状态、任务数量及故障代码。</p>}
  </section>;
}
