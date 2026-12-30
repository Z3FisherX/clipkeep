import { useState } from 'react';
import type { Controller } from '../../useDownloader';

export function PrivacySettings({ c }: { c: Controller }) {
  const [confirm, setConfirm] = useState(false), [cleared, setCleared] = useState(false);
  return <section className="settings-section">
    <h3>下载记录</h3>
    <p>清理已结束的记录、备份、恢复文件及不再使用的封面，会保留成品和等待中的任务。</p>
    <button className="settings-danger" disabled={c.queuePending || confirm}
      onClick={() => { setConfirm(true); setCleared(false); }}>清空历史与备份</button>
    {confirm && <div className="settings-confirmation">
      <p>清空后，拾片将无法从历史记录找回这些下载。</p>
      <div className="settings-actions">
        <button className="settings-danger" disabled={c.queuePending} onClick={() => void c.act(
          () => window.desktop.taskAction({ action: 'clearHistory' }), () => { setConfirm(false); setCleared(true); },
        )}>确认清空历史与备份</button>
        <button className="ghost" onClick={() => setConfirm(false)}>保留历史与备份</button>
      </div>
    </div>}
    {cleared && <p role="status">历史、备份与对应恢复文件已清理，成品继续保留。</p>}
  </section>;
}
