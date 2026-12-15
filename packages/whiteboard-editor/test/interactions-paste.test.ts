/**
 * Pasting: how far repeated pastes step, the text item plain text becomes,
 * what a paste carries, and the words people read when a copy, cut or
 * paste goes wrong.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BOARD_CLIPBOARD_KIND, MAX_TEXT_CHARS, artifactClipboardHtml } from '@openartifactsai/whiteboard-core';
import {
  INTERNAL_PASTE_ONLY_MESSAGE,
  TABLE_PASTE_MESSAGES,
  classifyPaste,
  clipboardCommandFailedMessage,
  isWebAddress,
  leftOutMessage,
  pasteStep,
  pastedTextItem,
} from '../src/services/clipboard.ts';

describe('paste steps', () => {
  it('steps 24 screen pixels, never less than 24 board units', () => {
    assert.equal(pasteStep(1), 24);
    assert.equal(pasteStep(0.5), 48);
    assert.equal(pasteStep(0.1), 240);
    assert.equal(pasteStep(4), 24);
  });
});

describe('pasted text', () => {
  it('becomes a text item in the body size, centred on the point', () => {
    const item = pastedTextItem('Hello', { x: 500, y: 300 }, [], 24, undefined, 'p1');
    assert.equal(item.type, 'text');
    assert.equal(item.id, 'p1');
    assert.equal(item.size, 'body');
    assert.equal(item.color, 'ink');
    assert.equal(item.text, 'Hello');
    assert.equal(item.wrap, undefined);
    assert.ok(item.x < 500 && item.y < 300, `at ${item.x}, ${item.y}`);
  });

  it('wraps long words at the narrowest wrap text gets, and steps clear of an item already there', () => {
    const long = pastedTextItem('word '.repeat(80).trim(), { x: 0, y: 0 }, [], 24, undefined, 'p2');
    assert.equal(long.wrap, 320);
    const first = pastedTextItem('Hello', { x: 500, y: 300 }, [], 24, undefined, 'p3');
    const second = pastedTextItem('Hello', { x: 500, y: 300 }, [first], 24, undefined, 'p4');
    assert.deepEqual([second.x - first.x, second.y - first.y], [24, 24]);
  });

  it('caps the words like any item', () => {
    const huge = pastedTextItem('x'.repeat(MAX_TEXT_CHARS + 10), { x: 0, y: 0 }, [], 24, undefined, 'p5');
    assert.equal(huge.text.length, MAX_TEXT_CHARS);
  });
});

describe('web addresses', () => {
  it('takes one http(s) address and nothing else', () => {
    assert.equal(isWebAddress('https://example.com/a?b=c'), true);
    assert.equal(isWebAddress('  http://example.com  '), true);
    assert.equal(isWebAddress('example.com'), false);
    assert.equal(isWebAddress('see https://example.com'), false);
    assert.equal(isWebAddress('ftp://example.com'), false);
  });
});

describe('what a paste carries', () => {
  const picture = { name: 'photo.png', type: 'image/png' };

  it('prefers board items copied from a board', () => {
    const html = artifactClipboardHtml({ kind: BOARD_CLIPBOARD_KIND, data: [] }, 'a note');
    assert.equal(classifyPaste({ html, text: 'a note', files: [] }), 'board');
  });

  it('ignores clipboard HTML of other kinds', () => {
    const html = artifactClipboardHtml({ kind: 'slides', data: [] }, 'a slide');
    assert.equal(classifyPaste({ html, text: 'a slide', files: [] }), 'text');
  });

  it('takes pictures when the text only names them', () => {
    assert.equal(classifyPaste({ html: '', text: 'photo.png', files: [picture] }), 'files');
    assert.equal(classifyPaste({ html: '', text: '', files: [picture] }), 'files');
  });

  it('takes a picture copied from a page, not the words a browser puts beside it', () => {
    assert.equal(classifyPaste({ html: '<meta charset="utf-8"><img src="https://x.dev/cat.png" alt="Cat">', text: 'Cat on a mat', files: [picture] }), 'files');
  });

  it('takes the text when it says more than the file names', () => {
    assert.equal(classifyPaste({ html: '', text: 'A caption for the team', files: [picture] }), 'text');
  });

  it('has nothing for an empty clipboard or unsupported files', () => {
    assert.equal(classifyPaste({ html: '', text: '', files: [] }), 'none');
    assert.equal(classifyPaste({ html: '', text: '', files: [{ name: 'notes.pdf', type: 'application/pdf' }] }), 'none');
  });
});

describe('clipboard messages', () => {
  it('says which shortcut to use when the menu cannot copy or cut', () => {
    assert.match(clipboardCommandFailedMessage('copy'), /could not be copied\. Press (⌘|Ctrl\+)C instead\./);
    assert.match(clipboardCommandFailedMessage('cut'), /could not be cut\. Press (⌘|Ctrl\+)X instead\./);
  });

  it('counts what a paste left out, by kind', () => {
    assert.equal(leftOutMessage(1, 0), 'One image was left out. It lives in another board’s asset store.');
    assert.equal(leftOutMessage(1, 1), 'One video was left out. It lives in another board’s asset store.');
    assert.equal(leftOutMessage(3, 0), '3 images were left out. They live in another board’s asset store.');
    assert.equal(leftOutMessage(2, 2), '2 videos were left out. They live in another board’s asset store.');
    assert.equal(leftOutMessage(3, 1), '3 items were left out. They live in another board’s asset store.');
  });

  it('explains refused table pastes and the menu paste', () => {
    assert.match(TABLE_PASTE_MESSAGES.cells, /^A table holds at most [\d,]+ cells, so nothing was pasted\./);
    assert.match(TABLE_PASTE_MESSAGES.bytes, /nothing was pasted/);
    assert.match(INTERNAL_PASTE_ONLY_MESSAGE, /right after you copy or cut here/);
  });
});
