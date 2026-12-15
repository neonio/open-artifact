import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseTemplate, type HtmlElement } from '@openartifactsai/dc';
import { cellOf, editTable, tableCommands, tableGrid, TABLE_SAYS, type TableCommand } from '../src/lib/table-edit.ts';

const TABLE = `<table style="width: 300px">
  <thead>
    <tr><th scope="col" style="width: 50%">Plan</th><th scope="col" style="width: 50%">Price</th></tr>
  </thead>
  <tbody>
    <tr><td>Starter</td><td>$4</td></tr>
    <tr><td>Team</td><td>$12</td></tr>
  </tbody>
</table>`;

/** Runs a command on the cell holding `words`; returns the rows as text, cell by cell. */
function run(source: string, words: string, command: TableCommand) {
  const model = parseTemplate(source);
  const holder = model.elements.find((element) => (element.tag === 'td' || element.tag === 'th') && model.text.slice(element.openEnd, element.closeStart) === words) as HtmlElement;
  const grid = tableGrid(cellOf(holder)!)!;
  const result = editTable(model, grid, command);
  if ('refused' in result) return { refused: result.refused };
  const table = parseTemplate(result.html);
  const rows = table.elements.filter((element) => element.tag === 'tr').map((tr) => table.elements.filter((cell) => cell.parent === tr).map((cell) => `${cell.tag}:${table.text.slice(cell.openEnd, cell.closeStart)}`).join(' '));
  return { rows, focus: result.focus, says: result.says, html: result.html };
}

describe('table rows and columns', () => {
  it('finds the cell and its place in the table', () => {
    const model = parseTemplate(TABLE);
    const cell = model.elements.find((element) => model.text.slice(element.openEnd, element.closeStart) === '$12')!;
    const grid = tableGrid(cellOf(cell)!)!;
    assert.deepEqual([grid.row, grid.col, grid.rows.length], [2, 1, 3]);
    assert.deepEqual(tableCommands(grid).includes('row-above'), true);
    const head = tableGrid(cellOf(model.elements.find((element) => element.tag === 'th')!)!)!;
    assert.equal(tableCommands(head).includes('row-above'), false, 'no row goes above the header row');
  });

  it('inserts a row above or below, copying the row with the words left out', () => {
    const below = run(TABLE, 'Starter', 'row-below');
    assert.deepEqual(below.rows, ['th:Plan th:Price', 'td:Starter td:$4', 'td:<br> td:<br>', 'td:Team td:$12']);
    assert.deepEqual(below.focus, { row: 2, col: 0 });
    assert.equal(below.says, TABLE_SAYS.rowAdded);
    assert.deepEqual(run(TABLE, 'Team', 'row-above').rows, ['th:Plan th:Price', 'td:Starter td:$4', 'td:<br> td:<br>', 'td:Team td:$12']);
    // Next to the header row, the new row goes first in the body, as plain cells.
    const fromHead = run(TABLE, 'Price', 'row-below');
    assert.deepEqual(fromHead.rows, ['th:Plan th:Price', 'td:<br> td:<br>', 'td:Starter td:$4', 'td:Team td:$12']);
    assert.deepEqual(fromHead.focus, { row: 1, col: 1 });
  });

  it('adds a row at the end of the body and a column at the right, sharing the widths out again', () => {
    assert.deepEqual(run(TABLE, 'Plan', 'add-row').rows?.at(-1), 'td:<br> td:<br>');
    const wider = run(TABLE, 'Starter', 'add-col');
    assert.deepEqual(wider.rows, ['th:Plan th:Price th:<br>', 'td:Starter td:$4 td:<br>', 'td:Team td:$12 td:<br>']);
    assert.equal((wider.html.match(/width: 33\.3%/g) ?? []).length, 3);
    assert.deepEqual(wider.focus, { row: 1, col: 2 });
  });

  it('inserts a column left or right of the cell', () => {
    assert.deepEqual(run(TABLE, '$4', 'col-left').rows, ['th:Plan th:<br> th:Price', 'td:Starter td:<br> td:$4', 'td:Team td:<br> td:$12']);
    assert.deepEqual(run(TABLE, 'Starter', 'col-right').rows?.[1], 'td:Starter td:<br> td:$4');
  });

  it('deletes a row or a column, but keeps one of each', () => {
    const fewer = run(TABLE, 'Starter', 'row-delete');
    assert.deepEqual(fewer.rows, ['th:Plan th:Price', 'td:Team td:$12']);
    assert.equal(fewer.says, TABLE_SAYS.rowDeleted);
    const narrow = run(TABLE, '$4', 'col-delete');
    assert.deepEqual(narrow.rows, ['th:Plan', 'td:Starter', 'td:Team']);
    assert.match(narrow.html, /width: 100%/);
    assert.deepEqual(run(narrow.html!, 'Plan', 'col-delete'), { refused: TABLE_SAYS.lastColumn });
    const one = '<table><tbody><tr><td>A</td></tr></tbody></table>';
    assert.deepEqual(run(one, 'A', 'row-delete'), { refused: TABLE_SAYS.lastRow });
  });

  it('keeps the markup around what it changed as it was', () => {
    const below = run(TABLE, 'Team', 'row-below');
    assert.ok(below.html!.startsWith('<table style="width: 300px">\n  <thead>\n    <tr><th scope="col" style="width: 50%">Plan</th>'));
    assert.match(below.html!, /<tr><td>Team<\/td><td>\$12<\/td><\/tr>\n    <tr><td><br><\/td><td><br><\/td><\/tr>\n  <\/tbody>/);
  });

  it('leaves alone a table with merged cells or rows made by a template', () => {
    const merged = parseTemplate('<table><tr><td colspan="2">A</td></tr><tr><td>B</td><td>C</td></tr></table>');
    assert.equal(tableGrid(merged.elements.find((element) => element.tag === 'td')!), null);
    const made = parseTemplate('<table><tbody><sc-for each="rows"><tr><td>{{x}}</td></tr></sc-for></tbody></table>');
    assert.equal(tableGrid(made.elements.find((element) => element.tag === 'td')!), null);
  });
});

describe('moving rows and columns, and the header row', () => {
  it('moves a body row within its section and a column across every row', () => {
    const up = run(TABLE, 'Team', 'move-up');
    assert.deepEqual(up.rows, ['th:Plan th:Price', 'td:Team td:$12', 'td:Starter td:$4']);
    assert.deepEqual([up.focus, up.says], [{ row: 1, col: 0 }, TABLE_SAYS.rowMoved]);
    const right = run(TABLE, 'Plan', 'move-right');
    assert.deepEqual(right.rows, ['th:Price th:Plan', 'td:$4 td:Starter', 'td:$12 td:Team']);
    assert.deepEqual([right.focus, right.says], [{ row: 0, col: 1 }, TABLE_SAYS.columnMoved]);
  });

  it('offers a move only where there is room in the same section', () => {
    const model = parseTemplate(TABLE);
    const commands = (words: string) => tableCommands(tableGrid(cellOf(model.elements.find((element) => model.text.slice(element.openEnd, element.closeStart) === words)!)!)!);
    assert.deepEqual(['move-up', 'move-down', 'move-left', 'move-right'].filter((command) => commands('Starter').includes(command as TableCommand)), ['move-down', 'move-right']);
    assert.deepEqual(['move-up', 'move-down'].filter((command) => commands('Plan').includes(command as TableCommand)), [], 'the header row stays');
    assert.deepEqual(['move-up', 'move-down', 'move-left'].filter((command) => commands('$12').includes(command as TableCommand)), ['move-up', 'move-left']);
  });

  it('turns the header row off into the body, and a first body row into the header', () => {
    const off = run(TABLE, 'Price', 'header');
    assert.deepEqual(off.rows, ['td:Plan td:Price', 'td:Starter td:$4', 'td:Team td:$12']);
    assert.equal(off.says, TABLE_SAYS.headerOff);
    assert.doesNotMatch(off.html!, /<thead|scope=/);
    assert.match(off.html!, /<tbody>\n    <tr><td style="width: 50%">Plan<\/td>/);
    const on = run(off.html!, 'Starter', 'header');
    assert.deepEqual(on.rows, ['th:Plan th:Price', 'td:Starter td:$4', 'td:Team td:$12']);
    assert.equal(on.says, TABLE_SAYS.headerOn);
    assert.match(on.html!, /<thead><tr><th scope="col" style="width: 50%">Plan<\/th><th scope="col" style="width: 50%">Price<\/th><\/tr><\/thead>\n  <tbody>\n    <tr><td>Starter/);
    const loose = run('<table><tr><td>A</td></tr><tr><td>B</td></tr></table>', 'B', 'header');
    assert.deepEqual(loose.rows, ['th:A', 'td:B']);
  });
});
