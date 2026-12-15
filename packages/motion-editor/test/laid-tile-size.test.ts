import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { tileSize } from '../src/laid/tiles.ts';

describe('a laid video’s frames on its bar', () => {
  it('are 64 pixels high, and lower for a very wide video, never more than eight heights wide', () => {
    assert.deepEqual(tileSize(1920, 1080), [114, 64]);
    assert.deepEqual(tileSize(10000, 500), [512, 26]);
  });
});
