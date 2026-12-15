import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BoardElement, ElementId } from '@openartifactsai/whiteboard-core';
import { editedText, REMOTE_EDIT_MESSAGES, remoteEditNotice } from '../src/lib/remote-edits.ts';
import type { TextEditTarget } from '../src/state/selection.ts';

const note = (text: string): BoardElement => ({ type: 'note', id: 'n1', x: 0, y: 0, w: 100, h: 100, color: 'yellow', tilt: 0, text });
const board = (...elements: BoardElement[]): Map<ElementId, BoardElement> => new Map(elements.map((element) => [element.id, element]));

describe('changes from elsewhere on the item in use', () => {
  it('reads the text being edited', () => {
    assert.equal(editedText(note('Hi'), { kind: 'element', id: 'n1' }), 'Hi');
    assert.equal(editedText(note('Hi'), { kind: 'arrow-label', id: 'n1' }), undefined);
  });

  it('says when the item typed in or stood on is deleted', () => {
    const warned = new WeakSet<TextEditTarget>();
    assert.equal(remoteEditNotice({ editing: { kind: 'element', id: 'n1' }, on: undefined }, board(note('Hi')), board(), warned)?.text, REMOTE_EDIT_MESSAGES.typingGone);
    assert.equal(remoteEditNotice({ editing: null, on: 'n1' }, board(note('Hi')), board(), warned)?.text, REMOTE_EDIT_MESSAGES.onGone);
  });

  it('warns once per edit that typing replaces a change from elsewhere', () => {
    const warned = new WeakSet<TextEditTarget>();
    const editing: TextEditTarget = { kind: 'element', id: 'n1' };
    assert.equal(remoteEditNotice({ editing, on: undefined }, board(note('Hi')), board(note('Hello')), warned)?.kind, 'overwrite');
    assert.equal(remoteEditNotice({ editing, on: undefined }, board(note('Hello')), board(note('Hello there')), warned), undefined);
  });

  it('stays quiet when nothing in use changed', () => {
    const warned = new WeakSet<TextEditTarget>();
    assert.equal(remoteEditNotice({ editing: null, on: undefined }, board(note('Hi')), board(), warned), undefined);
    assert.equal(remoteEditNotice({ editing: null, on: 'n1' }, board(note('Hi')), board(note('Hello')), warned), undefined);
  });
});
