import assert from 'node:assert/strict';
import test from 'node:test';
import { buildClock, coverAtPlay, coverPlayTime, filmCoverRecord, filmSeconds, readFilmCover, sameCover } from '../src/index.ts';

const scenes = [
  { key: 'open', name: 'Open', dur: filmSeconds(4) },
  { key: 'middle', name: 'Middle', dur: filmSeconds(6) },
];

test('a chosen frame is kept as seconds into its scene, and found again where that scene plays', () => {
  const clock = buildClock(scenes);
  assert.deepEqual(coverAtPlay(clock, 5.5), { scene: 'middle', at: 1.5 });
  assert.equal(coverPlayTime(clock, { scene: 'middle', at: 1.5 }, 30), 5.5);
  // The scenes moved: the same picture is now earlier in the film.
  const moved = buildClock([scenes[1]!, scenes[0]!]);
  assert.equal(coverPlayTime(moved, { scene: 'middle', at: 1.5 }, 30), 1.5);
  // Gone scene: no frame.
  assert.equal(coverPlayTime(buildClock([scenes[0]!]), { scene: 'middle', at: 1.5 }, 30), null);
});

test('a trimmed or split scene keeps the frame on the same picture, one frame inside what is still shown', () => {
  const trimmed = buildClock([scenes[0]!, { key: 'middle', name: 'Middle', dur: filmSeconds(4), whole: filmSeconds(6), trimFrom: filmSeconds(1) }]);
  assert.deepEqual(coverAtPlay(trimmed, 5), { scene: 'middle', at: 2 });
  assert.equal(coverPlayTime(trimmed, { scene: 'middle', at: 2 }, 30), 5);
  // Past what is shown: the last frame of the part.
  assert.equal(coverPlayTime(trimmed, { scene: 'middle', at: 5.9 }, 25), 8 - 1 / 25);
  const split = buildClock([
    scenes[0]!,
    { key: 'middle', name: 'Middle', dur: filmSeconds(2), piece: { of: 'middle', from: filmSeconds(0), was: filmSeconds(6) } },
    { key: 'middle2', name: 'Middle', dur: filmSeconds(4), piece: { of: 'middle', from: filmSeconds(2), was: filmSeconds(6) } },
  ]);
  assert.deepEqual(coverAtPlay(split, 7), { scene: 'middle', at: 3 });
  assert.equal(coverPlayTime(split, { scene: 'middle', at: 3 }, 30), 7);
});

test('the record holds v, the scene when there is one, and the time; anything else is not a cover', () => {
  assert.deepEqual(filmCoverRecord({ scene: 'open', at: 2 }), { v: 1, scene: 'open', at: 2 });
  assert.deepEqual(readFilmCover({ v: 1, at: 3 }), { at: 3 });
  assert.deepEqual(readFilmCover({ v: 1, scene: 'open', at: 0.5 }), { scene: 'open', at: 0.5 });
  assert.equal(readFilmCover({ v: 2, at: 3 }), null);
  assert.equal(readFilmCover({ v: 1, at: -1 }), null);
  assert.equal(readFilmCover({ v: 1, scene: 'Not an id', at: 1 }), null);
  assert.ok(sameCover({ at: 1 }, { at: 1 }));
  assert.ok(!sameCover({ scene: 'open', at: 1 }, { at: 1 }));
  assert.equal(coverPlayTime(buildClock(scenes), { at: 20 }, 30), 10 - 1 / 30);
});
