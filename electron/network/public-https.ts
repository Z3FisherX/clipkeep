import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { Agent, request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { AppError } from '../errors';
import { blockedAddress } from './public-address';
import type { PublicProxy } from './public-proxy';
import type { ProxyFactory } from './runner';

interface RequestOptions {
  limit: number; timeout?: number; signal?: AbortSignal; method?: 'GET' | 'HEAD';
  headers?: Record<string, string>; allowUrl?: (url: URL) => boolean; redirects?: number;
}
interface PublicResponse { status: number; headers: IncomingHttpHeaders; bytes: Buffer }

function target(value: string, allowed?: RequestOptions['allowUrl']) {
  let url: URL;
  try { url = new URL(value); } catch { throw blockedAddress(); }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || allowed && !allowed(url)) throw blockedAddress();
  return url;
}

function tunnel(proxy: PublicProxy, url: URL, signal: AbortSignal) {
  const endpoint = new URL(proxy.url), destination = url.hostname + ':443';
  return new Promise<import('node:net').Socket>((resolve, reject) => {
    const auth = Buffer.from(`${decodeURIComponent(endpoint.username)}:${decodeURIComponent(endpoint.password)}`).toString('base64');
    const request = httpRequest({ hostname: endpoint.hostname, port: endpoint.port, method: 'CONNECT', path: destination,
      headers: { Host: destination, 'Proxy-Authorization': `Basic ${auth}` }, signal });
    request.on('error', reject);
    request.on('connect', (response, socket, head) => {
      if (response.statusCode !== 200 || head.length) {
        socket.destroy();
        reject(proxy.wasBlocked() ? blockedAddress() : new AppError('NETWORK', '网络连接需要检查。'));
      } else resolve(socket);
    });
    request.end();
  });
}

async function fetchThroughProxy(url: URL, proxy: PublicProxy, options: RequestOptions, signal: AbortSignal): Promise<PublicResponse> {
  const socket = await tunnel(proxy, url, signal);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const agent = new Agent({ keepAlive: false });
  agent.createConnection = () => tlsConnect({ socket, host, servername: isIP(host) ? undefined : host });
  try {
    return await new Promise<PublicResponse>((resolve, reject) => {
      const headers = Object.fromEntries(Object.entries(options.headers ?? {})
        .filter(([key]) => /^(accept|range|user-agent)$/i.test(key)));
      const request = httpsRequest(url, { agent, signal, method: options.method ?? 'GET', headers }, response => {
        const status = response.statusCode ?? 0;
        const reply = (bytes: Buffer) => resolve({ status, headers: response.headers, bytes });
        if (status >= 300 && status < 400 || options.method === 'HEAD') {
          reply(Buffer.alloc(0)); response.destroy(); return;
        }
        const tooLarge = () => new AppError('RESPONSE_SIZE', '网络响应大小超过限制。');
        response.on('error', reject);
        if (Number(response.headers['content-length']) > options.limit) { response.destroy(tooLarge()); return; }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > options.limit) response.destroy(tooLarge());
          else chunks.push(chunk);
        });
        response.on('end', () => reply(Buffer.concat(chunks, size)));
      });
      request.on('error', reject);
      request.end();
    });
  } finally { agent.destroy(); socket.destroy(); }
}

export async function readPublicHttps(value: string, createProxy: ProxyFactory, options: RequestOptions): Promise<PublicResponse> {
  const timeout = AbortSignal.timeout(options.timeout ?? 20_000);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  let url = target(value, options.allowUrl);
  for (let hop = 0; ; hop++) {
    signal.throwIfAborted();
    const proxy = await createProxy(url.href);
    let response: PublicResponse;
    try { response = await fetchThroughProxy(url, proxy, options, signal); }
    finally { await proxy.close(); }
    if (options.redirects === 0 || ![301, 302, 303, 307, 308].includes(response.status)) return response;
    if (hop >= (options.redirects ?? 5) || !response.headers.location) throw new AppError('NETWORK', '网络跳转需要检查。');
    url = target(new URL(response.headers.location, url).href, options.allowUrl);
  }
}
