import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

describe('the video limit', () => {
  it('takes videos up to 32 MB where the host names no limit', async () => {
    const { MAX_VIDEO_UPLOAD_BYTES, mediaRefusalMessage } = await import('../src/lib/media.ts');
    const { setVideoLimit, shrinkFailureMessage } = await import('@openartifactsai/editor-kit/video-shrink');
    setVideoLimit(MAX_VIDEO_UPLOAD_BYTES);
    assert.equal(MAX_VIDEO_UPLOAD_BYTES, 32 * 1024 * 1024);
    assert.equal(mediaRefusalMessage('too_large', true), 'Videos over 32 MB can’t be added. Trim or compress this one first.');
    assert.equal(shrinkFailureMessage('too-long'), 'This video is too long to fit in 32 MB. Trim it to about 4 minutes or less.');
    setVideoLimit(25 * 1024 * 1024);
    assert.equal(mediaRefusalMessage('too_large', true), 'Videos over 25 MB can’t be added. Trim or compress this one first.');
    setVideoLimit(undefined);
  });
});
