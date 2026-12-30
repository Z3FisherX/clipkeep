import { useState } from 'react';
import type { OutputMode, VideoInfo } from '../shared/contracts';
import { platformName } from '../shared/platforms';
import { Icon } from './Icons';

export function durationText(seconds?: number) {
  if (!seconds) return '';
  const total = Math.floor(seconds);
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
    .slice(total >= 3600 ? 0 : 1).map(n => String(n).padStart(2, '0')).join(':');
}
export function Thumbnail({ info, mode }: { info: VideoInfo; mode: OutputMode }) {
  const [failed, fail] = useState<string>();
  return <div className={'thumbnail thumb-' + info.platform}>
    <Icon name={mode === 'audio' ? 'audio' : 'play'} size={25}/><span>{platformName(info.platform)}</span>
    {info.thumbnail && info.thumbnail !== failed && <img alt="" loading="lazy" src={'app://clipkeep/thumbs/' + info.thumbnail}
      onError={() => fail(info.thumbnail)}/>}
    {!!info.duration && <time>{durationText(info.duration)}</time>}
  </div>;
}
