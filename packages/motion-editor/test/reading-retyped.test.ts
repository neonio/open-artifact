import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filmSeconds, type SceneEntry } from '@openartifactsai/motion-core';
import { readingsToShow } from '../src/reading/earlier.ts';
import { sceneTexts, textParts } from '../src/reading/film-text.ts';

const line = (text: string) => ({ text, atStart: false });

test('words read under an older load are shown as retyped now until read again', () => {
  const was = [{ was: 'Hello', v: 'Hi' }];
  const now = [{ was: 'Hello', v: 'Hey' }];
  const state = { load: 'old', retyped: was, read: new Map([['a', [line('Hi'), line('Other')]]]), earlier: new Map() };
  const shown = readingsToShow(state, 'new', now);
  assert.deepEqual(shown.get('a')?.map((each) => each.text), ['Hey', 'Other']);
  // This load's own reading wins over an earlier one.
  const again = { load: 'new', retyped: now, read: new Map([['a', [line('Fresh')]]]), earlier: new Map([['a', { lines: [line('Hi')], retyped: was }]]) };
  assert.deepEqual(readingsToShow(again, 'new', now).get('a')?.map((each) => each.text), ['Fresh']);
  // A failed reading stays failed.
  const failed = { load: 'old', retyped: was, read: new Map([['b', null]]), earlier: new Map() };
  assert.equal(readingsToShow(failed, 'new', now).get('b'), null);
});

test('a scene description shows the retyped words', () => {
  const parts = textParts([], 4).map((each) => ({ ...each, key: 'intro' }));
  const scenes: SceneEntry[] = [{ id: 'intro', name: 'Intro', dur: filmSeconds(4), desc: 'The Launch title over a field' }];
  const texts = sceneTexts({ parts, scenes, reports: null, read: new Map(), spoken: [], retyped: [{ was: 'Launch', v: 'Liftoff' }] });
  assert.equal(texts[0]!.note, 'The Liftoff title over a field');
});
