import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gatherMoves, indexAfterMove, moveTableLine, newTable, removeTableLines, setHeaderRow, setCellRuns, tableLineMove, type TableNode } from '../src/index.ts';

function texts(table: TableNode): string[][] {
  return table.rows.map((row) => row.cells.map((cell) => cell.runs.map((run) => run.text).join('')));
}

function grid(rows: number, cols: number): TableNode {
  let table = setHeaderRow(newTable({ x: 0, y: 0, w: 400, h: 200 }, rows, cols, ''), false);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) table = setCellRuns(table, r, c, [{ text: `${r}${c}` }]);
  return table;
}

describe('moving and removing table lines', () => {
  it('moves a row or a column one step, not past an edge or into the header row', () => {
    const table = grid(3, 3);
    assert.deepEqual(tableLineMove(table, [1, 0], 'up'), { axis: 'row', from: 1, to: 0 });
    assert.equal(tableLineMove(table, [2, 0], 'down'), undefined);
    assert.equal(tableLineMove(table, [0, 0], 'left'), undefined);
    const headed = setHeaderRow(table, true);
    assert.equal(tableLineMove(headed, [1, 0], 'up'), undefined);
    assert.equal(tableLineMove(headed, [0, 0], 'down'), undefined);
    assert.deepEqual(texts(moveTableLine(table, { axis: 'column', from: 0, to: 2 }))[0], ['01', '02', '00']);
  });

  it('gathers several lines at an edge', () => {
    assert.deepEqual(gatherMoves([0, 3], 2), [[0, 1], [3, 2]]);
    assert.deepEqual(gatherMoves([1, 2], 1), []);
    let table = grid(5, 1);
    const moves = gatherMoves([0, 4], 2);
    for (const [from, to] of moves) table = moveTableLine(table, { axis: 'row', from, to });
    assert.deepEqual(texts(table).map((row) => row[0]), ['10', '00', '40', '20', '30']);
    assert.equal(indexAfterMove(3, { axis: 'row', from: 0, to: 3 }), 2);
  });

  it('removes several lines and keeps at least one', () => {
    const table = grid(3, 3);
    assert.deepEqual(texts(removeTableLines(table, 'row', [0, 2])), [['10', '11', '12']]);
    assert.deepEqual(texts(removeTableLines(table, 'column', [1]))[0], ['00', '02']);
    assert.equal(removeTableLines(table, 'row', [0, 1, 2]), table);
  });
});
