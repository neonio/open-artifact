import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ClockPart } from '@openartifactsai/motion-core';
import { pickAfterMove, pickedPartIndex } from '../src/timeline/pick-rules.ts';

const parts = [{ key: 'a' }, { key: null }, { key: 'c' }] as unknown as ClockPart[];

describe('the scene picked on the timeline', () => {
  test('shows once the playhead is in it, and not before', () => {
    const picked = { key: 'c', reached: false };
    assert.equal(pickedPartIndex(picked, parts, 0), -1);
    assert.equal(pickedPartIndex(picked, parts, 2), 2);
    assert.equal(pickedPartIndex(null, parts, 2), -1);
  });
  test('is reached when the playhead gets there, and ends when it leaves', () => {
    const reached = pickAfterMove({ key: '#1', reached: false }, parts, 1);
    assert.deepEqual(reached, { key: '#1', reached: true });
    assert.equal(pickedPartIndex(reached, parts, 0), 1, 'still shown until the move settles');
    assert.equal(pickAfterMove(reached, parts, 0), null);
    assert.equal(pickAfterMove({ key: 'gone', reached: false }, parts, 0), null);
  });
});
