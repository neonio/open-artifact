import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_VIDEO_FLAGS, readVideoFlags } from '../src/flags.ts';
import { EXPORT_SETTINGS, SCENE_SETTINGS, TIMELINE_SETTINGS, TOOLBAR_SETTINGS } from '../src/settings.ts';

test('a fresh player shows scene names and leaves optional tools off', () => {
  assert.deepEqual(Object.entries(DEFAULT_VIDEO_FLAGS).filter(([, on]) => on).map(([key]) => key), ['midiExport', 'stageSameOrigin']);
  assert.equal(TOOLBAR_SETTINGS.floating, true);
  assert.equal(TIMELINE_SETTINGS.cards, 'names');
  assert.equal(TIMELINE_SETTINGS.rows, false);
  assert.equal(SCENE_SETTINGS.flashCheck, true);
  assert.equal(EXPORT_SETTINGS.captions, true);
});

test('only explicit boolean preferences change the features on the page', () => {
  assert.deepEqual(readVideoFlags('bad input'), DEFAULT_VIDEO_FLAGS);
  const flags = readVideoFlags('{"versions":true,"pages":true,"musicCheck":"on","unrecognized":true}');
  assert.deepEqual(flags, { ...DEFAULT_VIDEO_FLAGS, versions: true, pages: true });
  assert.equal(readVideoFlags(null).versions, false);
});
