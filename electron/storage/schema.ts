import { z } from 'zod';
import type { Preferences, TaskRecord } from '../../shared/tasks';
const mode = z.enum(['video', 'audio', 'both']);
export const mediaFields = {
  audioFormat: z.enum(['m4a', 'mp3', 'flac']).optional(), subtitles: z.enum(['none', 'bilingual', 'embed']).optional(),
  embedMetadata: z.boolean().optional(),
};
export const clipSchema = z.object({ start: z.number().int().min(0), end: z.number().int().max(359999) }).strict().refine(v => v.start < v.end);
export const proxySchema = z.string().max(270).regex(/^http:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?:[1-9]\d{0,4}$/i)
  .refine(value => URL.canParse(value) && !/\s/.test(value));
export const preferencesSchema = z.object({ mode, ...mediaFields,
  theme: z.enum(['system', 'light', 'dark']).optional(), initialized: z.boolean().optional(), background: z.boolean().optional(),
  concurrency: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  proxyMode: z.enum(['system', 'custom', 'direct']).optional(), proxyUrl: proxySchema.optional(), quality: z.enum(['best', '1080', '720']), directory: z.string().min(1),
  encoding: z.enum(['compatible', 'original']).optional(), retentionDays: z.union([z.literal(0), z.literal(7), z.literal(30)]).optional(),
  organization: z.enum(['task', 'platform', 'author', 'date']).optional(), naming: z.enum(['title', 'date']).optional(),
  density: z.enum(['standard', 'comfortable']).optional(), notifications: z.boolean().optional() });
const quality = z.object({ codec: z.string().optional(), fps: z.number().optional(), bytes: z.number().optional(), id: z.string(), height: z.number(), width: z.number().optional(), label: z.string(), hasAudio: z.boolean(), needsConversion: z.boolean().optional() });
const info = z.object({
  thumbnail: z.string().regex(/^[a-f0-9]{64}\.(jpg|png|webp)$/).optional(),
  subtitleLanguages: z.array(z.string().max(40)).max(500).optional(), id: z.string(), platform: z.enum(['youtube', 'bilibili', 'douyin', 'xiaohongshu', 'twitter', 'tiktok', 'vimeo', 'weibo', 'wechat', 'generic']),
  url: z.string(), title: z.string(), uploader: z.string(), duration: z.number().optional(), qualities: z.array(quality),
  audioId: z.string().optional(), audioFromVideo: z.boolean().optional(), videoIndex: z.number().optional(), videoCount: z.number().optional(),
  hasAudio: z.boolean().optional(), captured: z.boolean().optional() });
export const taskSchema = z.object({ ...mediaFields, held: z.boolean().optional(), clip: clipSchema.optional(), id: z.string().uuid(), requestId: z.string().uuid(), identity: z.string(), info, mode,
  qualityId: z.string().optional(), directory: z.string(), status: z.enum(['running', 'cancelling', 'cancelled', 'failed', 'done', 'queued', 'awaitingInput', 'interrupted']),
  phase: z.string(), percent: z.number(), detail: z.string(), outputs: z.array(z.string()), attempt: z.number(),
  accessMode: z.enum(['public', 'browser', 'session']).optional(), error: z.object({ code: z.string(), message: z.string(), taskId: z.string().optional() }).optional(),
  encoding: z.enum(['compatible', 'original']).optional(), startedAt: z.number().optional(), phaseStartedAt: z.number().optional(), stagePercent: z.number().optional(),
  checksums: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/)).optional(),
  subtitleTracks: z.array(z.string().max(40)).max(2).optional(), outputBytes: z.number().nonnegative().optional(), outputStem: z.string().max(400).optional(),
  trashed: z.boolean().optional(),
  recovery: z.enum(['public', 'link', 'browser', 'session']), settings: preferencesSchema, createdAt: z.number(), updatedAt: z.number(),
  endedAt: z.number().optional(), revision: z.number(), workName: z.string().regex(/^\.work(?:-\d+)?$/).optional(), actual: z.object({ width: z.number().optional(), height: z.number().optional(), audio: z.boolean() }).optional() });
export const stateSchema = z.object({ schemaVersion: z.literal(1), preferences: preferencesSchema, tasks: z.array(taskSchema) });
export interface StoredState { schemaVersion: 1; preferences: Preferences; tasks: TaskRecord[] }
