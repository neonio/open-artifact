import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseFilmModule, withLeadingZeros } from '../src/index.ts';

test('scenes.json written with .5 numbers reads once each gets its 0', () => {
  const written = '{"v": 1, "stage": "rough", "scenes": [{"id": "a", "dur": .5, "label": "at .5 s"}, {"id": "b", "dur": -.25}]}';
  const fixed = withLeadingZeros(written, 10_000);
  assert.equal(fixed, '{"v": 1, "stage": "rough", "scenes": [{"id": "a", "dur": 0.5, "label": "at .5 s"}, {"id": "b", "dur": -0.25}]}');
  assert.equal(parseFilmModule('scenes.json', { kind: 'json', text: written })?.text, fixed);
});

test('other text, and text the 0s do not mend, is left as it is', () => {
  assert.equal(withLeadingZeros('{"a": 1.5}', 100), '{"a": 1.5}');
  assert.equal(withLeadingZeros('{"a": .5,}', 100), '{"a": .5,}');
  assert.equal(parseFilmModule('notes.json', { kind: 'json', text: '{"a": .5}' })?.text, '{"a": .5}');
});
