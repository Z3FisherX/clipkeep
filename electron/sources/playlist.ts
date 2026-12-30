import { z } from 'zod';
import type { PlaylistEntry, Tools } from '../../shared/contracts';
import { platformForHost } from '../../shared/platforms';
import { playlistArgs } from '../commands';
import { AppError } from '../errors';
import { readPublicHttps } from '../network/public-https';
import type { ProxyFactory } from '../network/runner';
import type { Runner } from '../process';
import { resolveSource, type RedirectProbe } from './redirects';
import { parseSource, sourceUrl, youtubePlaylist } from './urls';

const limit = 50;
const duration = z.number().positive().nullish().catch(undefined);
const title = z.string().nullish().catch(undefined);
const listing = z.object({
  _type: z.literal('playlist'), id: z.string(), extractor_key: z.string(),
  original_url: z.string().optional(), entries: z.array(z.unknown()),
});
const entry = z.object({
  id: z.string().optional(), url: z.string().optional(),
  ie_key: z.string().optional(), playlist_index: z.number().int().min(1).max(limit).nullish(),
  title, duration,
});
const bilibiliParts = z.object({
  code: z.literal(0), data: z.array(z.object({ page: z.number().int().positive(), part: title, duration })).max(3000),
});
interface PlaylistOptions {
  createProxy?: ProxyFactory; redirectProbe?: RedirectProbe; read?: typeof readPublicHttps;
}
type Target =
  | { platform: 'youtube'; id: string; url: string }
  | { platform: 'bilibili'; id: string; url: string };

function invalidMetadata() {
  return new AppError('PLAYLIST_METADATA', '播放列表与原链接需要核对，请重新读取。');
}

function cleanTitle(value: string | null | undefined) {
  return value ? Array.from(value).filter(char => {
    const point = char.codePointAt(0)!;
    return point >= 32 && point !== 127;
  }).slice(0, 300).join('').trim() : undefined;
}

function cancellation(signal: AbortSignal) {
  if (signal.aborted) throw new AppError('CANCELLED', '已取消读取。');
}

async function targetFor(input: string, signal: AbortSignal, redirectProbe?: RedirectProbe): Promise<Target | undefined> {
  const url = sourceUrl(input);
  const youtube = youtubePlaylist(url);
  if (youtube) return { platform: 'youtube', ...youtube };
  if (platformForHost(url.hostname)?.id !== 'bilibili') return;
  const source = await resolveSource(input, signal, redirectProbe);
  if (source.explicitPart) return;
  return { platform: 'bilibili', id: source.id, url: `https://www.bilibili.com/video/${source.id}` };
}

function youtubeEntry(candidate: z.infer<typeof entry>, position: number): PlaylistEntry | undefined {
  const id = candidate.id;
  if (!id || !/^[\w-]{11}$/.test(id) || candidate.ie_key && candidate.ie_key !== 'Youtube') return;
  if (candidate.url && candidate.url !== id) {
    try {
      const source = parseSource(candidate.url);
      if (source.platform !== 'youtube' || source.id !== id) return;
    } catch { return; }
  }
  const index = candidate.playlist_index ?? position;
  return { index, url: `https://www.youtube.com/watch?v=${id}`, title: cleanTitle(candidate.title) || `第 ${index} 条视频`, duration: candidate.duration ?? undefined };
}

function bilibiliEntry(candidate: z.infer<typeof entry>, target: Target, identity: string): PlaylistEntry | undefined {
  if (!candidate.url || candidate.ie_key && candidate.ie_key !== 'BiliBili') return;
  try {
    const source = parseSource(candidate.url);
    if (source.platform !== 'bilibili' || source.id !== identity || !source.explicitPart || !source.part || source.part > limit
      || candidate.playlist_index && source.part !== candidate.playlist_index) return;
    const index = source.part;
    return { index, url: `${target.url}?p=${index}`, title: cleanTitle(candidate.title) || `第 ${index} P`, duration: candidate.duration ?? undefined };
  } catch { return; }
}

function belongsTo(result: z.infer<typeof listing>, target: Target) {
  if (result.original_url && result.original_url !== target.url) return false;
  if (target.platform === 'youtube') return result.extractor_key === 'YoutubeTab' && result.id === target.id;
  if (result.extractor_key !== 'BiliBili') return false;
  if (target.id.startsWith('av')) return result.original_url === target.url && /^BV[a-zA-Z0-9]{10}$/.test(result.id);
  return result.id === target.id;
}

async function enrichBilibiliParts(target: Target, entries: PlaylistEntry[], signal: AbortSignal, options: PlaylistOptions) {
  if (!options.createProxy) return entries;
  // BiliBiliIE's flat playlist response supplies member links without part names or duration.
  const endpoint = new URL('https://api.bilibili.com/x/player/pagelist');
  if (target.id.startsWith('av')) endpoint.searchParams.set('aid', target.id.slice(2));
  else endpoint.searchParams.set('bvid', target.id);
  try {
    const reply = await (options.read ?? readPublicHttps)(endpoint.href, options.createProxy, {
      signal, limit: 512 * 1024, timeout: 10_000, redirects: 0,
      allowUrl: url => url.href === endpoint.href, headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    if (reply.status !== 200) return entries;
    const parsed = bilibiliParts.safeParse(JSON.parse(reply.bytes.toString('utf8')));
    if (!parsed.success) return entries;
    const byPart = new Map(parsed.data.data.map(part => [part.page, part]));
    return entries.map(item => {
      const part = byPart.get(item.index);
      return { ...item, title: cleanTitle(part?.part) || item.title, duration: part?.duration ?? item.duration };
    });
  } catch {
    cancellation(signal);
    return entries;
  }
}

export async function inspectPlaylist(input: string, tools: Tools, runner: Runner, signal: AbortSignal, useBrowser: boolean,
  options: PlaylistOptions = {}): Promise<PlaylistEntry[]> {
  cancellation(signal);
  const target = await targetFor(input, signal, options.redirectProbe);
  if (!target) return [];
  const rawText = await runner(tools.ytdlp, playlistArgs(tools, useBrowser, limit, target.url), {
    platform: target.platform, network: 'public', signal, timeout: 45_000, maxOutput: 3 * 1024 ** 2,
  });
  cancellation(signal);
  let raw: unknown;
  try { raw = JSON.parse(rawText); }
  catch { throw invalidMetadata(); }
  if (typeof raw !== 'object' || raw === null) throw invalidMetadata();
  if (target.platform === 'bilibili' && !('entries' in raw)) return [];
  const parsed = listing.safeParse(raw);
  if (!parsed.success || !belongsTo(parsed.data, target)) throw invalidMetadata();
  const items: PlaylistEntry[] = [];
  const seen = new Set<number>();
  for (const [index, rawEntry] of parsed.data.entries.slice(0, limit).entries()) {
    const candidate = entry.safeParse(rawEntry);
    if (!candidate.success) continue;
    const item = target.platform === 'bilibili' ? bilibiliEntry(candidate.data, target, parsed.data.id) : youtubeEntry(candidate.data, index + 1);
    if (!item || seen.has(item.index)) continue;
    seen.add(item.index);
    items.push(item);
  }
  if (!items.length) throw new AppError('PLAYLIST_EMPTY', '这个播放列表当前没有可读取的视频。');
  return target.platform === 'bilibili' ? enrichBilibiliParts(target, items, signal, options) : items;
}
