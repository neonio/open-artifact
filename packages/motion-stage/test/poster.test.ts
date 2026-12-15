import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contrast, dotRadius, hueOf, redAlone, wobble } from '../src/runtime/fx/poster/inks.ts';
import { along, beatCount, keyed, overshoot, popAt, quartInOut, quartOut } from '../src/runtime/fx/poster/timing.ts';
import { lineSpan } from '../src/runtime/fx/poster/words.ts';

const near = (a: number, b: number, d = 1e-9): void => assert.ok(Math.abs(a - b) <= d, `${a} is not ${b}`);

test('eases start at 0, end at 1, and the landing overshoots', () => {
  for (const ease of [quartOut, quartInOut, overshoot]) {
    near(ease(0), 0);
    near(ease(1), 1);
  }
  near(quartInOut(0.5), 0.5);
  assert.ok(Math.max(...Array.from({ length: 50 }, (_, i) => overshoot(i / 49))) > 1);
  near(along(5, 0, 10), 0.5);
  assert.equal(along(-1, 0, 10), 0);
  assert.equal(along(20, 0, 10), 1);
});

test('keys hold before the first and after the last, a plain value is itself', () => {
  const keys = [
    [0, 10],
    [1, 20],
  ];
  assert.equal(keyed(-1, keys), 10);
  assert.equal(keyed(2, keys), 20);
  near(Number(keyed(0.5, keys)), 15);
  assert.equal(keyed(0.5, 7), 7);
  near(Number(keyed(0.5, keys, (x) => x)), 15);
});

test('a pop is nothing before its time and lands on 1', () => {
  assert.equal(popAt(0.9, 1), 0);
  near(popAt(1.3, 1), 1);
});

test('a count steps up on the beat', () => {
  near(beatCount(0, 0.5), 0);
  near(beatCount(0.5, 0.5), 1);
  near(beatCount(1, 0.5), 2);
  near(beatCount(1, 0.5, 2), 1);
  assert.ok(beatCount(0.4, 0.5) > 0 && beatCount(0.4, 0.5) < 1);
});

test('inks: contrast, hues and red alone', () => {
  near(contrast('#000000', '#ffffff'), 21, 1e-6);
  near(contrast('#777777', '#777777'), 1);
  assert.equal(hueOf('#E0201C'), 'red');
  assert.equal(hueOf('#808080'), 'plain');
  assert.equal(hueOf('#12B5A6'), 'other');
  assert.ok(redAlone(['#E0201C', '#111111', '#F5F5F5', '#999999']));
  assert.ok(!redAlone(['#E0201C', '#12B5A6', '#F5F5F5', '#999999']));
  assert.ok(!redAlone(['#FF3D7F', '#12B5A6', '#FFD21F', '#FF6A1F']));
});

test('dots grow with the tint, and a wobble is seeded', () => {
  assert.equal(dotRadius(0), 0);
  assert.ok(dotRadius(12) > dotRadius(6));
  let n = 0;
  const steady = () => (n++ % 2 ? 0.25 : 0.75);
  assert.equal(wobble(steady, 4, 10).length, 5);
});

test('a line shows from its in, or a beat, until its out or a dive', () => {
  assert.deepEqual(lineSpan({ at: 1, out: null, world: false }, 0.5, 4, false, false), [0.5, Infinity]);
  assert.deepEqual(lineSpan({ at: 0, out: 6, world: false }, 0.5, 4, false, false), [0, 3]);
  assert.deepEqual(lineSpan({ at: 0, out: null, world: false }, 0.5, 4, true, true), [0.5, 3.25]);
  assert.deepEqual(lineSpan({ at: 0, out: null, world: true }, 0.5, 4, true, true), [0, Infinity]);
});
