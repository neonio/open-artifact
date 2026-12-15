import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { firstFlashSpan, flashFoundLine, flashSpans } from '../src/tools/flash-spans.ts';

const round = (spans: readonly (readonly [number, number])[]): number[][] => spans.map(([from, to]) => [Math.round(from * 100) / 100, Math.round(to * 100) / 100]);

describe('flash scan spans', () => {
  it('looks around each cut first, then at the stretches between, a margin into each side', () => {
    const spans = flashSpans(12, [
      { at: 0, length: 4 },
      { at: 4, length: 8 },
    ]);
    assert.deepEqual(round(spans), [
      [2.95, 6.1],
      [0, 4],
      [5.05, 12],
    ]);
  });

  it('looks at a short scene whole and joins what overlaps', () => {
    const spans = flashSpans(6, [
      { at: 0, length: 2 },
      { at: 2, length: 0.5 },
      { at: 2.5, length: 3.5 },
    ]);
    assert.deepEqual(round(spans), [
      [0.95, 4.6],
      [0, 2],
      [3.55, 6],
    ]);
  });

  it('scans a film of one scene from end to end', () => {
    assert.deepEqual(round(flashSpans(3, [{ at: 0, length: 3 }])), [[0, 3]]);
  });

  it('starts just before a moment asked for first', () => {
    assert.deepEqual(round([firstFlashSpan(5, 6)!]), [[4.8, 6]]);
    assert.deepEqual(round([firstFlashSpan(6, 6)!]), [[5.8, 6]]);
    assert.equal(firstFlashSpan(7, 6), null);
  });

  it('says where the flashing starts and in which scene', () => {
    assert.equal(flashFoundLine({ at: 3.2, scene: 'strobe' }), 'flashes too fast from 3.20 s, in scene strobe: more than three flashes in one second');
    assert.equal(flashFoundLine({ at: 0.5, scene: null }), 'flashes too fast from 0.50 s: more than three flashes in one second');
  });
});
