import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineAsRetyped, retypedSince, shownOriginal, wordsAsRetyped } from '../src/retype/since.ts';

test('a line read under older retyped lines is shown as the film shows it now', () => {
  const before = [{ was: 'Hello world', v: 'Hi world' }];
  const after = [
    { was: 'Hello world', v: 'Hey there' },
    { was: 'Fish &amp; chips', v: 'Fish and chips' },
  ];
  const changes = retypedSince(before, after);
  assert.equal(lineAsRetyped('Hi world', changes), 'Hey there');
  assert.equal(lineAsRetyped('Fish & chips', changes), 'Fish and chips');
  assert.equal(lineAsRetyped('Other', changes), 'Other');
  assert.equal(retypedSince(after, after).size, 0);
});

test('the words of the code are read through escapes and entities', () => {
  assert.equal(shownOriginal('Caf\\u00e9  menu'), 'Café menu');
  assert.equal(shownOriginal('A &lt; B'), 'A < B');
});

test('a description shows retyped words where they stand whole, the longest first', () => {
  const changes = retypedSince(null, [
    { was: 'Launch', v: 'Liftoff' },
    { was: 'Launch day', v: 'Big day' },
  ]);
  assert.equal(wordsAsRetyped('The Launch day title, then Launch again, not Launched.', changes), 'The Big day title, then Liftoff again, not Launched.');
  assert.equal(wordsAsRetyped('nothing here', changes), 'nothing here');
});
