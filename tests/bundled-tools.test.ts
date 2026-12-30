import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { detectTools } from '../electron/tools';
import { executableName } from '../electron/process/platform';
import manifest from '../vendor/tools.json';

test('all supported platform tools pin SHA256 for downloads and extracted members', () => {
  for (const platform of ['darwin-arm64', 'win32-x64'] as const) {
    const entries = manifest[platform];
    assert.deepEqual(Object.keys(entries).sort(), ['ffmpeg','ffprobe','node','yt-dlp']);
    for (const spec of Object.values(entries)) {
      assert.match(spec.sha256, /^[a-f0-9]{64}$/);
      assert.equal(new URL(spec.url).protocol, 'https:');
      if ('member' in spec) assert.match(spec.archiveSha256, /^[a-f0-9]{64}$/);
    }
  }
});

test('a broken packaged tool cannot execute or silently fall back to PATH', async () => {
  const root = await mkdtemp(join(tmpdir(), 'clipkeep-integrity-'));
  const tool = join(root, executableName('yt-dlp'));
  await writeFile(tool, 'tampered', { mode: 0o755 });
  let invoked = false;
  const result = await detectTools(tool, async () => { invoked = true; return '2026.08.19'; },
    undefined, {}, { bundledDirectory: root, packaged: true });
  assert.equal(invoked, false);
  assert.equal(result.length, 4);
  assert.ok(result.every(value => !value.ready && value.issue?.includes('校验')));
});
