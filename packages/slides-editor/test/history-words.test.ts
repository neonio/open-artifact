import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { escapeFirstWords, sparedSlidesWords } from '../src/lib/history-words.ts';

describe('what undo and redo say', () => {
  it('names one slide edited elsewhere, counts several', () => {
    assert.equal(sparedSlidesWords('undo', [3]), 'Slide 3 was edited elsewhere, so your earlier changes to it can’t be undone.');
    assert.equal(sparedSlidesWords('redo', [2, 5]), '2 slides were edited elsewhere, so changes you undid in them can’t be redone.');
  });

  it('points at Escape while typing only when the deck has steps', () => {
    assert.equal(escapeFirstWords('undo', true), 'To undo earlier changes, press Escape first');
    assert.equal(escapeFirstWords('redo', true), 'To redo, press Escape first');
    assert.equal(escapeFirstWords('undo', false), 'Nothing to undo');
  });
});
