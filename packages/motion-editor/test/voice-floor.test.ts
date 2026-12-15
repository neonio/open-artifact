import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { voiceFloor } from '../src/recut/voice-fit.ts';
import { speedAtLength } from '../src/recut/bounds.ts';
import { lengthAtSpeed } from '../src/recut/words.ts';

describe('a scene kept long enough for its voiceover', () => {
  const part = { playStart: 10, playDur: 8 };
  test('needs room for each line from where it starts, as a share of the scene', () => {
    const near = (actual: number, expected: number): void => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);
    near(voiceFloor([{ at: 14, dur: 2.05 }], part), 4);
    near(voiceFloor([{ at: 10, dur: 3.05 }, { at: 16, dur: 1.05 }], part), 4);
  });
  test('leaves out lines in other scenes', () => {
    assert.equal(voiceFloor([{ at: 2, dur: 9 }, { at: 18, dur: 4 }], part), 0);
  });
});

describe('a length at an offered speed', () => {
  test('is said with the speed', () => {
    assert.equal(speedAtLength(6, 3), 2);
    assert.equal(speedAtLength(6, 12), 0.5);
    assert.equal(speedAtLength(6, 6), null);
    assert.equal(lengthAtSpeed('3 s', 2), '3 s, 2× speed');
    assert.equal(lengthAtSpeed('4 s', null), '4 s');
  });
});
