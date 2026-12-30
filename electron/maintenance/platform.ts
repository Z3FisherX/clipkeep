import { AppError } from '../errors';

export function parserAsset(platform = process.platform) {
  return platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp_macos';
}

export function parserFilename(platform = process.platform) {
  return platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
}

export function applicationTarget(platform = process.platform, arch = process.arch) {
  if (platform === 'win32' && arch === 'x64') return { suffix: 'win-x64', folder: '拾片-win32-x64', executable: '拾片.exe' };
  if (platform === 'darwin' && arch === 'arm64') return { suffix: 'mac-arm64', folder: '拾片-darwin-arm64', executable: '拾片.app' };
  throw new AppError('UPDATE_PLATFORM', '当前系统架构没有对应的安装包。');
}
