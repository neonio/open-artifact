import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type DocState, applyOps } from '@openartifactsai/docs-core';
import { AllSelection, EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { pmDocOf } from '../src/editor/binding.ts';
import { MAX_SELECTED_BLOCKS, selectionContext } from '../src/presence/selection-context.ts';

const session = { sess: 's1', next: 1 };

function startDoc(markdown: string): DocState {
  const doc: DocState = { rev: 0, blocks: [{ id: 's0.0', type: 'paragraph', inline: [] }] };
  return applyOps(doc, [{ op: 'replace', target: { kind: 'blocks', ids: ['s0.0'] }, with: { as: 'markdown', from: { kind: 'inline', content: markdown } } }], session).doc;
}

/** Position of character `offset` of top-level text block `block`. */
function at(state: EditorState, block: number, offset: number): number {
  let pos = 0;
  for (let i = 0; i < block; i++) pos += state.doc.child(i).nodeSize;
  return pos + 1 + offset;
}

function stateOf(doc: DocState): EditorState {
  return EditorState.create({ doc: pmDocOf(doc) });
}

describe('the selection the agent is told about', () => {
  it('names the caret’s block and no characters', () => {
    const doc = startDoc('Hello world\n\nSecond');
    const state = stateOf(doc);
    const context = selectionContext(state.apply(state.tr.setSelection(TextSelection.create(state.doc, at(state, 0, 3)))));
    assert.deepEqual(context, { selected: [doc.blocks[0]!.id] });
  });

  it('gives the characters highlighted inside one block as a range', () => {
    const doc = startDoc('Hello world');
    const state = stateOf(doc);
    const selected = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at(state, 0, 6), at(state, 0, 11))));
    assert.deepEqual(selectionContext(selected), { selected: [doc.blocks[0]!.id], range: `${doc.blocks[0]!.id}:6-11` });
  });

  it('counts an emoji as two', () => {
    const doc = startDoc('Hi 😀 there');
    const state = stateOf(doc);
    const selected = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at(state, 0, 6), at(state, 0, 11))));
    assert.equal(selected.doc.textBetween(selected.selection.from, selected.selection.to), 'there');
    assert.equal(selectionContext(selected).range, `${doc.blocks[0]!.id}:6-11`);
  });

  it('gives where a selection across blocks starts and ends', () => {
    const doc = startDoc('Hello world\n\nSecond line\n\nThird');
    const state = stateOf(doc);
    const selected = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at(state, 0, 6), at(state, 1, 6))));
    const [first, second] = doc.blocks.map(block => block.id);
    assert.deepEqual(selectionContext(selected), { selected: [first!, second!], from: `${first}:6`, to: `${second}:6` });
  });

  it('selects a rule whole, with no characters', () => {
    const doc = startDoc('Above\n\n---\n\nBelow');
    const state = stateOf(doc);
    let rule = -1;
    state.doc.forEach((node, offset) => {
      if (node.type.name === 'horizontalRule') rule = offset;
    });
    const selected = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, rule)));
    assert.deepEqual(selectionContext(selected), { selected: [doc.blocks[1]!.id] });
  });

  it('says how many blocks there were when it lists fewer', () => {
    const count = MAX_SELECTED_BLOCKS + 4;
    const doc = startDoc(Array.from({ length: count }, (_, n) => `Line ${n + 1}`).join('\n\n'));
    const state = stateOf(doc);
    const context = selectionContext(state.apply(state.tr.setSelection(new AllSelection(state.doc))));
    assert.equal(context.selected.length, MAX_SELECTED_BLOCKS);
    assert.equal(context.selectedCount, count);
    assert.equal(context.from, `${doc.blocks[0]!.id}:0`);
    assert.equal(context.to, `${doc.blocks[count - 1]!.id}:${`Line ${count}`.length}`);
  });
});
