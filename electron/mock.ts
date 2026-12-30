import { isYtdlpBinary } from './process/platform';
import { access, copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Runner } from './process';
import { run } from './process';
import { AppError } from './validation';
import { classifyFailure } from './failures';
import { parseSource, sourceUrl, youtubePlaylist } from './sources/urls';
import { platformName } from '../shared/platforms';
import type { RedirectProbe } from './sources/redirects';
export const MOCK_ID = 'abcdefghijk';
export const MOCK_PLAYLIST_URL = 'https://www.youtube.com/playlist?list=PLclipkeepDemo01';
export const MOCK_BILIBILI_PLAYLIST_URL = 'https://www.bilibili.com/video/BV1M34y1j7Aa';
export const mockMetadata = {
  id: MOCK_ID, title: '一小段海风 · 本地测试影片', duration: 3, uploader: '拾片测试工作台',
  formats: [
    { format_id: '137', ext: 'mp4', height: 1080, vcodec: 'avc1.640028', acodec: 'none', tbr: 1000 },
    { format_id: '136', ext: 'mp4', height: 720, vcodec: 'avc1.640028', acodec: 'none', tbr: 700 },
    { format_id: '140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 128 },
  ],
};
export function mockSourceMetadata(url: string, videoIndex = 1) {
  const source = parseSource(url);
  if (source.platform === 'youtube') return { ...mockMetadata, id: source.id,
    title: /^playlist00[1-3]$/.test(source.id) ? `播放列表 · 第 ${Number(source.id.slice(-1))} 条` : mockMetadata.title };
  const id = source.platform === 'generic' ? `web-video-${videoIndex}` : source.platform === 'twitter' ? `${source.id}_media`
    : source.id + (source.platform === 'bilibili' && source.part !== 1 ? `_p${source.part}` : '');
  const base = { id,
    title: source.url.startsWith(MOCK_BILIBILI_PLAYLIST_URL + '?') ? `B站多P · 第 ${source.part} P`
      : `${platformName(source.platform)} · 本地测试影片`, duration: 3, uploader: '拾片测试工作台',
    original_url: source.url, display_id: source.id, clipkeep_count: ['weibo', 'generic'].includes(source.platform) ? 3 : undefined,
    extractor_key: { bilibili: 'BiliBili', douyin: 'Douyin', xiaohongshu: 'XiaoHongShu', twitter: 'Twitter', tiktok: 'TikTok',
      vimeo: 'Vimeo', weibo: 'Weibo', wechat: 'Wechat', generic: 'Generic' }[source.platform] };
  if (source.platform === 'bilibili') return { ...base, formats: mockMetadata.formats };
  return { ...base, formats: [{ format_id: 'muxed', ext: 'mp4', vcodec: 'h264', acodec: source.url.includes('/silent.') ? 'none' : 'aac', width: 360, height: 640 }] };
}
function mockPlaylist(url: string) {
  const youtube = youtubePlaylist(sourceUrl(url));
  if (youtube) {
    const entries = youtube.url === MOCK_PLAYLIST_URL ? [1, 2, 3].map(index => ({
      id: `playlist00${index}`, ie_key: 'Youtube', playlist_index: index, title: `播放列表 · 第 ${index} 条`, duration: 3,
    })) : [];
    return { _type: 'playlist', id: youtube.id, extractor_key: 'YoutubeTab', original_url: youtube.url, entries };
  }
  if (url === MOCK_BILIBILI_PLAYLIST_URL) {
    const entries = [1, 2, 3].map(index => ({
      url: `${url}?p=${index}`, ie_key: 'BiliBili', playlist_index: index, title: `B站多P · 第 ${index} P`, duration: 3,
    }));
    return { _type: 'playlist', id: parseSource(url).id, extractor_key: 'BiliBili', original_url: url, entries };
  }
  return mockSourceMetadata(url);
}
export const mockRedirectProbe: RedirectProbe = async (url, signal) => {
  if (signal.aborted) throw new AppError('CANCELLED', '已取消读取。');
  return { bilibili: 'https://www.bilibili.com/video/BV1xx411c7mD?p=2', douyin: 'https://www.douyin.com/video/6961737553342991651',
    xiaohongshu: 'https://www.xiaohongshu.com/explore/674051740000000007027a15?xsec_token=mock-share-token', youtube: undefined,
    tiktok: 'https://www.tiktok.com/@sample/video/6748451240264420610', weibo: 'https://m.weibo.cn/status/4189191225395228',
    twitter: undefined, vimeo: undefined, wechat: undefined, generic: undefined }[parseSource(url).platform];
};
export function mockRunner(root: string): Runner {
  let writes = Promise.resolve();
  const incrementCount = () => {
    const counter = join(root, 'download-count');
    const update = writes.then(async () => {
      const count = Number(await readFile(counter, 'utf8').catch(() => '0'));
      await writeFile(counter, String(count + 1));
    });
    writes = update.catch(() => {});
    return update;
  };
  return async (executable, args, options = {}) => {
    if (!isYtdlpBinary(executable)) return run(executable, args, options);
    if (args.includes('--cookies-from-browser')) throw new AppError('TEST_AUTH', '测试模式禁止读取登录态。');
    if (args.includes('--version')) return '2026.08.19';
    if (args.includes('--dump-single-json')) {
      if (await access(join(root, 'slow-read')).then(() => true, () => false)) {
        for (let index = 0; index < 60; index++) {
          if (options.signal?.aborted) throw new AppError('CANCELLED', '已取消读取');
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      }
      if (await access(join(root, 'bot-check')).then(() => true, () => false))
        throw classifyFailure('ERROR: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for authentication.');
      if (args.includes('--flat-playlist')) return JSON.stringify(mockPlaylist(args.at(-1)!));
      const metadata = mockSourceMetadata(args.at(-1)!, args.includes('--playlist-items') ? Number(args[args.indexOf('--playlist-items') + 1]) : 1);
      if (await access(join(root, 'original-quality')).then(() => true, () => false))
        return JSON.stringify({ ...metadata, formats: [{ format_id: 'raw', ext: 'mp4', vcodec: 'h264', acodec: 'aac' }] });
      return JSON.stringify(metadata);
    }
    const audio = ['140', '30280'].includes(args[args.indexOf('-f') + 1]);
    const target = args[args.indexOf('-o') + 1].replace(/%%/g, '%').replace('%(ext)s', audio ? 'm4a' : 'mp4');
    await writeFile(`${target}.part`, 'mock partial — safe to keep');
    const fail = await access(join(root, 'fail-download')).then(() => true, () => false);
    for (let i = 0; i < 20; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      if (options.signal?.aborted) throw new AppError('CANCELLED', '已取消，临时文件已保留。');
      options.onLine?.(`CLIP_PROGRESS:137|${i * 5}%|1.2MiB/s|00:02|${i * 524288}|10485760|NA`);
    }
    if (fail) throw new AppError('NETWORK', '网络连接中断（本地模拟）。请重试。');
    await incrementCount();
    const fixture = args.at(-1)?.includes('/silent.') ? 'fixture-silent.mp4' : target.endsWith('.m4a') ? 'fixture.m4a' : 'fixture.mp4';
    await copyFile(join(root, fixture), target);
    options.onLine?.(`CLIP_FILE:${JSON.stringify(target)}`);
    return '';
  };
}
