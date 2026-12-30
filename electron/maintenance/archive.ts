import { crc32, inflateRaw, inflateRawSync } from 'node:zlib';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { promisify } from 'node:util';
import { AppError } from '../errors';

type Kind = 'file' | 'directory' | 'link';
interface ArchiveEntry {
  name: string; kind: Kind; offset: number; compressed: number; size: number; checksum: number;
  method: number; executable: boolean; target?: string;
}
const inflate = promisify(inflateRaw);
const utf8 = new TextDecoder('utf-8', { fatal: true });
const entryLimit = 512 * 1024 ** 2;
const archiveLimit = 1536 * 1024 ** 2;

function invalid(): never { throw new AppError('UPDATE_ARCHIVE', '安装包路径与文件完整性需要检查'); }

function safeName(name: string, relativeLink = false) {
  if (!name || name.length > 4096 || name.startsWith('/') || /[\\:*?"<>|]/u.test(name)
    || [...name].some(char => char.charCodeAt(0) < 32)) return false;
  return name.replace(/\/$/, '').split('/').every(part => {
    if (relativeLink && part === '..') return true;
    return !!part && part.length <= 255 && !/[. ]$/.test(part)
      && !/^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?: *\.|$)/iu.test(part);
  });
}

function directoryEnd(bytes: Buffer) {
  for (let end = bytes.length - 22; end >= Math.max(0, bytes.length - 65557); end--) {
    if (bytes.readUInt32LE(end) !== 0x06054b50 || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length) continue;
    const start = bytes.readUInt32LE(end + 16), count = bytes.readUInt16LE(end + 10);
    if (bytes.readUInt32LE(end + 4) || bytes.readUInt16LE(end + 8) !== count || !count || count === 0xffff
      || start + bytes.readUInt32LE(end + 12) !== end) return invalid();
    return { start, count, end };
  }
  return invalid();
}

function readEntry(bytes: Buffer, cursor: number, limit: number, allowLinks: boolean) {
  if (cursor + 46 > bytes.length || bytes.readUInt32LE(cursor) !== 0x02014b50) return invalid();
  const length = bytes.readUInt16LE(cursor + 28), extra = bytes.readUInt16LE(cursor + 30), comment = bytes.readUInt16LE(cursor + 32);
  const next = cursor + 46 + length + extra + comment;
  if (next > bytes.length || bytes.readUInt16LE(cursor + 34)) return invalid();
  const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + length);
  const name = utf8.decode(nameBytes), type = bytes.readUInt32LE(cursor + 38) >>> 16;
  const kind: Kind = (type & 0xf000) === 0xa000 ? 'link' : name.endsWith('/') ? 'directory' : 'file';
  const allowedType = { link: 0xa000, directory: 0x4000, file: 0x8000 }[kind];
  if (!safeName(name) || ((type & 0xf000) !== 0 && (type & 0xf000) !== allowedType) || (!allowLinks && kind === 'link')) return invalid();

  const local = bytes.readUInt32LE(cursor + 42), flags = bytes.readUInt16LE(cursor + 8), method = bytes.readUInt16LE(cursor + 10);
  const checksum = bytes.readUInt32LE(cursor + 16), compressed = bytes.readUInt32LE(cursor + 20), size = bytes.readUInt32LE(cursor + 24);
  if (local + 30 > limit || bytes.readUInt32LE(local) !== 0x04034b50 || ![0, 8].includes(method) || (flags & ~0x080e)
    || flags !== bytes.readUInt16LE(local + 6) || method !== bytes.readUInt16LE(local + 8)
    || (method === 0 && compressed !== size) || (kind === 'directory' && size) || size > entryLimit) return invalid();
  const offset = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
  if (offset + compressed > limit || bytes.readUInt16LE(local + 26) !== length
    || !nameBytes.equals(bytes.subarray(local + 30, local + 30 + length))) return invalid();
  if (!(flags & 0x08) && (bytes.readUInt32LE(local + 14) !== checksum || bytes.readUInt32LE(local + 18) !== compressed
    || bytes.readUInt32LE(local + 22) !== size)) return invalid();

  const entry: ArchiveEntry = { name: name.replace(/\/$/, ''), kind, offset, compressed, size, checksum, method, executable: !!(type & 0o111) };
  if (kind === 'link') entry.target = readLink(bytes, entry);
  return { entry, next, local };
}

function content(bytes: Buffer, entry: ArchiveEntry) {
  return bytes.subarray(entry.offset, entry.offset + entry.compressed);
}

function checkedContent(value: Buffer, entry: ArchiveEntry) {
  if (value.length !== entry.size || crc32(value) !== entry.checksum) return invalid();
  return value;
}

function readLink(bytes: Buffer, entry: ArchiveEntry) {
  if (!entry.size || entry.size > 4096 || entry.compressed > 8192) return invalid();
  const source = content(bytes, entry);
  const value = entry.method === 8 ? inflateRawSync(source, { maxOutputLength: entry.size }) : source;
  const target = utf8.decode(checkedContent(value, entry));
  if (!safeName(target, true)) return invalid();
  return target;
}

function caseKey(name: string) { return name.normalize('NFC').toLowerCase(); }
function validateEntries(entries: ArchiveEntry[]) {
  const known = new Map<string, { name: string; kind: Kind }>();
  const explicit = new Set<string>();
  for (const entry of entries) {
    const key = caseKey(entry.name);
    if (explicit.has(key)) return invalid();
    explicit.add(key);
    let name = entry.name, kind = entry.kind;
    while (name !== '.') {
      const key = caseKey(name), previous = known.get(key);
      if (previous && (previous.name !== name || previous.kind !== kind)) return invalid();
      known.set(key, { name, kind });
      name = posix.dirname(name); kind = 'directory';
    }
  }
  const links = new Map(entries.filter(entry => entry.target !== undefined).map(entry => [caseKey(entry.name), entry.target!]));
  for (const entry of entries) {
    if (entry.target === undefined) continue;
    let path = entry.name;
    for (let depth = 0; ; depth++) {
      if (depth > 32 || path === '.' || path === '..' || path.startsWith('../') || path.startsWith('/')) return invalid();
      let prefix = path;
      while (prefix !== '.' && !links.has(caseKey(prefix))) prefix = posix.dirname(prefix);
      if (prefix === '.') {
        if (!known.has(caseKey(path))) return invalid();
        break;
      }
      path = posix.join(posix.dirname(prefix), links.get(caseKey(prefix))!, path.slice(prefix.length + 1));
    }
  }
}

function readEntries(bytes: Buffer, allowLinks: boolean) {
  const { start, count, end } = directoryEnd(bytes);
  const entries: ArchiveEntry[] = [], regions: Array<{ start: number; end: number }> = [];
  let cursor = start, total = 0;
  for (let index = 0; index < count; index++) {
    const { entry, next, local } = readEntry(bytes, cursor, start, allowLinks);
    entries.push(entry); cursor = next; total += entry.size;
    regions.push({ start: local, end: entry.offset + entry.compressed });
    if (total > archiveLimit) return invalid();
  }
  regions.sort((left, right) => left.start - right.start);
  if (cursor !== end || regions.some((region, index) => index > 0 && regions[index - 1].end > region.start)) return invalid();
  validateEntries(entries);
  return entries;
}
function archiveEntries(bytes: Buffer, allowLinks: boolean) {
  try { return readEntries(bytes, allowLinks); }
  catch { return invalid(); }
}

export function validateArchive(bytes: Buffer, allowLinks = process.platform !== 'win32') {
  archiveEntries(bytes, allowLinks);
}

export async function extractArchive(bytes: Buffer, destination: string, allowLinks = process.platform !== 'win32') {
  const entries = archiveEntries(bytes, allowLinks);
  await mkdir(destination, { mode: 0o700 });
  for (const entry of entries) {
    if (entry.kind === 'link') continue;
    const path = join(destination, ...entry.name.split('/'));
    if (entry.kind === 'directory') await mkdir(path, { recursive: true, mode: 0o755 });
    else {
      const source = content(bytes, entry);
      const value = await (entry.method === 8 ? inflate(source, { maxOutputLength: Math.max(1, entry.size) }).catch(invalid) : source);
      await mkdir(dirname(path), { recursive: true, mode: 0o755 });
      await writeFile(path, checkedContent(value, entry), { flag: 'wx', mode: entry.executable ? 0o755 : 0o644 });
    }
  }
  for (const entry of entries) if (entry.target !== undefined) {
    const path = join(destination, ...entry.name.split('/'));
    await mkdir(dirname(path), { recursive: true, mode: 0o755 });
    await symlink(entry.target, path);
  }
}
