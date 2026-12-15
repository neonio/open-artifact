import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeNature, springFollow } from '../src/runtime/fx/nature.ts';
import type { NatureTools } from '../src/runtime/fx/nature.ts';
import { hash, noise } from '../src/runtime/fx/numbers.ts';

const tools: NatureTools = { hash, noise, canvas: () => null };
const frame = { W: 1920, H: 1080 };
const near = (a: number, b: number, within = 1e-9): void => assert.ok(Math.abs(a - b) <= within, `${a} is not ${b}`);

test('a spring at rest follows a force from 0, and with no spring it is the force', () => {
  near(springFollow([1, 2, 3], [1, -2, 1], 0, 0, 0), 0);
  near(springFollow([2], [1], 0.5, 0, 0), Math.exp(-1));
  near(springFollow([1, 2, 3], [1, -2, 1], 0, 5, 0.2), 0);
  // A step that dies slowly: a light spring overshoots it.
  const peak = Math.max(...Array.from({ length: 200 }, (_, i) => springFollow([0.01], [1], i / 50, 10, 0.1)));
  assert.ok(peak > 1.5, `peak ${peak}`);
});

test('every answer follows from its arguments alone', () => {
  const a = makeNature(frame, { wind: 1, gusts: [3] }, tools);
  const b = makeNature(frame, { wind: 1, gusts: [3] }, tools);
  for (const t of [0, 1.3, 3, 7.7, 40]) {
    assert.equal(a.wind(500, 300, t), b.wind(500, 300, t));
    assert.equal(a.sway(500, 300, t, { n: 2 }), b.sway(500, 300, t, { n: 2 }));
    assert.equal(a.water(900, 700, t), b.water(900, 700, t));
  }
  // Read out of order, the same.
  const late = a.sway(800, 400, 12, { n: 1 });
  a.sway(800, 400, 2, { n: 1 });
  assert.equal(a.sway(800, 400, 12, { n: 1 }), late);
});

test('wind blows the way asked, and a gust asked for peaks mid-frame near its second', () => {
  const right = makeNature(frame, { wind: 1, gusts: [10] }, tools);
  const left = makeNature(frame, { wind: -1, gusts: [10] }, tools);
  assert.ok(right.wind(960, 540, 10) > 0);
  assert.ok(left.wind(960, 540, 10) < 0);
  const samples = Array.from({ length: 81 }, (_, i) => 8 + i * 0.05);
  const strongest = samples.reduce((best, t) => (right.wind(960, 540, t) > right.wind(960, 540, best) ? t : best), samples[0] ?? 8);
  assert.ok(Math.abs(strongest - 10) < 1, `the gust peaks at ${strongest}`);
  assert.ok(right.wind(960, 540, 10) > 2 * right.wind(960, 540, 7));
});

test('a stem swings past and bounces back after a gust, and never leans past the wind', () => {
  const air = makeNature(frame, { wind: 1, gusts: [10] }, tools);
  const lean = Array.from({ length: 160 }, (_, i) => air.sway(960, 700, 8 + i * 0.05, { hz: 1, n: 0 }));
  const most = Math.max(...lean);
  const after = lean.slice(lean.indexOf(most));
  assert.ok(most > 0.3, `leans ${most} in the gust`);
  assert.ok(Math.min(...after) < most - 0.3, 'it comes back');
  assert.ok(lean.every((v) => Math.abs(v) <= 1));
});

test('flutter shivers, and water swells between −1 and 1', () => {
  const air = makeNature(frame, { wind: 1 }, tools);
  const shiver = Array.from({ length: 50 }, (_, i) => air.flutter(500, 400, i * 0.03, 4));
  assert.ok(Math.max(...shiver) > 0 && Math.min(...shiver) < 0);
  for (let t = 0; t < 20; t += 0.7) assert.ok(Math.abs(air.water(600, 800, t)) < 1);
});

test('leaves let go in their box and land between the two grounds', () => {
  const air = makeNature(frame, { wind: 1, gusts: [4] }, tools);
  const seen = new Map<number, number>();
  for (let t = 4; t < 14; t += 0.5)
    for (const leaf of air.leaves(t, [800, 200, 200, 100], [900, 950], { n: 1 })) {
      assert.ok(leaf.show > 0 && leaf.show <= 1);
      assert.ok(leaf.y >= 200 - 1 && leaf.y <= 950 + 1, `y ${leaf.y}`);
      assert.equal(typeof leaf.land, 'number');
      seen.set(leaf.n, leaf.y);
    }
  assert.ok(seen.size > 3, `${seen.size} leaves`);
  assert.deepEqual(air.leaves(5, [800, 1000, 100, 50], 900), [], 'none fall up to the ground');
});

test('a placed fall starts at its first point and lies at its last', () => {
  const air = makeNature(frame, { wind: 1 }, tools);
  const start = air.fall(2, [100, 100, 2], [400, 800, 6]);
  near(start.y, 100, 1);
  const end = air.fall(6, [100, 100, 2], [400, 800, 6]);
  assert.equal(end.x, 400);
  assert.equal(end.y, 800);
  const mid = air.fall(4, [100, 100, 2], [400, 800, 6]);
  assert.ok(mid.y > 100 && mid.y < 800);
});

test('a splash asked at a second makes rings that grow and fade', () => {
  const air = makeNature(frame, { wind: 0.001 }, tools);
  assert.deepEqual(air.rings(1.9, [0, 0, 100, 100], { at: 2 }), []);
  const soon = air.rings(2.2, [0, 0, 100, 100], { at: 2 });
  const later = air.rings(3.5, [0, 0, 100, 100], { at: 2 });
  assert.ok(soon.length >= 1);
  assert.ok((later[0]?.r ?? 0) > (soon[0]?.r ?? 0));
  assert.deepEqual(air.rings(10, [0, 0, 100, 100], { at: 2 }), []);
});

test('bend draws nothing for an empty picture and gives an offset of 0', () => {
  const air = makeNature(frame, { wind: 1 }, tools);
  const context = { getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }), canvas: { width: 1920 } } as unknown as CanvasRenderingContext2D;
  const offset = air.bend(context, { width: 0, height: 0 }, 0, 0, 100, 100, 1);
  assert.equal(offset(50, 50), 0);
});
