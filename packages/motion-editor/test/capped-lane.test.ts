import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sightShift } from '../src/timeline/capped-lane.ts';

describe('keeping a row in sight in a capped lane', () => {
  const lane = { top: 100, bottom: 160 };
  test('leaves a row in sight alone', () => {
    assert.equal(sightShift(lane, { top: 120, bottom: 138 }, 16), 0);
  });
  test('scrolls up or down to it with room around it', () => {
    assert.equal(sightShift(lane, { top: 90, bottom: 108 }, 16), -22);
    assert.equal(sightShift(lane, { top: 150, bottom: 168 }, 16), 20);
  });
  test('keeps less room when the lane is barely taller than the row', () => {
    assert.equal(sightShift({ top: 0, bottom: 22 }, { top: 30, bottom: 48 }, 16), 28);
  });
});

describe('the room the laid rows have under the strip', () => {
  test('is what the stage can give up while keeping half the plain timeline’s height, less the rows under them', async () => {
    const { rowsRoom } = await import('../src/timeline/strip-fit.ts');
    assert.equal(rowsRoom({ player: 600, strip: { top: 40, bar: 200 }, plain: { top: 40, bar: 112 }, rem: 16, sound: 30 }), 106);
    assert.equal(rowsRoom({ player: 600, strip: undefined, plain: undefined, rem: 16, sound: 0 }), null);
  });
});
