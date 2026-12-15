import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineAt, linesCovered, lineStart, type Axis } from '../src/comments/annotate-lines.ts';
import { collapseLineSizes, createLineSizes } from '../src/model/line-sizes.ts';

// Rows 28 high; the first frozen.
const rows = (scroll: number, frozen = 1, edges = createLineSizes(100, [], 28)): Axis => ({ edges, count: 100, frozen, scroll });

test('a line is where it is in the sheet, and a frozen one where it is seen once the rest has scrolled', () => {
  assert.equal(lineStart(rows(0), 5), 140);
  assert.equal(lineStart(rows(400), 5), 140);
  // The frozen header row is seen over row 15 when the rest has scrolled 400.
  assert.equal(lineStart(rows(400), 0), 400);
  assert.equal(lineAt(rows(400), 410), 0);
  assert.equal(lineAt(rows(400), 440), 15);
  assert.equal(lineAt(rows(0), 410), 14);
  // Not frozen: the row under the place, scrolled or not.
  assert.equal(lineAt(rows(400, 0), 410), 14);
});

test('a span takes the lines it covers at least half of', () => {
  assert.deepEqual(linesCovered(rows(0, 0), 28 + 10, 28 * 4 - 10), { first: 1, count: 3 });
  assert.deepEqual(linesCovered(rows(0, 0), 28 + 20, 28 * 4 - 20), { first: 2, count: 1 });
  assert.equal(linesCovered(rows(0, 0), 30, 40), null);
  // The frozen header as seen, scrolled by 400.
  assert.deepEqual(linesCovered(rows(400), 402, 426), { first: 0, count: 1 });
});

test('hidden lines take no room and are passed over', () => {
  const edges = collapseLineSizes(createLineSizes(100, [], 28), [{ firstIndex: 2, count: 2 }]);
  const axis = rows(0, 0, edges);
  assert.equal(lineStart(axis, 4), 56);
  assert.equal(lineAt(axis, 60), 4);
  assert.deepEqual(linesCovered(axis, 28, 84), { first: 1, count: 4 });
});
