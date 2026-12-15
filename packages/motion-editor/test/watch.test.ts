import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FILM_PLACE_FRAGMENT, MOMENT_FRAGMENT } from '@openartifactsai/protocol';
import { readWatchPlace, rememberWatchPlace } from '../src/review/watch-place.ts';
import { editingShown } from '../src/stores/working.ts';

function memoryStore(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, value),
  };
}

test('the tab remembers Watch or Edit, and opens in Edit when it kept nothing', () => {
  const store = memoryStore();
  assert.equal(readWatchPlace(store), false);
  rememberWatchPlace(true, store);
  assert.equal(readWatchPlace(store), true);
  rememberWatchPlace(false, store);
  assert.equal(readWatchPlace(store), false);
  assert.equal(readWatchPlace(null), false);
});

test('the editing tools hide while watching or when the page cannot write', () => {
  assert.equal(editingShown({ readOnlyReason: null, watching: false }), true);
  assert.equal(editingShown({ readOnlyReason: null, watching: true }), false);
  assert.equal(editingShown({ readOnlyReason: 'viewer', watching: false }), false);
});

test('a film opens at #watch, or at a moment to edit or to watch from', () => {
  for (const hash of ['#watch', '#t3.5', '#watch-t12']) assert.ok(FILM_PLACE_FRAGMENT.test(hash), hash);
  for (const hash of ['#watching', '#watch-', '#t', '#edit']) assert.equal(FILM_PLACE_FRAGMENT.test(hash), false, hash);
  assert.equal(MOMENT_FRAGMENT.test('#watch'), false);
});
