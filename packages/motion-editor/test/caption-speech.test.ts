import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { playSeconds, type ClipSoundUse } from '@openartifactsai/motion-core';
import { speechOnClock, speechSpans, stepPeaks } from '../src/captions/speech.ts';

/** A file at 1000 samples a second, loud (1) or quiet (0.05) in the stretches given, silent elsewhere. */
function file(seconds: number, loud: [number, number][], quiet: [number, number][] = []): Float32Array {
  const samples = new Float32Array(seconds * 1000);
  for (const [level, spans] of [
    [1, loud],
    [0.05, quiet],
  ] as const)
    for (const [from, to] of spans) samples.fill(level, from * 1000, to * 1000);
  return samples;
}

describe('speech on the Captions row', () => {
  test('finds the loud stretches, leaves out quiet ones', () => {
    const peaks = stepPeaks({ samples: file(4, [[0.5, 1.5]], [[2, 3]]), rate: 1000 });
    assert.deepEqual(speechSpans(peaks, 0, 4), [[0.5, 1.5]]);
  });

  test('joins stretches closer than the gap and drops short bursts', () => {
    const peaks = stepPeaks({ samples: file(4, [[0.5, 1], [1.2, 1.6], [3, 3.1]]), rate: 1000 });
    assert.deepEqual(speechSpans(peaks, 0, 4), [[0.5, 1.6]]);
  });

  test('is cut to the stretch of the file that plays, placed and stretched on the play clock', () => {
    const peaks = stepPeaks({ samples: file(6, [[2, 4]]), rate: 1000 });
    const use: ClipSoundUse = { name: 'a.mp4', level: 1, loop: false, at: playSeconds(10), dur: 1.5, second: 3, rate: 2 };
    assert.deepEqual(speechOnClock(peaks, use), [[10, 10.5]]);
  });

  test('a silent file has no speech', () => {
    assert.deepEqual(speechSpans(stepPeaks({ samples: new Float32Array(2000), rate: 1000 }), 0, 2), []);
  });
});
