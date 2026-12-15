import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cameraForNewWidth } from '../src/lib/resize-view.ts';

describe('the view when the board area changes width', () => {
  it('keeps the middle of the board in the middle', () => {
    const camera = { x: 100, y: 50, zoom: 2 };
    const next = cameraForNewWidth(camera, { w: 1000, h: 600 }, 600);
    assert.equal(next.x + 600 / 4, camera.x + 1000 / 4);
    assert.equal(next.y, 50);
    assert.equal(next.zoom, 2);
  });

  it('brings back a selection that lay across the view', () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    const near = { x: 820, y: 100, w: 150, h: 80 };
    const next = cameraForNewWidth(camera, { w: 1000, h: 600 }, 500, near);
    assert.ok(near.x + near.w <= next.x + 500, `the selection's right edge ${near.x + near.w} is past ${next.x + 500}`);
    assert.ok(near.x >= next.x);
  });

  it('leaves alone a selection that was already partly out of view', () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    const half = { x: 950, y: 100, w: 200, h: 80 };
    assert.deepEqual(cameraForNewWidth(camera, { w: 1000, h: 600 }, 500, half), cameraForNewWidth(camera, { w: 1000, h: 600 }, 500));
    const below = { x: 400, y: 900, w: 100, h: 80 };
    assert.deepEqual(cameraForNewWidth(camera, { w: 1000, h: 600 }, 500, below), cameraForNewWidth(camera, { w: 1000, h: 600 }, 500));
  });
});
