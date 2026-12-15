import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  decodeFilm,
  HAND_TITLES_MODULE,
  RETYPED_MODULE,
  parseHandTitles,
  parseRetypedRecord,
  type JsonObject,
} from '@openartifactsai/motion-core';
import { filmMatches, findOffsets, type FilmWords } from '../src/find/film-find.ts';
import { replacementPlan } from '../src/find/replacements.ts';

const records = 'modules/' + RETYPED_MODULE;
const labels = 'modules/' + HAND_TITLES_MODULE;
const title = { id: 'a', scene: 'first', text: 'Gold tea', x: 0.5, y: 0.5, size: 0.04, ink: 'main' };
const titleWords = { title: 'a', text: title.text, from: 3, to: 5 };
const label = { text: 'Gold star', from: 0, to: 4 };
const json = (data: JsonObject) => ({ kind: 'json', text: JSON.stringify(data) });
const film = (lines: JsonObject = { v: 1, lines: [] }) =>
  decodeFilm(
    new Map<string, JsonObject>([
      ['film/script', { code: `const banner='<strong>Gold</strong><i>star</i>'; const extra = 'Gold and Gold';` }],
      [labels, json({ v: 1, titles: [title, { ...title, id: 'b', locked: true }] })],
      [records, json(lines)],
    ]),
  );
const replace = (words: FilmWords[], query: string, text: string) => replacementPlan(film(), filmMatches(words, query), text);

test('match case respects spelling without changing fuzzy search', () => {
  assert.deepEqual(findOffsets('Go G\u00d3 go', 'Go', true), [0]);
  assert.deepEqual(findOffsets('Go G\u00d3 go', 'Go'), [0, 3, 6]);
});
test('one replacement updates editable text and titles, skipping voiceover and locked words', () => {
  const { documents, replaced, skipped } = replace([label, titleWords, { ...titleWords, title: 'b' }, { ...label, heard: true }], 'gold', 'Red');
  assert.deepEqual([replaced, skipped], [2, 2]);
  assert.deepEqual(
    parseHandTitles(documents.get(labels)?.text).map((t) => t.text),
    ['Red tea', 'Gold tea'],
  );
  assert.deepEqual(parseRetypedRecord(documents.get(records)?.text).lines, [{ was: 'Gold', v: 'Red' }]);
});
test('multiple occurrences use original offsets and apply once for repeated views of the same line', () => {
  const repeated = { ...label, text: 'Gold and Gold' };
  const plan = replace([repeated, repeated], 'Gold', 'Ag');
  assert.equal(plan.replaced, 4);
  assert.deepEqual(parseRetypedRecord(plan.documents.get(records)?.text).lines, [{ was: 'Gold and Gold', v: 'Ag and Ag' }]);
});
test('skip ambiguous, empty, over-long, absent and newer records', () => {
  for (const [query, other] of [
    ['ld st', 'x'],
    ['Gold', ''],
    ['Gold', 'a'.repeat(301)],
  ] as const)
    assert.equal(replace([label], query, other).documents.size, 0);
  assert.equal(replace([titleWords], 'Gold', 'x'.repeat(80)).documents.size, 0);
  assert.equal(replacementPlan(film({ v: 2, lines: [] }), filmMatches([label], 'Gold'), 'Tea').documents.size, 0);
  assert.equal(replace([{ ...label, text: 'Lost star' }], 'Lost', 'Raised').documents.size, 0);
});
test('a prior retyping is editable and can be reset by replacement', () => {
  const typed = film({ v: 1, lines: [{ was: 'Gold', v: 'Beryl' }] });
  const plan = replacementPlan(typed, filmMatches([{ ...label, text: 'Beryl star' }], 'Beryl'), 'Gold');
  assert.equal(plan.replaced, 1);
  assert.equal(plan.documents.get(records), null);
});
