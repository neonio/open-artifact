import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDirty, saveBatch, useDeck } from '../src/state/deck.ts';

const good = JSON.stringify({ v: 5, title: 'Start', order: ['a'], format: { v: 1, shared: ['project/deck.css'] } });
const doc = () => useDeck.getState();
function open(text: string, readOnly = false): void {
  doc().load({ title: 'Test', readOnly, index: { text, hash: 'old' }, slides: { a: { text: '<section id="a"><p>Text</p></section>', hash: 'a1' } } });
}
const change = () => doc().apply('Retitle and edit', {
  index: { ...doc().index, title: 'Local' },
  slides: { a: { ...doc().slides.a!.slide, notes: 'Local' } },
});

describe('protection of deck files', () => {
  it('keeps every file read-only when the outline cannot be safely edited', () => {
    for (const bad of ['{', '', 'null', '[]', '{"order":22}', '{"v":-1}', '{"v":"5"}', '{"v":6}', '{"format":{"v":9}}']) {
      open(bad);
      assert.equal(doc().readOnly, true, bad);
      assert.ok(doc().indexError, bad);
      change();
      assert.deepEqual(saveBatch(doc()).batch, {}, bad);
      assert.equal(isDirty(doc()), false, bad);
    }
  });

  it('holds edits in memory while a newer format is present, then resumes with the repaired outline', () => {
    open(good);
    change();
    doc().remoteIndex('{"v":6}', 'newer');
    assert.equal(doc().save, 'readonly');
    assert.match(doc().indexError!, /newer/i);
    assert.equal(isDirty(doc()), true);
    assert.deepEqual(saveBatch(doc()).batch, {});
    doc().remoteIndex(good, 'fixed');
    assert.equal(doc().readOnly, false);
    assert.equal(doc().index.title, 'Local');
    assert.equal(doc().slides.a!.slide.notes, 'Local');
    const { batch } = saveBatch(doc());
    assert.equal(batch['project/deck.json']?.ifMatch, 'fixed');
    assert.ok(batch['project/slides/a.html']);
  });

  it('preserves viewer permissions through a repair and never rewrites the newer index on deletion', () => {
    open('{"v":99}', true);
    doc().remoteIndex(good, 'fixed');
    assert.equal(doc().readOnly, true);
    open('{"v":99}');
    doc().remoteIndex(null, null);
    assert.equal(doc().readOnly, true);
    assert.deepEqual(saveBatch(doc()).batch, {});
    doc().remoteIndex(good, 'fixed');
    assert.equal(doc().index.title, 'Start');
    assert.equal(doc().readOnly, false);
    assert.equal(isDirty(doc()), false);
  });

  it('warns about saved slides that will exceed the byte budget when reopened and clears it after shrinking', () => {
    open(good);
    const slide = doc().slides.a!.slide;
    for (const [text, over] of [['\u56fe'.repeat(350_000), true], ['x'.repeat(600_000), false], ['ok', false]] as const) {
      doc().acknowledge({ index: null, deleted: [], slides: { a: { slide, text } } }, { 'project/slides/a.html': 'new' });
      assert.equal(doc().slides.a!.savedTooLarge, over);
    }
  });

  it('retains older, editable outlines and extension keys', () => {
    open('{"custom":"yes"}');
    change();
    assert.equal(doc().readOnly, false);
    assert.equal(doc().index.custom, 'yes');
  });
});
