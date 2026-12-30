import { z } from 'zod';
import { authSchema } from '../validation';
import { clipSchema, mediaFields, preferencesSchema } from '../storage/schema';
import type { VideoInfo } from '../../shared/contracts';
import type { EnqueueInput } from '../../shared/tasks';
import { AppError } from '../errors';
export const enqueueSchema = authSchema.extend({ ...mediaFields, clip: clipSchema.nullish(), startNow: z.boolean().optional(), inspectionId: z.string().uuid(), requestId: z.string().uuid(),
  mode: z.enum(['video', 'audio', 'both']), qualityId: z.string().regex(/^[\w.-]{1,100}$/).optional(),
  autoStart: z.boolean().optional(), held: z.boolean().optional(), expectedDirectory: z.string().min(1).optional(),
  originalConfirmed: z.boolean().optional(), allowDuplicate: z.boolean().optional(), taskId: z.string().uuid().optional(), encoding: z.enum(['compatible', 'original']).optional() });
export const taskActionSchema = z.object({ action: z.enum(['run', 'pause', 'cancel', 'retry', 'retryNow', 'retryNetwork', 'remove', 'clearHistory', 'move', 'edit']),
  ids: z.array(z.string().uuid()).min(1).max(1000).optional(),
  id: z.string().uuid().optional(), position: z.number().int().min(0).optional(), mode: z.enum(['video', 'audio', 'both']).optional(),
  quality: z.enum(['best', '1080', '720']).optional(), directory: z.string().optional() }).strict()
  .refine(input => input.action === 'retryNetwork'
    ? !!input.ids && Object.keys(input).every(key => key === 'action' || key === 'ids')
    : input.ids === undefined);
export const preferenceInputSchema = preferencesSchema.partial().strict();
export const historySchema = z.object({
  archived: z.boolean().optional(), platform: z.string().max(40).optional(),
  category: z.enum(['completed', 'attention', 'active']).optional(), text: z.string().max(300).optional(), status: z.enum(['done', 'failed', 'cancelled']).optional(), page: z.number().int().min(0).optional(), id: z.string().uuid().optional() }).strict();
export const fileSchema = z.object({ id: z.string().uuid(), output: z.number().int().min(0).max(3).optional(), source: z.boolean().optional(),
  operation: z.enum(['copy', 'reveal']).optional() }).strict()
  .refine(value => !value.source || value.output === undefined && !value.operation);
export function checkSelection(info: VideoInfo, input: Pick<EnqueueInput, 'mode' | 'qualityId' | 'originalConfirmed'>) {
  if (input.mode !== 'video' && !info.audioId) throw new AppError('FORMAT', '当前来源提供画面，请选择视频保存');
  if (input.mode === 'audio') return;
  const quality = info.qualities.find(q => q.id === input.qualityId);
  if (!quality) throw new AppError('FORMAT', '请选择可用清晰度');
  if (!quality.height && !input.originalConfirmed) throw new AppError('ORIGINAL_QUALITY', '请确认使用原始画质，尺寸以成品为准');
}
