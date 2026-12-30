import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdtemp, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const manifest = JSON.parse(await readFile('vendor/tools.json', 'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function download(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await globalThis.fetch(url, { signal: globalThis.AbortSignal.timeout(180_000) });
      if (!response.ok || !response.url.startsWith('https:')) throw new Error(url + ' HTTP ' + response.status);
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 256 * 1024 ** 2) throw new Error('Oversized tool download');
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    } catch (error) {
      if (attempt === 2) throw error;
      await sleep(1000 * (attempt + 1));
    }
  }
}

async function prepare(name, spec, windows, downloads) {
  const target = 'vendor/' + name + (windows ? '.exe' : '');
  const existing = await lstat(target).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing && !existing.isFile()) throw new Error('Unexpected tool path ' + target);
  if (!existing || digest(await readFile(target)) !== spec.sha256) {
    if (!downloads.has(spec.url)) downloads.set(spec.url, download(spec.url));
    let bytes = await downloads.get(spec.url);
    if (spec.archiveSha256) {
      if (digest(bytes) !== spec.archiveSha256) throw new Error(target + ' archive SHA256 mismatch');
      // Windows bsdtar needs a seekable ZIP to read its central directory.
      const dir = await mkdtemp(join(tmpdir(), 'clipkeep-tools-'));
      try {
        const archive = join(dir, 'archive');
        await writeFile(archive, bytes, { flag: 'wx' });
        const tar = process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
        bytes = execFileSync(tar, ['-xOf', archive, spec.member], { maxBuffer: 256 * 1024 ** 2, windowsHide: true });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
    if (digest(bytes) !== spec.sha256) throw new Error(target + ' SHA256 mismatch');
    const temp = target + '.' + randomUUID() + '.download';
    try {
      await writeFile(temp, bytes, { flag: 'wx', mode: 0o755 });
      await rename(temp, target);
    } finally { await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  }
  if (!windows) await chmod(target, 0o755);
  if (name === 'ffmpeg' || name === 'ffprobe') {
    const binary = await readFile(target);
    if (binary.includes('--enable-nonfree') || !binary.includes('--enable-gpl')) throw new Error('Unexpected FFmpeg license configuration');
  }
  console.log('SHA256 verified', target);
  return target;
}

export async function prepareTools(platform = process.platform, arch = process.arch) {
  const specs = manifest[platform + '-' + arch];
  if (!specs) throw new Error('Unsupported tool platform ' + platform + '-' + arch);
  const downloads = new Map();
  return Promise.all(Object.entries(specs).map(([name, spec]) => prepare(name, spec, platform === 'win32', downloads)));
}

if (import.meta.main) await prepareTools(process.env.CLIPKEEP_PLATFORM, process.env.CLIPKEEP_ARCH);
