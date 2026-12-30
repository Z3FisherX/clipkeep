import { useState } from 'react';
import { useSettingsRead } from './useSettingsRead';
import { SettingRow, SettingSwitch } from './PreferenceControls';

export function QuickShortcutSetting({ active, shortcut }: { active: boolean; shortcut: string }) {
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
  const title = '启用全局快捷键 ' + shortcut;
  return <>
    <SettingRow title={title} note="在其他应用复制链接后，按快捷键下载。只在主动触发时读取剪贴板。">
      <SettingSwitch label={title} checked={pending ?? !!status.value} disabled={pending !== undefined || status.loading}
        change={value => void change(value)} />
    </SettingRow>
    {(error || status.error) && <p className="settings-alert" role="alert">{error || status.error}</p>}
  </>;
}
