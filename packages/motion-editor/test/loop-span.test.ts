import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmSeconds, leftLoopSpan, longEnoughToLoop, loopStep } from '@openartifactsai/motion-core';
import { spanToLoop } from '../src/review/loop-pick.ts';

test('a loop plays its stretch over, the whole film when looping, or stops at the end', () => {
  const span = { from: 2, to: 4 };
  assert.deepEqual(loopStep(3.9, 10, false, span), { kind: 'on' });
  assert.deepEqual(loopStep(4, 10, false, span), { kind: 'back', to: 2 });
  assert.deepEqual(loopStep(10, 10, true, null), { kind: 'back', to: 0 });
  assert.deepEqual(loopStep(10, 10, false, null), { kind: 'end' });
  assert.deepEqual(loopStep(10, 0, true, null), { kind: 'end' });
});

test('a looped stretch is left a quarter second past either end, and needs a second to loop', () => {
  const span = { from: 2, to: 4 };
  assert.equal(leftLoopSpan(1.8, span), false);
  assert.equal(leftLoopSpan(1.7, span), true);
  assert.equal(leftLoopSpan(4.25, span), false);
  assert.equal(leftLoopSpan(4.3, span), true);
  assert.equal(longEnoughToLoop({ from: 1, to: 2 }), true);
  assert.equal(longEnoughToLoop({ from: 1, to: 1.9994 }), false);
});

test('Loop loops from the R mark to the playhead, else the open comment on a stretch', () => {
  const base = { mark: null, now: 5, open: null, total: 8, clock: null };
  assert.equal(spanToLoop(base), null);
  assert.deepEqual(spanToLoop({ ...base, mark: 6.5, now: 2 }), { from: 2, to: 6.5 });
  assert.equal(spanToLoop({ ...base, mark: 2, now: 2.5 }), null);
  const open = { kind: 'range', from: filmSeconds(6), to: filmSeconds(9) } as const;
  assert.deepEqual(spanToLoop({ ...base, open }), { from: 6, to: 8 });
  assert.equal(spanToLoop({ ...base, mark: 4, now: 4.3, open }), null);
});
