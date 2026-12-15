import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createBoardStepCommitter, createCommandHistory, createTableEditor, findTableElement } from '../src/history.ts';
import { tableClipboardHtml } from '../src/clipboard.ts';
import { tableContentBytes, tableFromPaste } from '../src/edits.ts';
import { pastedGrid } from '../src/pasted-grid.ts';
import { normalizeElement, parseBoardContent } from '../src/normalize.ts';
import type { BoardContent, TableElement } from '../src/schema.ts';
import {
  clearedTableAligns,
  mergeTableEdit,
  tableCellGrid,
  tableCellTextAlign,
  tableColumnAlign,
  tableColumnIds,
  tableFromGrid,
  tableHasColumnAligns,
  tableRowIds,
  withTableColumnAlign,
} from '../src/table.ts';

const table = (grid: string[][], extra: Partial<TableElement> = {}): TableElement => ({ type: 'table', id: 't1', x: 0, y: 0, head: true, color: 'white', ...tableFromGrid(grid), ...extra });

function setup(grid: string[][], extra: Partial<TableElement> = {}) {
  let content: BoardContent = parseBoardContent({ elements: [table(grid, extra)] });
  const doc = { content: () => content, setContent: (next: BoardContent) => void (content = next) };
  const history = createCommandHistory();
  const edits: string[] = [];
  const editor = createTableEditor(doc, history, { onEdit: (label) => edits.push(label) });
  const commit = createBoardStepCommitter(doc, history);
  const current = (): TableElement => findTableElement(content, 't1')!;
  return { doc, history, editor, commit, edits, current, grid: () => tableCellGrid(current()), rows: () => tableRowIds(current()), cols: () => tableColumnIds(current()) };
}

describe('column alignment', () => {
  it('keeps valid keys and alignments, empty ones included, whether or not the column exists', () => {
    const element = normalizeElement({
      type: 'table',
      id: 't1',
      x: 0,
      y: 0,
      cols: { c1: { at: 1 }, c2: { at: 2 } },
      rows: { r1: { at: 1, c1: 'a', c2: 'b' } },
      aligns: { c2: 'right', c1: '', c9: 'center', at: 'right', c3: 'justify', c4: 3 },
    });
    assert.ok(element?.type === 'table');
    assert.deepEqual(element.aligns, { c1: '', c2: 'right', c9: 'center' });
    assert.deepEqual(Object.keys(element.aligns), ['c1', 'c2', 'c9']);
    const none = normalizeElement({ type: 'table', id: 't2', x: 0, y: 0, rows: { r1: { at: 1, c1: 'a' } }, aligns: { c1: 'middle' } });
    assert.ok(none?.type === 'table');
    assert.equal('aligns' in none, false);
  });

  it('reads a column alignment over the table one, with an empty one following the table', () => {
    const t = table([['a', 'b', 'c']], { textAlign: 'center', aligns: { c1: 'right', c2: '' } });
    assert.equal(tableColumnAlign(t, 'c1'), 'right');
    assert.equal(tableColumnAlign(t, 'c2'), undefined);
    assert.equal(tableCellTextAlign(t, 'c1'), 'right');
    assert.equal(tableCellTextAlign(t, 'c2'), 'center');
    assert.equal(tableCellTextAlign(t, 'c3'), 'center');
    assert.equal(tableCellTextAlign(table([['a']]), 'c1'), undefined);
    assert.equal(tableHasColumnAligns(t), true);
    assert.equal(tableHasColumnAligns({ ...t, aligns: { c2: '', c9: 'right' } }), false, 'only columns that exist count');
  });

  it('sets a column alignment and clears them all to empty', () => {
    const t = table([['a', 'b']]);
    const set = withTableColumnAlign(t, 'c2', 'center');
    assert.deepEqual(set.aligns, { c2: 'center' });
    assert.equal(withTableColumnAlign(set, 'c2', 'center'), set, 'unchanged');
    assert.equal(withTableColumnAlign(set, 'c9', 'right'), set, 'no such column');
    assert.deepEqual(withTableColumnAlign(set, 'c2', undefined).aligns, { c2: '' });
    assert.deepEqual(clearedTableAligns({ aligns: { c1: 'left', c2: 'right' } }), { aligns: { c1: '', c2: '' } });
    assert.deepEqual(clearedTableAligns({}), {});
  });

  it('counts toward the size of a table', () => {
    const t = table([['a', 'b']]);
    assert.ok(tableContentBytes({ ...t, aligns: { c1: 'center' } }) > tableContentBytes(t));
  });

  it('merges column by column on undo, keeping what changed in the document since', () => {
    const base = table([['a', 'b']], { aligns: { c1: 'right' } });
    const wanted = table([['a', 'b']], { textAlign: 'center', aligns: { c1: '' } });
    const now = table([['a', 'b']], { aligns: { c1: 'right', c2: 'center' } });
    const merged = mergeTableEdit(wanted, now, base);
    assert.deepEqual(merged.aligns, { c1: '', c2: 'center' }, 'c1 was as before so it takes the step; c2 changed since and stays');
    assert.equal(merged.textAlign, 'center');
    const later = table([['a', 'b']], { textAlign: 'right', aligns: { c1: 'left' } });
    const kept = mergeTableEdit(base, later, base);
    assert.deepEqual(kept.aligns, { c1: 'left' });
    assert.equal(kept.textAlign, 'right', 'the step left the table alignment alone, so the document one stays');
    assert.equal('textAlign' in mergeTableEdit(base, table([['a', 'b']], { aligns: { c1: 'right' } }), base), false);
  });

  it('sets columns as one table step that undoes only what it still left', () => {
    const t = setup([['a', 'b', 'c']]);
    assert.equal(t.editor.setAligns('t1', ['c1', 'c2'], 'center'), true);
    assert.deepEqual(t.current().aligns, { c1: 'center', c2: 'center' });
    assert.deepEqual(t.edits, ['Text alignment']);
    assert.equal(t.editor.setAligns('t1', ['c1'], 'center'), false, 'nothing to change');
    t.doc.setContent(parseBoardContent({ elements: [withTableColumnAlign(t.current(), 'c2', 'right')] }));
    t.history.undo();
    assert.deepEqual(t.current().aligns, { c1: '', c2: 'right' });
    t.history.redo();
    assert.deepEqual(t.current().aligns, { c1: 'center', c2: 'right' });
    assert.equal(t.editor.setAlign('t1', 'c3', 'right'), true);
    assert.equal(tableCellTextAlign(t.current(), 'c3'), 'right');
  });

  it('keeps a column with an alignment when the step that added it is undone', () => {
    const t = setup([['a'], ['1']]);
    const key = t.editor.addCol('t1', 1)!;
    t.editor.setAlign('t1', key, 'right');
    t.doc.setContent(parseBoardContent({ elements: [t.current()] }));
    t.history.undo();
    assert.ok(t.current().cols[key] !== undefined && tableColumnAlign(t.current(), key) === undefined, 'the alignment step goes first');
    t.history.undo();
    assert.equal(t.current().cols[key], undefined, 'then the empty column');
    const u = setup([['a'], ['1']]);
    const other = u.editor.addCol('t1', 1)!;
    u.doc.setContent(parseBoardContent({ elements: [withTableColumnAlign(u.current(), other, 'center')] }));
    u.history.undo();
    assert.ok(u.current().cols[other] !== undefined, 'an aligned column is not empty');
  });

  it('takes back a whole-table alignment over column alignments, then the column one', () => {
    const t = setup([['a', 'b']]);
    t.editor.setAligns('t1', ['c2'], 'right');
    const before = t.doc.content();
    const whole = { ...t.current(), textAlign: 'center' as const, ...clearedTableAligns(t.current()) };
    assert.equal(t.commit('Text alignment', before, { ...before, elements: before.elements.map((element) => (element.id === 't1' ? whole : element)) }), true);
    assert.equal(tableCellTextAlign(t.current(), 'c2'), 'center');
    assert.deepEqual(t.current().aligns, { c2: '' });
    t.history.undo();
    assert.equal(t.current().textAlign, undefined);
    assert.equal(tableCellTextAlign(t.current(), 'c2'), 'right');
    t.history.undo();
    assert.equal(tableCellTextAlign(t.current(), 'c2'), undefined);
    t.history.redo();
    assert.equal(tableCellTextAlign(t.current(), 'c2'), 'right');
    t.history.redo();
    assert.equal(tableCellTextAlign(t.current(), 'c2'), 'center');
    assert.equal(t.current().textAlign, 'center');
  });
});

describe('moving and deleting rows and columns', () => {
  it('moves a row and puts it back while it is still where the move left it', () => {
    const t = setup([['H'], ['a'], ['b'], ['c']]);
    assert.equal(t.editor.moveLine('t1', 'rows', 'r2', 2), true);
    assert.deepEqual(t.grid().map((row) => row[0]), ['H', 'b', 'a', 'c']);
    assert.deepEqual(t.edits, ['Move row']);
    t.history.undo();
    assert.deepEqual(t.grid().map((row) => row[0]), ['H', 'a', 'b', 'c']);
    t.history.redo();
    assert.deepEqual(t.grid().map((row) => row[0]), ['H', 'b', 'a', 'c']);
    assert.equal(t.editor.moveLine('t1', 'rows', 'r3', 1), false, 'already there');
  });

  it('moves several columns as one step', () => {
    const t = setup([['A', 'B', 'C', 'D']]);
    assert.equal(
      t.editor.moveLines('t1', 'cols', [
        ['c1', 3],
        ['c2', 3],
      ]),
      true,
    );
    assert.deepEqual(t.grid()[0], ['C', 'D', 'A', 'B']);
    t.history.undo();
    assert.deepEqual(t.grid()[0], ['A', 'B', 'C', 'D']);
    t.history.redo();
    assert.deepEqual(t.grid()[0], ['C', 'D', 'A', 'B']);
  });

  it('leaves a moved row where someone else put it since', () => {
    const t = setup([['H'], ['a'], ['b'], ['c']]);
    t.editor.moveLine('t1', 'rows', 'r2', 3);
    assert.deepEqual(t.grid().map((row) => row[0]), ['H', 'b', 'c', 'a']);
    t.editor.moveLine('t1', 'rows', 'r2', 1);
    t.history.undo();
    t.history.undo();
    assert.deepEqual(t.grid().map((row) => row[0]), ['H', 'a', 'b', 'c']);
  });

  it('deletes several rows as one step and brings them back at their places', () => {
    const t = setup([['H'], ['a'], ['b'], ['c']]);
    assert.equal(t.editor.removeLines('t1', 'rows', ['r2', 'r4']), true);
    assert.deepEqual(t.grid().map((row) => row[0]), ['H', 'b']);
    assert.deepEqual(t.edits, ['Delete row']);
    t.history.undo();
    assert.deepEqual(t.grid().map((row) => row[0]), ['H', 'a', 'b', 'c']);
    assert.equal(t.editor.removeLines('t1', 'cols', ['c1', 'c2']), false, 'no such columns');
  });

  it('turns the header row on and off as one step', () => {
    const t = setup([['H'], ['a']]);
    assert.equal(t.editor.setHead('t1', false), true);
    assert.equal(t.current().head, false);
    assert.deepEqual(t.edits, ['Header row']);
    assert.equal(t.editor.setHead('t1', false), false);
    t.history.undo();
    assert.equal(t.current().head, true);
  });
});

describe('column alignment through the clipboard', () => {
  it('copies each cell with its column alignment, leaving left out', () => {
    const html = tableClipboardHtml(table([['Name', 'Qty', 'Note'], ['pen', '5', 'x']], { textAlign: 'right', aligns: { c1: 'left', c2: 'center', c3: '' } }));
    assert.ok(html !== undefined);
    assert.match(html, /<th>Name<\/th>\t<th style="text-align:center">Qty<\/th>\t<th style="text-align:right">Note<\/th>/);
    assert.match(html, /<td>pen<\/td>\t<td style="text-align:center">5<\/td>\t<td style="text-align:right">x<\/td>/);
  });

  it('reads the alignments of a Markdown table', () => {
    const grid = pastedGrid('| a | b | c |\n| :-: | --: | :-- |\n| 1 | 2 | 3 |', '', false);
    assert.deepEqual(grid?.aligns, ['center', 'right', undefined]);
    assert.equal(pastedGrid('| a | b |\n| --- | --- |\n| 1 | 2 |', '', false)?.aligns, undefined);
  });

  it('reads an HTML column alignment when its filled cells agree, the header row aside', () => {
    const html =
      '<table><tbody>' +
      '<tr><th>Item</th><th align="left">Qty</th><th>Left</th><th>Mixed</th></tr>' +
      '<tr><td style="text-align:center">pen</td><td style="text-align:end">5</td><td></td><td style="text-align:center">a</td></tr>' +
      '<tr><td style="text-align:center">ink</td><td style="text-align:end">7</td><td></td><td>b</td></tr>' +
      '</tbody></table>';
    const grid = pastedGrid('Item\tQty\tLeft\tMixed\npen\t5\t\ta\nink\t7\t\tb', html, false);
    assert.deepEqual(grid?.aligns, ['center', 'right', undefined, undefined]);
    const empty = '<table><tbody><tr><th style="text-align:right">Head</th><th>B</th></tr><tr><td></td><td>x</td></tr><tr><td></td><td>y</td></tr></tbody></table>';
    assert.deepEqual(pastedGrid('Head\tB\n\tx\n\ty', empty, false)?.aligns, ['right', undefined], 'an empty column takes its header cell');
  });

  it('makes a pasted table with the column alignments it read', () => {
    const made = tableFromPaste('', [], { x: 0, y: 0 }, 24, undefined, { rows: [['a', 'b'], ['1', '2']], header: true, aligns: [undefined, 'right'] });
    assert.ok(made !== undefined && typeof made !== 'string');
    assert.deepEqual(made.el.aligns, { c2: 'right' });
    const plain = tableFromPaste('a\tb\n1\t2', [], { x: 0, y: 0 }, 24);
    assert.ok(plain !== undefined && typeof plain !== 'string');
    assert.equal('aligns' in plain.el, false);
  });
});
