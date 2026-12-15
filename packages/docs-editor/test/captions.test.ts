import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Node as PMNode } from 'prosemirror-model';
import { type Command, EditorState, NodeSelection, TextSelection, type Transaction } from 'prosemirror-state';
import { schema } from '../src/editor/schema.ts';
import { addCaption, backspaceEmptyCaption, captionAction, captionsPlugin, editCaption, removeCaption } from '../src/images/captions.ts';

const { nodes } = schema;
const picture = () => nodes.media!.create({ blob: 'blob/1', mime: 'image/png' });
const para = (...content: Array<string | PMNode>) => nodes.paragraph!.create(null, content.map(each => (typeof each === 'string' ? schema.text(each) : each)));
const doc = (...blocks: PMNode[]) => nodes.doc!.create(null, blocks);

/** Root blocks as `[picture]`, `words`, or a figure's lines in braces. */
function shape(d: PMNode): string[] {
  const line = (node: PMNode) => {
    let text = '';
    node.forEach(child => (text += child.type === nodes.media ? '[picture]' : (child.text ?? '')));
    return text;
  };
  const out: string[] = [];
  d.forEach(block => {
    if (block.type !== nodes.figure) return void out.push(line(block));
    const inner: string[] = [];
    block.forEach(child => inner.push(line(child)));
    out.push(`{${inner.join(' | ')}}`);
  });
  return out;
}

function pictureAt(d: PMNode): number {
  let found = -1;
  d.descendants((node, pos) => {
    if (found < 0 && node.type === nodes.media) found = pos;
    return found < 0;
  });
  return found;
}

const selectPicture = (d: PMNode) => EditorState.create({ doc: d, selection: NodeSelection.create(d, pictureAt(d)), plugins: [captionsPlugin()] });
const apply = (state: EditorState, tr: Transaction) => state.applyTransaction(tr).state;
function run(state: EditorState, command: Command): EditorState {
  let next = state;
  assert.ok(command(state, tr => (next = apply(state, tr))));
  return next;
}

describe('picture captions', () => {
  it('a picture alone on its line takes a caption that starts empty with the caret in it; Edit puts the caret at its end', () => {
    const start = selectPicture(doc(para('Before.'), para(picture()), para('After.')));
    assert.equal(captionAction(start, pictureAt(start.doc)), 'add');
    const added = run(start, addCaption(pictureAt(start.doc)));
    assert.deepEqual(shape(added.doc), ['Before.', '{[picture] | }', 'After.']);
    assert.equal(added.selection.$from.parent.content.size, 0);
    assert.equal(added.selection.$from.node(1).type, nodes.figure);
    const typed = apply(added, added.tr.insertText('Orange'));
    assert.equal(captionAction(typed, pictureAt(typed.doc)), 'edit');
    const away = apply(typed, typed.tr.setSelection(TextSelection.create(typed.doc, 2)));
    const back = run(away, editCaption(pictureAt(away.doc)));
    assert.equal(back.selection.$from.parent.textContent, 'Orange');
    assert.equal(back.selection.$from.parentOffset, 'Orange'.length);
  });

  it('pictures beside words or in a heading take no caption', () => {
    const beside = selectPicture(doc(para('Words ', picture(), ' more.')));
    assert.equal(captionAction(beside, pictureAt(beside.doc)), null);
    const heading = selectPicture(doc(nodes.paragraph!.create({ heading: 1 }, [picture()])));
    assert.equal(captionAction(heading, pictureAt(heading.doc)), null);
  });

  it('Remove caption keeps the caption’s words as paragraphs under the picture', () => {
    const d = doc(nodes.figure!.create(null, [para(picture()), para('One'), para('Two')]), para('After.'));
    const removed = run(selectPicture(d), removeCaption(pictureAt(d)));
    assert.deepEqual(shape(removed.doc), ['[picture]', 'One', 'Two', 'After.']);
  });

  it('a caption just added goes again when the caret leaves it empty, and with Backspace', () => {
    const start = run(selectPicture(doc(para(picture()), para('After.'))), addCaption(1));
    const left = apply(start, start.tr.setSelection(TextSelection.create(start.doc, start.doc.content.size - 2)));
    assert.deepEqual(shape(left.doc), ['[picture]', 'After.']);
    const again = run(selectPicture(doc(para(picture()), para('After.'))), addCaption(1));
    const back = run(again, backspaceEmptyCaption);
    assert.deepEqual(shape(back.doc), ['[picture]', 'After.']);
    assert.equal(back.selection.$from.parent.firstChild?.type, nodes.media);
  });

  it('a figure with no caption and an empty caption someone else added both stay when the caret moves', () => {
    const lone = nodes.figure!.create(null, [para(picture())]);
    const theirs = nodes.figure!.create(null, [para(picture()), para()]);
    const d = doc(para('Top.'), lone, theirs, para('After.'));
    const state = EditorState.create({ doc: d, selection: TextSelection.create(d, 2), plugins: [captionsPlugin()] });
    const moved = apply(state, state.tr.setSelection(TextSelection.create(d, d.content.size - 2)));
    assert.deepEqual(shape(moved.doc), ['Top.', '{[picture]}', '{[picture] | }', 'After.']);
    assert.equal(backspaceEmptyCaption(moved, () => assert.fail('Backspace takes back only a caption just added')), false);
  });

  it('a caption with words in it stays when the caret leaves', () => {
    const start = run(selectPicture(doc(para(picture()), para('After.'))), addCaption(1));
    const typed = apply(start, start.tr.insertText('Words'));
    const left = apply(typed, typed.tr.setSelection(TextSelection.create(typed.doc, typed.doc.content.size - 2)));
    assert.deepEqual(shape(left.doc), ['{[picture] | Words}', 'After.']);
  });
});
