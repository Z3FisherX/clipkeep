import assert from 'node:assert/strict';
import test from 'node:test';
import type { VideoInfo } from '../shared/contracts';
import { draftQuality } from '../src/features/tasks/draftQuality';

const video: VideoInfo = {
  id: 'abcdefghijk', platform: 'youtube', url: 'https://youtu.be/abcdefghijk', title: '示例', uploader: '作者',
  qualities: [
    { id: '137', height: 1080, hasAudio: false, label: '1080p' },
    { id: '136', height: 720, hasAudio: false, label: '720p' },
  ],
};

test('a shared format ID cannot carry a manual quality choice to another video or another post entry', () => {
  const second = { ...video, id: 'abcdefghijl', url: 'https://youtu.be/abcdefghijl' };
  assert.equal(draftQuality(second, '1080', video, '136'), '137');
  assert.equal(draftQuality(video, '720', undefined, '137'), '136');
  const post: VideoInfo = { ...video, platform: 'weibo', videoCount: 3, videoIndex: 1 };
  assert.equal(draftQuality({ ...post, videoIndex: 2 }, '1080', post, '136'), '137');
});

test('rereading the same video preserves only an available format with unchanged dimensions', () => {
  assert.equal(draftQuality({ ...video, inspectionId: 'refreshed' }, '1080', video, '136'), '136');
  const [high, low] = video.qualities;
  assert.equal(draftQuality({ ...video, qualities: [high] }, '1080', video, '136'), '137');
  assert.equal(draftQuality({ ...video, qualities: [high, { ...low, height: 2160 }] }, '1080', video, '136'), '137');
});

test('a new source with unknown dimensions never inherits the original quality from another draft', () => {
  const original = { ...video, qualities: [{ id: 'original', height: 0, label: '原始画质', hasAudio: true }] };
  assert.equal(draftQuality(original, 'best', undefined, 'original'), '');
  assert.equal(draftQuality(original, 'best', original, 'original'), 'original');
});
