import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accents, type Cues, type Trigger } from '../src/runtime/moves/cues.ts';
import { camera, E, run, type Frame } from '../src/runtime/moves/rhythm.ts';
import { lines, timeline } from '../src/runtime/moves/sheet.ts';

test('a run accelerates geometrically, never places rapid flashes and is bounded', () => {
  assert.deepEqual(run(1, 4, 2, 0.5), [1, 3, 4, 4.5]);
  assert.deepEqual(run(0, 1), [0]);
  const quick = run(1, 1000, 0.01, 0.03);
  assert.equal(quick.length, 200);
  assert.ok(quick.slice(1).every((v, i) => v - (quick[i] ?? 0) > 0.33333));
  assert.deepEqual(lines(['span', 0]), [['span', 0]]);
  assert.deepEqual(timeline([{ t: 8 }, { t: 1 }]), [{ t: 1 }, { t: 8 }]);
});
test('a cut and a snap can be sampled at either side of a key, in either direction', () => {
  const frames: Frame[] = [
    { t: 0, x: 0, y: 0, z: 1, distance: 0, move: 'cut' },
    { t: 1, x: 20, y: 40, z: 4, distance: 0.1, move: 'snap' },
    { t: 3, x: 40, y: 20, z: 2, distance: 0.1, move: 'cut' },
  ];
  const sample = camera(frames, 1.35);
  assert.equal(camera(frames, 0.5).z, 1);
  assert.equal(camera(frames, 2.99).z, 4);
  assert.equal(camera(frames, 3).z, 2);
  assert.deepEqual(camera(frames, 1.35), sample);
  assert.ok(E.snap(-1e-8) < 0.2 && E.snap(0) > 0.75);
  assert.ok(E.pop(0.25) > 1);
  for (const f of [E.glide, E.slow, E.quick, E.go, E.come]) {
    assert.equal(f(-5), 0);
    assert.equal(f(5), 1);
  }
});
test('sound accents share the picture clock, suppress duplicates and honor muted kinds', () => {
  const info: Cues = {
    duration: 5,
    near: (t) => t >= 1.3 && t <= 3.2,
    sheet: {
      come: ['.row', [1.2, 1.8, 2.2]],
      lift: { el: 'img', as: 'photo', t: 2 },
      become: { from: 'a', to: 'b', t: 2.05 },
      fly: { el: 'a', t: 3, to: 'b' },
    },
    shots: [],
    keys: [[1.5, 1.8, 2]],
    clicks: [
      { t: 1.8, click: true },
      { t: 5, click: 0 },
      { t: 1, click: 0.2 },
    ],
    exit: 'light',
  };
  const notes: Parameters<Trigger>[] = [];
  const play: Trigger = (...args) => notes.push(args);
  accents(info, play, (t) => 10 + t, { notes: [50, 55], level: 0.5, kinds: { key: null, click: 'bell' } });
  assert.deepEqual(
    notes.map((n) => n[5]),
    ['bell', 'puff', 'ping', 'ping'],
  );
  assert.equal(notes[0]?.[1], 11.94);
  assert.equal(notes[0]?.[4], 0.15);
  assert.deepEqual(
    notes.slice(2).map((n) => n[3]),
    [55, 50],
  );
  notes.length = 0;
  accents(info, play, (t) => t, { all: true });
  assert.deepEqual(
    notes.map((n) => n[5]),
    ['click', 'click', 'puff', 'thump', 'ping', 'ping', 'ping', 'typing', 'typing', 'whoosh'],
  );
});
