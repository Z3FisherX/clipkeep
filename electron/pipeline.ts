import { access, copyFile, link, mkdir, rename, unlink, lstat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, join } from 'node:path';
import type { Job, Tools } from '../shared/contracts';
import { audioExtension, outputExtension } from '../shared/files';
import { expectedDuration } from '../shared/media';
import { fetchSource, reusableSource, type Update } from './downloads/source';
import { checkClip, extractAudio, normalizeMedia, prepareCover } from './downloads/normalize';
import { prepareSubtitles, verifySubtitleFile } from './downloads/subtitles';
import { verifyMedia } from './media';
import { AppError, safeStem } from './validation';
import type { Runner } from './process';
import { hashFile } from './files/checksum';
export type { Update } from './downloads/source';
async function exists(path: string) { try { await access(path); return true; } catch { return false; } }
function checkAbort(signal: AbortSignal) {
  if (signal.aborted) throw new AppError('CANCELLED', '已取消，临时文件已保留。');
}
async function publish(source: string, destination: string, job: Job, update: Update, signal: AbortSignal) {
  update({ stageIndex: 2, phase: '生成文件校验和', stagePercent: 0, detail: '按已读取字节计算 SHA256' });
  const checksum = await hashFile(source, signal, stagePercent => update({ stagePercent }));
  checkAbort(signal);
  if (await exists(destination)) {
    const entry = await lstat(destination);
    if (!entry.isFile() || entry.isSymbolicLink() || checksum !== await hashFile(destination, signal))
      throw new AppError('EXISTS', '成果位置已有其他文件，请打开目录检查');
    update({ outputs: [...new Set([...job.outputs, destination])], checksums: { ...job.checksums, [basename(destination)]: checksum } });
    return;
  }
  try {
    try { await link(source, destination); }
    catch (error) {
      const code = typeof error === 'object' && error && 'code' in error ? error.code : undefined;
      if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes(String(code))) throw error;
      await copyFile(source, destination, constants.COPYFILE_EXCL);
    }
  }
  catch (error) {
    if (typeof error === 'object' && error && 'code' in error && error.code === 'EEXIST')
      throw new AppError('EXISTS', '同名成果文件已存在，未覆盖。请打开文件夹检查，或重新读取链接建立新任务。');
    throw error;
  }
  update({ outputs: [...new Set([...job.outputs, destination])], checksums: { ...job.checksums, [basename(destination)]: checksum } });
}
async function ensureSource(job: Job, tools: Tools, runner: Runner, signal: AbortSignal,
  useBrowser: boolean, update: Update, source: string, work: string, requestUrl: string, cover?: string) {
  checkAbort(signal);
  if (await exists(source)) {
    const subtitles = await prepareSubtitles(job, work, tools, runner, signal);
    update({ stageIndex: 2, phase: '检查可复用文件', percent: 88, detail: '读取本地媒体，不重复下载' });
    try {
      const actual = await verifyMedia(source, expectedDuration(job), job.mode !== 'audio', tools.ffprobe, runner, signal,
        job.mode === 'video' && job.info.hasAudio !== true, job.encoding, stagePercent => update({ stagePercent }),
        { clipped: !!job.clip, subtitles: job.subtitles === 'embed' ? subtitles.length : undefined });
      update({ actual });
      return { raw: await reusableSource(work, job), subtitles };
    }
    catch (error) {
      checkAbort(signal);
      if (!(error instanceof AppError) || !['INVALID_MEDIA', 'TOOL_FAILED'].includes(error.code)) throw error;
      await rename(source, `${source}.invalid-${Date.now()}`);
    }
  }
  const raw = await fetchSource(job, tools, runner, signal, useBrowser, update, work, requestUrl);
  const subtitles = await prepareSubtitles(job, work, tools, runner, signal);
  try {
    await normalizeMedia(raw, source, job, tools, runner, signal, update,
      { cover, subtitles: job.subtitles === 'embed' ? subtitles : undefined });
  }
  catch (error) {
    checkAbort(signal);
    if (error instanceof AppError && error.code === 'INVALID_MEDIA') {
      await rename(raw, `${raw}.invalid-${job.attempt}`);
      await unlink(join(work, 'download.json')).catch(() => {});
    }
    throw error;
  }
  return { raw, subtitles };
}

async function hasPublishedOutput(job: Job, destination: string, signal: AbortSignal) {
  const expected = job.checksums?.[basename(destination)];
  if (!expected || !job.outputs.includes(destination) || !await exists(destination)) return false;
  const entry = await lstat(destination);
  if (!entry.isFile() || expected !== await hashFile(destination, signal))
    throw new AppError('EXISTS', '成果位置已有其他文件，请打开目录检查');
  return true;
}

export async function executeJob(job: Job, tools: Tools, runner: Runner, signal: AbortSignal,
  useBrowser: boolean, update: Update, requestUrl = job.info.url, cover?: string): Promise<void> {
  checkClip(job);
  if (job.workName && !/^\.work(?:-\d+)?$/.test(job.workName)) throw new AppError('DIRECTORY', '任务工作目录需要检查');
  const work = join(job.directory, job.workName ?? '.work');
  await mkdir(work, { recursive: true, mode: 0o700 });
  if (!(await lstat(work)).isDirectory()) throw new AppError('DIRECTORY', '任务工作目录需要检查');
  const suffix = outputExtension(job);
  const source = join(work, `source.${suffix}`);
  const stem = job.outputStem ? safeStem(job.outputStem) : `${safeStem(job.info.title)} [${safeStem(job.info.id)}]`;
  const picture = await prepareCover(job.embedMetadata ? cover : undefined, work, tools, runner, signal);
  try {
    const { raw, subtitles } = await ensureSource(job, tools, runner, signal, useBrowser, update, source, work, requestUrl, picture);
    checkAbort(signal);
    await publish(source, join(job.directory, `${stem}.${suffix}`), job, update, signal);
    if (job.mode === 'both') {
      const audioSuffix = audioExtension(job);
      const audio = join(work, `audio-attempt-${job.attempt}.${audioSuffix}`);
      const destination = join(job.directory, `${stem}.${audioSuffix}`);
      if (!await hasPublishedOutput(job, destination, signal)) {
        await extractAudio(source, audio, job, tools, runner, signal, update, picture, job.audioFormat && !(audioSuffix === 'm4a' && suffix === 'mp4') ? raw : undefined);
        await publish(audio, destination, job, update, signal);
      }
    }
    if (job.subtitles === 'bilingual') {
      for (const { path, language } of subtitles) {
        await verifySubtitleFile(path);
        await publish(path, join(job.directory, `${stem}.${language}.srt`), job, update, signal);
      }
    }
    update({ subtitleTracks: subtitles.map(track => track.language) });
    if (raw) await unlink(raw).catch(() => {});
    await unlink(join(work, 'download.json')).catch(() => {});
  } finally {
    if (picture) await unlink(picture).catch(() => {});
  }
}
