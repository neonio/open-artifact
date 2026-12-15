import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRead, requestedSpan, validRequest } from '../src/export/job.ts';
import { sceneChoices } from '../src/export/selection.ts';
import { filmSeconds, playSeconds } from '@openartifactsai/motion-core';

const small = { height: 144, fps: 1, maxBytes: 1 << 20 };
test('only integer frame, length and size bounds can start a render', () => {
  assert.equal(validRequest(small, 10000), true);
  assert.equal(validRequest({ height: 1080, fps: 60, maxBytes: 64 << 20, fromMs: 3600000, toMs: 3660000 }, 3600001), true);
  for (const patch of [
    { height: 0 },
    { height: 143 },
    { fps: 61 },
    { maxBytes: 1 },
    { filmMaxBytes: 65 << 20 },
    { fromMs: 0 },
    { toMs: 5 },
    { fromMs: 5, toMs: 5 },
    { fromMs: 0.01, toMs: 2 },
    { fromMs: 10000, toMs: 11000 },
    { fromMs: 0, toMs: 60001 },
  ]) {
    assert.equal(validRequest({ ...small, ...patch }, 10000), false, JSON.stringify(patch));
  }
  assert.deepEqual(requestedSpan({ ...small, fromMs: 1500, toMs: 8800 }, 7), {
    from: 1.5,
    to: 7,
    bitrate: Math.floor((8 * small.maxBytes * 0.9) / 5.5 - 128000),
  });
  assert.ok(requestedSpan({ ...small, fromMs: 0, toMs: 1000 }, 3600).bitrate < 150000);
  assert.doesNotThrow(() => checkRead(1, 1048576, 2));
  for (const [start, count] of [
    [-1, 4],
    [0, 1048577],
    [0, 0],
    [0.5, 2],
    [2, 1],
  ] as const)
    assert.throws(() => checkRead(start, count, 2), /bad_range/);
});
test('scene export follows play order, includes a gap until the next scene and keeps an overlay tail', () => {
  const a = { key: 'a', label: 'First', own: 'First', p0: playSeconds(0), a0: filmSeconds(3), dur: 2, nat: 2 };
  assert.deepEqual(sceneChoices({ parts: [a] }, 2), []);
  const b = { ...a, key: 'b', label: 'Last', p0: playSeconds(2.5), a0: filmSeconds(0) };
  assert.deepEqual(sceneChoices({ parts: [a, b] }, 6), [
    { number: 1, label: 'First', from: 0, to: 2.5 },
    { number: 2, label: 'Last', from: 2.5, to: 6 },
  ]);
});
