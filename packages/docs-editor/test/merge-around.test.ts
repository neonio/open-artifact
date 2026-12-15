import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type DocState, applyOps } from '@openartifactsai/docs-core';
import type { Node as PMNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { CellSelection } from 'prosemirror-tables';
import { schema } from '../src/editor/schema.ts';
import { docToPage } from '../src/sync/page.ts';
import { mergeAroundSuggested, ROW_MOVED_BELOW } from '../src/tables/merge-around.ts';

// Merge cells (in Editing) over rows still suggested as additions: they move below the merged cell, still suggestions.

function stateOf(markdown: string, change: (doc: DocState) => DocState): EditorState {
  const empty: DocState = { rev: 0, blocks: [{ id: 's0.0', type: 'paragraph', inline: [] }] };
  const doc = change(applyOps(empty, [{ op: 'replace', target: { kind: 'blocks', ids: ['s0.0'] }, with: { as: 'markdown', from: { kind: 'inline', content: markdown } } }], { sess: 's0', next: 1 }).doc);
  return EditorState.create({ doc: schema.nodeFromJSON(docToPage(doc)) });
}

const rowsOf = (doc: PMNode) => {
  const out: string[] = [];
  doc.descendants(node => {
    if (node.type.name !== 'tableRow') return true;
    const cells: string[] = [];
    node.forEach(cell => cells.push(`${cell.textContent}${cell.attrs.rowspan > 1 ? `^${cell.attrs.rowspan}` : ''}`));
    out.push(`${cells.join('|')}${node.attrs.suggestOp === 'ins' ? ' (suggested)' : ''}`);
    return false;
  });
  return out;
};

const cellPos = (state: EditorState, text: string) => {
  let found = -1;
  state.doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === 'cell' && node.textContent === text) found = pos;
    return found < 0;
  });
  return found;
};

describe('Merge cells over suggested rows', () => {
  const TABLE = '| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n| 5 | 6 |';
  it('the suggested row moves below the merged block, and that is said', () => {
    const state = stateOf(TABLE, doc => {
      const rowId = doc.blocks[0]!.children![1]!.id;
      return applyOps(doc, [{ op: 'insert', target: { kind: 'blocks', ids: [rowId] }, side: 'after', with: { as: 'blocks', from: { kind: 'blocks', content: [{ type: 'tableRow', content: [{ type: 'cell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'new' }] }] }, { type: 'cell', content: [{ type: 'paragraph' }] }] }] } }, suggest: 'sg_row' }], { sess: 's9', next: 1 }, { author: 'u9' }).doc;
    });
    assert.deepEqual(rowsOf(state.doc), ['A|B', '1|2', 'new| (suggested)', '3|4', '5|6']);
    const picked = state.apply(state.tr.setSelection(CellSelection.create(state.doc, cellPos(state, '1'), cellPos(state, '3'))));
    const merged = mergeAroundSuggested(picked);
    assert.ok(merged);
    assert.equal(merged.said, ROW_MOVED_BELOW);
    assert.deepEqual(rowsOf(merged.tr.doc), ['A|B', '13^2|2', '4', 'new| (suggested)', '5|6']);
  });

  it('with no suggested row in the selection, the plain merge does', () => {
    const state = stateOf(TABLE, doc => doc);
    const picked = state.apply(state.tr.setSelection(CellSelection.create(state.doc, cellPos(state, '1'), cellPos(state, '3'))));
    assert.equal(mergeAroundSuggested(picked), null);
  });
});
