import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, copyFile, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { register } from 'tsx/esm/api';
import { archiveName, archiveNames, releaseTarget } from './targets.mjs';
import { verifyWindowsSignature } from './signing.mjs';

register();
const { validateArchive } = await import('../../electron/maintenance/archive.ts');
const { assertWindowsX64 } = await import('../../electron/maintenance/application.ts');
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const target = releaseTarget(), names = archiveNames(version);
const root = resolve(process.env.CLIPKEEP_PACKAGE_OUT || 'release'), source = join(root, target.folder);
const artifact = archiveName(version, target), zip = join(root, artifact);
const entry = join(source, target.entry);
await access(entry);
function execute(tool, args) { execFileSync(tool, args, { shell: false, windowsHide: true, stdio: 'inherit' }); }
if (target.platform === 'darwin') {
  if (process.platform !== 'darwin') throw new Error('macOS archiving requires macOS to verify the app signature');
  execute('/usr/bin/lipo', ['-verify_arch', 'arm64', join(entry, 'Contents', 'MacOS', '拾片')]);
  execute('/usr/bin/codesign', ['--verify', '--deep', '--strict', entry]);
  if (process.env.CLIPKEEP_RELEASE_MODE === 'developer-id') {
    execute('/usr/sbin/spctl', ['--assess', '--type', 'execute', entry]);
    execute('/usr/bin/xcrun', ['stapler', 'validate', entry]);
  }
} else {
  await assertWindowsX64(entry);
  verifyWindowsSignature(entry);
}
await copyFile(`docs/releases/${version}.md`, join(source, 'RELEASE-NOTES.md'));
await copyFile('docs/USER-GUIDE.md', join(source, 'USER-GUIDE.md'));

const stage = await mkdtemp(join(root, '.archive-')), stagedZip = join(stage, artifact);
try {
  if (process.platform === 'darwin') execute('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--noextattr', '--keepParent', source, stagedZip]);
  else if (process.platform === 'win32' && process.env.SystemRoot)
    execute(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-c', '-f', stagedZip, '-C', root, target.folder]);
  else throw new Error('Run the archive command on macOS or Windows');
  validateArchive(await readFile(stagedZip), target.platform === 'darwin');
  await rename(stagedZip, zip);

  const lines = [];
  for (const name of names) {
    const file = join(root, name);
    if (await access(file).then(() => true, () => false)) {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(file)) hash.update(chunk);
      lines.push(`${hash.digest('hex')}  ${name}`);
    }
  }
  const checksum = join(stage, 'SHA256SUMS.txt');
  await writeFile(checksum, lines.join('\n') + '\n', { flag: 'wx' });
  await rename(checksum, join(root, 'SHA256SUMS.txt'));
} finally { await rm(stage, { recursive: true, force: true }); }
console.log(zip);
