import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  alignSceneOrder,
  buildClock,
  filmSeconds,
  goneScenes,
  parseRecutRecord,
  placeScene,
  placedSceneIds,
  playSeconds,
  serializeRecutRecord,
  setRecutScene,
  setSceneGone,
  setSceneOrder,
  splitScenes,
  splitRecutPart,
  type RecutRecord,
} from '../src/index.ts';

const ids = ['a', 'b', 'c'];
const scene = (id: string) => ({ id, dur: 4, name: id.toUpperCase() });
const base = ids.map(scene);
const order = (record: RecutRecord, keys = ids) => splitScenes(keys.map(scene), record).map((s) => s.id);
test('a drag stores playback positions without changing source order, and puts new scenes next to their source neighbor', () => {
  const moved = placeScene({ scenes: [] }, ids, 'b', 'a');
  const back = parseRecutRecord(serializeRecutRecord(moved));
  assert.deepEqual(order(back), ['b', 'a', 'c']);
  assert.deepEqual(order(back, ['head', 'a', 'm', 'b', 'n', 'c', 'tail']), ['head', 'b', 'n', 'a', 'm', 'c', 'tail']);
  assert.deepEqual(order(back, ['b', 'c', 'a']), ['b', 'c', 'a']);
  assert.equal(serializeRecutRecord(alignSceneOrder(back, ['b', 'c', 'a'])), null);
  assert.equal(serializeRecutRecord(placeScene(back, ids, 'a', 'b')), null);
  for (const bad of [
    { was: 102, v: 0 },
    { was: '1', v: 1 },
    { was: 0, v: 2.5 },
    { was: 1, v: -2 },
  ]) {
    const read = parseRecutRecord({ v: 1, scenes: [{ id: 'b', place: bad }] });
    assert.equal(read.scenes[0]?.place, undefined);
  }
});
test('a rename, hide, restore and split keep their place, including a scene moved from the end', () => {
  let r = placeScene({ scenes: [] }, ids, 'c', 'a');
  const list = splitScenes(base, r);
  const parts = list.map((s) => ({ key: s.id, own: s.name ?? '', filmDur: filmSeconds(4) }));
  r = setRecutScene(r, parts, 0, { kind: 'name', name: 'Third' });
  r = setSceneGone(r, list, 'c', true);
  assert.deepEqual(goneScenes(r, list), [{ id: 'c', name: 'Third', before: 'a', n: 1 }]);
  r = setSceneGone(r, list, 'c', false);
  const cut = splitRecutPart(r, parts, 0, 2, 'bside', list);
  if ('why' in cut) assert.fail(cut.why);
  assert.deepEqual(order(cut.record), ['c', 'bside', 'a', 'b']);
  const reorder = placeScene(cut.record, ['a', 'b', 'c', 'bside'], 'bside', 'b');
  assert.deepEqual(order(reorder), ['c', 'a', 'bside', 'b']);
});
test('the two clocks stay inverse through every permutation, with the playhead on the correct side of a cut', () => {
  for (const a of ids)
    for (const b of ids.filter((k) => k !== a)) {
      const play = [a, b, ...ids.filter((k) => k !== a && k !== b)];
      const r = setSceneOrder({ scenes: [] }, ids, play);
      assert.deepEqual(placedSceneIds(ids, r), play);
      const clock = buildClock(
        play.map((key) => ({ key, name: key, start: filmSeconds(ids.indexOf(key) * 4), dur: filmSeconds(4) })),
        r,
      );
      assert.equal(clock.filmTotal, 12);
      assert.equal(clock.playTotal, 12);
      for (let tick = 0; tick < 12 * 24; tick++) {
        const t = playSeconds(tick / 24),
          source = clock.toFilm(t);
        assert.ok(Math.abs(clock.toPlay(source) - t) < 1e-5);
        assert.equal(clock.partAtFilm(source), clock.partAtPlay(t));
        assert.equal(Math.floor(source / 4), ids.indexOf(play[Math.floor(t / 4)]!));
      }
    }
});
