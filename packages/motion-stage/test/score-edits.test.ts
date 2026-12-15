import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filmSeconds, playSeconds, type ScoreData, type LaidRecord } from '@openartifactsai/motion-core';
import { filmParts, sceneClock, playedScore } from '../src/runtime/recut.ts';
import { scoreCues, scoreFiles, shapeScore } from '../src/runtime/score-edits.ts';
const parts = filmParts(7, [{ t: filmSeconds(4), label: 'Side B' }], ['side-a', 'side-b']);
const cut: ScoreData = {
  master: { gain: 1, fadeOut: 0.1 },
  events: [
    { t: filmSeconds(0.7), dur: 0.25, kind: 'fx', patch: 'Pop', midi: 64, vel: 80 },
    { t: filmSeconds(3.88), dur: 1, kind: 'fx', patch: 'ding', midi: 0, vel: 72, sceneAt: 4 },
    { t: filmSeconds(4.4), dur: 0.2, kind: 'fx', patch: 'tick', midi: 0, vel: 40 },
    { t: filmSeconds(1), dur: 2, kind: 'note', patch: 'piano', midi: 67, vel: 80 },
  ],
};
const tagged = scoreCues(cut, parts);
const plain = playedScore(tagged, sceneClock(parts, null));
const blank: LaidRecord = { items: [], mutes: [] };
test('pre-beat effects use the intended scene and carry their original pitch and time after a cut', () => {
  const cues = tagged.events.map((e) => e.cue);
  assert.deepEqual(cues, [
    { scene: 'side-a', sound: 'pop', note: 64, t: 0.7 },
    { scene: 'side-b', sound: 'ding', t: -0.12 },
    { scene: 'side-b', sound: 'tick', t: 0.4 },
    undefined,
  ]);
  const clock = sceneClock(parts, JSON.stringify({ v: 1, scenes: [{ id: 'side-a', dur: { was: 4, v: 6 } }] }));
  const recut = playedScore(tagged, clock);
  assert.equal(recut.events.at(-1)?.t, 6.4);
  const changed = shapeScore(
    recut,
    {
      ...blank,
      fx: [
        { ...cues[2]!, by: 0.25, as: '@bells', pitch: 12, level: 0.4 },
        { ...cues[0]!, off: true },
      ],
    },
    9,
  );
  assert.equal(changed.events[0]?.off, true);
  const last = changed.events.at(-1)!;
  assert.equal(last.patch, '@bells');
  assert.equal(last.t, 6.65);
  assert.equal(last.shift, 12);
  assert.equal(last.level, 0.4);
  assert.deepEqual(scoreFiles(changed, new Set(), 9), []);
  const replacement = scoreFiles(changed, new Set(['bells.sound.mp4']), 9);
  assert.equal(replacement[0]?.name, 'bells.sound.mp4');
  assert.equal(replacement[0]?.rate, 2);
});
test('whole track trims shorten sustained notes, discard short impacts and move events only in the chosen band', () => {
  const edited = shapeScore(plain, { ...blank, music: { at: 0.4, from: 1.25, to: 2.25 }, effects: { from: 0.8, at: -1, to: 4 } }, 7);
  assert.equal(edited.events.length, 2);
  const [note, fx] = edited.events;
  assert.equal(note?.t, 1.65);
  assert.equal(note?.dur, 1);
  assert.equal(fx?.patch, 'ding');
  assert.equal(fx?.t, 2.88);
  assert.equal(fx?.whole, 1);
  assert.ok(Math.abs(fx!.dur - 0.12) < 1e-6);
});
test('trimming a filter ramp carries its interpolated value to the new boundary', () => {
  const score = {
    ...plain,
    events: [{ ...plain.events[0]!, t: playSeconds(0), patch: 'filter', kind: 'note' as const, track: 'keys' as const, dur: 4, vel: 27 }],
  };
  const made = shapeScore(score, { ...blank, music: { from: 2, to: 3, at: -1 } }, 7);
  assert.deepEqual(
    made.events.map((e) => [e.t, e.vel]),
    [
      [1, 77],
      [1, 52],
    ],
  );
});
test('a sound replacing a short effect plays to its own end, within the effects trim', () => {
  const cue = tagged.events[0]!.cue!;
  const changed = { ...blank, fx: [{ ...cue, as: '@bells', pitch: 12, level: 0.55 }] };
  const length = new Map([['bells.sound.mp4', 3]]);
  const imported = shapeScore(plain, changed, 7, length);
  assert.equal(scoreFiles(imported, new Set(length.keys()), 7)[0]?.dur, 1.5);
  const trimmed = shapeScore(plain, { ...changed, effects: { to: 1.7 } }, 7, length);
  assert.equal(scoreFiles(trimmed, new Set(length.keys()), 7)[0]?.dur, 1);
});

test('changing a cue to an interface sound selects its band instrument', () => {
  const cue = tagged.events[0]!.cue!;
  const score = shapeScore(plain, { ...blank, fx: [{ ...cue, as: 'notify' }] }, 7);
  assert.equal(score.events.find((e) => e.patch === 'notify')?.track, 'fx');
});
