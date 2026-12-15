import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { partSeconds, refusedNote, steppedNote, typedNote } from '../src/clips/part-note.ts';

describe('the note under the part’s start and end', () => {
  it('writes times to a tenth, without a trailing zero', () => {
    assert.equal(partSeconds(1.5), '1.5 s');
    assert.equal(partSeconds(12), '12 s');
    assert.equal(partSeconds(3.04), '3 s');
  });

  it('says where a typed edge was held, then the edge it pushed', () => {
    const note = typedNote('end', 'max', { start: 2, end: 8 }, { start: 4, end: 20 });
    assert.deepEqual(note, {
      edge: 'end',
      words: 'Changed to 20 s. End can’t go higher. Changed to 4 s. Start can’t go lower.',
      refused: false,
    });
  });

  it('says a start pushed back when the end is typed too early', () => {
    assert.equal(typedNote('end', null, { start: 5, end: 9 }, { start: 3.5, end: 4.5 })?.words, 'Changed to 3.5 s. Start can’t go higher.');
  });

  it('says nothing when only the typed edge moved', () => {
    assert.equal(typedNote('start', null, { start: 1, end: 9 }, { start: 2, end: 9 }), null);
    assert.equal(steppedNote('start', { start: 1, end: 9 }, { start: 2, end: 9 }), null);
  });

  it('says only the pushed edge after a step', () => {
    assert.equal(steppedNote('start', { start: 7.9, end: 8.9 }, { start: 8, end: 9 })?.words, 'Changed to 9 s. End can’t go lower.');
  });

  it('refuses text that is no number', () => {
    assert.deepEqual(refusedNote('start'), { edge: 'start', words: 'Nothing changed. Start takes a number in s.', refused: true });
  });
});
