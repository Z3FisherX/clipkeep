import { lookup } from 'node:dns/promises';
import { BlockList } from 'node:net';
import { z } from 'zod';
import { AppError } from '../errors';
import { readPublicHttps } from './public-https';
import { startPublicProxy } from './public-proxy';
import type { ProxyFactory } from './runner';
export interface DnsAddress { address: string; family: number }
export type DnsLookup = (host: string) => Promise<readonly DnsAddress[]>;
const SYNTHETIC = new BlockList(); SYNTHETIC.addSubnet('198.18.0.0', 15, 'ipv4');
const answerSchema = z.object({ Status: z.literal(0), Answer: z.array(z.object({ type: z.number(), data: z.string() })).optional() });

export function createPublicDnsLookup(createProxy: ProxyFactory, read = readPublicHttps): DnsLookup {
  const requestDns = async (host: string, type: 1 | 28): Promise<readonly DnsAddress[]> => {
    try {
      // An address literal keeps the guarded proxy from needing another DNS lookup for this request.
      const url = new URL('https://1.1.1.1/dns-query');
      url.searchParams.set('name', host);
      url.searchParams.set('type', String(type));
      const response = await read(url.href, createProxy, {
        headers: { Accept: 'application/dns-json' }, limit: 32_768, timeout: 8000, redirects: 0,
      });
      if (response.status !== 200) throw new Error('DNS response status');
      const value = answerSchema.parse(JSON.parse(response.bytes.toString('utf8')));
      return (value.Answer ?? []).filter(answer => answer.type === type)
        .map(answer => ({ address: answer.data, family: type === 1 ? 4 : 6 }));
    } catch {
      throw new AppError('NETWORK', '公共网页 DNS 解析需要重试，请检查网络连接。');
    }
  };

  return async host => {
    const ipv4 = await requestDns(host, 1);
    return ipv4.length ? ipv4 : requestDns(host, 28);
  };
}

const publicDnsLookup = createPublicDnsLookup(() => startPublicProxy());
export async function compatibleLookup(host: string,
  system: DnsLookup = name => lookup(name, { all: true, verbatim: true }), encrypted: DnsLookup = publicDnsLookup): Promise<readonly DnsAddress[]> {
  const addresses = await system(host);
  return addresses.length && addresses.every(record => record.family === 4 && SYNTHETIC.check(record.address, 'ipv4'))
    ? encrypted(host) : addresses;
}
