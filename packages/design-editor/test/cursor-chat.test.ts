import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chatLine, chatPlace, clampLine, MAX_CHAT_CHARS, opensChat } from '../src/lib/cursor-chat.ts';

describe('cursor chat', () => {
  it('keeps a line to one row of at most fifty characters', () => {
    assert.equal(chatLine('  hello\n\tthere  '), 'hello there');
    assert.equal(chatLine('a\u200bb'), 'ab');
    assert.equal(chatLine('a \u200b b'), 'a  b', 'breaks on either side of a dropped character stay two');
    assert.equal(chatLine('   '), '');
    assert.equal(Array.from(chatLine('😀'.repeat(80))).length, MAX_CHAT_CHARS);
    assert.equal(clampLine('x'.repeat(60)).length, MAX_CHAT_CHARS);
  });

  it('opens on a plain slash and sits beside the pointer inside the window', () => {
    const key = { key: '/', metaKey: false, ctrlKey: false, altKey: false, repeat: false };
    assert.equal(opensChat(key), true);
    assert.equal(opensChat({ ...key, metaKey: true }), false);
    assert.equal(opensChat({ ...key, repeat: true }), false);
    const view = { width: 800, height: 600 };
    assert.deepEqual(chatPlace({ x: 100, y: 100 }, { width: 120, height: 30 }, view), { left: 110, top: 116 });
    assert.deepEqual(chatPlace({ x: 780, y: 590 }, { width: 120, height: 30 }, view), { left: 676, top: 548 });
  });
});
