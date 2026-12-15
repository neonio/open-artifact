import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { notesCutWords, notesFieldName, notesSizeStep, notesSizeWords } from '../src/lib/notes-size.ts';

describe('speaker notes words and sizes', () => {
  it('steps the notes size through its set and stops at the ends', () => {
    assert.equal(notesSizeStep(1, 1), 1.25);
    assert.equal(notesSizeStep(0.85, -1), undefined);
    assert.equal(notesSizeStep(3, 1), undefined);
    assert.equal(notesSizeWords(1.25), 'Notes text size: 125%');
  });

  it('names the notes field by slide and says when notes were cut', () => {
    assert.equal(notesFieldName(2, 'Roadmap'), 'Speaker notes for slide 3: Roadmap');
    assert.equal(notesFieldName(0, undefined), 'Speaker notes for slide 1');
    assert.equal(notesCutWords(4000), 'Speaker notes stop at 4,000 characters, so the rest wasn’t added.');
  });
});
