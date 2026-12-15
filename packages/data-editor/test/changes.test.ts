import { it } from 'node:test';
import assert from 'node:assert/strict';
import { detectEdit, type Marks } from '../src/collaboration/changes.ts';

const baseline: Marks<number> = {
  phrases: new Map([['A', 1], ['B', 2], ['C', 3], ['D', 4]]),
  readings: new Map([['A5', 1], ['B', 2], ['C', 3], ['D', 4]]),
  edges: new Map(),
};
const pick = (now: Marks<number>, ignore = -1) => detectEdit(baseline, now, n => n !== ignore, n => n);

it('prefers changed words, skips busy readings and ignores a broad redraw', () => {
  const readings = new Map([['A7', 1], ['B', 2], ['C', 3], ['E', 4]] as const);
  assert.deepEqual(pick({ ...baseline, readings }), { item: 4, wait: false });
  assert.deepEqual(pick({ ...baseline, readings }, 4), { item: 1, wait: false });
  const phrases = new Map([['New', 1], ['C', 3]] as const);
  assert.deepEqual(pick({ ...baseline, readings, phrases }), { item: 1, wait: false });
  assert.equal(pick({ ...baseline, readings: new Map([['X', 1], ['Y', 2], ['C', 3]]) }), null);
  assert.equal(pick(baseline), null);
});

it('gives a missing element a chance to reappear and identifies the item moved between two new neighbors', () => {
  const edges = new Map([['previous', 3], ['after', 1]] as const);
  assert.deepEqual(pick({ ...baseline, edges }), { item: 3, wait: true });
  assert.deepEqual(pick({ ...baseline, edges: new Map([...edges, ['before', 1]]) }), { item: 1, wait: false });
});
