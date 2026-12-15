/**
 * Where focus goes after a key command pressed on one of the page's
 * controls (`lib/key-focus.ts`).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { focusAfterKeyCommand, type KeyCommandFocus } from '../src/lib/key-focus.ts';

const facts = (over: Partial<KeyCommandFocus>): KeyCommandFocus => ({
  stillThere: true,
  stillFocused: true,
  focusLost: false,
  inSelectionBar: true,
  selectionChanged: false,
  somethingSelected: true,
  editing: false,
  ...over,
});

describe('focus after a key command', () => {
  it('comes back to the board when the control went away with the focus', () => {
    assert.equal(focusAfterKeyCommand(facts({ stillThere: false, stillFocused: false, focusLost: true })), 'board');
    assert.equal(focusAfterKeyCommand(facts({ stillThere: false, stillFocused: false, focusLost: true, inSelectionBar: false })), 'board');
  });

  it('leaves focus that already moved somewhere else alone', () => {
    assert.equal(focusAfterKeyCommand(facts({ stillThere: false, stillFocused: false, focusLost: false })), 'stay');
  });

  it('follows a new selection from the selection bar', () => {
    assert.equal(focusAfterKeyCommand(facts({ selectionChanged: true })), 'board');
    assert.equal(focusAfterKeyCommand(facts({ selectionChanged: true, somethingSelected: false })), 'stay');
    assert.equal(focusAfterKeyCommand(facts({ selectionChanged: true, inSelectionBar: false })), 'stay');
    assert.equal(focusAfterKeyCommand(facts({ selectionChanged: false })), 'stay');
  });

  it('never takes focus from a text editor that opened', () => {
    assert.equal(focusAfterKeyCommand(facts({ stillThere: false, focusLost: true, editing: true })), 'stay');
    assert.equal(focusAfterKeyCommand(facts({ selectionChanged: true, editing: true })), 'stay');
  });
});
