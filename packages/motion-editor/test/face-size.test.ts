import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dragWidth, faceRect, growSide, resizeToward } from '../src/recording/face-size.ts';

const frame = { width: 1920, height: 1080 };
const near = (a: number, b: number): boolean => Math.abs(a - b) < 2e-3;

describe('resizing a recorded face', () => {
  it('grows away from the edges it is near', () => {
    assert.deepEqual(growSide({ x: 0.85, y: 0.8, w: 0.2 }), { x: -1, y: -1 });
    assert.deepEqual(growSide({ x: 0.2, y: 0.3, w: 0.2 }), { x: 1, y: 1 });
  });

  it('keeps the far corner where it was', () => {
    const from = { x: 0.8, y: 0.7, w: 0.2 };
    const to = resizeToward(from, 0.25, { x: -1, y: -1 }, frame);
    const [a, b] = [faceRect(from, frame), faceRect(to, frame)];
    assert.ok(near(a.x + a.w, b.x + b.w), 'the right edge stays');
    assert.ok(near(a.y + a.h, b.y + b.h), 'the bottom edge stays');
    assert.ok(near(to.w, 0.25));
  });

  it('turns a drag of the handle into a width, outward growing it', () => {
    assert.ok(dragWidth(0.2, -40, -40, { x: -1, y: -1 }, 1000) > 0.2);
    assert.ok(dragWidth(0.2, 40, 40, { x: -1, y: -1 }, 1000) < 0.2);
    assert.equal(dragWidth(0.2, 10, 10, { x: 1, y: 1 }, 0), 0.2);
  });
});
