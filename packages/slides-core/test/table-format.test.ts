import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  alignTableColumns, compileSlide, fillTableCells, formatTableCells, serializeSlide, stepTableCell,
  cellStyle, tableCellStyles, tableMarkActive, toggleTableMark, type TableNode, type TableScope,
} from '../src/index.ts';

const slide = compileSlide(
  '<section id="qa"><table><tr><th>Kind</th><th>N</th></tr><tr><td><b>A</b></td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table></section>',
  { id: 'qa' },
).slide;
const table = slide.children[0] as TableNode;
const column: TableScope = { axis: 'col', lines: [1] };
const cell: TableScope = { cell: [1, 0] };

describe('table formatting', () => {
  it('shares one padding and the column alignments without expanding the saved markup', () => {
    const slide = compileSlide('<section id="a"><table><tr style="font-weight:400"><th style="padding:12px 16px">Item</th><th>Size</th></tr>' +
      '<tr><td>A</td><td style="text-align:right">12</td></tr></table></section>', { id: 'a' }).slide;
    const grid = slide.children[0] as TableNode;
    const resolve = tableCellStyles(grid);
    assert.equal(resolve(0, 1)['text-align'], 'right');
    assert.equal(cellStyle(grid, 0, 1)['font-weight'], '400');
    assert.equal(resolve(1, 0).padding, '12px 16px');
    assert.equal(resolve(0, 0)['text-align'], undefined);
    assert.equal(serializeSlide(slide).match(/text-align:/g)?.length, 1);
    assert.equal(serializeSlide(slide).match(/padding:/g)?.length, 1);
  });

  it('respects a row, a set of columns or one cell, and clears competing inline styles', () => {
    const first = toggleTableMark(table, cell, 'b');
    assert.equal(tableMarkActive(first, cell, 'b'), false);
    assert.equal(tableMarkActive(table, cell, 'b'), true);
    const second = toggleTableMark(first, column, 'i');
    assert.equal(tableMarkActive(second, column, 'i'), true);
    assert.equal(second.rows[1]!.cells[0], first.rows[1]!.cells[0]);
    const colored = formatTableCells(second, { axis: 'row', lines: [0, 2] }, { color: '#00cc33' });
    const underlined = toggleTableMark(colored, cell, 'u');
    assert.equal(tableMarkActive(underlined, cell, 'u'), true);
    assert.equal(underlined.rows[1]!.cells[0]!.style.color, undefined);
    assert.equal(underlined.rows[2]!.cells[0]!.style.color, '#00cc33');
    const source = serializeSlide({ ...slide, children: [underlined] });
    assert.deepEqual(compileSlide(source, { id: 'qa' }).slide.children[0], underlined);
  });

  it('changes the selected column without losing the header band and keeps words legible', () => {
    const blue = fillTableCells(table, column, '#001133');
    assert.equal(blue.rows[0], table.rows[0]);
    assert.equal(blue.rows[1]!.cells[0], table.rows[1]!.cells[0]);
    assert.deepEqual(blue.rows[1]!.cells[1]!.style, { background: '#001133', color: '#ffffff' });
    const orange = fillTableCells(blue, { axis: 'row', lines: [1] }, '#ffee22');
    assert.equal(orange.rows[1]!.style.background, '#ffee22');
    assert.equal(orange.rows[1]!.cells[1]!.style.background, undefined);
    assert.equal(orange.rows[1]!.cells[1]!.style.color, '#000000');
    const aligned = alignTableColumns(orange, cell, 'right');
    assert.deepEqual(aligned.rows.map(row => row.cells.map(c => c.style['text-align'])), Array(3).fill(['right', undefined]));
  });

  it('tabs through rows, steps vertically with Enter and never lands outside the table', () => {
    assert.deepEqual(stepTableCell(table, [0, 1], 'Tab', false), [1, 0]);
    assert.deepEqual(stepTableCell(table, [1, 0], 'Tab', true), [0, 1]);
    assert.deepEqual(stepTableCell(table, [1, 1], 'Enter', false), [2, 1]);
    assert.deepEqual(stepTableCell(table, [1, 1], 'Enter', true), [0, 1]);
    assert.equal(stepTableCell(table, [0, 0], 'Tab', true), null);
    assert.equal(stepTableCell(table, [2, 0], 'Enter', false), null);
  });
});
