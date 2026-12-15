import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { offerWords, offeredSlideChanged, slidesNamed, type OfferedSlide } from '../src/lib/recovery-offer.ts';

describe('whether a slide offered for restoring changed since', () => {
  const offered: OfferedSlide = { text: 'mine', base: 'old', present: true, seen: 'old' };

  it('has not while it stays as it was', () => {
    assert.equal(offeredSlideChanged(offered, { savedText: 'old', edited: false }), false);
  });

  it('has when it is edited or deleted here', () => {
    assert.equal(offeredSlideChanged(offered, { savedText: 'old', edited: true }), true);
    assert.equal(offeredSlideChanged(offered, undefined), true);
    assert.equal(offeredSlideChanged({ ...offered, present: false, seen: null }, undefined), false, 'already gone when offered');
  });

  it('has when a newer version is saved, unless it is the unsaved text itself', () => {
    assert.equal(offeredSlideChanged(offered, { savedText: 'theirs', edited: false }), true);
    assert.equal(offeredSlideChanged(offered, { savedText: 'mine', edited: false }), false);
  });

  it('has when the version found differs from what the edits were made on', () => {
    assert.equal(offeredSlideChanged({ ...offered, seen: 'theirs' }, { savedText: 'theirs', edited: false }), true);
    assert.equal(offeredSlideChanged({ text: 'mine', present: true, seen: 'theirs' }, { savedText: 'theirs', edited: false }), false, 'an older copy has no base');
  });
});

describe('what the restore offer says', () => {
  it('asks about one slide by its number, or as a deleted slide', () => {
    assert.deepEqual(offerWords([{ number: 3, changed: false }], false, 'moments ago'), { sentence: 'Restore your unsaved edits to slide 3?', discard: 'Discard' });
    assert.deepEqual(offerWords([{ number: 0, changed: false }], false, 'moments ago'), { sentence: 'Restore a deleted slide with your unsaved edits?', discard: 'Discard' });
  });

  it('names several slides and when the edits were made', () => {
    assert.equal(offerWords([{ number: 5, changed: false }, { number: 2, changed: false }], false, 'about 4 minutes ago').sentence, 'Found unsaved changes to slides 2 and 5 from about 4 minutes ago. Restore them?');
    assert.equal(offerWords([], true, 'moments ago').sentence, 'Found unsaved changes to the outline (title, sections and slide order) from moments ago. Restore them?');
  });

  it('warns that Restore replaces a slide changed since', () => {
    assert.deepEqual(offerWords([{ number: 4, changed: true }, { number: 1, changed: false }], false, ''), {
      sentence: 'Slide 4 has changed since your unsaved edits. Restoring them replaces the newer version.',
      discard: 'Keep newer version',
    });
    assert.equal(
      offerWords([{ number: 0, changed: true }], false, '').sentence,
      'A slide that is no longer in the presentation has changed since your unsaved edits. Restoring them replaces the newer version.',
    );
    assert.deepEqual(offerWords([{ number: 6, changed: true }, { number: 2, changed: true }, { number: 0, changed: true }], false, ''), {
      sentence: 'Slides 2, 6 and one no longer in the presentation have changed since your unsaved edits. Restoring them replaces the newer versions.',
      discard: 'Keep newer versions',
    });
  });

  it('lists slides in order, deleted ones last', () => {
    assert.equal(slidesNamed([{ number: 7, changed: false }]), 'slide 7');
    assert.equal(slidesNamed([{ number: 7, changed: false }, { number: 0, changed: false }]), 'slides 7 and a deleted slide');
    assert.equal(slidesNamed([{ number: 0, changed: false }, { number: 0, changed: false }]), '2 deleted slides');
  });
});
