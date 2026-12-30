import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '../errors';

const namePattern = /^input-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(?:txt|json)$/;
const unavailable = () => new AppError('SESSION_STORAGE', '网页会话的临时文件无法安全处理，请检查应用数据目录后重试。');

async function eraseFile(path: string) {
  const entry = await lstat(path).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw unavailable();
  });
  if (!entry) return;
  if (!entry.isFile() || entry.nlink !== 1) throw unavailable();
  const file = await open(path, constants.O_RDWR | (constants.O_NOFOLLOW ?? 0));
  try {
    const current = await file.stat();
    if (!current.isFile() || current.nlink !== 1 || current.ino !== entry.ino || current.dev !== entry.dev) throw unavailable();
    const zeros = Buffer.alloc(Math.min(current.size, 65536));
    let position = 0;
    while (position < current.size) {
      const { bytesWritten } = await file.write(zeros, 0, Math.min(zeros.length, current.size - position), position);
      if (!bytesWritten) throw unavailable();
      position += bytesWritten;
    }
    await file.sync();
  } finally {
    await file.close();
  }
  await unlink(path);
}

async function eraseFiles(paths: string[]) {
  const results = await Promise.allSettled(paths.map(eraseFile));
  if (results.some(result => result.status === 'rejected')) throw unavailable();
}

async function privateInputDirectory(dataDirectory: string) {
  // On Windows the application data directory inherits the local user's profile ACL.
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  const profile = await realpath(dataDirectory);
  const root = join(profile, 'ephemeral');
  await mkdir(root, { recursive: true, mode: 0o700 });
  const entry = await lstat(root);
  if (entry.isSymbolicLink() || !entry.isDirectory() || await realpath(root) !== root) throw unavailable();
  return root;
}

export async function prepareEphemeralInputs(dataDirectory: string) {
  try {
    const root = await privateInputDirectory(dataDirectory);
    const paths = (await readdir(root)).filter(name => namePattern.test(name)).map(name => join(root, name));
    await eraseFiles(paths);
  } catch {
    throw unavailable();
  }
}

export async function withEphemeralInputs<T>(dataDirectory: string, inputs: { cookie?: string; media?: string },
  run: (files: { cookie?: string; media?: string }) => Promise<T>): Promise<T> {
  const created: string[] = [];
  let files: { cookie?: string; media?: string };
  try {
    try {
      const root = await privateInputDirectory(dataDirectory);
      const write = async (value: string | undefined, extension: string) => {
        if (value === undefined) return undefined;
        const path = join(root, `input-${randomUUID()}.${extension}`);
        const file = await open(path, 'wx', 0o600);
        created.push(path);
        try { await file.writeFile(value); }
        finally { await file.close(); }
        return path;
      };
      files = { cookie: await write(inputs.cookie, 'txt'), media: await write(inputs.media, 'json') };
    } catch {
      throw unavailable();
    }
    return await run(files);
  } finally {
    await eraseFiles(created);
  }
}
