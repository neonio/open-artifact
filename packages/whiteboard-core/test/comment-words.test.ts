import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeAnchorForAgent, encodeCommentAnchor } from '../src/comment-anchors.ts';
import {
  lettersOf,
  pickedWordsContext,
  pickedWordsDetail,
  pickedWordsLabel,
  resolveWordPick,
  shortPickedWords,
  wordPickOf,
} from '../src/comment-words.ts';
import type { NoteElement, TableElement } from '../src/schema.ts';

const note = (id: string, x: number, text: string): NoteElement => ({ type: 'note', id, x, y: 0, w: 160, h: 160, color: 'yellow', text, tilt: 0 });

const table: TableElement = {
  type: 'table',
  id: 't1',
  x: 0,
  y: 0,
  head: true,
  color: 'yellow',
  cols: { a: { at: 0 }, 'b c': { at: 1 } },
  rows: { r1: { at: 0, a: 'Name', 'b c': 'Score' }, r2: { at: 1, a: 'Ada', 'b c': 'ninety nine' } },
};

describe('comment words', () => {
  it('keeps a stretch of words as letters without spacing', () => {
    assert.equal(lettersOf('a b\n c\u200bd'), 'abcd');
    assert.deepEqual(wordPickOf('n1', undefined, 'Ship it on Friday', 'Ship it ', 'on'), { id: 'n1', letters: 'ShipitonFriday', from: 6, to: 8 });
    // Nothing picked, or everything: no words.
    assert.equal(wordPickOf('n1', undefined, 'Ship it', '', ''), undefined);
    assert.equal(wordPickOf('n1', undefined, 'Ship it', '', 'Ship it'), undefined);
    // In a cell, a bare caret still picks the cell.
    assert.deepEqual(wordPickOf('t1', { row: 'r2', col: 'a' }, 'Ada', 'A', ''), { id: 't1', cell: { row: 'r2', col: 'a' }, letters: '', from: 0, to: 0 });
  });

  it('finds the words again in the shown text while the item alone is selected', () => {
    const element = note('n1', 0, 'Ship **it** on\nFriday');
    const pick = wordPickOf('n1', undefined, 'Ship it on Friday', 'Ship it ', 'on Fri');
    assert.deepEqual(resolveWordPick(pick, [element]), { id: 'n1', words: 'on\nFri', at: 8 });
    assert.equal(resolveWordPick(pick, [element, note('n2', 200, '')]), undefined);
    assert.equal(resolveWordPick(pick, [note('n2', 200, 'Ship it on Friday')]), undefined);
    // The text changed: the words are gone.
    assert.equal(resolveWordPick(pick, [note('n1', 0, 'Something else')]), undefined);
  });

  it('counts where the words start in UTF-16 units', () => {
    const element = note('n1', 0, '\ud83d\ude80 go now');
    const pick = wordPickOf('n1', undefined, '\ud83d\ude80 go now', '\ud83d\ude80 ', 'go');
    assert.deepEqual(resolveWordPick(pick, [element]), { id: 'n1', words: 'go', at: 3 });
  });

  it('names a table cell, with its words when some are picked', () => {
    const cell = { row: 'r2', col: 'b c' };
    const bare = resolveWordPick(wordPickOf('t1', cell, 'ninety nine', '', ''), [table]);
    assert.deepEqual(bare, { id: 't1', cell });
    assert.equal(pickedWordsLabel(bare!, table, 'Table'), 'Table, row 2, column 2');
    assert.equal(pickedWordsDetail(bare!), 'cell: r2/b%20c');
    const words = resolveWordPick(wordPickOf('t1', cell, 'ninety nine', 'ninety ', 'nine'), [table]);
    assert.deepEqual(words, { id: 't1', cell, words: 'nine', at: 7 });
    assert.equal(pickedWordsLabel(words!, table, 'Table'), '\u201cnine\u201d');
    assert.equal(pickedWordsDetail(words!), 'cell: r2/b%20c; words: "nine" at 7');
    assert.deepEqual(pickedWordsContext(words!), { cell: 'r2/b%20c', words: { text: 'nine' }, wordsAt: 7 });
    // A removed cell is no pick.
    assert.equal(resolveWordPick(wordPickOf('t1', { row: 'gone', col: 'a' }, '', '', ''), [table]), undefined);
  });

  it('cuts long words to their start and end', () => {
    const long = 'a'.repeat(40) + 'b'.repeat(40);
    const short = shortPickedWords(long);
    assert.equal(short, 'a'.repeat(28) + ' \u2026 ' + 'b'.repeat(28));
    assert.equal(shortPickedWords('two\nlines'), 'two lines');
  });

  it('puts the words in the comment detail after the place', () => {
    const element = note('n1', 0, 'Ship it on Friday');
    const anchor = encodeCommentAnchor({ kind: 'item', id: 'n1', fx: 0.5, fy: 0.5 });
    const detail = describeAnchorForAgent(anchor, [element], undefined, undefined, undefined, false, false, false, 'words: "on" at 8');
    assert.equal(detail, 'selected: elements/n1 note "Ship it on Friday"; words: "on" at 8');
  });
});

describe('comment anchor names', () => {
  it('names every item without its text when not all fit with it', () => {
    const elements = Array.from({ length: 20 }, (_, index) => note('n' + String(index), index * 200, 'x'.repeat(120)));
    const anchor = encodeCommentAnchor({ kind: 'area', x: -10, y: -10, w: 4020, h: 200, corner: 3 });
    const detail = describeAnchorForAgent(anchor, elements);
    for (let index = 0; index < 20; index++) assert.match(detail, new RegExp('elements/n' + String(index) + ' note(,|;)'));
    assert.doesNotMatch(detail, /more|"/);
  });

  it('names the several selected items a comment on one of them is about', () => {
    const elements = [note('a', 0, 'Ship it'), note('b', 200, 'Book the room'), note('c', 400, 'Not this one')];
    const anchor = encodeCommentAnchor({ kind: 'item', id: 'a', fx: 1, fy: 0 });
    assert.equal(describeAnchorForAgent(anchor, elements, undefined, undefined, new Set(['a', 'b'])), 'selected: elements/a note "Ship it", elements/b note "Book the room"');
    assert.equal(describeAnchorForAgent(anchor, elements, undefined, undefined, new Set(['b', 'c'])), 'selected: elements/a note "Ship it"');
  });
});
