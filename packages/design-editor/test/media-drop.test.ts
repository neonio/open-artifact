import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mediaDropNotice } from '../src/lib/media-drop.ts';

describe('media dropped on a playing artboard', () => {
  it('says how to place it from the canvas or from Prototype view', () => {
    assert.equal(mediaDropNotice('canvas', false), 'Image dropped. Press Stop on that artboard to place it.');
    assert.equal(mediaDropNotice('canvas', true), 'Video dropped. Press Stop on that artboard to place it.');
    assert.equal(mediaDropNotice('prototype', false), 'Image dropped — open the Properties panel to place it.');
  });
});
