import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { modelRate, patchSize } from '../src/music/features.ts';
import { musicDetector } from '../src/music/recognition.ts';

test('the offline classifier distinguishes an arpeggio from a test tone and silence', () => {
  const bytes = Uint8Array.from(readFileSync(new URL('../models/music.bin', import.meta.url)));
  const detect = musicDetector(bytes.buffer);
  const tone = Float32Array.from({ length: patchSize }, (_, n) => 0.4 * Math.sin((n / modelRate) * 440 * 2 * Math.PI));
  const melody = Float32Array.from({ length: patchSize }, (_, i) => {
    let v = 0;
    for (const [n, key] of [60, 67, 72, 64, 60, 67, 72, 76].entries()) {
      const t = i / modelRate - n / 8;
      if (t < 0) break;
      const root = 440 * 2 ** ((key - 69) / 12);
      for (let h = 1; h <= 5; h++) v += (0.35 / h) * Math.sin(t * root * h * 2 * Math.PI) * Math.exp(-t * (6 + h));
    }
    return v;
  });
  assert.ok(detect(melody, 1)[0]! > 0.75);
  assert.ok(detect(tone, 1)[0]! < 0.001);
  assert.ok(detect(new Float32Array(patchSize), 1)[0]! < 0.001);
  assert.throws(() => musicDetector(new ArrayBuffer(12)), /invalid/i);
});
