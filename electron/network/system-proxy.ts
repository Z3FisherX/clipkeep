import type { Session } from 'electron';
import type { Preferences } from '../../shared/tasks';
import { AppError } from '../errors';
import { outboundFromRule, outboundFromUrl } from './outbound';
import { readPublicHttps } from './public-https';
import { startPublicProxy } from './public-proxy';
import type { ProxyFactory } from './runner';

type ProxySettings = Pick<Preferences, 'proxyMode' | 'proxyUrl'>;

async function resolveSystemProxy(value: Pick<Session, 'resolveProxy'>, url: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      value.resolveProxy(url),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new AppError('PROXY_ACCESS', '系统代理响应超时，请检查系统网络设置。')), 5000);
      }),
    ]);
  } finally { clearTimeout(timer); }
}

export function systemProxyFactory(value: Pick<Session, 'resolveProxy'>,
  current: () => ProxySettings | undefined = () => undefined): ProxyFactory {
  return async (url = 'https://vimeo.com/') => {
    const settings = current();
    const outbound = settings?.proxyMode === 'direct' ? undefined
      : settings?.proxyMode === 'custom' ? outboundFromUrl(settings.proxyUrl)
      : outboundFromRule(await resolveSystemProxy(value, url));
    return startPublicProxy({ outbound });
  };
}

export async function testProxy(createProxy: ProxyFactory, read = readPublicHttps): Promise<{ latencyMs: number }> {
  const startedAt = performance.now();
  try {
    const response = await read('https://api.github.com/', createProxy, {
      method: 'HEAD', redirects: 0, limit: 0, timeout: 8000,
      headers: { 'User-Agent': 'Clipkeep', Accept: 'application/vnd.github+json' },
    });
    if (response.status < 200 || response.status >= 300)
      throw new AppError('PROXY_TEST', 'GitHub HTTPS 探测没有成功，请检查网络和代理设置。');
    return { latencyMs: Math.round(performance.now() - startedAt) };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('PROXY_TEST', '未能连接 GitHub HTTPS，请检查网络和代理设置。');
  }
}
