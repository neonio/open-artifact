import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { filmSeconds, parseHandTitles, playSeconds, titlesAfterFold, type RecutRecord } from '../src/index.ts';

const titles = JSON.stringify({
  v: 1,
  titles: [
    { id: 'a', scene: 'intro', text: 'Kept', x: 0.5, y: 0.5, size: 0.08, ink: 'main', from: 3, to: 5 },
    { id: 'b', scene: 'intro', text: 'Cut away', x: 0.5, y: 0.5, size: 0.08, ink: 'main', from: 0, to: 1 },
    { id: 'c', scene: 'other', text: 'Other', x: 0.5, y: 0.5, size: 0.08, ink: 'main', from: 1, to: 2 },
  ],
});
const trimmed: RecutRecord = { scenes: [{ target: { by: 'id', id: 'intro' }, trim: { was: filmSeconds(8), from: filmSeconds(2), to: filmSeconds(6) } }] };
const none: RecutRecord = { scenes: [] };

describe('titles when a page trim or length becomes the scene’s own', () => {
  test('moves the titles of a folded trim into the scene’s new seconds', () => {
    const next = titlesAfterFold(titles, trimmed, none, new Map([['intro', 4], ['other', 3]]));
    const byId = new Map(parseHandTitles(next).map((title) => [title.id, title]));
    assert.deepEqual([byId.get('a')?.from, byId.get('a')?.to], [1, 3]);
    assert.deepEqual([byId.get('b')?.from, byId.get('b')?.to], [0, 1], 'wholly cut away: left as it was');
    assert.deepEqual([byId.get('c')?.from, byId.get('c')?.to], [1, 2]);
  });

  test('leaves the titles alone while the scene still lasts its whole length', () => {
    assert.equal(titlesAfterFold(titles, trimmed, none, new Map([['intro', 8]])), titles);
  });

  test('scales them with a folded length', () => {
    const longer: RecutRecord = { scenes: [{ target: { by: 'id', id: 'intro' }, dur: { was: filmSeconds(8), v: playSeconds(16) } }] };
    const next = titlesAfterFold(titles, longer, none, new Map([['intro', 16]]));
    const a = parseHandTitles(next).find((title) => title.id === 'a');
    assert.deepEqual([a?.from, a?.to], [6, 10]);
  });
});
