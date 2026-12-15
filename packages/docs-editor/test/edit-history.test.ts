import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeHistory, redoDepth, undoDepth } from 'prosemirror-history';
import { EditorState, type Transaction } from 'prosemirror-state';
import { editHistory, HISTORY_WORDS, redo, undo } from '../src/editor/edit-history.ts';
import { schema } from '../src/editor/schema.ts';

function setup() {
  const notices: string[] = [];
  const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create({ bid: 'b' }, schema.text('Plan')));
  let state = EditorState.create({ doc, plugins: editHistory(text => notices.push(text)) });
  function dispatch(tr: Transaction) { state = state.apply(tr); }
  return {
    notices,
    get text() { return state.doc.textContent; },
    get depths() { return [undoDepth(state), redoDepth(state)]; },
    write(at: number, text: string, size = 0) { dispatch(closeHistory(state.tr).insertText(text, at + 1, at + size + 1)); },
    type(text: string) { for (const ch of text) dispatch(state.tr.insertText(ch, state.doc.content.size - 1)); },
    remote(at: number, size: number, text: string) {
      dispatch(state.tr.insertText(text, at + 1, at + size + 1).setMeta('docSynced', true).setMeta('addToHistory', false));
    },
    undo() { return undo(state, dispatch); },
    redo() { return redo(state, dispatch); },
  };
}

test('a rewrite inside a typing group survives undo and is never offered as a redo', () => {
  const page = setup();
  page.type(' Firm.');
  page.remote(5, 4, 'Solid');
  assert.ok(page.undo());
  assert.equal(page.text, 'Plan Solid.');
  assert.deepEqual(page.depths, [0, 0]);
  assert.deepEqual(page.notices, [HISTORY_WORDS.rewritten]);
  assert.equal(page.redo(), false);
});

test('skipping a rewritten step keeps maps for earlier typing and its redo', () => {
  const page = setup();
  page.write(4, ' Friday');
  page.write(0, 'New ');
  page.remote(1, 2, 'EXT YEAR');
  page.undo();
  assert.equal(page.text, 'NEXT YEAR Plan');
  assert.deepEqual(page.notices, [HISTORY_WORDS.skipped]);
  assert.deepEqual(page.depths, [0, 1]);
  page.redo();
  assert.equal(page.text, 'NEXT YEAR Plan Friday');
  page.undo();
  assert.equal(page.text, 'NEXT YEAR Plan');
});

test('remote words outside the typing remain in place through undo and redo', () => {
  const page = setup();
  page.type(' ✨!');
  page.remote(0, 0, 'New ');
  page.undo();
  assert.equal(page.text, 'New Plan');
  page.redo();
  assert.equal(page.text, 'New Plan ✨!');
  assert.deepEqual(page.notices, []);
});

test('redo leaves a replacement of restored words alone', () => {
  const page = setup();
  page.write(0, 'Draft', 4);
  page.undo();
  page.remote(1, 2, 'ick');
  page.redo();
  assert.equal(page.text, 'Pickn');
  assert.deepEqual(page.depths, [0, 0]);
  assert.deepEqual(page.notices, [HISTORY_WORDS.redo]);
});
