import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SAMPLE_SIZE, inkIn, inkPlace, squareAround } from '../src/layers/thumb-picture.ts';

test('a square round a thing: its long side, centred and kept on the film', () => {
  assert.deepEqual(squareAround({ x: 100, y: 100, w: 200, h: 100 }, 1920, 1080), { x: 100, y: 50, w: 200, h: 200 });
  // Small things get a tenth of the film's short side.
  assert.deepEqual(squareAround({ x: 0, y: 0, w: 10, h: 10 }, 1920, 1080), { x: 0, y: 0, w: 108, h: 108 });
  // A long thin thing is read round its middle, two and a half widths square.
  assert.deepEqual(squareAround({ x: 0, y: 500, w: 1920, h: 80 }, 1920, 1080), { x: 860, y: 440, w: 200, h: 200 });
  assert.equal(squareAround({ x: 2000, y: 0, w: 100, h: 100 }, 1920, 1080), null);
});

test('ink: the box round what is drawn, and whether it needs a ground', () => {
  const size = 10;
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let y = 2; y < 6; y++)
    for (let x = 3; x < 5; x++) {
      const at = (y * size + x) * 4;
      pixels.set([255, 255, 255, 255], at);
    }
  assert.deepEqual(inkIn(pixels, size), { x: 3, y: 2, w: 2, h: 4, stark: true });
  assert.equal(inkIn(new Uint8ClampedArray(size * size * 4), size), null);
  pixels.fill(0);
  pixels.set([120, 120, 120, 255], 0);
  assert.equal(inkIn(pixels, size, 0.03), null);
  assert.deepEqual(inkIn(pixels, size, 0.005), { x: 0, y: 0, w: 1, h: 1, stark: false });
});

test('a thing is drawn whole with a margin, or cut at the sample scale', () => {
  const whole = inkPlace({ x: 10, y: 20, w: 40, h: 20 }, 48, false);
  assert.deepEqual([whole.x, whole.y, whole.w, whole.h].map((n) => Math.round(n * 10) / 10), [4.8, 14.4, 38.4, 19.2]);
  assert.deepEqual(inkPlace({ x: 0, y: 0, w: SAMPLE_SIZE, h: SAMPLE_SIZE }, 48, true), { x: 0, y: 0, w: 48, h: 48 });
});
