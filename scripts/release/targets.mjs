import { parseArgs } from 'node:util';

const targets = {
  darwin: { arch: 'arm64', suffix: 'mac-arm64', folder: '拾片-darwin-arm64', entry: '拾片.app' },
  win32: { arch: 'x64', suffix: 'win-x64', folder: '拾片-win32-x64', entry: '拾片.exe' },
};

export function releaseTarget(args = process.argv.slice(2), env = process.env, host = process.platform) {
  const { values } = parseArgs({ args, options: { platform: { type: 'string' }, arch: { type: 'string' } } });
  const platform = values.platform ?? env.CLIPKEEP_PLATFORM ?? host;
  const target = Object.hasOwn(targets, platform) ? targets[platform] : undefined;
  const arch = values.arch ?? env.CLIPKEEP_ARCH ?? target?.arch;
  if (!target || arch !== target.arch) throw new Error('Supported package targets: darwin/arm64 and win32/x64');
  return { ...target, platform };
}

export function archiveNames(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Package version must use major.minor.patch');
  return Object.values(targets).map(target => archiveName(version, target));
}

export function archiveName(version, target) {
  return `Clipkeep-${version}-${target.suffix}.zip`;
}
