import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, mkdir, writeFile, access, rm, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { crc32 } from 'node:zlib';
import { ToolSetup } from '../electron/maintenance/tools';
import { readRelease } from '../electron/maintenance/releases';
import { verifyTool } from '../electron/tools';
import { ProbeOutput } from '../electron/downloads/probe-output';
import { ProcessOutput } from '../electron/process/output';
import { parserAsset, parserFilename } from '../electron/maintenance/platform';
import { extractArchive, validateArchive } from '../electron/maintenance/archive';
import { checkWindowsApplication } from '../electron/maintenance/application';
import { readPublicHttps } from '../electron/network/public-https';
import { startPublicProxy } from '../electron/network/public-proxy';

test('parser upgrades verify checksums and versions before switching, and retain a working rollback', async t => {
  const root = await mkdtemp(join(tmpdir(), 'clipkeep-maintenance-'));
  const bytes = Buffer.from('verified binary');
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes));
  const setup = new ToolSetup(root, async () => '2026.10.21');
  await mkdir(join(root, 'tools/current'), { recursive: true });
  await writeFile(join(root, 'tools/current', parserFilename()), 'previous binary', { mode: 0o755 });
  setup.candidate = { version: '2026.10.21', url: 'https://github.com/yt-dlp/yt-dlp/releases/tag/2026.10.21', assetUrl: `https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.21/${parserAsset()}`, sha256: '0'.repeat(64), notes: 'notes' };
  await assert.rejects(setup.upgrade(), { code: 'UPDATE_CHECKSUM' });
  assert.equal(await readFile(join(root, 'tools/current', parserFilename()), 'utf8'), 'previous binary');
  setup.candidate.sha256 = createHash('sha256').update(bytes).digest('hex');
  await setup.upgrade(); assert.equal(await setup.rollbackAvailable(), true);
  assert.deepEqual(await readFile((await setup.managed())!), bytes);
  await setup.rollback(); assert.equal(await readFile((await setup.managed())!, 'utf8'), 'previous binary');
});

test('official release checks bind parser asset, version and checksum to the same source', async t => {
  const hash = 'a'.repeat(64), prefix = 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.21/';
  let bad = false;
  t.mock.method(globalThis, 'fetch', async (input: string) => input.endsWith('SHA2-256SUMS') ? new Response(`${hash}  ${parserAsset()}\n`)
    : Response.json({ tag_name: '2026.10.21', html_url: 'https://github.com/yt-dlp/yt-dlp/releases/tag/2026.10.21', body: 'official notes',
      assets: [{ name: parserAsset(), browser_download_url: bad ? 'https://example.com/untrusted' : prefix + parserAsset(), digest: `sha256:${hash}` }] }));
  const release = await readRelease('parser'); assert.equal(release.sha256, hash); assert.equal(release.notes, 'official notes');
  bad = true; await assert.rejects(readRelease('parser'), { code: 'UPDATE_SOURCE' });
});

test('selected tools validate supported versions before persisting executable paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'clipkeep-setup-'));
  const setup = new ToolSetup(root, async () => 'v18.0.0');
  await assert.rejects(setup.select('node', '/chosen/node'), { code: 'TOOL_VERSION' });
  await assert.rejects(access(join(root, 'tool-paths.json')));
  assert.equal((await verifyTool('node', '/chosen/node', async () => 'v24.21.0')).ready, true);
  assert.equal((await verifyTool('ffmpeg', '/chosen/ffmpeg', async () => 'ffmpeg version 8.0')).ready, true);
});

test('full packet verification streams bounded metadata and reports measured media time', () => {
  const progress: number[] = [];
  const probe = new ProbeOutput(100, percent => progress.push(percent));
  const lines = ['{', '    "packets": [', '        { "pts_time": "25.0" }', '    ],', '    "streams": [],', '    "format": { "duration": "100.0" }', '}'];
  for (const line of lines) probe.onLine(line);
  assert.deepEqual(progress, [25]); assert.deepEqual(JSON.parse(probe.result('')), { streams: [], format: { duration: '100.0' } });
  const streaming = new ProcessOutput(100, () => {}, false);
  for (let i = 0; i < 10000; i++) streaming.write(Buffer.from('packet\n'));
  assert.equal(streaming.finish(), '');
  assert.throws(() => new ProcessOutput(4, () => {}, false).write(Buffer.from('unbounded-line')), { code: 'OUTPUT_LIMIT' });
});

test('fresh user environments load an empty tool selection and retain individually selected tools', async () => {
  const root = await mkdtemp(join(tmpdir(), 'clipkeep-tool-load-'));
  const setup = new ToolSetup(root, async () => 'v24.21.0');
  await setup.load(); assert.deepEqual(setup.paths, {});
  await setup.select('node', '/chosen/node');
  const restarted = new ToolSetup(root, async () => 'v24.21.0');
  await restarted.load(); assert.deepEqual(restarted.paths, { node: '/chosen/node' });
});

function zipFixture(entries: { name: string; value: string; mode?: number }[]) {
  const contents: Buffer[] = [], directory: Buffer[] = [];
  let offset = 0, directorySize = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name), value = Buffer.from(entry.value);
    const local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt32LE(crc32(value), 14);
    local.writeUInt32LE(value.length, 18);
    local.writeUInt32LE(value.length, 22);
    local.writeUInt16LE(name.length, 26);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x314, 4);
    local.copy(central, 6, 4, 28);
    central.writeUInt32LE(((entry.mode ?? 0o100644) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    contents.push(local, name, value);
    directory.push(central, name);
    offset += local.length + name.length + value.length;
    directorySize += central.length + name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...contents, ...directory, end]);
}

test('application ZIP preflight accepts internal framework links and rejects external symlink traversal', async t => {
  const root = await mkdtemp(join(tmpdir(), 'clipkeep-zip-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const safe = zipFixture([
    { name: 'Framework/Versions/A/payload', value: 'fixture', mode: 0o100755 },
    { name: 'Framework/payload', value: 'Versions/Current/payload', mode: 0o120777 },
    { name: 'Framework/Versions/Current', value: 'A', mode: 0o120777 },
  ]);
  validateArchive(safe, true);
  assert.throws(() => validateArchive(safe, false), { code: 'UPDATE_ARCHIVE' });
  if (process.platform !== 'win32') {
    await extractArchive(safe, join(root, 'linked'), true);
    const payload = join(root, 'linked/Framework/payload');
    assert.equal(await readlink(payload), 'Versions/Current/payload');
    assert.equal(await readFile(payload, 'utf8'), 'fixture');
  }
  assert.throws(() => validateArchive(Buffer.from('invalid archive')), { code: 'UPDATE_ARCHIVE' });
  assert.throws(() => validateArchive(Buffer.alloc(100)), { code: 'UPDATE_ARCHIVE' });
  for (const target of ['/tmp/external', '../external', 'C:/Windows/system32', 'payload']) {
    const unsafe = zipFixture([{ name: 'payload', value: target, mode: 0o120777 }]);
    assert.throws(() => validateArchive(unsafe, true), { code: 'UPDATE_ARCHIVE' });
  }
});

test('ZIP extraction rejects damaged data and Windows paths outside the normal file namespace', async t => {
  const root = await mkdtemp(join(tmpdir(), 'clipkeep-zip-files-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const item = { name: '拾片-win32-x64/拾片.exe', value: 'fixture' };
  const bytes = zipFixture([item]);
  await extractArchive(bytes, join(root, 'safe'), false);
  assert.equal(await readFile(join(root, 'safe', item.name), 'utf8'), item.value);
  for (const name of ['../escape', 'C:/escape', 'folder\\escape', 'file.exe:hidden', 'CON.txt', 'LPT¹.doc', 'folder. /file']) {
    assert.throws(() => validateArchive(zipFixture([{ ...item, name }]), false), { code: 'UPDATE_ARCHIVE' });
  }
  for (const name of ['DATA', 'data/child', 'folder/../file']) {
    assert.throws(() => validateArchive(zipFixture([{ name: 'data', value: 'one' }, { name, value: 'two' }]), false), { code: 'UPDATE_ARCHIVE' });
  }
  const digestCorrupt = Buffer.from(bytes);
  digestCorrupt[30 + Buffer.byteLength(item.name)] = 0;
  await assert.rejects(extractArchive(digestCorrupt, join(root, 'corrupt'), false), { code: 'UPDATE_ARCHIVE' });
  const headerMismatch = Buffer.from(bytes);
  headerMismatch[30] = 0x2e;
  assert.throws(() => validateArchive(headerMismatch, false), { code: 'UPDATE_ARCHIVE' });
  await assert.rejects(access(join(root, 'corrupt', item.name)));
});

test('Windows parser selection verifies and preserves executable suffix through rollback', async t => {
  const root = await mkdtemp(join(tmpdir(), 'clipkeep-win-parser-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const original = join(root, 'yt-dlp.exe'), latest = Buffer.from('2026.12.12');
  await writeFile(original, '2026.10.21');
  const setup = new ToolSetup(root, async binary => {
    assert.match(binary, /\.exe$/);
    return readFile(binary, 'utf8');
  }, async () => original, { platform: 'win32' });
  t.mock.method(globalThis, 'fetch', async () => new Response(latest));
  setup.candidate = { version: '2026.12.12', notes: '', url: 'https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.12',
    assetUrl: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp.exe', sha256: createHash('sha256').update(latest).digest('hex') };
  await setup.upgrade();
  assert.deepEqual(await readFile((await setup.managed())!), latest);
  await setup.rollback();
  assert.equal(await readFile((await setup.managed())!, 'utf8'), '2026.10.21');
});

test('Windows application update verifies architecture, signature and executable metadata', async t => {
  const root = await mkdtemp(join(tmpdir(), 'clipkeep-win-app-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "拾片's.exe"), file = Buffer.alloc(90);
  file.writeUInt16LE(0x5a4d, 0);
  file.writeUInt32LE(64, 60);
  file.writeUInt32LE(0x4550, 64);
  file.writeUInt16LE(0x8664, 68);
  file.writeUInt16LE(2, 86);
  file.writeUInt16LE(0x20b, 88);
  await writeFile(path, file);
  await checkWindowsApplication(path, '1.0.0', async (binary, args) => {
    assert.match(binary, /WindowsPowerShell.*powershell\.exe$/i);
    const script = Buffer.from(args.at(-1)!, 'base64').toString('utf16le');
    assert.ok(script.includes(Buffer.from(path).toString('base64')));
    assert.match(script, /Get-AuthenticodeSignature -LiteralPath/);
    return 'Valid\r\n拾片\r\n1.0.0\r\n';
  }, 'C:\\Windows');
  await assert.rejects(checkWindowsApplication(path, '1.0.0', async () => 'NotSigned\n拾片\n1.0.0', 'C:\\Windows'), { code: 'UPDATE_SIGNATURE' });
  await assert.rejects(checkWindowsApplication(path, '1.0.0', async () => 'Valid\n拾片\n2.0.0', 'C:\\Windows'), { code: 'UPDATE_IDENTITY' });
  file.writeUInt16LE(0xaa64, 68);
  await writeFile(path, file);
  await assert.rejects(checkWindowsApplication(path, '1.0.0', async () => assert.fail(), 'C:\\Windows'), { code: 'UPDATE_IDENTITY' });
});

test('restricted HTTPS refuses private origins through the validating proxy', async () => {
  await assert.rejects(readPublicHttps('https://127.0.0.1/', () => startPublicProxy(), { limit: 128 }), { code: 'PUBLIC_ADDRESS' });
  await assert.rejects(readPublicHttps('https://example.com/', () => startPublicProxy(), { limit: 128, allowUrl: () => false }), { code: 'PUBLIC_ADDRESS' });
});

test('checksum cancellation follows the task cancellation contract while preserving its source', async () => {
  const { hashFile } = await import('../electron/files/checksum');
  const root = await mkdtemp(join(tmpdir(), 'clipkeep-checksum-')), path = join(root, 'large-media');
  await writeFile(path, Buffer.alloc(1024 * 1024));
  const controller = new AbortController();
  await assert.rejects(hashFile(path, controller.signal, () => controller.abort()), { code: 'CANCELLED' });
  assert.equal((await readFile(path)).length, 1024 * 1024);
});
