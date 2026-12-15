import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BoardElement, ImageElement } from '@openartifactsai/whiteboard-core';
import { replacedImage, sectionBottomAround } from '../src/lib/image-replace.ts';
import { mediaReplaceRefusalMessage, REPLACE_MEDIA_MESSAGES } from '../src/lib/media.ts';

const picture = (extra: Partial<ImageElement> = {}): ImageElement => ({ type: 'image', id: 'p1', x: 100, y: 100, w: 212, h: 112, src: '/_blob/old', ...extra });

describe('replacing a picture', () => {
  it('keeps its place and width, and takes the new one’s shape', () => {
    const next = replacedImage(picture(), { src: '/_blob/new', size: { w: 400, h: 400 } });
    assert.deepEqual({ x: next.x, y: next.y, w: next.w, h: next.h, src: next.src }, { x: 100, y: 100, w: 212, h: 212, src: '/_blob/new' });
  });

  it('drops the old crop and alt text but keeps its link', () => {
    const next = replacedImage(picture({ crop: { zoom: 2, x: 0.5, y: 0.5 }, alt: 'Old', href: 'https://example.com' }), { src: '/_blob/new', size: null });
    assert.equal(next.crop, undefined);
    assert.equal(next.alt, undefined);
    assert.equal(next.href, 'https://example.com');
    assert.equal(next.h, 112);
  });

  it('keeps a taller one inside its section, drawn narrower and centred', () => {
    const next = replacedImage(picture(), { src: '/_blob/new', size: { w: 100, h: 400 } }, 300);
    assert.equal(next.h, 176);
    // The frame's padding stays: (176 - 12) × 100 / 400 + 12.
    assert.equal(next.w, 53);
    assert.equal(next.x, 100 + (212 - 53) / 2);
  });

  it('finds the bottom of the smallest section holding it', () => {
    const elements: BoardElement[] = [
      { type: 'container', id: 'big', x: 0, y: 0, w: 1000, h: 1000, color: 'yellow', text: '' },
      { type: 'container', id: 'small', x: 50, y: 50, w: 400, h: 400, color: 'yellow', text: '' },
      picture(),
    ];
    const bottom = sectionBottomAround(elements, 'p1');
    assert.ok(bottom !== undefined && bottom >= 450 && bottom < 1000, String(bottom));
    assert.equal(sectionBottomAround([picture()], 'p1'), undefined);
  });

  it('says what it did and why it would not', () => {
    assert.equal(REPLACE_MEDIA_MESSAGES.done(false), 'Image replaced');
    assert.equal(REPLACE_MEDIA_MESSAGES.done(true), 'Video replaced');
    assert.equal(REPLACE_MEDIA_MESSAGES.wrongKind(true), 'Pick a video file to replace a video.');
    assert.equal(mediaReplaceRefusalMessage('unplayable', true), 'This browser can’t play that video, so the video wasn’t replaced. Try an H.264 .mp4.');
    assert.equal(mediaReplaceRefusalMessage('unavailable', true), 'Uploads aren’t available in this view, so the video can’t be replaced.');
  });
});
