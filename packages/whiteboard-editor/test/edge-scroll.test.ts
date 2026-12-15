import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EDGE_SCROLL, edgePush, edgeScrollStep } from '../src/tools/edge-scroll.ts';

describe('scrolling at the view edges', () => {
  it('pushes harder the closer the pointer is to an edge, and fully past it', () => {
    assert.equal(edgePush(400, 800), 0);
    assert.equal(edgePush(EDGE_SCROLL.zonePx, 800), 0);
    assert.equal(edgePush(16, 800), -0.5);
    assert.equal(edgePush(0, 800), -1);
    assert.equal(edgePush(-40, 800), -1);
    assert.equal(edgePush(800 - 8, 800), 0.75);
    assert.equal(edgePush(900, 800), 1);
  });

  it('does not push in a view too small for edge zones', () => {
    assert.equal(edgePush(0, 4 * EDGE_SCROLL.zonePx - 1), 0);
    assert.equal(edgePush(0, 4 * EDGE_SCROLL.zonePx), -1);
  });

  it('scrolls by speed × time, a slow frame counting as at most the longest step', () => {
    assert.deepEqual(edgeScrollStep({ x: 0, y: 300 }, 800, 600, 10), { dx: -7.2, dy: 0 });
    const slow = edgeScrollStep({ x: 400, y: 600 }, 800, 600, 500);
    assert.equal(slow.dx, 0);
    assert.equal(slow.dy, (EDGE_SCROLL.speed * EDGE_SCROLL.maxStepMs) / 1000);
  });
});
