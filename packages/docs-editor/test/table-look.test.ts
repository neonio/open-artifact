import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Node as PMNode } from 'prosemirror-model';
import { EditorState, type Transaction } from 'prosemirror-state';
import { schema } from '../src/editor/schema.ts';
import { type FindTable, type LookContext, type TableHost, tableLookRows } from '../src/tables/table-look.ts';
import { fullTableEdge, tradeWidths } from '../src/tables/full-resize.ts';
import { fullColumns } from '../src/tables/view.ts';

const { nodes } = schema;
const cell = (text: string) => nodes.cell!.create(null, nodes.paragraph!.create(null, schema.text(text)));
const table = (attrs: Record<string, unknown> = {}) => nodes.table!.create(attrs, [nodes.tableRow!.create(null, [cell('a'), cell('b')])]);

/** An editor holding one table; `refuse` stands for a change the suggest filter turns down. */
function host(attrs: Record<string, unknown> = {}, refuse = false): TableHost {
  const editor = {
    state: EditorState.create({ doc: nodes.doc!.create(null, [table(attrs)]) }),
    dispatch(tr: Transaction) {
      if (!refuse) editor.state = editor.state.apply(tr);
    },
  };
  return editor;
}

const find: FindTable = view => {
  const node = view.state.doc.firstChild;
  return node ? { node, pos: 0 } : null;
};
const plain: LookContext = { suggesting: false, topLevel: true, fillsText: false, startsRight: false };
const rowsOf = (view: TableHost, context: Partial<LookContext> = {}, said: string[] = []) => tableLookRows(find(view)!.node as PMNode, find, { ...plain, ...context }, word => said.push(word));
const labels = (view: TableHost, context: Partial<LookContext> = {}) => rowsOf(view, context).map(row => `${row.group ? `${row.group}: ` : ''}${row.label}${row.checked ? ' ✓' : ''}`);

describe('table look rows', () => {
  it('offer full page width, the table’s alignment and its borders, in groups', () => {
    assert.deepEqual(labels(host()), ['Full page width', 'Table alignment: Table left ✓', 'Table center', 'Table right', 'Table borders: All borders ✓', 'Row lines only', 'No borders']);
  });

  it('drop alignment when the table fills the text or is across the page, and full width inside other blocks', () => {
    assert.deepEqual(labels(host(), { fillsText: true }), ['Full page width', 'Table borders: All borders ✓', 'Row lines only', 'No borders']);
    assert.deepEqual(labels(host({ align: 'full', borders: 'none' })), ['Full page width ✓', 'Table borders: All borders', 'Row lines only', 'No borders ✓']);
    assert.equal(labels(host(), { topLevel: false })[0], 'Table alignment: Table left ✓');
    assert.equal(labels(host(), { startsRight: true })[3], 'Table right ✓');
  });

  it('set the table and say so only when the change lands', () => {
    const view = host();
    const said: string[] = [];
    rowsOf(view, {}, said).find(row => row.key === 'full')!.run(view);
    assert.equal(view.state.doc.firstChild!.attrs.align, 'full');
    rowsOf(view, {}, said).find(row => row.key === 'full')!.run(view);
    assert.equal(view.state.doc.firstChild!.attrs.align, null);
    rowsOf(view, {}, said).find(row => row.key === 'align-center')!.run(view);
    rowsOf(view, {}, said).find(row => row.key === 'borders-horizontal')!.run(view);
    const { align, borders } = view.state.doc.firstChild!.attrs;
    assert.deepEqual([align, borders], ['center', 'horizontal']);
    assert.deepEqual(said, ['Table set to full page width', 'Full page width removed', 'Table aligned center', 'Row lines only']);

    const refused = host({}, true);
    const quiet: string[] = [];
    rowsOf(refused, {}, quiet).find(row => row.key === 'full')!.run(refused);
    assert.deepEqual(quiet, []);
  });

  it('show but refuse each change while suggesting, saying why', () => {
    const reasons = rowsOf(host(), { suggesting: true }).map(row => row.disabledReason);
    assert.deepEqual(new Set(reasons), new Set(['Switch to Editing to change table width.', 'Switch to Editing to change table alignment.', 'Switch to Editing to change table borders.']));
  });
});

describe('a table across the page', () => {
  it('shares the page by its columns’ widths, counting a column with none as the others’ average or an even part of the text', () => {
    assert.deepEqual(fullColumns([100, 300]), { shares: ['25%', '75%'], total: 400 });
    assert.deepEqual(fullColumns([20, 100]), { shares: ['32.43%', '67.57%'], total: 148 });
    // Most columns set: the open one counts as their average, and takes its share.
    assert.deepEqual(fullColumns([200, 0, 400]), { shares: ['22.22%', '33.33%', '44.44%'], total: 900 });
    // Most open: each counts as at least 160, and keeps no width of its own.
    assert.deepEqual(fullColumns([0, 0, 0, 0]), { shares: ['', '', '', ''], total: 672 });
    assert.deepEqual(fullColumns(Array(20).fill(0)).total, 3200);
    assert.deepEqual(fullColumns([300, 0, 0]), { shares: ['44.64%', '', ''], total: 672 });
    assert.deepEqual(fullColumns([600, 0, 0]), { shares: ['65.22%', '', ''], total: 920 });
  });
});

describe('the column edges of a table across the page', () => {
  it('trade width between the two columns beside the edge, neither narrower than 48', () => {
    assert.deepEqual(tradeWidths([200, 300, 100], 0, 50), [250, 250, 100]);
    assert.deepEqual(tradeWidths([200, 300, 100], 1, 80), [200, 352, 48]);
    assert.deepEqual(tradeWidths([200, 300, 100], 0, -400), [48, 452, 100]);
    assert.deepEqual(tradeWidths([200, 300], 1, 40), [200, 300]);
  });

  it('are found only on a table across the page, each with its column', () => {
    const full = host({ align: 'full' });
    const cells: number[] = [];
    full.state.doc.descendants((node, pos) => {
      if (node.type === nodes.cell) cells.push(pos);
      return true;
    });
    assert.deepEqual(cells.map(pos => fullTableEdge(full.state, pos)), [
      { pos: 0, column: 0, columns: 2 },
      { pos: 0, column: 1, columns: 2 },
    ]);
    assert.equal(fullTableEdge(host().state, cells[0]!), null);
    assert.equal(fullTableEdge(full.state, -1), null);
  });
});
