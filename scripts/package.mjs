import { packager } from '@electron/packager';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { collectLicenses } from './release/collect-licenses.mjs';
import { signingOptions } from './release/signing.mjs';
import { releaseTarget } from './release/targets.mjs';
import { prepareTools } from './release/prepare-tools.mjs';

const { platform, arch } = releaseTarget();
if (platform === 'darwin' && process.platform !== 'darwin') throw new Error('macOS packaging requires macOS for the app signature');
const signing = signingOptions(process.env, platform);
const tools = await prepareTools(platform, arch);
await collectLicenses();
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const mac = platform === 'darwin';
const result = await packager({
  dir: '.', out: process.env.CLIPKEEP_PACKAGE_OUT || 'release', name: '拾片', appVersion: version,
  icon: mac ? 'assets/brand/Clipkeep-v2.icns' : 'assets/brand/Clipkeep-v2.ico',
  download: { cacheRoot: join(tmpdir(), 'clipkeep-electron-cache') },
  platform, arch, asar: true, overwrite: true, prune: true, extraResource: [...tools, 'dist/third-party'],
  ...signing,
  ...(mac ? {
    appBundleId: 'local.clipkeep.mac',
    extendInfo: { NSHumanReadableCopyright: 'Personal local utility' },
  } : {
    win32metadata: { CompanyName: 'Clipkeep', ProductName: '拾片', FileDescription: '拾片 Clipkeep', OriginalFilename: '拾片.exe' },
  }),
  // Only runtime files go into app.asar.
  ignore: [/^\/(?!(dist|dist-electron|node_modules)(\/|$)|package\.json$).+/],
});
console.log(result.join('\n'));
