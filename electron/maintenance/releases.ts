import { z } from 'zod';
import { AppError } from '../errors';
import type { ReleaseInfo } from '../../shared/maintenance';
import type { ProxyFactory } from '../network/runner';
import { parserAsset, applicationTarget } from './platform';
import { readUpdate } from './download';

const releaseSchema = z.object({ tag_name: z.string(), html_url: z.string().url(), body: z.string().nullish(),
  assets: z.array(z.object({ name: z.string(), browser_download_url: z.string().url(), digest: z.string().nullish() })) });
const REPOSITORIES = { application: 'Z3FisherX/clipkeep', parser: 'yt-dlp/yt-dlp' };
export const parserVersion = /^20\d{2}\.\d{2}\.\d{2}$/;
export const applicationVersion = /^v?\d+\.\d+\.\d+$/;
interface ReleaseOptions { platform?: NodeJS.Platform; arch?: NodeJS.Architecture; createProxy?: ProxyFactory }
export async function readRelease(kind: keyof typeof REPOSITORIES, { platform, arch, createProxy }: ReleaseOptions = {}): Promise<ReleaseInfo> {
  const repository = REPOSITORIES[kind];
  const settings = { limit: 2 * 1024 ** 2, timeout: 20_000, createProxy };
  const body = await readUpdate(`https://api.github.com/repos/${repository}/releases/latest`, {
    ...settings, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Clipkeep' },
  });
  const release = releaseSchema.parse(JSON.parse(body.toString('utf8')));
  const url = `https://github.com/${repository}/releases/`, tag = release.tag_name;
  if (!(kind === 'parser' ? parserVersion : applicationVersion).test(tag) || release.html_url !== url + 'tag/' + tag)
    throw new AppError('UPDATE_SOURCE', '发行来源需要检查');
  const info: ReleaseInfo = { version: tag, url: release.html_url, notes: (release.body ?? '').slice(0, 6000) };
  const assetName = kind === 'parser' ? parserAsset(platform) : `Clipkeep-${tag.replace(/^v/, '')}-${applicationTarget(platform, arch).suffix}.zip`;
  const asset = release.assets.find(value => value.name === assetName);
  if (!asset) return info;
  const prefix = url + 'download/' + tag + '/';
  const sumName = kind === 'parser' ? 'SHA2-256SUMS' : 'SHA256SUMS.txt';
  const checksum = release.assets.find(value => value.name === sumName);
  if (kind === 'application' && !checksum) return info;
  if (asset.browser_download_url !== prefix + assetName || checksum && checksum.browser_download_url !== prefix + sumName)
    throw new AppError('UPDATE_SOURCE', '发行文件来源需要检查');
  const hashes = await readUpdate(prefix + sumName, settings);
  const matches = hashes.toString('utf8').split(/\r?\n/).flatMap(line => {
    const match = /^([a-f0-9]{64})[ \t]+\*?([^\r\n]+)$/.exec(line);
    return match?.[2] === assetName ? [match[1]] : [];
  });
  const [hash] = matches;
  if (matches.length !== 1 || asset.digest && asset.digest !== `sha256:${hash}`) throw new AppError('UPDATE_CHECKSUM', '官方校验清单需要检查');
  info.sha256 = hash;
  info.assetUrl = asset.browser_download_url;
  return info;
}
