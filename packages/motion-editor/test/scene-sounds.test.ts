import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sceneSounds, type HeardScore } from '../src/reading/scene-sounds.ts';
import { effectName, musicLine } from '../src/reading/words.ts';

const note = (t: number, dur: number): HeardScore['events'][number] => ({ t, dur, kind: 'note', patch: 'piano', midi: 60, vel: 90 });
const fx = (t: number, patch: string): HeardScore['events'][number] => ({ t, dur: 0.2, kind: 'fx', patch, midi: 60, vel: 90 });

const scenes = [
  { from: 0, to: 4 },
  { from: 4, to: 8 },
  { from: 8, to: 12 },
];

test('music that starts in the second scene and plays to the end begins there and plays on', () => {
  const score: HeardScore = { events: [note(4.5, 1), note(6, 1), note(9, 2.9)] };
  assert.deepEqual(
    sceneSounds(score, scenes, 12).map((scene) => scene.music),
    [null, 'begins', 'plays'],
  );
});

test('music that stops in a scene ends there, and a short stretch begins and ends in one scene', () => {
  assert.deepEqual(
    sceneSounds({ events: [note(0, 2), note(3, 2), note(5, 1)] }, scenes, 12).map((scene) => scene.music),
    ['plays', 'ends', null],
  );
  assert.deepEqual(
    sceneSounds({ events: [note(5, 1)] }, scenes, 12).map((scene) => scene.music),
    [null, 'begins-ends', null],
  );
});

test('effects are named once in the scene they are heard in, and muted ones are left out', () => {
  const score: HeardScore = { events: [fx(1, 'pop'), fx(1.5, 'pop'), fx(9, 'whoosh')] };
  assert.deepEqual(
    sceneSounds(score, scenes, 12).map((scene) => scene.effects),
    [['pop'], [], ['whoosh']],
  );
  assert.deepEqual(
    sceneSounds({ ...score, mix: { music: 1, effects: 0 } }, scenes, 12).map((scene) => scene.effects),
    [[], [], []],
  );
});

test('sound lines are said in words', () => {
  assert.equal(musicLine('begins-ends'), 'Music begins and ends');
  assert.equal(effectName('revswell'), 'Rising swell');
  assert.equal(effectName('bedrain'), 'Rain');
  assert.equal(effectName('made-up'), 'Sound effect');
});
