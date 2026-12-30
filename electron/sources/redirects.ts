import { readPublicHttps } from '../network/public-https';
import { startPublicProxy } from '../network/public-proxy';
import type { ProxyFactory } from '../network/runner';
import { AppError } from '../errors';
import { invalidLink, parseSource, sourceUrl, type VideoSource } from './urls';
export type RedirectProbe = (url: string, signal: AbortSignal) => Promise<string | undefined>;
export function createRedirectProbe(createProxy: ProxyFactory, read = readPublicHttps): RedirectProbe {
  return async (url, signal) => {
    try {
      const reply = await read(url, createProxy, {
        signal, limit: 65_536, timeout: 15_000, redirects: 0,
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' },
      });
      if ([301, 302, 303, 307, 308].includes(reply.status)) return reply.headers.location;
      if (reply.status !== 200)
        throw new AppError('SHORT_LINK', '分享链接需要重新获取，请从平台复制完整视频链接。');
      const html = reply.bytes.toString('utf8');
      return html.match(/<meta\b[^>]*content=["'][^"']*url=([^"'<>\s;]+)/i)?.[1]
        ?? html.match(/(?:window\.)?location(?:\.href)?\s*=\s*["']([^"'<>]+)["']/)?.[1];
    } catch (error) {
      if (signal.aborted) throw new AppError('CANCELLED', '已取消读取。');
      if (error instanceof AppError) {
        if (error.code === 'RESPONSE_SIZE') return undefined;
        throw error;
      }
      throw new AppError('NETWORK', '分享链接连接超时或访问受限，请使用完整视频链接重试。');
    }
  };
}
export const probeRedirect = createRedirectProbe(() => startPublicProxy());
export async function resolveSource(input: string, signal: AbortSignal, probe: RedirectProbe = probeRedirect): Promise<VideoSource> {
  if (signal.aborted) throw new AppError('CANCELLED', '已取消读取。');
  let source = parseSource(input);
  const platform = source.platform;
  const visited = new Set<string>();
  for (let hop = 0; source.short && hop < 5; hop++) {
    if (signal.aborted) throw new AppError('CANCELLED', '已取消读取。');
    if (visited.has(source.url)) throw new AppError('SHORT_LINK', '分享链接发生循环跳转，请复制完整视频链接。');
    visited.add(source.url);
    const location = await probe(source.url, signal);
    if (signal.aborted) throw new AppError('CANCELLED', '已取消读取。');
    if (!location) throw new AppError('SHORT_LINK', '分享链接需要页面验证，请复制浏览器中的完整视频链接。');
    const destination = new URL(location.replace(/&amp;/g, '&'), source.url);
    if (destination.protocol !== 'https:') throw invalidLink();
    const next = sourceUrl(destination.href);
    source = parseSource(next.href);
    if (source.platform !== platform) throw new AppError('INVALID_URL', '分享链接跳转的平台与来源不一致。');
  }
  if (source.short) throw new AppError('SHORT_LINK', '分享链接跳转次数过多，请复制完整视频链接。');
  return source;
}
