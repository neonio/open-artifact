/** Tests of the key hint said after the item a keyboard user is on. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hintKeyNames, itemHintKey, itemHintTexts, type ItemHintState } from '../src/lib/item-hints.ts';

const base: ItemHintState = {
  commenting: false,
  readOnly: false,
  aiming: false,
  takesArrows: false,
  locked: false,
  tool: 'select',
  editable: false,
  editHintUsed: false,
  leaveHintUsed: false,
  turnKeyUsed: false,
  freeEnd: false,
  turns: false,
  goesIn: false,
  layers: false,
};
const at = (state: Partial<ItemHintState>, kind = 'note') => itemHintKey(kind, { ...base, ...state });

describe('itemHintKey', () => {
  it('says how to edit until the edit key was used, then how to move', () => {
    assert.equal(at({ editable: true }), 'edit');
    assert.equal(at({ editable: true, editHintUsed: true }), 'move');
    assert.equal(at({ editable: true, editHintUsed: true, leaveHintUsed: true }), undefined);
  });

  it('puts comment mode, placing and the armed tool first', () => {
    assert.equal(at({ commenting: true, editable: true }), 'comment');
    assert.equal(at({ aiming: true }), 'aim');
    assert.equal(at({ tool: 'shape', editable: true }), 'block');
    assert.equal(at({ tool: 'text' }), 'block');
    assert.equal(at({ tool: 'note' }), 'note');
    assert.equal(at({ tool: 'sticker' }), 'sticker');
    assert.equal(at({ tool: 'container' }), 'section');
    assert.equal(at({ tool: 'container', readOnly: true }), 'read');
    assert.equal(at({ tool: 'arrow', takesArrows: true }), 'connect');
    assert.equal(at({ tool: 'arrow' }), 'move', 'an item the arrow tool cannot start from');
    assert.equal(at({ tool: 'note', readOnly: true }), 'read', 'a viewer places nothing');
  });

  it('opens links and plays videos, and says only how to leave on a read-only board', () => {
    assert.equal(at({}, 'link'), 'open');
    assert.equal(at({}, 'video'), 'play');
    assert.equal(at({ readOnly: true }, 'link'), 'openRead');
    assert.equal(at({ readOnly: true }, 'video'), 'playRead');
    assert.equal(at({ readOnly: true, editable: true }), 'read');
    assert.equal(at({ readOnly: true, leaveHintUsed: true }), undefined);
  });

  it('follows an embed through its states', () => {
    assert.equal(at({ embed: 'runs' }, 'html'), 'use');
    assert.equal(at({ embed: 'runs', readOnly: true }, 'html'), 'useRead');
    assert.equal(at({ embed: 'starting' }, 'html'), 'starting');
    assert.equal(at({ embed: 'off' }, 'html'), 'again');
    assert.equal(at({ embed: 'hung' }, 'html'), 'restart');
    assert.equal(at({ embed: 'stopped' }, 'html'), 'restart');
  });

  it('edits the label of a locked item or an attached arrow', () => {
    assert.equal(at({ locked: true, editable: true }), 'label');
    assert.equal(at({ locked: true, editable: true, editHintUsed: true }), 'read');
    assert.equal(at({ editable: true }, 'arrow'), 'label');
    assert.equal(at({ editable: true, freeEnd: true }, 'arrow'), 'edit');
    assert.equal(at({ editable: true, editHintUsed: true }, 'arrow'), 'read');
  });

  it('says how to turn until both the turn keys and the way off the board are known', () => {
    assert.equal(at({ turns: true, editHintUsed: true }), 'turn');
    assert.equal(at({ turns: true, leaveHintUsed: true }), 'turn');
    assert.equal(at({ turns: true, leaveHintUsed: true, turnKeyUsed: true }), undefined);
    assert.equal(at({ turns: true }, 'link'), 'open');
  });

  it('picks a layer, and steps into a group before anything else', () => {
    assert.equal(at({ layers: true }), 'layers');
    assert.equal(at({ goesIn: true, editable: true }), 'move');
    assert.equal(at({ goesIn: true, locked: true }), 'read');
    assert.equal(at({ goesIn: true }, 'arrow'), 'read');
    assert.equal(at({ goesIn: true, leaveHintUsed: true }), undefined);
  });
});

describe('itemHintTexts', () => {
  it('names the keys of the computer', () => {
    const apple = itemHintTexts(hintKeyNames(true));
    assert.equal(apple.edit, 'Press Return to edit, arrow keys to move, Escape to leave the board.');
    assert.equal(apple.resize, 'Command with arrow keys to resize.');
    assert.equal(apple.turn, 'Arrow keys to move, Option with Left or Right to turn, Escape to leave the board.');
    const other = itemHintTexts(hintKeyNames(false));
    assert.equal(other.unlock, 'Press Shift with Ctrl and L to unlock.');
    assert.equal(other.legs, 'Alt with arrow keys to move its bends.');
    assert.equal(other.comment, 'Press Enter to comment, Shift+Enter for an empty spot, Tab for the next item, Escape to leave comment mode.');
    assert.equal(other.read, 'Press Escape to leave the board.');
  });
});
