import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawingSeed, drawingTools } from '../src/runtime/drawings/index.ts';
import { ground, PlacementTrack, standingOn } from '../src/runtime/drawings/floor.ts';
import { Track } from '../src/runtime/drawings/track.ts';
import { observeTime, usesTime } from '../src/runtime/frame-dependency.ts';
import { Pictures } from '../src/runtime/fx/light/buffer.ts';
import { readGrade } from '../src/runtime/fx/grade.ts';

test('a drawing key travels independently of the host stage and definition list', () => {
  const home = drawingTools('scene-drift.js', 680, 420);
  const guest = drawingTools('scene-drift.js', 680, 420);
  const other = drawingTools('scene-shore.js', 1280, 720);
  assert.equal(home.seed, 19915);
  assert.equal(guest.seed, home.seed);
  assert.notEqual(other.seed, guest.seed);
  home.seed = 33;
  home.add('fern', { parts: [] });
  assert.ok(home.kinds().includes('fern'));
  assert.ok(!guest.kinds().includes('fern'));
  assert.equal(guest.seed, drawingSeed('scene-drift.js'));
  assert.deepEqual(guest.frame, { w: 680, h: 420 });
});

test('drawing curves survive repeated points and radii larger than a segment', () => {
  const { round, curve, ellipse } = drawingTools('square', 1, 1);
  assert.equal(curve([]), '');
  assert.equal(
    curve([
      [0, 0],
      [4, 6],
    ]),
    'M0 0L4 6Z',
  );
  assert.equal(
    curve([
      [0, 0],
      [4, 6],
      [8, 2],
    ]),
    'M4 1Q0 0 2 3Q4 6 6 4Q8 2 4 1Z',
  );
  const repeated = round(
    [
      [3, 0],
      [3, 0],
      [3, 3],
      [0, 0],
    ],
    80,
  );
  assert.ok(repeated.startsWith('M1.5 0Q3 0 3 0'));
  assert.doesNotMatch(repeated, /NaN|Infinity/);
  assert.equal(ellipse(2, 3, -4, -5), 'M-2 3A4 5 0 1 0 6 3A4 5 0 1 0 -2 3Z');
});

test('cues entered out of order, even repeatedly, give the same value after a seek', () => {
  const level = new Track(0);
  level.cue({ from: 3, to: 4, value: 0 });
  for (let i = 0; i < 3; i++) level.cue({ from: 1, to: 2, value: 4, spin: true });
  assert.equal(level.at(1.25), 1);
  assert.equal(level.at(3.25), 3.375);
  assert.equal(level.at(5), 0);
  assert.equal(level.at(0), 0);
  assert.equal(level.at(1.25), 1);
});

test('a body can land on a ledge then drop back down, with a stable result on rewind', () => {
  const floor = ground({ y: 300 }).fit(250, 2).fit(80, 1);
  assert.equal(floor.metre, 125);
  const body = { spotAt: () => ({ x: 10, h: 0 }) };
  const place = standingOn(floor, 10, undefined, body);
  assert.ok(place);
  assert.equal(standingOn(body, 10, undefined, body), null);
  const track = new PlacementTrack(place);
  const jump = { from: 1, to: 2, x: 140, spin: 1, onto: floor.ledge(100, 80, 50) };
  assert.ok(track.add('throw', jump));
  assert.equal(track.add('throw', jump), false);
  track.add('fall', { from: 3, bounce: 0 });
  const mid = track.at(1.5, 5);
  assert.equal(mid.rot, 180);
  assert.equal(mid.x, 55);
  assert.ok(mid.height > 50);
  assert.equal(track.at(2.5, 5).height, 50);
  assert.equal(track.at(4, 5).height, 0);
  assert.deepEqual(track.at(1.5, 5), mid);
});

test('a backdrop ignores neutral grades and takes a bounded snapshot of the active values', () => {
  assert.equal(readGrade(null), null);
  assert.equal(readGrade({ warmth: NaN, grain: -3, amount: 9 }), null);
  const input = { exposure: '3', warmth: 2, tint: -2, contrast: -0.7, saturation: -3, fade: 4, grain: 0.1 };
  const sampled = readGrade(input);
  input.warmth = 0;
  assert.deepEqual(sampled, { exposure: 2, warmth: 1, tint: -1, contrast: -0.7, saturation: -1, fade: 1, vignette: 0, grain: 0.1 });
});

test('an animated insert invalidates an outer paint on a cache hit and stops reporting reads after a failed draw', () => {
  let frame = 1;
  const tiles = new Pictures(() => frame);
  const paint = () =>
    tiles.draw('lake', 'water', () => {
      usesTime();
      return { width: 2, height: 1 } as HTMLCanvasElement;
    });
  let calls = 0;
  const outer = () => observeTime(() => calls++, paint);
  const first = outer();
  assert.equal(outer(), first);
  assert.equal(calls, 2);
  frame++;
  assert.notEqual(outer(), first);
  assert.equal(calls, 3);
  assert.throws(
    () =>
      observeTime(
        () => calls++,
        () => {
          throw new Error('failed insert');
        },
      ),
    /failed insert/,
  );
  usesTime();
  assert.equal(calls, 3);
});
