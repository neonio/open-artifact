import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Node as PMNode } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { checkItemAt } from '../src/editor/check-said.ts';
import { schema } from '../src/editor/schema.ts';
import { removedBy, removedSentence } from '../src/images/removed-said.ts';

const { nodes } = schema;
const para = (text = '') => nodes.paragraph!.create(null, text ? schema.text(text) : null);
const doc = (...blocks: PMNode[]) => nodes.doc!.create(null, blocks);
const media = (id: string, mime: string) => nodes.figure!.createChecked(null, [nodes.paragraph!.create(null, nodes.media!.create({ mime, src: `${id}.bin` })), para()]);

describe('saying what an edit removed', () => {
  const start = doc(para('One'), media('a', 'image/png'), media('b', 'video/mp4'), media('c', 'application/pdf'), para('Two'));
  const state = EditorState.create({ doc: start });

  it('names one removed picture', () => {
    const first = start.child(0).nodeSize;
    const tr = state.tr.delete(first, first + start.child(1).nodeSize);
    assert.deepEqual(removedBy(tr), ['Image removed']);
    assert.equal(removedSentence(removedBy(tr)), 'Image removed');
  });

  it('counts several', () => {
    const first = start.child(0).nodeSize;
    const end = first + start.child(1).nodeSize + start.child(2).nodeSize + start.child(3).nodeSize;
    const said = removedBy(state.tr.delete(first, end));
    assert.deepEqual(said, ['Image removed', 'Video removed', 'File removed']);
    assert.equal(removedSentence(said), '3 items removed');
  });

  it('says nothing of text, or of a picture moved elsewhere', () => {
    assert.deepEqual(removedBy(state.tr.delete(1, 3)), []);
    const first = start.child(0).nodeSize;
    const figure = start.child(1);
    const moved = state.tr.delete(first, first + figure.nodeSize);
    moved.insert(moved.doc.content.size, figure);
    assert.deepEqual(removedBy(moved), []);
  });
});

describe('the check item under the caret', () => {
  const list = nodes.list!.create({ kind: 'check' }, [nodes.listItem!.create({ checked: true }, para('Done')), nodes.listItem!.create({ checked: false }, para('Open'))]);
  const d = doc(para('Top'), list);
  it('finds the item, and none outside a check list', () => {
    const inFirst = EditorState.create({ doc: d, selection: TextSelection.create(d, 9) });
    assert.equal(d.nodeAt(checkItemAt(inFirst)!)?.attrs.checked, true);
    assert.equal(checkItemAt(EditorState.create({ doc: d, selection: TextSelection.create(d, 2) })), null);
  });
});
