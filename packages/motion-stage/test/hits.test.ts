import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FilmSeconds, ScoreData, ScoreEvent } from '@openartifactsai/motion-core';
import { bounceAt, drumHits, hitName, hitsInStretch, landingAt, makeHitReader, stretchOf } from '../src/runtime/kit/hits.ts';

const near = (a: number, b: number, within = 1e-9): void => assert.ok(Math.abs(a - b) <= within, `${a} is not ${b}`);

const hit = (t: number, kind: ScoreEvent['kind'], patch: string, vel = 1, more: Partial<ScoreEvent> = {}): ScoreEvent => ({
  t: t as FilmSeconds,
  dur: 0.1,
  kind,
  patch,
  midi: 36,
  vel,
  ...more,
});

const scoreOf = (events: ScoreEvent[]): ScoreData => ({ events, master: { gain: -6, fadeOut: 1 }, tempo: [] }) as unknown as ScoreData;

test('drum names, older ones included, count as their kind; impact and boom are crashes', () => {
  assert.equal(hitName('BD'), 'kick');
  assert.equal(hitName('stick'), 'rim');
  const events = [
    hit(0, 'drum', 'kick'),
    hit(0.5, 'drum', 'bd'),
    hit(1, 'drum', 'clap'),
    hit(1.5, 'fx', 'impact'),
    hit(2, 'fx', 'snare'),
    hit(2.5, 'drum', 'hat'),
    hit(3, 'drum', 'cymbal'),
  ];
  assert.deepEqual(drumHits(events, 'kick').map((h) => h.t), [0, 0.5]);
  assert.deepEqual(drumHits(events, 'snare').map((h) => h.t), [1, 2]);
  assert.deepEqual(drumHits(events, 'crash').map((h) => h.t), [1.5, 3]);
  // all: every drum, an effect's impact not among them.
  assert.deepEqual(drumHits(events, 'all').map((h) => h.t), [0, 0.5, 1, 2, 2.5, 3]);
});

test('hits within 30 ms are one, and a tape stop mutes its own track', () => {
  const events = [
    hit(1, 'drum', 'kick', 0.5),
    hit(1.02, 'drum', 'kick', 0.9),
    hit(2, 'drum', 'kick', 1, { track: 'drums' }),
    hit(1.9, 'drum', 'stop', 1, { track: 'drums', dur: 0.5 }),
    hit(2.1, 'drum', 'kick', 1, { track: 'keys' }),
  ];
  assert.deepEqual(drumHits(events, 'kick').map((h) => h.t), [1, 2.1]);
});

test('a stretch reads its own seconds, leaves out ghosts and keeps 3 ms of leeway at from and to', () => {
  const all = [
    { t: 9.999, loud: 1 },
    { t: 11, loud: 0.2 },
    { t: 12, loud: 0.8 },
    { t: 13.999, loud: 1 },
  ];
  const stretch = { start: 10, end: 14 };
  assert.deepEqual(
    hitsInStretch(all, stretch, null).map((t) => Math.round(t * 1000) / 1000),
    [-0.001, 2],
  );
  assert.deepEqual(hitsInStretch(all, stretch, { min: 0 }).map((t) => Math.round(t * 1000)), [-1, 1000, 2000]);
  assert.deepEqual(hitsInStretch(all, stretch, { min: 0, from: 1.002, to: 1.998 }).map((t) => Math.round(t * 1000)), [1000, 2000]);
  assert.deepEqual(hitsInStretch(all, { start: 0, end: Infinity }, null), [9.999, 12, 13.999]);
});

test('a bounce is 1 on a hit and falls to 0 over its decay, at most about three a second', () => {
  near(bounceAt(1, [1], 0.2, 0.34), 1);
  near(bounceAt(1.1, [1], 0.2, 0.34), 0.125);
  assert.equal(bounceAt(1.2, [1], 0.2, 0.34), 0);
  assert.equal(bounceAt(0.9, [1], 0.2, 0.34), 0);
  // 1.2 is passed over: it comes 0.2 s after the hit kept.
  near(bounceAt(1.25, [1, 1.2], 0.5, 0.34), Math.pow(0.5, 3));
});

test('a slam lands on its hit and settles; a time past the scene is no landing', () => {
  assert.deepEqual(landingAt(0.5, 1, 4, 1.3, 0.28), { s: 1.3, o: 0 });
  assert.deepEqual(landingAt(1 - 0.003, 1, 4, 1.3, 0.28), { s: 1.3, o: 1 });
  near(landingAt(1 + 0.28 * 0.4, 1, 4, 1.3, 0.28)?.s ?? 0, 0.92);
  near(landingAt(2, 1, 4, 1.3, 0.28)?.s ?? 0, 1);
  assert.equal(landingAt(1, 4, 4, 1.3, 0.28), null);
  assert.equal(landingAt(1, undefined, 4, 1.3, 0.28), null);
});

test('a scene kit reads its own stretch; the film kit reads the whole film', () => {
  assert.deepEqual(stretchOf({ start: 4, dur: 3 }), { start: 4, end: 7 });
  assert.deepEqual(stretchOf({}), { start: 0, end: Infinity });
});

test('the reader gives hits 3 ms late, says an unknown kind once, and says a missing landing once the score is known', (t) => {
  const errors: string[] = [];
  t.mock.method(console, 'error', (message: string) => errors.push(message));
  let scored = false;
  const reader = makeHitReader({ score: () => scoreOf([hit(1, 'drum', 'kick'), hit(5, 'drum', 'kick')]), scored: () => scored, rate: () => 1 });
  const scene = { start: 4, dur: 4 };
  assert.deepEqual(reader.hits(scene, 'kick').map((x) => Math.round(x * 1000)), [1003]);
  assert.deepEqual(reader.hits({}, { on: 'kick' }).map((x) => Math.round(x * 1000)), [1003, 5003]);
  assert.deepEqual(reader.hits(scene, 'cowbell'), []);
  assert.deepEqual(reader.hits(scene, 'cowbell'), []);
  near(reader.bounce(scene, 1, 'kick'), 1);
  assert.deepEqual(reader.slam(scene, 1, undefined, null), { s: 1, o: 1 });
  scored = true;
  assert.deepEqual(reader.slam(scene, 1, 9, null), { s: 1, o: 1 });
  reader.slam(scene, 1, 9, null);
  assert.deepEqual(errors, [
    'kit.hits: "cowbell" is not kick, snare, crash or all',
    'kit.slam: a landing at 9.00 s, at or past the end of its scene (4.00 s), has no hit to land on, so its words show without a landing',
  ]);
});
