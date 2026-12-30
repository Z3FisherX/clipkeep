import type { Controller } from './useDownloader';
import { platformFromInput, supportsBrowserAuth } from '../shared/platforms';
import { isAccessPlatform } from '../shared/access';

const anonymousCodes = ['BOT_CHECK', 'LOGIN_REQUIRED'];
const browserCodes = ['BOT_CHECK_WITH_BROWSER', 'LOGIN_REQUIRED_WITH_BROWSER', 'BROWSER_AUTH_FAILED', 'BROWSER_PERMISSION'];
const sessionCodes = ['SESSION_REQUIRED', 'SESSION_LOGIN_REQUIRED', 'SOURCE_EXPIRED', ...anonymousCodes, ...browserCodes];

export function ReadRecovery({ c }: { c: Controller }) {
  const error = c.error;
  if (!error) return null;
  const platform = platformFromInput(c.url);
  const browser = !!c.url && supportsBrowserAuth(platform) && [...anonymousCodes, ...browserCodes].includes(error.code);
  const session = isAccessPlatform(platform) && sessionCodes.includes(error.code);
  const duplicate = error.code === 'DUPLICATE' && c.info && error.taskId;
  const retryRead = c.url && !session && !browser && !duplicate
    && !['INVALID_URL', 'INPUT', 'CLIP', 'SHARE_LINK_REQUIRED', 'DUPLICATE'].includes(error.code);
  return <div className="read-recovery" role="alert">
    <strong>{duplicate ? '队列或历史中已有这条视频。' : error.message}</strong>
    <div className="composer-inline-actions">
      {session && <button className="primary" disabled={c.busy} onClick={() => void c.openAccess()}>
        {platform === 'wechat' ? '授权元宝并继续' : '网页登录并继续'}
      </button>}
      {duplicate && <>
        <button onClick={() => c.focusTask(duplicate)}>定位已有</button>
        <button className="soft" onClick={() => void c.confirmDuplicate()} disabled={c.busy}>仍然下载</button>
        <button className="ghost" disabled={c.busy} onClick={c.resetComposer}>忽略</button>
      </>}
      {browser && <>
        <button className={session ? '' : 'primary'} disabled={c.busy || c.state.mock}
          onClick={c.readWithBrowser}>使用 Chrome 登录态重试</button>
        <button className="ghost" disabled={c.busy} onClick={() => void c.openVideo()}>在浏览器中检查视频</button>
      </>}
      {retryRead && <button onClick={c.read} disabled={c.busy}>重新读取</button>}
    </div>
    {browser && c.state.platform === 'win32' && <small>新版 Chrome 可能无法共享登录状态，请优先使用网页会话。</small>}
  </div>;
}
