import test from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../electron/errors';
import { outboundFromUrl } from '../electron/network/outbound';
import type { ProxyFactory } from '../electron/network/runner';
import { systemProxyFactory, testProxy } from '../electron/network/system-proxy';
import { createRedirectProbe, resolveSource } from '../electron/sources/redirects';
import type { Preferences } from '../shared/tasks';

const unexpectedNetwork: ProxyFactory = async () => assert.fail('unexpected live network access');

test('proxy preferences are read per request and explicit modes bypass system resolution', async () => {
  const preference: Pick<Preferences, 'proxyMode' | 'proxyUrl'> = { proxyMode: 'system' };
  const resolved: string[] = [];
  const factory = systemProxyFactory({ resolveProxy: async url => { resolved.push(url); return 'DIRECT'; } }, () => preference);
  await (await factory('https://vimeo.com/123')).close();
  preference.proxyMode = 'direct';
  await (await factory('https://vimeo.com/234')).close();
  preference.proxyMode = 'custom';
  await assert.rejects(factory('https://vimeo.com/345'), { code: 'PROXY_INPUT' });
  preference.proxyUrl = 'http://127.0.0.1:7890';
  const proxy = await factory('https://vimeo.com/456');
  try { assert.equal(new URL(proxy.url).hostname, '127.0.0.1'); }
  finally { await proxy.close(); }
  assert.deepEqual(resolved, ['https://vimeo.com/123']);
});

test('custom proxy allows loopback configuration with an explicit HTTP port, and rejects injected URL parts', () => {
  assert.deepEqual(outboundFromUrl('http://127.0.0.1:80'), { host: '127.0.0.1', port: 80 });
  assert.deepEqual(outboundFromUrl('http://workstation:7890'), { host: 'workstation', port: 7890 });
  for (const value of ['http://workstation', 'https://workstation:7890', 'http://user@workstation:7890',
    'http://workstation:7890/path', 'http://workstation:7890?extra=1', 'http://workstation:7890#extra',
    'http://workstation:65536', 'http://workstation:7890\n']) {
    assert.throws(() => outboundFromUrl(value), { code: 'PROXY_INPUT' });
  }
});

test('connectivity test measures a fixed HEAD request through the selected guarded route', async () => {
  const result = await testProxy(unexpectedNetwork, async (url, factory, options) => {
    assert.equal(url, 'https://api.github.com/');
    assert.equal(factory, unexpectedNetwork);
    assert.deepEqual(options, { method: 'HEAD', redirects: 0, limit: 0, timeout: 8000,
      headers: { 'User-Agent': 'Clipkeep', Accept: 'application/vnd.github+json' } });
    return { status: 204, headers: {}, bytes: Buffer.alloc(0) };
  });
  assert.ok(Number.isInteger(result.latencyMs) && result.latencyMs >= 0);
  await assert.rejects(testProxy(unexpectedNetwork, async () => ({
    status: 302, headers: { location: 'https://example.com/' }, bytes: Buffer.alloc(0),
  })), { code: 'PROXY_TEST' });
  await assert.rejects(testProxy(unexpectedNetwork, async () => { throw new Error('fixture transport'); }), { code: 'PROXY_TEST' });
});

test('short-link request uses the guarded HTTPS path and leaves redirect policy to source validation', async () => {
  const controller = new AbortController();
  const probe = createRedirectProbe(unexpectedNetwork, async (url, factory, options) => {
    assert.equal(url, 'https://b23.tv/example');
    assert.equal(factory, unexpectedNetwork);
    assert.equal(options.signal, controller.signal);
    assert.equal(options.redirects, 0);
    assert.equal(options.limit, 65_536);
    return { status: 302, headers: { location: 'https://127.0.0.1/' }, bytes: Buffer.alloc(0) };
  });
  await assert.rejects(resolveSource('https://b23.tv/example', controller.signal, probe), { code: 'INVALID_URL' });
  const htmlProbe = createRedirectProbe(unexpectedNetwork, async () => ({
    status: 200, headers: {}, bytes: Buffer.from('<meta http-equiv="refresh" content="0;url=https://www.bilibili.com/video/BV1xx411c7mD?p=2">'),
  }));
  assert.equal((await resolveSource('https://b23.tv/example', controller.signal, htmlProbe)).part, 2);

  const cancelled = createRedirectProbe(unexpectedNetwork, async () => {
    controller.abort(); throw new AppError('NETWORK', 'fixture');
  });
  await assert.rejects(cancelled('https://b23.tv/example', controller.signal), { code: 'CANCELLED' });
});
