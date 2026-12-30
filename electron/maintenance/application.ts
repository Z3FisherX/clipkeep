import { mkdtemp, mkdir, open, rm } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import type { ReleaseInfo } from '../../shared/maintenance';
import type { Runner } from '../process';
import type { ProxyFactory } from '../network/runner';
import { AppError } from '../errors';
import { downloadVerified } from './download';
import { extractArchive } from './archive';
import { applicationTarget } from './platform';
import { applicationVersion } from './releases';

async function checkMacApplication(application: string, version: string, runner: Runner) {
  const info = join(application, 'Contents/Info.plist');
  const bundleId = await runner('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleIdentifier', info]);
  const actual = await runner('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', info]);
  if (bundleId.trim() !== 'local.clipkeep.mac' || actual.trim() !== version) throw new AppError('UPDATE_IDENTITY', '应用标识或版本与发行记录需要重新核对');
  await runner('/usr/bin/lipo', ['-verify_arch', 'arm64', join(application, 'Contents/MacOS/拾片')]);
  await runner('/usr/bin/codesign', ['--verify', '--deep', '--strict', application], { timeout: 120_000 });
  await runner('/usr/sbin/spctl', ['--assess', '--type', 'execute', application], { timeout: 120_000 });
  await runner('/usr/bin/xcrun', ['stapler', 'validate', application], { timeout: 120_000 });
}

export async function assertWindowsX64(application: string) {
  const notX64 = () => new AppError('UPDATE_IDENTITY', '安装包缺少有效的 Windows x64 启动程序。');
  const file = await open(application, 'r').catch(() => { throw notX64(); });
  try {
    const dos = Buffer.alloc(64), pe = Buffer.alloc(26);
    if ((await file.read(dos, 0, dos.length, 0)).bytesRead !== dos.length || dos.readUInt16LE(0) !== 0x5a4d) throw notX64();
    const offset = dos.readUInt32LE(0x3c);
    if (offset < 64 || (await file.read(pe, 0, pe.length, offset)).bytesRead !== pe.length || pe.readUInt32LE(0) !== 0x4550
      || pe.readUInt16LE(4) !== 0x8664 || pe.readUInt16LE(24) !== 0x20b || !(pe.readUInt16LE(22) & 0x2) || (pe.readUInt16LE(22) & 0x2000)) throw notX64();
  } finally { await file.close(); }
}

export async function checkWindowsApplication(application: string, version: string, runner: Runner, systemRoot = process.env.SystemRoot) {
  await assertWindowsX64(application);
  if (!systemRoot || !/^[a-z]:\\/i.test(systemRoot)) throw new AppError('UPDATE_SIGNATURE', 'Windows 签名校验工具不可用。');
  const powershell = win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const path = Buffer.from(application, 'utf8').toString('base64');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$file = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${path}'))`,
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    '$signature = Microsoft.PowerShell.Security\\Get-AuthenticodeSignature -LiteralPath $file',
    '$version = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($file)',
    '[Console]::WriteLine($signature.Status.ToString())',
    '[Console]::WriteLine($version.ProductName)',
    '[Console]::WriteLine($version.ProductVersion)',
  ].join('; ');
  const status = await runner(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { timeout: 120_000, maxOutput: 8192 }).catch(() => { throw new AppError('UPDATE_SIGNATURE', 'Windows 签名校验未完成。'); });
  const [signature, name, actual] = status.trim().split(/\r?\n/);
  if (signature !== 'Valid') throw new AppError('UPDATE_SIGNATURE', '安装包未通过 Windows 数字签名校验。');
  if (name !== '拾片' || (actual !== version && actual !== version + '.0')) throw new AppError('UPDATE_IDENTITY', '应用标识或版本与发行记录需要重新核对');
}

export async function stageApplication(release: ReleaseInfo, dataDirectory: string, runner: Runner, createProxy?: ProxyFactory) {
  if (!release.assetUrl || !release.sha256) throw new AppError('UPDATE_CHECKSUM', '请先获取应用发行校验清单');
  const target = applicationTarget(), version = release.version.replace(/^v/, '');
  const asset = `https://github.com/Z3FisherX/clipkeep/releases/download/${release.version}/Clipkeep-${version}-${target.suffix}.zip`;
  if (!applicationVersion.test(release.version) || release.assetUrl !== asset) throw new AppError('UPDATE_SOURCE', '安装包发行来源需要检查');
  const bytes = await downloadVerified(asset, release.sha256, 500 * 1024 ** 2, createProxy);
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(dataDirectory, 'application-update-'));
  const windows = process.platform === 'win32', destination = join(root, 'verified');
  try {
    await extractArchive(bytes, destination, !windows);
    const application = join(destination, target.folder, target.executable);
    if (windows) await checkWindowsApplication(application, version, runner);
    else await checkMacApplication(application, version, runner);
    return application;
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}
