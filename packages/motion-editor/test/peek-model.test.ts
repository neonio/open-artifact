import assert from 'node:assert/strict';
import { test } from 'node:test';
import { opaquePicture, peekScale } from '../src/style/peek-model.ts';

test('a palette is tried at half width on a wide film, and only on an opaque picture', () => {
  assert.equal(peekScale(1920), 0.5);
  assert.equal(peekScale(1280), 1);
  const solid = new Uint8ClampedArray(64 * 64 * 4).fill(255);
  assert.equal(opaquePicture(solid), true);
  solid[3] = 0;
  assert.equal(opaquePicture(solid), false);
});
