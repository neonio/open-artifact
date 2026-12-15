import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canvasLossWatch, type LossProbe } from '../src/runtime/canvas-loss.ts';

function probe(): LossProbe & { lose(): void; restore(): void } {
  let gone = false;
  const listeners: Array<() => void> = [];
  return {
    lostNow: () => gone,
    onLost: (listener) => void listeners.push(listener),
    lose() {
      gone = true;
      for (const listener of listeners) listener();
    },
    restore() {
      gone = false;
    },
  };
}

describe('the stage canvases lost', () => {
  it('says "now" only while they are gone, and "ever" once they have been', () => {
    const canvas = probe();
    const lost = canvasLossWatch(canvas, () => true);
    assert.equal(lost('now'), false);
    assert.equal(lost('ever'), false);
    canvas.lose();
    assert.equal(lost('now'), true);
    canvas.restore();
    assert.equal(lost('now'), false);
    assert.equal(lost('ever'), true);
  });

  it('never says so for a frame that did not ask, or a film that draws on no canvas', () => {
    const canvas = probe();
    canvas.lose();
    assert.equal(canvasLossWatch(canvas, () => true)(undefined), false);
    assert.equal(canvasLossWatch(canvas, () => false)('now'), false);
    assert.equal(canvasLossWatch(null, () => true)('ever'), false);
  });
});
