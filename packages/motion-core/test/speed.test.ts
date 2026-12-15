import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keptSpeed, PLAYBACK_SPEEDS, readFilmSpeed, speedChoices, speedKey, speedLabel, speedText } from '../src/index.ts';

test('a film plays at its speed from 0.5 to 2, and at 1 for anything else', () => {
  assert.equal(readFilmSpeed(1.5, 60), 1.5);
  assert.equal(readFilmSpeed(0.5, 60), 0.5);
  assert.equal(readFilmSpeed(2, 60), 2);
  for (const odd of [0.4, 2.5, '1.5', null, undefined, Number.NaN]) assert.equal(readFilmSpeed(odd, 60), 1, String(odd));
});

test('a slow speed is raised so the film, played at it, stays within the longest a film may be', () => {
  assert.equal(readFilmSpeed(0.5, 36_000), 1);
  assert.equal(readFilmSpeed(0.5, 27_000), 0.75);
  assert.equal(readFilmSpeed(1.25, 36_000), 1.25);
});

test('speeds are named as the menu and the play bar show them', () => {
  assert.equal(speedText(1.5), '1.5×');
  assert.equal(speedText(2), '2×');
  assert.equal(speedLabel(1), 'Normal');
  assert.equal(speedLabel(0.75), '0.75×');
  assert.deepEqual(speedChoices(1), [...PLAYBACK_SPEEDS]);
  assert.deepEqual(speedChoices(1.1), [0.5, 0.75, 1, 1.1, 1.25, 1.5, 1.75, 2]);
});

test("a viewer's pick holds only while the film keeps the speed of its own it was made under", () => {
  assert.equal(speedKey(1.5, 1), '1.5');
  assert.equal(speedKey(1, 1.25), '1/1.25');
  assert.equal(keptSpeed(null, 1.25), 1.25);
  assert.equal(keptSpeed('1.5', 1), 1.5);
  assert.equal(keptSpeed('1/1.25', 1.25), 1);
  assert.equal(keptSpeed('1/1.25', 1.5), 1.5);
  assert.equal(keptSpeed('3', 1), 1);
});
