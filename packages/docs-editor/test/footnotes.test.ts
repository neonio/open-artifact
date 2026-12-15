import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Node as PMNode } from 'prosemirror-model';
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { splitKeepingStyles } from '../src/editor/commands.ts';
import { canInsertFootnote, footnoteCommand, footnoteNumbering, footnoteShape, footnotesPlugin, noteKey } from '../src/editor/footnotes.ts';
import { schema } from '../src/editor/schema.ts';

const { nodes } = schema;
const para = (text = '', attrs: Record<string, unknown> | null = null) => nodes.paragraph!.create(attrs, text ? schema.text(text) : null);
const doc = (...blocks: PMNode[]) => nodes.doc!.create(null, blocks);

function stateAt(d: PMNode, line: string, offset = line.length): EditorState {
  let pos = -1;
  d.descendants((node, p) => {
    if (pos < 0 && node.type === nodes.paragraph && node.textContent === line) pos = p + 1 + offset;
    return pos < 0;
  });
  return EditorState.create({ doc: d, selection: TextSelection.create(d, pos), plugins: [footnotesPlugin()] });
}

const apply = (state: EditorState, tr: Transaction) => state.applyTransaction(tr).state;
const run = (state: EditorState) => {
  let next = state;
  assert.ok(footnoteCommand(state, tr => (next = apply(state, tr))));
  return next;
};
/** Each root block: its text, a number shown as [key], and `^key` for a note. */
const lines = (d: PMNode) => {
  const out: string[] = [];
  d.forEach(node => {
    let text = '';
    node.descendants(child => {
      if (child.isText) text += child.text;
      else if (child.type === nodes.footnote) text += `[${String(child.attrs.footnote)}]`;
      return true;
    });
    out.push(noteKey(node) === null ? text : `^${String(noteKey(node))} ${text}`);
  });
  return out;
};

describe('footnotes on the page', () => {
  it('⌘⌥F puts a number at the caret and its note at the end, the caret in the note', () => {
    const state = run(stateAt(doc(para('Tea grows on hills.'), para('More.')), 'Tea grows on hills.'));
    const [key] = footnoteShape(state.doc).numbers.map(number => number.key);
    assert.deepEqual(lines(state.doc), [`Tea grows on hills.[${key}]`, 'More.', `^${key} `]);
    assert.equal(noteKey(state.selection.$from.parent), key);
    assert.deepEqual([...footnoteNumbering(state.doc).values()], [1]);
  });

  it('an earlier number’s note goes before the later one’s, and ⌘⌥F in a note goes back to its number', () => {
    let state = run(stateAt(doc(para('One. Two.')), 'One. Two.'));
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 5)));
    state = run(state);
    const [first, second] = footnoteShape(state.doc).numbers.map(number => number.key);
    assert.deepEqual(lines(state.doc), [`One.[${first}] Two.[${second}]`, `^${first} `, `^${second} `]);
    assert.equal(noteKey(state.selection.$from.parent), first);
    state = run(state);
    assert.equal(state.selection.from, 6);
  });

  it('deleting a number takes its note, and putting the number back brings the note back', () => {
    let state = run(stateAt(doc(para('Claim.')), 'Claim.'));
    const { pos, key } = footnoteShape(state.doc).numbers[0]!;
    state = apply(state, state.tr.insertText('Source', state.selection.from));
    const marker = state.doc.nodeAt(pos)!;
    state = apply(state, state.tr.delete(pos, pos + 1));
    assert.deepEqual(lines(state.doc), ['Claim.']);
    state = apply(state, state.tr.insert(pos, marker));
    assert.deepEqual(lines(state.doc), [`Claim.[${key}]`, `^${key} Source`]);
  });

  it('a copied number gets a key of its own and a copy of the note', () => {
    let state = run(stateAt(doc(para('A. B.')), 'A. B.'));
    state = apply(state, state.tr.insertText('Why', state.selection.from));
    const { pos, key } = footnoteShape(state.doc).numbers[0]!;
    state = apply(state, state.tr.insert(1, state.doc.nodeAt(pos)!));
    const [copy, kept] = footnoteShape(state.doc).numbers.map(number => number.key);
    assert.equal(kept, key);
    assert.notEqual(copy, key);
    assert.deepEqual(lines(state.doc), [`[${copy}]A. B.[${key}]`, `^${copy} Why`, `^${key} Why`]);
  });

  it('a note can’t be taken out while its number stays, and it stays a plain paragraph', () => {
    let state = run(stateAt(doc(para('Claim.')), 'Claim.'));
    const note = footnoteShape(state.doc).notes[0]!;
    const refused = state.applyTransaction(state.tr.delete(note.from, note.to));
    assert.equal(refused.state.doc, state.doc);
    state = apply(state, state.tr.setNodeMarkup(note.from, undefined, { ...state.doc.nodeAt(note.from)!.attrs, heading: 2 }));
    assert.equal(state.doc.nodeAt(note.from)!.attrs.heading, null);
  });

  it('Enter in a note makes more of the note; no footnote goes in a note', () => {
    let state = run(stateAt(doc(para('Claim.')), 'Claim.'));
    state = apply(state, state.tr.insertText('Line one', state.selection.from));
    assert.ok(!canInsertFootnote(state));
    let next = state;
    assert.ok(splitKeepingStyles(state, tr => (next = apply(state, tr))));
    const [key] = footnoteShape(next.doc).notes.map(note => note.key);
    assert.deepEqual(lines(next.doc).slice(1), [`^${key} Line one`, `^${key} `]);
    assert.deepEqual(footnoteShape(next.doc).notes.length, 1);
  });
});

describe('footnote edges', () => {
  it('Backspace at a note’s start and Delete at the end of the line before the notes stay put', () => {
    const state = run(stateAt(doc(para('Claim.')), 'Claim.'));
    const note = footnoteShape(state.doc).notes[0]!;
    const view = { state, dispatch: () => assert.fail('nothing goes out'), editable: true } as unknown as EditorView;
    const press = (key: string, at: number) => {
      const placed = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
      const handled = footnotesPlugin().props.handleKeyDown!.call(null as never, { ...view, state: placed } as EditorView, new KeyboardEventLike(key) as unknown as KeyboardEvent);
      return handled;
    };
    assert.equal(press('Backspace', note.from + 1), true);
    assert.equal(press('Delete', note.from - 1), true);
    assert.equal(press('Backspace', 3), false);
  });
});

class KeyboardEventLike {
  key: string;
  repeat = false;
  shiftKey = false;
  ctrlKey = false;
  metaKey = false;
  altKey = false;
  isComposing = false;
  constructor(key: string) {
    this.key = key;
  }
}
