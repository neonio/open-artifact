import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HeldWords } from '../src/clips/held-words.ts';

describe('words held while the agent works', () => {
  it('keeps the last words per scene and writes them in the order first held', () => {
    const held = new HeldWords();
    held.hold('video-aaaaaa', 'First');
    held.hold('rec-bbbbbb', 'Other');
    held.hold('video-aaaaaa', 'First, changed');
    assert.equal(held.of('video-aaaaaa'), 'First, changed');
    const written: string[] = [];
    held.release((id, text) => written.push(`${id}: ${text}`));
    assert.deepEqual(written, ['video-aaaaaa: First, changed', 'rec-bbbbbb: Other']);
    assert.equal(held.size, 0);
  });

  it('says whether it dropped anything', () => {
    const held = new HeldWords();
    assert.equal(held.drop(), false);
    held.hold('photo-cccccc', 'x');
    assert.equal(held.drop(), true);
    assert.equal(held.of('photo-cccccc'), undefined);
  });
});
