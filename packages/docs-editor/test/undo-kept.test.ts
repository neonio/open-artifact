import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type DocState, applyOps } from '@openartifactsai/docs-core';
import type { Node as PMNode } from 'prosemirror-model';
import { history, undo } from 'prosemirror-history';
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { addColumnAfter, addRowAfter, splitCell } from 'prosemirror-tables';
import { schema } from '../src/editor/schema.ts';
import { docToPage } from '../src/sync/page.ts';
import { keepOthersCells, UNDO_KEPT } from '../src/tables/undo-kept.ts';

function docOf(markdown: string): DocState {
  const empty: DocState = { rev: 0, blocks: [{ id: 's0.0', type: 'paragraph', inline: [] }] };
  return applyOps(empty, [{ op: 'replace', target: { kind: 'blocks', ids: ['s0.0'] }, with: { as: 'markdown', from: { kind: 'inline', content: markdown } } }], { sess: 's0', next: 1 }).doc;
}

/** The table's text, a row a line, cells split by `|`. */
const grid = (doc: PMNode) => {
  const out: string[] = [];
  doc.descendants(node => {
    if (node.type.name !== 'tableRow') return true;
    const cells: string[] = [];
    node.forEach(cell => cells.push(cell.textContent));
    out.push(cells.join('|'));
    return false;
  });
  return out;
};

/** Runs a table command in the cell holding `text`, names the new parts `n1`, `n2`…, and has someone else type `typed` into the first new cell. */
function edited(markdown: string, text: string, command: (state: EditorState, dispatch: (tr: Transaction) => void) => boolean, typed: string | null) {
  let state = EditorState.create({ doc: schema.nodeFromJSON(docToPage(docOf(markdown))), plugins: [history()] });
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock && node.textContent === text) at = pos + 1;
  });
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
  assert.ok(command(state, tr => (state = state.apply(tr))));
  // The new parts get ids the way the page gives them, outside the undo history.
  const naming = state.tr.setMeta('addToHistory', false);
  let n = 0;
  let firstCell = -1;
  state.doc.descendants((node, pos) => {
    if (node.type.spec.attrs?.bid && !node.attrs.bid && !node.isText) {
      naming.setNodeMarkup(pos, undefined, { ...node.attrs, bid: `n${++n}` });
      if (firstCell < 0 && node.type.name === 'cell') firstCell = pos;
    }
    return true;
  });
  state = state.apply(naming);
  if (typed) state = state.apply(state.tr.insertText(typed, firstCell + 2).setMeta('addToHistory', false));
  const before = state.doc;
  let undone: Transaction | null = null;
  assert.ok(undo(state, tr => (undone = tr)));
  const after = state.apply(undone!);
  const others = holds(before, typed);
  return { before, after, undone: undone!, others };
}

/** Whether the part with that id held `typed` before the undo. */
function holds(doc: PMNode, typed: string | null): (bid: string) => boolean {
  return bid => {
    let found = false;
    doc.descendants(node => {
      if (node.attrs.bid === bid && typed && node.textContent.includes(typed)) found = true;
      return !found;
    });
    return found;
  };
}

describe('undo leaves new table parts another person wrote in', () => {
  const TABLE = '| A | B |\n| --- | --- |\n| 1 | 2 |';

  it('an inserted column someone typed in stays, whole, and that is said', () => {
    const { before, after, undone, others } = edited(TABLE, '1', addColumnAfter, 'theirs');
    assert.deepEqual(grid(after.doc), ['A|B', '1|2'], 'the undo alone takes the column out');
    const kept = keepOthersCells([undone], before, after, others);
    assert.ok(kept);
    assert.equal(kept.said, UNDO_KEPT.column);
    const now = after.apply(kept.tr);
    assert.deepEqual(grid(now.doc), ['A|theirs|B', '1||2']);
  });

  it('a redo that takes the column out again takes it out, whoever wrote in it', () => {
    const { before, after, undone, others } = edited(TABLE, '1', addColumnAfter, 'theirs');
    const redone = after.tr.setMeta('history$', { redo: true });
    assert.equal(keepOthersCells([redone], before, after, others), null);
    assert.ok(keepOthersCells([undone], before, after, others));
  });

  it('a table the undo takes out whole goes, whoever wrote in it', () => {
    const { before, after, undone } = edited('Before', 'Before', (state, dispatch) => {
      const table = schema.nodeFromJSON(docToPage(docOf(TABLE))).firstChild!;
      dispatch(state.tr.insert(state.doc.content.size, table));
      return true;
    }, null);
    assert.equal(keepOthersCells([undone], before, after, () => true), null);
  });

  it('a column nobody else wrote in goes with the undo', () => {
    const { before, after, undone } = edited(TABLE, '1', addColumnAfter, null);
    assert.equal(keepOthersCells([undone], before, after, () => false), null);
  });

  it('a new row someone typed in stays and the sentence names rows', () => {
    const { before, after, undone, others } = edited(TABLE, '1', addRowAfter, 'theirs');
    const rowKept = keepOthersCells([undone], before, after, others);
    assert.ok(rowKept);
    assert.equal(rowKept.said, UNDO_KEPT.rows);
    assert.deepEqual(grid(after.apply(rowKept.tr).doc), ['A|B', '1|2', 'theirs|']);
  });

  it('a split cell someone typed in stays split', () => {
    const state = EditorState.create({ doc: schema.nodeFromJSON(docToPage(docOf(TABLE))) });
    // Merge the body row's two cells by hand, then split them back in a history the test controls.
    let rowPos = -1;
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'tableRow' && node.textContent === '12') rowPos = pos;
      return rowPos < 0;
    });
    const row = state.doc.nodeAt(rowPos)!;
    const first = row.child(0);
    const tr = state.tr.replaceWith(rowPos + 1, rowPos + row.nodeSize - 1, first.type.create({ ...first.attrs, colspan: 2, colwidth: null }, first.content));
    const { before, after, undone, others } = edited2(state.apply(tr).doc, 'theirs');
    const kept = keepOthersCells([undone], before, after, others);
    assert.ok(kept);
    assert.equal(kept.said, UNDO_KEPT.split);
    assert.deepEqual(grid(after.apply(kept.tr).doc), ['A|B', '1|theirs']);
  });
});

/** `edited` for a doc given as nodes: split the merged cell holding `1`. */
function edited2(doc: PMNode, typed: string) {
  let state = EditorState.create({ doc, plugins: [history()] });
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock && node.textContent === '1') at = pos + 1;
  });
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
  assert.ok(splitCell(state, tr => (state = state.apply(tr))));
  const naming = state.tr.setMeta('addToHistory', false);
  let cell = -1;
  const seen = new Set<unknown>();
  state.doc.descendants((node, pos) => {
    // A split copies the cell's attributes, its id too: the page gives the copy a new one.
    const copy = node.attrs.bid && seen.has(node.attrs.bid);
    seen.add(node.attrs.bid);
    if (node.type.spec.attrs?.bid && (copy || !node.attrs.bid) && !node.isText) {
      naming.setNodeMarkup(pos, undefined, { ...node.attrs, bid: `n${pos}` });
      if (cell < 0 && node.type.name === 'cell') cell = pos;
    }
    return true;
  });
  state = state.apply(naming);
  state = state.apply(state.tr.insertText(typed, cell + 2).setMeta('addToHistory', false));
  const before = state.doc;
  let undone: Transaction | null = null;
  assert.ok(undo(state, tr => (undone = tr)));
  const after = state.apply(undone!);
  const others = holds(before, typed);
  return { before, after, undone: undone!, others };
}
