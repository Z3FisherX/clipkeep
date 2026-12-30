import { createHash } from 'node:crypto';
import { AppError } from '../errors';
import { readPublicHttps } from '../network/public-https';
import type { ProxyFactory } from '../network/runner';

const hosts = new Set(['github.com', 'api.github.com', 'release-assets.githubusercontent.com',
  'objects.githubusercontent.com', 'github-releases.githubusercontent.com']);
function officialUrl(url: URL) {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && hosts.has(url.hostname);
}
export async function readUpdate(source: string, options: { limit: number; timeout: number; createProxy?: ProxyFactory; headers?: Record<string, string> }) {
  if (!officialUrl(new URL(source))) throw new AppError('UPDATE_SOURCE', '下载来源需要检查');
  if (options.createProxy) {
    const result = await readPublicHttps(source, options.createProxy, { ...options, allowUrl: officialUrl });
    if (result.status !== 200) throw new AppError('UPDATE_NETWORK', '下载需要重试');
    return result.bytes;
  }
  const signal = AbortSignal.timeout(options.timeout);
  let url = new URL(source);
  for (let hop = 0; hop <= 5; hop++) {
    const response = await fetch(url.href, { signal, headers: options.headers, redirect: 'manual' });
    if (![301, 302, 303, 307, 308].includes(response.status)) return readBody(response, options.limit);
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location) break;
    url = new URL(location, url);
    if (!officialUrl(url)) throw new AppError('UPDATE_SOURCE', '下载来源需要检查');
  }
  throw new AppError('UPDATE_NETWORK', '下载跳转需要检查');
}

async function readBody(response: Response, limit: number) {
  if (!response.ok || Number(response.headers.get('content-length')) > limit || !response.body) throw new AppError('UPDATE_NETWORK', '下载需要重试');
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > limit) throw new AppError('UPDATE_SIZE', '下载大小需要检查');
      chunks.push(next.value);
    }
  } finally { await reader.cancel(); }
  return Buffer.concat(chunks);
}

export async function downloadVerified(url: string, sha256: string, limit = 150 * 1024 ** 2, createProxy?: ProxyFactory) {
  const bytes = await readUpdate(url, { limit, timeout: 120_000, createProxy });
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new AppError('UPDATE_CHECKSUM', '下载 SHA256 校验需要重试');
  return bytes;
}
