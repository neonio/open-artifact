import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Node as PMNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { schema } from '../src/editor/schema.ts';
import { suggestPlugins } from '../src/suggest/plugin.ts';

// An undo outside Suggesting that puts back a quote or list whose suggestion is gone: the container goes, its blocks stay.

const words = (text: string) => schema.nodes.paragraph!.create(null, schema.text(text));

/** The doc after an undo step puts `container` back at the end of a one-paragraph doc. */
function afterUndoPutsBack(container: PMNode): Array<[string, string]> {
  const state = EditorState.create({ doc: schema.nodes.doc!.create(null, [words('Before.')]), plugins: suggestPlugins({ undoDecision: () => false, redoDecision: () => false }) });
  const tr = state.tr.insert(state.doc.content.size, container).setMeta('history$', { redo: false });
  return state.applyTransaction(tr).state.doc.content.content.map(node => [node.type.name, node.textContent]);
}

const gone = { suggestId: 'sg_gone', suggestOp: 'wrap' };

describe('undo and a suggested quote or list', () => {
  it('a quote whose suggestion is gone comes back as its paragraphs', () => {
    assert.deepEqual(afterUndoPutsBack(schema.nodes.blockquote!.create(gone, [words('Quoted.')])), [
      ['paragraph', 'Before.'],
      ['paragraph', 'Quoted.'],
    ]);
  });

  it('a list whose suggestion is gone comes back as its items’ paragraphs', () => {
    const item = (text: string) => schema.nodes.listItem!.create(null, [words(text)]);
    assert.deepEqual(afterUndoPutsBack(schema.nodes.list!.create(gone, [item('One.'), item('Two.')])), [
      ['paragraph', 'Before.'],
      ['paragraph', 'One.'],
      ['paragraph', 'Two.'],
    ]);
  });
});
