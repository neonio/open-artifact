import assert from 'node:assert/strict';
import { it } from 'node:test';
import { matcher } from '../src/page/matches.ts';

it('keeps UTF-16 endpoints after case, width, accent, kana and punctuation folding', () => {
  const source = '\ud83d\udcd0 Caf\u00e9 Cafe\u0301 CA\uff26\uff25, \u30de\u30c1\u306e\u5730\u56f3 \uff8f\uff81\u306e\u5730\u56f3. \u039f\u03a3 \u201cOne\u201d';
  const select = (query: string, exact = false) =>
    [...matcher(query, exact)(source)].map((hit) => source.slice(hit.start, hit.end));
  assert.deepEqual(select('cafe'), ['Caf\u00e9', 'Cafe', 'CA\uff26\uff25']);
  assert.deepEqual(select('Caf\u00e9', true), ['Caf\u00e9']);
  assert.deepEqual(select('\u307e\u3061\u306e\u5730\u56f3'), ['\u30de\u30c1\u306e\u5730\u56f3', '\uff8f\uff81\u306e\u5730\u56f3']);
  assert.deepEqual(select('\u03bf\u03c3'), ['\u039f\u03a3']);
  assert.deepEqual(select('"one"'), ['\u201cOne\u201d']);
  assert.deepEqual(select('\ud83d\udcd0'), ['\ud83d\udcd0']);
  assert.deepEqual(select(''), []);
});

it('yields one match at a time without reusing part of the preceding match', () => {
  assert.deepEqual([...matcher('aa', true)('aaaaa')], [{ start: 0, end: 2 }, { start: 2, end: 4 }]);
  assert.deepEqual(matcher('a', false)('a'.repeat(60000)).next().value, { start: 0, end: 1 });
  assert.deepEqual([...matcher('X Y', true)('X\u00a0Y')], [{ start: 0, end: 3 }]);
  assert.deepEqual([...matcher('\u26bd', true)('\u26be')], []);
});

it('leaves numbers, combining marks, ligatures and voiced half-width kana at their written width', () => {
  const locate = (word: string, text: string) => [...matcher(word, false)(text)];
  assert.deepEqual(locate('1', '\u2460\u00b9\uff11'), [{ start: 2, end: 3 }]);
  assert.deepEqual(locate('flour', '\ufb02our'), []);
  assert.deepEqual(locate('\u304c', '\uff76\uff9e\u30ac'), [{ start: 2, end: 3 }]);
  assert.deepEqual(locate('ex', 'e\u0301x \u00e9x'), [{ start: 4, end: 6 }]);
  assert.deepEqual(locate('aa', '\u00e1aa'), [{ start: 0, end: 2 }, { start: 1, end: 3 }]);
  assert.deepEqual(locate('aa', '\u00e1\u00e1a'), [{ start: 0, end: 2 }]);
});
