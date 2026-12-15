import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { areaCommentHintText, boardEntryDescribed, boardEntryHint, boardEntryHintText, itemAfterRemoval } from '../src/lib/board-entry.ts';
import { hintKeyNames } from '../src/lib/item-hints.ts';

const mac = hintKeyNames(true);
const pc = hintKeyNames(false);

describe('board entry stop', () => {
  it('picks the sentence for comment mode, a read-only board and the placing tools', () => {
    const base = { readOnly: false, tool: 'select', commenting: false, empty: false } as const;
    assert.equal(boardEntryHint(base), 'edit');
    assert.equal(boardEntryHint({ ...base, tool: 'text' }), 'block');
    assert.equal(boardEntryHint({ ...base, tool: 'shape' }), 'block');
    assert.equal(boardEntryHint({ ...base, tool: 'note' }), 'note');
    assert.equal(boardEntryHint({ ...base, tool: 'table' }), 'table');
    assert.equal(boardEntryHint({ ...base, tool: 'container' }), 'section');
    assert.equal(boardEntryHintText('section', pc), 'Press Enter to add a section here, or Tab to skip the board.');
    assert.equal(boardEntryHint({ ...base, tool: 'sticker' }), 'sticker');
    assert.equal(boardEntryHint({ ...base, tool: 'note', readOnly: true }), 'read');
    assert.equal(boardEntryHint({ ...base, readOnly: true, commenting: true }), 'comment');
    assert.equal(boardEntryHint({ ...base, commenting: true, empty: true }), 'commentEmpty');
  });

  it('names Return on a Mac and Enter elsewhere', () => {
    assert.equal(boardEntryHintText('edit', mac), 'Press Return to go onto the board, or Tab to skip it.');
    assert.equal(boardEntryHintText('edit', pc), 'Press Enter to go onto the board, or Tab to skip it.');
    assert.equal(boardEntryHintText('read', pc), 'Press Enter to read the board\u2019s items, or Tab to skip it.');
    assert.equal(
      boardEntryHintText('comment', mac),
      'Press Return to pick an item to comment on, Shift+Return to comment on an empty spot, or Tab to skip the board.',
    );
    assert.equal(boardEntryHintText('commentEmpty', pc), 'Press Return to comment on the board, or Tab to skip it.');
    assert.equal(areaCommentHintText(mac), 'Press Option Return to comment on an area.');
    assert.equal(areaCommentHintText(pc), 'Press Alt Enter to comment on an area.');
  });

  it('is described in comment mode, with a placing tool, or until Return first goes onto a board with items', () => {
    const base = { commenting: false, placing: false, entered: false, empty: false };
    assert.equal(boardEntryDescribed(base), true);
    assert.equal(boardEntryDescribed({ ...base, entered: true }), false);
    assert.equal(boardEntryDescribed({ ...base, empty: true }), false);
    assert.equal(boardEntryDescribed({ ...base, entered: true, placing: true }), true);
    assert.equal(boardEntryDescribed({ ...base, entered: true, empty: true, commenting: true }), true);
  });

  it('moves the keyboard\u2019s place from an item that is gone to the next one it read before, else the last one left', () => {
    assert.equal(itemAfterRemoval('b', ['a', 'b', 'c'], ['a', 'c']), 'c');
    assert.equal(itemAfterRemoval('b', ['a', 'b', 'c', 'd'], ['a', 'd']), 'd', 'past others that went too');
    assert.equal(itemAfterRemoval('b', ['a', 'b', 'c'], ['c', 'a']), 'c', 'by the order it had, not where things are now');
    assert.equal(itemAfterRemoval('c', ['a', 'b', 'c'], ['a', 'b']), 'b', 'the last one when nothing came after it');
    assert.equal(itemAfterRemoval('b', ['a', 'b'], ['a', 'x']), 'x', 'new items come after the ones read before');
    assert.equal(itemAfterRemoval('z', ['a', 'b'], ['a', 'b']), undefined, 'not read before');
    assert.equal(itemAfterRemoval('a', ['a'], []), undefined, 'nothing left');
  });
});
