import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pinsUnderBars } from '../src/collab/pins.ts';

describe('pinsUnderBars', () => {
  const zoomBar = { x: 600, y: 540, w: 180, h: 40 };

  it('sends a pin under a bar to the nearer edge', () => {
    const covered = pinsUnderBars(
      [
        { id: 'under', left: 620, top: 530 },
        { id: 'clear', left: 300, top: 300 },
        { id: 'touching', left: 564, top: 540 },
      ],
      [zoomBar],
      36,
      600,
    );
    assert.deepEqual([...covered], [['under', 'below']]);
  });

  it('sends a pin under a bar near the top to the top edge', () => {
    assert.deepEqual([...pinsUnderBars([{ id: 'a', left: 10, top: 5 }], [{ x: 0, y: 0, w: 200, h: 30 }], 36, 600)], [['a', 'above']]);
  });

  it('covers nothing without bars', () => {
    assert.equal(pinsUnderBars([{ id: 'a', left: 620, top: 530 }], [], 36, 600).size, 0);
  });
});
