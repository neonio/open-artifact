import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { BoardElement } from '@openartifactsai/whiteboard-core';
import { ASK_HINT_SHOWINGS, cursorAskItems, cursorAskPlaceholder, cursorAskSendHint, cursorAsksSent } from '../src/lib/cursor-ask.ts';

const note = (id: string, x: number, groups?: string[]): BoardElement => ({ type: 'note', id, x, y: 0, w: 100, h: 100, color: 'yellow', text: id, tilt: 0, ...(groups ? { groups } : {}) });

describe('asking the agent from the cursor chat line', () => {
  const board = [note('a', 0), note('b', 200, ['g']), note('c', 400, ['g']), note('d', 600)];

  it('is about the selection, else the item at the line with its group, else nothing', () => {
    assert.deepEqual(cursorAskItems(board, ['d', 'a'], { x: 250, y: 50 }), ['d', 'a']);
    assert.deepEqual(cursorAskItems(board, [], { x: 50, y: 50 }), ['a']);
    assert.deepEqual(cursorAskItems(board, [], { x: 250, y: 50 }).sort(), ['b', 'c']);
    assert.deepEqual(cursorAskItems(board, [], { x: 50, y: 500 }), []);
  });

  it('says what it is about in the placeholder', () => {
    assert.equal(cursorAskPlaceholder(0), 'Point at something and ask');
    assert.equal(cursorAskPlaceholder(1), 'Ask about this');
    assert.equal(cursorAskPlaceholder(2), 'Ask about these');
  });

  it('names the key that sends', () => {
    assert.equal(cursorAskSendHint('Return'), 'Return sends this to the agent as a comment.');
    assert.equal(cursorAskSendHint('Enter'), 'Enter sends this to the agent as a comment.');
  });
});

describe('requests sent from the line', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storing = (stored: string | null): void => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => stored, setItem: () => {} } });
  };
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });

  it('are counted up to the showings of the hint, and none is read from nothing or junk', () => {
    storing(null);
    assert.equal(cursorAsksSent(), 0);
    storing('1');
    assert.equal(cursorAsksSent(), 1);
    storing('9');
    assert.equal(cursorAsksSent(), ASK_HINT_SHOWINGS);
    storing('junk');
    assert.equal(cursorAsksSent(), 0);
  });
});
