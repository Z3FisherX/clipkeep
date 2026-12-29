import { useState } from 'react';
import { useSettingsRead } from './useSettingsRead';

export function QuickShortcutSetting({ active }: { active: boolean }) {
  const status = useSettingsRead(() => window.desktop.getQuickShortcut(), active);
  const [pending, setPending] = useState<boolean>();
  const [error, setError] = useState('');
  const change = async (enabled: boolean) => {
    setPending(enabled); setError('');
    try {
      const result = await window.desktop.setQuickShortcut(enabled);
      if (result.ok) { status.setValue(result.value); if (status.error) await status.refresh(); }
      else setError(result.error.message);
    } catch { setError('无法保存快捷键设置，请稍后重试'); }
    finally { setPending(undefined); }
  };
  return <section className="settings-section"><h3>快速下载</h3>
    <label><input type="checkbox" checked={pending ?? !!status.value} disabled={pending !== undefined || status.loading}
      onChange={event => void change(event.target.checked)} />启用全局快捷键 Command + Shift + D</label>
    <p>拾片运行时，在其他应用复制链接后按快捷键即可下载。仅在主动触发时读取剪贴板。</p>
    {(error || status.error) && <p role="alert">{error || status.error}</p>}
  </section>;
}
