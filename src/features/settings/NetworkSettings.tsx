import { useState } from 'react';
import type { Controller } from '../../useDownloader';
import type { AccessPlatform } from '../../../shared/access';
import type { Preferences } from '../../../shared/tasks';
import { SettingRow, SettingSelect } from './PreferenceControls';

const platforms: [AccessPlatform, string][] = [['wechat', '微信元宝'], ['douyin', '抖音'], ['vimeo', 'Vimeo'], ['twitter', 'X']];

export function NetworkSettings({ c }: { c: Controller }) {
  const prefs = c.state.preferences;
  const [mode, setMode] = useState<NonNullable<Preferences['proxyMode']>>(prefs?.proxyMode ?? 'system');
  const [address, setAddress] = useState(prefs?.proxyUrl ?? '');
  const [latency, setLatency] = useState<number>();
  const [testError, setTestError] = useState<string>(), [testing, setTesting] = useState(false);
  const resetTest = () => { setLatency(undefined); setTestError(undefined); };
  const dirty = mode !== (prefs?.proxyMode ?? 'system') || (mode === 'custom' && address.trim() !== prefs?.proxyUrl);
  const pending = testing || c.queuePending;
  const save = (mode: NonNullable<Preferences['proxyMode']>) => void c.act(() => window.desktop.preferences(
    mode === 'custom' ? { proxyMode: mode, proxyUrl: address.trim() } : { proxyMode: mode },
  ));
  const test = async () => {
    resetTest(); setTesting(true);
    try {
      const result = await window.desktop.testProxy();
      if (result.ok) setLatency(result.value.latencyMs);
      else setTestError(result.error.message);
    } catch { setTestError('无法测试网络，请稍后重试。'); }
    finally { setTesting(false); }
  };
  return <>
    <section className="settings-section">
      <h3>网络代理</h3>
      <p>选择拾片连接下载平台时使用的网络方式。</p>
      <SettingRow title="代理模式">
        <SettingSelect label="代理模式" value={mode} disabled={pending}
          options={ [['system', '跟随系统'], ['custom', '自定义 HTTP 代理'], ['direct', '直连']] }
          change={value => { setMode(value); resetTest(); if (value !== 'custom') save(value); }} />
      </SettingRow>
      {mode === 'custom' && <form className="settings-proxy" onSubmit={event => { event.preventDefault(); save('custom'); }}>
        <label>HTTP 代理地址<input type="text" placeholder="http://127.0.0.1:8080" value={address} disabled={pending}
          onChange={event => { setAddress(event.target.value); resetTest(); }} spellCheck={false} autoComplete="off" /></label>
        <button className="soft" disabled={pending || !dirty || !address.trim()}>保存代理</button>
      </form>}
      {mode !== 'custom' && dirty && !pending && <button onClick={() => save(mode)}>重试保存</button>}
      <div className="settings-actions"><button type="button" disabled={pending || dirty} onClick={() => void test()}>{testing ? '正在测试…' : '测试连通性'}</button>
        {latency !== undefined && <span className="settings-ok" role="status">已连通 · {latency} ms</span>}
        {testError && <span className="settings-alert" role="alert">{testError}</span>}</div>
    </section>
    <section className="settings-section">
      <h3>应用内网页会话</h3>
      <p>{c.state.platform === 'win32'
        ? 'Windows 请使用应用内网页登录。新版 Chrome 的登录态无法稳定用于下载。'
        : '网页会话按平台隔离，退出拾片后结束。也可在链接预览中主动选择读取 Chrome 登录态。'}</p>
      {platforms.map(([platform, name]) => {
        const session = c.state.access?.find(item => item.platform === platform);
        return <SettingRow key={platform} title={name} note={session?.ready ? '已授权' : session?.opened ? '等待授权' : '未登录'}>
          {session?.ready
            ? <button className="ghost settings-danger" disabled={c.queuePending} onClick={() => void c.act(() => window.desktop.clearAccess({ platform }))}>撤销{name}授权</button>
            : <button className="ghost" disabled={c.queuePending} onClick={() => void c.act(() => window.desktop.login(platform))}>登录{name}</button>}
        </SettingRow>;
      })}
    </section>
  </>;
}
