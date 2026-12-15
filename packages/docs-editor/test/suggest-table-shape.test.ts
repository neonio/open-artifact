import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { blocksToMarkdown, committed, proposalIds } from '@openartifactsai/docs-core';
import type { Node as PMNode } from 'prosemirror-model';
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { addColumnAfter, addRowAfter, deleteColumn, deleteRow } from 'prosemirror-tables';
import { pmDocOf } from '../src/editor/binding.ts';
import { describeSuggestion, sentenceText } from '../src/suggest/summary.ts';
import { COLUMN_MOVE_WAITS, columnsWait, editingMoveWaits, MOVED_PARTS, planTableShape, ROWS_SORTED, ROWS_WAIT, ROWS_WAIT_EDITING } from '../src/suggest/table-shape.ts';
import { replaceRows, rowsSortedBy, rowsWithColumnMoved, rowsWithRowMoved } from '../src/tables/table-ops.ts';
import { intentOf, type Plan, type PlanContext } from '../src/suggest/typing.ts';
import { planBlockDelete } from '../src/suggest/whole-blocks.ts';
import { planBlockSettings } from '../src/suggest/block-settings.ts';
import { setCellsAttr, setColumnWidths } from '../src/tables/table-ops.ts';
import { type DocServer, type Page, startDocServer } from './harness.ts';

// In Suggesting, a row or column added from the table's menu, or one taken out, waits as a suggestion.

let fresh = 0;

function planOf(page: Page, started: Set<string>, cellText: string, command: (state: EditorState, dispatch: (tr: Transaction) => void) => boolean): Plan | null {
  let state = EditorState.create({ doc: pmDocOf(page.sync.shadow) });
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock && node.textContent === cellText) at = pos + 1;
    return at < 0;
  });
  assert.ok(at >= 0, `no cell ${cellText}`);
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
  let made: Transaction | null = null;
  command(state, tr => (made = tr));
  assert.ok(made, 'the command ran');
  const tr: Transaction = made;
  const session = page.session;
  const ctx: PlanContext = {
    state,
    shadow: page.sync.shadow,
    mine: id => started.has(id),
    take: count => Array.from({ length: count }, (_, index) => `${session.sess}.${session.next + index}`),
    fresh: () => {
      const id = `sg_tab${++fresh}`;
      started.add(id);
      return id;
    },
  };
  const intent = intentOf(tr);
  if (intent.kind === 'remove') return planBlockDelete(ctx, intent.from, intent.to, false);
  return planBlockSettings(ctx, tr) ?? planTableShape(ctx, tr);
}

describe('Suggesting rows and columns', () => {
  let doc: DocServer;
  let pages: Page[] = [];
  beforeEach(async () => {
    doc = await startDocServer('| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |');
  });
  afterEach(async () => {
    for (const page of pages) await page.stop().catch(() => {});
    pages = [];
    await doc.stop();
  });
  const open = async (label: string) => {
    const page = await doc.open(label);
    pages.push(page);
    return page;
  };
  const write = (page: Page, plan: Plan | null) => {
    assert.equal(plan?.kind, 'write', JSON.stringify(plan));
    if (plan?.kind === 'write') page.sync.write(plan.ops);
    return plan?.kind === 'write' ? plan.id : '';
  };
  const md = (page: Page) => blocksToMarkdown(page.sync.shadow.blocks);

  it('Insert row below waits as an added row; accepted, the table has it', async () => {
    const page = await open('row');
    const id = write(page, planOf(page, new Set(), '1', addRowAfter));
    assert.equal(blocksToMarkdown(committed(page.sync.shadow).blocks), '| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |');
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, id)), 'Add row');
    page.sync.write([{ op: 'decide', suggestId: id, verdict: 'accept' }]);
    await doc.settle(page);
    assert.equal(md(page), '| A | B |\n| --- | --- |\n| 1 | 2 |\n|  |  |\n| 3 | 4 |');
  });

  it('Delete row strikes the row until accepted', async () => {
    const page = await open('delrow');
    const id = write(page, planOf(page, new Set(), '3', deleteRow));
    assert.match(md(page), /\| 3 \| 4 \|/);
    page.sync.write([{ op: 'decide', suggestId: id, verdict: 'accept' }]);
    await doc.settle(page);
    assert.equal(md(page), '| A | B |\n| --- | --- |\n| 1 | 2 |');
  });

  it('Insert column right adds a cell in each row as one suggestion; the table then holds column suggestions', async () => {
    const page = await open('col');
    const id = write(page, planOf(page, new Set(), '2', addColumnAfter));
    assert.equal(proposalIds(page.sync.shadow.blocks).length, 1); assert.equal(sentenceText(describeSuggestion(page.sync.shadow, id)), 'Add column');
    assert.equal(columnsWait(page.sync.shadow, page.sync.shadow.blocks[0]!.id), 'ins');
    page.sync.write([{ op: 'decide', suggestId: id, verdict: 'accept' }]);
    await doc.settle(page);
    assert.equal(md(page), '| A | B |  |\n| --- | --- | --- |\n| 1 | 2 |  |\n| 3 | 4 |  |');
  });

  it('Delete column strikes its cells until accepted', async () => {
    const page = await open('delcol');
    const id = write(page, planOf(page, new Set(), '2', deleteColumn));
    assert.match(md(page), /\| 1 \| 2 \|/);
    assert.equal(columnsWait(page.sync.shadow, page.sync.shadow.blocks[0]!.id), 'del');
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, id)), 'Delete column');
    page.sync.write([{ op: 'decide', suggestId: id, verdict: 'accept' }]);
    await doc.settle(page);
    assert.equal(md(page), '| A |\n| --- |\n| 1 |\n| 3 |');
  });
});

describe('Suggesting a cell\u2019s settings', () => {
  let doc: DocServer;
  let pages: Page[] = [];
  beforeEach(async () => {
    doc = await startDocServer('| A | B |\n| --- | --- |\n| 1 | 2 |');
  });
  afterEach(async () => {
    for (const page of pages) await page.stop().catch(() => {});
    pages = [];
    await doc.stop();
  });
  const cellsOf = (root: PMNode, text: string) => {
    const out: Array<{ pos: number; node: PMNode }> = [];
    root.descendants((node, pos) => {
      if (node.type.name === 'cell' && node.textContent === text) out.push({ pos, node });
      return true;
    });
    return out;
  };

  it('a cell aligned and coloured waits as Format: Align and Background; accepted, it takes them', async () => {
    const page = await doc.open('cell');
    pages.push(page);
    const plan = planOf(page, new Set(), '2', (state, dispatch) => {
      const tr = state.tr;
      setCellsAttr(tr, cellsOf(tr.doc, '2'), 'align', 'center');
      setCellsAttr(tr, cellsOf(tr.doc, '2'), 'background', '#f9bebe');
      dispatch(tr);
      return true;
    });
    assert.equal(plan?.kind, 'write', JSON.stringify(plan));
    if (plan?.kind !== 'write') return;
    page.sync.write(plan.ops);
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, plan.id)), 'Format: Align: none \u2192 center; Background: none \u2192 #f9bebe');
    page.sync.write([{ op: 'decide', suggestId: plan.id, verdict: 'accept' }]);
    await doc.settle(page);
    const cell = page.sync.shadow.blocks[0]!.children![1]!.children![1]!;
    assert.deepEqual([cell.attrs?.align, cell.attrs?.background, cell.suggest], ['center', '#f9bebe', undefined]);
  });

  it('a column widened waits as Column width on each of its cells', async () => {
    const page = await doc.open('width');
    pages.push(page);
    const plan = planOf(page, new Set(), '2', (state, dispatch) => {
      let tablePos = -1;
      state.doc.forEach((node, offset) => {
        if (node.type.name === 'table') tablePos = offset;
      });
      const tr = state.tr;
      setColumnWidths(tr, tablePos, [1], 200);
      dispatch(tr);
      return true;
    });
    assert.equal(plan?.kind, 'write', JSON.stringify(plan));
    if (plan?.kind !== 'write') return;
    assert.equal(plan.ops.length, 2);
    page.sync.write(plan.ops);
    assert.match(sentenceText(describeSuggestion(page.sync.shadow, plan.id)), /Column width: none \u2192 200 px/);
    await doc.settle(page);
  });
});

describe('Suggesting rows moved or sorted, and a column moved', () => {
  let doc: DocServer;
  let pages: Page[] = [];
  beforeEach(async () => {
    doc = await startDocServer('| Name | N |\n| --- | --- |\n| b | 2 |\n| a | 1 |\n| d | 4 |\n| c | 3 |');
  });
  afterEach(async () => {
    for (const page of pages) await page.stop().catch(() => {});
    pages = [];
    await doc.stop();
  });
  const open = async (label: string) => {
    const page = await doc.open(label);
    pages.push(page);
    return page;
  };
  const tableCommand = (change: (table: PMNode) => PMNode[] | null, sorted = false, column?: number) => (state: EditorState, dispatch: (tr: Transaction) => void) => {
    let pos = -1;
    state.doc.forEach((node, offset) => {
      if (node.type.name === 'table') pos = offset;
    });
    const table = state.doc.nodeAt(pos)!;
    const rows = change(table);
    if (!rows) return false;
    const tr = sorted ? state.tr.setMeta(ROWS_SORTED, true) : state.tr;
    // As the menu's Move column does: name the cells that moved.
    if (column !== undefined) tr.setMeta(MOVED_PARTS, table.children.map(row => row.child(column).attrs.bid));
    replaceRows(tr, pos, rows);
    dispatch(tr);
    return true;
  };
  const accept = async (page: Page, plan: Plan | null) => {
    assert.equal(plan?.kind, 'write', JSON.stringify(plan));
    if (plan?.kind !== 'write') return '';
    page.sync.write(plan.ops);
    const said = sentenceText(describeSuggestion(page.sync.shadow, plan.id));
    page.sync.write([{ op: 'decide', suggestId: plan.id, verdict: 'accept' }]);
    await doc.settle(page);
    return said;
  };

  it('a row moved down waits as Move row; accepted, it stands in its new place', async () => {
    const page = await open('move');
    const said = await accept(page, planOf(page, new Set(), 'b', tableCommand(table => rowsWithRowMoved(table, 1, 3))));
    assert.equal(said, 'Move row');
    assert.equal(blocksToMarkdown(page.sync.shadow.blocks), '| Name | N |\n| --- | --- |\n| a | 1 |\n| b | 2 |\n| d | 4 |\n| c | 3 |');
  });

  it('rows sorted wait as Sort rows', async () => {
    const page = await open('sort');
    const said = await accept(page, planOf(page, new Set(), 'b', tableCommand(table => rowsSortedBy(table, 1, 'asc'), true)));
    assert.equal(said, 'Sort rows');
    assert.equal(blocksToMarkdown(page.sync.shadow.blocks), '| Name | N |\n| --- | --- |\n| a | 1 |\n| b | 2 |\n| c | 3 |\n| d | 4 |');
  });

  it('a sort that puts one row first still waits as Sort rows', async () => {
    const page = await open('sort-one');
    // d then b a c: only d is out of order, but every row\u2019s place changes.
    const said = await accept(page, planOf(page, new Set(), 'b', tableCommand(table => rowsSortedBy(table, 1, 'desc'), true)));
    assert.equal(said, 'Sort rows');
    assert.equal(blocksToMarkdown(page.sync.shadow.blocks), '| Name | N |\n| --- | --- |\n| d | 4 |\n| c | 3 |\n| b | 2 |\n| a | 1 |');
  });

  it('a column moved waits as Move column; while a column waits to be added, rows don\u2019t move; a column proposed to go doesn\u2019t move', async () => {
    const page = await open('column');
    const said = await accept(page, planOf(page, new Set(), 'b', tableCommand(table => rowsWithColumnMoved(table, 1, 0))));
    assert.equal(said, 'Move column');
    assert.equal(blocksToMarkdown(page.sync.shadow.blocks), '| N | Name |\n| --- | --- |\n| 2 | b |\n| 1 | a |\n| 4 | d |\n| 3 | c |');
    const added = planOf(page, new Set(), 'b', addColumnAfter);
    if (added?.kind === 'write') page.sync.write(added.ops);
    await doc.settle(page);
    assert.deepEqual(planOf(page, new Set(), 'b', tableCommand(table => rowsWithRowMoved(table, 1, 3))), { kind: 'refuse', why: ROWS_WAIT });
    assert.equal(planOf(page, new Set(), 'b', tableCommand(table => rowsWithColumnMoved(table, 0, 2)))?.kind, 'write');
    // In Editing, the same moves wait for the column too.
    const pm = pmDocOf(page.sync.shadow);
    let pos = -1;
    pm.forEach((node, offset) => {
      if (node.type.name === 'table') pos = offset;
    });
    const moveRow = EditorState.create({ doc: pm }).tr;
    replaceRows(moveRow, pos, rowsWithRowMoved(pm.nodeAt(pos)!, 1, 3)!);
    assert.equal(editingMoveWaits(pm, moveRow.doc), ROWS_WAIT);
    const moveColumn = EditorState.create({ doc: pm }).tr;
    replaceRows(moveColumn, pos, rowsWithColumnMoved(pm.nodeAt(pos)!, 0, 2)!);
    assert.equal(editingMoveWaits(pm, moveColumn.doc), COLUMN_MOVE_WAITS);
  });

  it('a column proposed for deletion doesn\u2019t move as a suggestion', async () => {
    const page = await open('struck-column');
    const struck = planOf(page, new Set(), 'b', deleteColumn);
    if (struck?.kind === 'write') page.sync.write(struck.ops);
    await doc.settle(page);
    assert.deepEqual(planOf(page, new Set(), 'b', tableCommand(table => rowsWithColumnMoved(table, 0, 2), false, 0)), { kind: 'refuse', why: COLUMN_MOVE_WAITS });
    // The column beside it moves past it as a suggestion.
    assert.equal(planOf(page, new Set(), 'b', tableCommand(table => rowsWithColumnMoved(table, 1, 0), false, 1))?.kind, 'write');
    // A row moves while a column waits to go: it holds a cell of that column.
    assert.deepEqual(planOf(page, new Set(), 'b', tableCommand(table => rowsWithRowMoved(table, 1, 3))), { kind: 'refuse', why: ROWS_WAIT_EDITING });
  });
});
