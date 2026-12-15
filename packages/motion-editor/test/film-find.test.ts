import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countSaid, countShown, filmMatches, findOffsets, firstMatchFrom, foldForFind, matchTime, type FilmWords } from '../src/find/film-find.ts';

test('find compares folded text: case, accents, full width, katakana and curly quotes', () => {
  assert.equal(foldForFind('Café ＡＢＣ カタ ‘x’'), "cafe abc かた 'x'");
  assert.equal(foldForFind('Straße').length, 'Straße'.length);
  assert.deepEqual(findOffsets('The Café, the cafe', 'CAFE'), [4, 14]);
  assert.deepEqual(findOffsets('a  b', '   '), []);
});

test('matches come in film order, said lines too, and each has its own key', () => {
  const words: FilmWords[] = [
    { text: 'Order now', from: 5, to: 8 },
    { text: 'We bake to order', from: 1, to: 4, heard: true },
    { text: 'Order now', from: 9, to: 10 },
  ];
  const found = filmMatches(words, 'order');
  assert.deepEqual(
    found.map((match) => [match.words.from, match.start]),
    [
      [1, 11],
      [5, 0],
      [9, 0],
    ],
  );
  assert.equal(new Set(found.map((match) => match.key)).size, 3);
  assert.deepEqual(filmMatches(words, ' '), []);
});

test('the playhead goes to the middle of shown words unless it is well inside them; said words go where they are said', () => {
  const shown: FilmWords = { text: 'Hello', from: 2, to: 4 };
  assert.equal(matchTime({ key: 'a', words: shown, start: 0, length: 5 }, 0), 3);
  assert.equal(matchTime({ key: 'a', words: shown, start: 0, length: 5 }, 2.5), null);
  assert.equal(matchTime({ key: 'a', words: shown, start: 0, length: 5 }, 3.9), 3);
  const said: FilmWords = { text: 'abcdefghij', from: 10, to: 20, heard: true };
  assert.equal(matchTime({ key: 'b', words: said, start: 4, length: 2 }, 0), 15);
});

test('a search starts at the first match still to come, the count reads out with its scene', () => {
  const words: FilmWords[] = [
    { text: 'x', from: 0, to: 1 },
    { text: 'x', from: 3, to: 4 },
  ];
  const found = filmMatches(words, 'x');
  assert.equal(firstMatchFrom(found, 2), 1);
  assert.equal(firstMatchFrom(found, 9), 0);
  assert.equal(countShown(2, 5), '2/5');
  assert.equal(countSaid(2, 5), '2 of 5');
  assert.equal(countSaid(2, 5, 'Scene 2'), '2 of 5, Scene 2');
  assert.equal(countSaid(0, 0), 'No matches');
});

test('comments go under the chapter their moment falls in', async () => {
  const { chapterAt, commentChapters } = await import('../src/comments/chapters.ts');
  const scenes = commentChapters(
    [
      { playStart: 0, label: 'Oven' },
      { playStart: 5, label: '' },
    ],
    [],
  );
  assert.deepEqual(scenes, [
    { at: 0, label: 'Oven' },
    { at: 5, label: '' },
  ]);
  assert.equal(chapterAt(scenes, 4.99), 0);
  assert.equal(chapterAt(scenes, 5), 1);
  assert.deepEqual(
    commentChapters([], [
      { t: 0, label: 'a' },
      { t: 0, label: 'b' },
      { t: 3, label: 'c' },
    ]).map((c) => c.label),
    ['a', 'c'],
  );
});
