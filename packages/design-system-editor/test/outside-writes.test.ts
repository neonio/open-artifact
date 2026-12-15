import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { OutsideWrites } from '../src/lib/outside-writes.ts';

const START = '# Title\n\nFirst paragraph.\n\nSecond paragraph.\n';

describe('OutsideWrites', () => {
  it('merges a write on other lines into the save', () => {
    const writes = new OutsideWrites(START);
    writes.seen(`${START}\nAdded on disk.\n`, true);
    const saved = writes.save(START.replace('First paragraph.', 'First paragraph, typed.'));
    assert.equal(saved.clashed, false);
    assert.match(saved.text, /First paragraph, typed\./);
    assert.match(saved.text, /Added on disk\./);
  });

  it('keeps merging the write into later saves', () => {
    const writes = new OutsideWrites(START);
    writes.seen(`${START}\nAdded on disk.\n`, true);
    writes.save(START.replace('First paragraph.', 'First paragraph, typed.'));
    const later = writes.save(START.replace('First paragraph.', 'First paragraph, typed more.'));
    assert.match(later.text, /typed more\./);
    assert.match(later.text, /Added on disk\./);
  });

  it('keeps the typed text when a write changed the same line, and says so once', () => {
    const writes = new OutsideWrites(START);
    writes.seen(START.replace('First paragraph.', 'First paragraph, theirs.'), true);
    const saved = writes.save(START.replace('First paragraph.', 'First paragraph, mine.'));
    assert.equal(saved.clashed, true);
    assert.match(saved.text, /mine\./);
    assert.doesNotMatch(saved.text, /theirs\./);
    assert.equal(writes.save(START.replace('First paragraph.', 'First paragraph, mine again.')).clashed, false);
  });

  it('does not take its own saves coming back from the store for writes', () => {
    const writes = new OutsideWrites(START);
    const first = writes.save(START.replace('First', 'Typed'));
    writes.seen(first.text, true);
    const second = writes.save(START.replace('First', 'Typed more'));
    assert.equal(second.text, START.replace('First', 'Typed more'));
  });

  it('notes no writes while nothing is being edited', () => {
    const writes = new OutsideWrites(START);
    writes.seen(`${START}\nAdded on disk.\n`, false);
    assert.equal(writes.save('Typed.\n').text, 'Typed.\n');
  });

  it('forgets the writes when it starts over', () => {
    const writes = new OutsideWrites(START);
    writes.seen(`${START}\nAdded on disk.\n`, true);
    writes.reset(`${START}\nAdded on disk.\n`);
    assert.equal(writes.save('Typed.\n').text, 'Typed.\n');
  });
});
