import type { VideoInfo } from '../../../shared/contracts';
import { preferredQuality, type QualityPolicy } from '../../../shared/tasks';

export function draftQuality(info: VideoInfo, policy: QualityPolicy, previous: VideoInfo | undefined, selection: string) {
  if (previous && previous.platform === info.platform && previous.id === info.id
    && previous.url === info.url && previous.videoIndex === info.videoIndex) {
    const before = previous.qualities.find(quality => quality.id === selection);
    const current = info.qualities.find(quality => quality.id === selection);
    if (before && current && before.width === current.width && before.height === current.height) return current.id;
  }
  return preferredQuality(info, policy)?.id ?? '';
}
