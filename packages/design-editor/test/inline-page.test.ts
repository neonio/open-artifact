import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inlinePage, linkCardKind, linkDisplay } from '../src/lib/link-card.ts';

test('only a different artifact in this local Shell can be expanded', () => {
  const home = 'http://localhost:3131';
  const other = home + '/a/art_abc123';
  assert.equal(inlinePage(other, home, 'art_self'), other);
  for (const url of [home + '/a/art_self', home + '/manage', other + '?ticket=123', 'file:///tmp/design', other.replace('3131', '3132'), 'https://example.com/a/art_123']) {
    assert.equal(inlinePage(url, home, 'art_self'), null);
  }
  assert.equal(inlinePage(other, null, 'art_self'), null);
});

test('a link starts view only and returns to its own card size', () => {
  const note = { x: 5, y: 5, w: 580, h: 120, href: '/a/art_abc' };
  const open = linkDisplay(note);
  assert.equal(open.live?.editable, false);
  assert.deepEqual(linkDisplay({ ...note, ...open }), { w: 580, h: 120, live: undefined });
});

test('a live spreadsheet supplies its own kind even when the card was made without one', () => {
  assert.equal(linkCardKind({}, { type: 'sheets', title: 'Revenue' }), 'sheet');
});
