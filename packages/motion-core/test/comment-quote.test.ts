import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MOST_LABEL_BYTES, MOST_QUOTED_DETAIL_BYTES, quoteLine, quotedPart, withQuotedPart } from '../src/index.ts';

test('the highlighted part is trimmed, and is nothing when blank or all of the text', () => {
  assert.deepEqual(quotedPart('Make it big', 4, 8), { words: 'it', at: 5 });
  assert.deepEqual(quotedPart('Make it big', 8, 4), { words: 'it', at: 5 });
  assert.equal(quotedPart('Make it big', 4, 5), null);
  assert.equal(quotedPart('Make it big', 0, 11), null);
  assert.equal(quotedPart(' Make it big ', 0, 13), null);
});

test('a quote is one line, cut with an ellipsis, its double quotes turned', () => {
  assert.equal(quoteLine('say  "hi"\nnow', 40), 'say ’hi’ now');
  assert.equal(quoteLine('abcdefghij', 5), 'abcd…');
});

test('a comment on part of a text names the characters and quotes them', () => {
  const said = withQuotedPart({ label: '0:02 · Intro', detail: 'at 2 s, a box' }, 'Make it big', { words: 'it', at: 5 });
  assert.equal(said.label, '0:02 · Intro · "it"');
  assert.equal(said.detail, 'at 2 s, a box, only the highlighted part, characters 5 to 7 "it" in "Make it big"');
  const long = 'word '.repeat(200).trim();
  const fitted = withQuotedPart({ label: 'x'.repeat(200), detail: 'y'.repeat(430) }, long, { words: long.slice(0, 300), at: 0 });
  assert.ok(new TextEncoder().encode(fitted.label).length <= MOST_LABEL_BYTES);
  assert.ok(new TextEncoder().encode(fitted.detail).length <= MOST_QUOTED_DETAIL_BYTES);
  assert.ok(fitted.detail.includes('characters 0 to 300'));
});
