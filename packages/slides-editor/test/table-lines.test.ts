import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lineAt, lineRuns, lineWords, nearestEdge, pickLine } from '../src/lib/table-lines.ts';

describe('table line handles', () => {
  it('picks a range with Shift and toggles a line with Cmd', () => {
    let pick = pickLine(null, 'row', 1, false);
    assert.deepEqual(pick.lines, [1]);
    pick = pickLine(pick, 'row', 3, true);
    assert.deepEqual(pick.lines, [1, 2, 3]);
    pick = pickLine(pick, 'row', 2, false);
    assert.deepEqual(pick.lines, [1, 3]);
    assert.deepEqual(pickLine(pick, 'column', 0, false).lines, [0]);
    assert.deepEqual(pickLine(null, 'column', 2, false, 0).lines, [0, 2]);
  });

  it('finds the line and the edge under a point', () => {
    const edges = [0, 40, 80, 120];
    assert.equal(lineAt(edges, -10), 0);
    assert.equal(lineAt(edges, 45), 1);
    assert.equal(lineAt(edges, 500), 2);
    assert.equal(nearestEdge(edges, 70), 2);
    assert.deepEqual(lineRuns([4, 1, 2]), [[1, 2], [4, 4]]);
  });

  it('says what happened in the counts it happened to', () => {
    assert.equal(lineWords.chosen(true, 1), '1 row selected');
    assert.equal(lineWords.removed(false, 3), '3 columns deleted');
    assert.equal(lineWords.remove(true, 2), 'Delete 2 rows');
    assert.equal(lineWords.movedSeveral(true, 2), '2 rows moved');
    assert.equal(lineWords.tip(true, false), 'Click for row options');
  });
});
