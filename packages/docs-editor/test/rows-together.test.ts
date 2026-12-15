import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Node as PMNode } from 'prosemirror-model';
import { schema } from '../src/editor/schema.ts';
import { ROWS_AT_ONCE, rowsHeld, rowsLanding, rowsMayLand, rowsReach, rowsRefusal, rowsStay, rowsWithRowsMoved } from '../src/tables/table-ops.ts';

const cellOf = (text: string, attrs: Record<string, unknown> = {}) => ({ type: 'cell', attrs, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

/** A header row, then a body row per name; `tall` names a row whose first cell reaches into the row below. */
function tableOf(names: string[], tall?: string): PMNode {
  const rows = [{ type: 'tableRow', content: [cellOf('Item', { header: true }), cellOf('Cost', { header: true })] }];
  names.forEach((name, index) => {
    const under = tall !== undefined && names[index - 1] === tall;
    rows.push({ type: 'tableRow', content: under ? [cellOf(`${index}`)] : [cellOf(name, name === tall ? { rowspan: 2 } : {}), cellOf(`${index}`)] });
  });
  return schema.nodeFromJSON({ type: 'table', content: rows });
}

const firstCells = (rows: PMNode[]) => rows.map(row => row.firstChild!.textContent);

describe('several rows dragged together', () => {
  const table = tableOf(['A', 'B', 'C', 'D', 'E']);

  it('are the selected body rows when two or more are selected and the grip is on one of them, not the whole body', () => {
    assert.deepEqual(rowsHeld(table, 1, 3, 1), [1, 3]);
    assert.deepEqual(rowsHeld(table, 0, 3, 2), [1, 3]);
    assert.equal(rowsHeld(table, 1, 3, 4), null);
    assert.equal(rowsHeld(table, 2, 3, 2), null);
    assert.equal(rowsHeld(table, 1, 6, 2), null);
  });

  it('land in order where they are dropped, and stay put when dropped among themselves', () => {
    assert.deepEqual(firstCells(rowsWithRowsMoved(table, [1, 3], 6)), ['Item', 'C', 'D', 'E', 'A', 'B']);
    assert.deepEqual(firstCells(rowsWithRowsMoved(table, [4, 6], 1)), ['Item', 'D', 'E', 'A', 'B', 'C']);
    assert.equal(rowsLanding([1, 3], 6), 4);
    assert.equal(rowsStay([1, 3], 2), true);
    assert.equal(rowsStay([1, 3], 3), true);
    assert.equal(rowsStay([1, 3], 4), false);
  });

  it('are refused past the limit, or when cells among them are merged across rows', () => {
    const many = tableOf(Array.from({ length: ROWS_AT_ONCE + 2 }, (_, index) => `R${index}`));
    assert.equal(rowsRefusal(many, [1, ROWS_AT_ONCE + 2]), 'tooMany');
    assert.equal(rowsRefusal(many, [1, ROWS_AT_ONCE + 1]), null);
    const merged = tableOf(['A', 'B', 'C', 'D', 'E'], 'C');
    assert.equal(rowsRefusal(merged, [2, 4]), 'merged');
    assert.equal(rowsRefusal(merged, [4, 6]), 'merged');
    assert.equal(rowsRefusal(merged, [1, 3]), null);
  });

  it('reach only as far as the nearest cells merged across rows, and not into the header', () => {
    const merged = tableOf(['A', 'B', 'C', 'D', 'E', 'F'], 'C');
    assert.deepEqual(rowsReach(merged, [5, 7]), [5, 7]);
    assert.deepEqual(rowsReach(merged, [1, 2]), [0, 3]);
    assert.equal(rowsMayLand(merged, [5, 7], 1), false);
    assert.equal(rowsMayLand(table, [4, 6], 1), true);
    assert.equal(rowsMayLand(table, [4, 6], 0), false);
  });
});
