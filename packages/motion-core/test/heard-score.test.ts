import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filmSeconds, heardScore, type ScoreData, type ScoreEvent } from '../src/index.ts';

const event = (kind: ScoreEvent['kind'], t: number): ScoreEvent => ({ t: filmSeconds(t), dur: 0.2, kind, patch: kind === 'fx' ? 'pop' : 'keys', midi: 60, vel: 0.8 });

test('events the mix silences are left out of the heard score', () => {
  const note = event('note', 0);
  const hit = event('fx', 1);
  const score: ScoreData = { events: [note, hit], master: { gain: 1, fadeOut: 0 } };
  assert.equal(heardScore(score), score);
  assert.deepEqual(heardScore({ ...score, mix: { music: 0, effects: 0.5 } }).events, [hit]);
  assert.deepEqual(heardScore({ ...score, mix: { music: 1, effects: 0 } }).events, [note]);
});
