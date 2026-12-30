import { useEffect, useRef, useState } from 'react';
import type { Controller } from '../../useDownloader';
import type { Preferences } from '../../../shared/tasks';
import { ToolPreparation, toolNames, toolsReady } from './ToolPreparation';
import { StorageSettings } from './StorageSettings';
import { MaintenanceSettings } from './MaintenanceSettings';
import { QuickShortcutSetting } from './QuickShortcutSetting';
import { PrivacySettings } from './PrivacySettings';
import { FormatSettings } from './FormatSettings';
import { NetworkSettings } from './NetworkSettings';
import { SettingRow, SettingSelect, SettingSwitch } from './PreferenceControls';
import { Icon } from '../../Icons';
import appIcon from '../../../assets/brand/clipkeep-mark-128.png';
import './settings.css';

const categories = [
  ['general', '通用'], ['format', '下载与格式'], ['network', '网络与会话'],
  ['storage', '存储与隐私'], ['tools', '引擎与更新'],
] as const;
export type SettingsCategory = typeof categories[number][0];

function GeneralSettings({ c }: { c: Controller }) {
  const pending = c.queuePending, prefs = c.state.preferences;
  const save = (value: Partial<Preferences>) => void c.act(() => window.desktop.preferences(value));
  return <section className="settings-section"><h3>通用</h3>
    <SettingRow title="应用外观">
      <SettingSelect label="应用外观" value={prefs?.theme ?? 'system'} disabled={pending}
        options={ [['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']] } change={value => save({ theme: value })} />
    </SettingRow>
    <QuickShortcutSetting active shortcut={c.state.platform === 'win32' ? 'Ctrl+Shift+D' : '⌘⇧D'} />
    <SettingRow title="关闭窗口后继续下载" note={c.state.platform === 'win32' ? '下载期间最小化到任务栏。' : '下载期间在后台运行，可从 Dock 返回。'}>
      <SettingSwitch label="关闭窗口后继续下载" checked={prefs?.background !== false} disabled={pending} change={value => save({ background: value })} />
    </SettingRow>
    <SettingRow title="任务完成与失败通知" note="批量任务会汇总通知。">
      <SettingSwitch label="任务完成与失败通知" checked={prefs?.notifications !== false} disabled={pending} change={value => save({ notifications: value })} />
    </SettingRow>
    <SettingRow title="界面密度">
      <SettingSelect label="界面密度" value={prefs?.density ?? 'standard'} disabled={pending}
        options={ [['standard', '标准'], ['comfortable', '舒适']] } change={value => save({ density: value })} />
    </SettingRow>
  </section>;
}

export function Settings({ c, initial, close }: { c: Controller; initial: SettingsCategory; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), body = useRef<HTMLDivElement>(null);
  const [category, setCategory] = useState(initial);
  useEffect(() => {
    const current = dialog.current;
    if (current && !current.open) current.showModal();
    return () => { if (current?.open) current.close(); };
  }, []);
  useEffect(() => { setCategory(initial); }, [initial]);
  return <dialog ref={dialog} className="settings-modal" aria-labelledby="settings-title" onCancel={event => { event.preventDefault(); close(); }}>
    <header className="settings-header">
      <h2 id="settings-title">偏好设置</h2><button className="soft" type="button" onClick={close}>完成</button>
    </header>
    <div className="settings-frame">
      <nav className="settings-nav" aria-label="设置分类">
        {categories.map(([id, name]) => <button type="button" className={category === id ? 'soft' : 'ghost'} aria-current={category === id ? 'true' : undefined}
          key={id} onClick={() => { body.current?.scrollTo(0, 0); setCategory(id); }}>{name}</button>)}
      </nav>
      <div className="settings-body" ref={body}>
        {c.error && <div className="settings-alert" role="alert">{c.error.message}</div>}
        {c.queuePending && <span className="settings-pending" role="status">正在保存…</span>}
        {category === 'general' && <GeneralSettings c={c} />}
        {category === 'format' && <FormatSettings c={c} />}
        {category === 'network' && <NetworkSettings c={c} />}
        {category === 'storage' && <><StorageSettings c={c} active /><PrivacySettings c={c} /></>}
        {category === 'tools' && <><ToolPreparation c={c} /><MaintenanceSettings c={c} active /></>}
      </div>
    </div>
  </dialog>;
}

export function Onboarding({ c, settings }: { c: Controller; settings: () => void }) {
  const ready = toolsReady(c.state.tools);
  const checking = !c.state.tools.length || c.busy;
  return <main className="onboarding" aria-label="首次准备">
    <section className="onboarding-card">
      <header><img src={appIcon} alt="" width={52} height={52} />
        <h2>{ready ? '拾片已准备就绪' : '准备拾片'}</h2>
        <p>{ready ? '选好保存位置，即可开始下载视频与音频。' : '拾片会自动检查随附组件。'}</p></header>
      <div className="onboarding-progress" role="status">
        <span>{checking ? '正在检查组件…' : ready ? '运行检查通过' : '部分组件需要检查'}</span>
        <progress max={toolNames.length} value={c.state.tools.filter(tool => tool.ready).length} aria-label="组件准备进度" />
        <ul>{toolNames.map(name => {
          const tool = c.state.tools.find(item => item.name === name);
          return <li key={name}><span>{name === 'node' ? 'JavaScript 运行环境' : name}</span>
            <span className={tool?.ready ? 'settings-ok' : ''}>{tool?.ready ? <><Icon name="check" size={14} />已就绪</> : checking ? '检查中' : '未就绪'}</span></li>;
        })}</ul>
      </div>
      <div className="onboarding-directory">
        <div><strong>默认保存位置</strong><span title={c.state.saveDirectory}>{c.state.saveDirectory || '正在读取…'}</span></div>
        <button onClick={() => void c.choose()} disabled={c.busy}>更改…</button>
      </div>
      {c.error && <p role="alert" className="settings-alert">{c.error.message}</p>}
      {!checking && !ready && <p>请重新检查或在引擎设置中查看缺少的组件。安装包缺少组件时，可重新解压完整安装包。</p>}
      <footer>
        <button className="ghost" type="button" onClick={settings}>引擎设置</button>
        {ready ? <button className="primary" type="button" disabled={c.queuePending || !c.state.saveDirectory}
          onClick={() => void c.act(() => window.desktop.preferences({ initialized: true }))}>开始使用拾片 <Icon name="arrow" size={16} /></button>
          : <button className="primary" type="button" onClick={() => void c.check()} disabled={checking}>重新检查</button>}
      </footer>
    </section>
  </main>;
}
