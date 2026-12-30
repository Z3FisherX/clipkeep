import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readdir, realpath, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readPublicHttps } from '../network/public-https';
import { isPublicHost } from '../network/public-address';
import type { ProxyFactory } from '../network/runner';

const limit = 2 * 1024 ** 2;
const valid = /^[a-f0-9]{64}\.(?:jpg|png|webp)$/;
const mime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
export function imageType(data: Buffer) {
  if (data.length < 12 || data.length > limit) return;
  if (data.readUIntBE(0, 3) === 0xffd8ff) return 'jpg';
  if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'webp';
}
function key(data: Buffer, type: string) {
  return createHash('sha256').update(data).digest('hex') + '.' + type;
}

export class Thumbnails {
  constructor(private data: string, private proxy: ProxyFactory, private cap = 96 * 1024 ** 2) {}
  private async root() {
    const root = join(await realpath(this.data), 'thumbs');
    await mkdir(root, { recursive: true, mode: 0o700 });
    if (!(await lstat(root)).isDirectory() || await realpath(root) !== root) throw new Error('封面目录不可用');
    return root;
  }
  async clearUnused(keep: ReadonlySet<string>) {
    const root = await this.root();
    for (const name of await readdir(root)) {
      if (!valid.test(name) || keep.has(name)) continue;
      const path = join(root, name);
      try {
        if ((await lstat(path)).isFile()) await unlink(path);
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }
    }
  }
  async fetch(url: string, signal: AbortSignal) {
    try {
      const reply = await readPublicHttps(url, this.proxy, { limit, signal, timeout: 5000,
        allowUrl: target => isPublicHost(target.hostname), headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'image/jpeg,image/webp,image/png' } });
      if (reply.status === 200) return await this.store(reply.bytes);
    } catch { /* A missing or blocked poster never blocks a download. */ }
  }
  async store(bytes: Buffer) {
    const type = imageType(bytes);
    if (!type) return;
    const root = await this.root(), name = key(bytes, type);
    try { await writeFile(join(root, name), bytes, { flag: 'wx', mode: 0o600 }); }
    catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      return (await this.read(name)) ? name : undefined;
    }
    const entries = [];
    for (const file of (await readdir(root)).filter(name => valid.test(name))) {
      const path = join(root, file), stat = await lstat(path).catch(() => undefined);
      if (stat?.isFile()) entries.push({ path, stat });
    }
    let total = 0, count = 0;
    for (const entry of entries.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)) {
      total += entry.stat.size;
      if (++count > 512 || total > this.cap) await unlink(entry.path).catch(() => {});
    }
    return name;
  }
  async read(name: string) {
    if (!valid.test(name)) return;
    try {
      const path = join(await this.root(), name), entry = await lstat(path);
      if (!entry.isFile() || entry.nlink !== 1 || entry.size > limit) return;
      const file = await open(path, 'r');
      try {
        const current = await file.stat();
        if (entry.ino !== current.ino || entry.dev !== current.dev || current.size > limit) return;
        const bytes = Buffer.alloc(current.size);
        if ((await file.read(bytes, 0, bytes.length, 0)).bytesRead !== bytes.length) return;
        const type = imageType(bytes);
        if (!type || key(bytes, type) !== name) return;
        await file.utimes(new Date(), new Date()).catch(() => {});
        return { path, bytes, mime: mime[type] };
      } finally { await file.close(); }
    } catch { return; }
  }
}
