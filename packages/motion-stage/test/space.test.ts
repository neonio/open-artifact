import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cells } from '../src/runtime/look/canvas-sample.ts';
import { SpaceScan, cutText, figuresIn, readSeconds, spaceStep, wordsIn, type SpaceFrame, type SpaceLine } from '../src/runtime/look/space.ts';

const frame = (over: Partial<SpaceFrame> = {}): SpaceFrame => ({
  cols: 16,
  rows: 9,
  empty: 0.1,
  main: 0.5,
  lines: [],
  hurt: [],
  screens: [],
  texts: [],
  shows: Array.from({ length: 144 }, (_, i) => 'c' + i),
  fx: false,
  joining: '',
  ...over,
});
const line = (text: string, over: Partial<SpaceLine> = {}): SpaceLine => ({
  key: 1,
  text,
  whole: true,
  join: false,
  carry: false,
  lift: false,
  label: false,
  w: 0.4,
  h: 0.08,
  y: 0.2,
  under: null,
  ...over,
});

/** Feeds `frames(t)` from 0 to `length`, then says what the scan has; unless `still`, a corner of each frame moves. */
function scan(length: number, frames: (t: number) => SpaceFrame, beat: number | null = null, still = false): string[] {
  const s = new SpaceScan(length, beat);
  const out: string[] = [];
  for (let i = 0; i * s.step <= length - 0.02; i++) {
    const t = i * s.step;
    const f = frames(t);
    if (!still) f.shows = f.shows.map((c, k) => (k < 4 ? c + ':' + i : c));
    s.read(t, 'one', f);
    out.push(...s.say([], [], t));
  }
  s.finish();
  out.push(...s.say([], [], length));
  return out;
}

test('words, reading time and cut text', () => {
  assert.equal(wordsIn('Sales this week'), 3);
  assert.equal(wordsIn('a'), 0);
  assert.equal(wordsIn('今天的销售'), 3);
  assert.equal(readSeconds('one'), 1.5);
  assert.equal(readSeconds('one two three four five six'), 2.8);
  assert.equal(cutText('abcdef', 4), 'abc…');
  assert.equal(cutText('abc', 4), 'abc');
  assert.equal(spaceStep(10), 0.2);
  assert.ok(Math.abs(spaceStep(30) - 0.3) < 1e-9);
  assert.equal(spaceStep(40), 0.4);
});

test('figures: money, rounded, ranges, dates and words with numbers', () => {
  assert.deepEqual(
    figuresIn('$12k a month').map((f) => [f.as, f.v, f.rough]),
    [['$12k', 12000, true]],
  );
  assert.equal(figuresIn('10-20 shops').length, 1);
  assert.equal(figuresIn('mp3 files').length, 0);
  const [year] = figuresIn('since 2019');
  assert.ok(year?.date && year.when);
  assert.ok(figuresIn('Mar 3')[0]?.date);
  assert.ok(figuresIn('at 9:30')[0]?.when);
});

test('a frame mostly empty for more than a second is said once, with its share', () => {
  const said = scan(10, (t) => frame({ empty: t >= 1 && t < 3 ? 0.8 : 0.1 }));
  assert.deepEqual(said, ['empty space from 1.00 s, scene one: about 80% of the frame holds nothing for 2.0 s.']);
});

test('a small main thing on an empty frame is said as empty space alone', () => {
  const said = scan(8, (t) => frame(t >= 1 && t < 3 ? { empty: 0.8, main: 0.05 } : {}));
  assert.equal(said.length, 1);
  assert.match(said[0] ?? '', /^empty space from /);
});

test('the end card has room for its logo: no empty space there', () => {
  assert.deepEqual(scan(6, (t) => frame({ empty: t >= 2 ? 0.9 : 0.1, main: t >= 2 ? 0.2 : 0.5 })), []);
});

test('a still stretch longer than a bar', () => {
  const still = frame({ lines: [line('Hold')] });
  const said = scan(10, (t) => (t < 4 ? still : frame({ lines: [line('Hold')], shows: still.shows.map((c, i) => c + (i < 20 ? Math.round(t * 5) : '')) })), 0.5, true);
  assert.deepEqual(said, ['nothing moves from 0.00 s, scene one: nothing arrives, turns or changes place for 3.8 s, more than a bar.']);
});

test('a fixed canvas can contain an animation, but plain fills and held frames stay still', () => {
  const pixels = new Uint8ClampedArray(10 * 5 * 4);
  const compare = () => cells(pixels, 2, 1);
  assert.deepEqual(compare(), ['', '']);
  pixels.fill(255);
  assert.deepEqual(compare(), ['', '']);
  pixels[0] = 0;
  const left = compare();
  assert.ok(left[0]);
  assert.equal(left[1], '');
  assert.deepEqual(compare(), left);
  pixels[0] = 255;
  pixels[20] = 0;
  assert.deepEqual(compare(), ['', left[0]]);
});

test('a screen cut by the frame names its edges', () => {
  const said = scan(8, (t) => frame(t < 2 ? { screens: [{ name: 'their screen', cut: ['right', 'bottom'], boxed: false, off: 0.4, cells: 0.2, tall: 0.9 }] } : {}));
  assert.deepEqual(said, ["screen cut off from 0.00 s, scene one: their screen is cut by the frame's right and bottom edges (up to 40% of it out of view) for 2.0 s."]);
});

test('words over a picture, said once per line', () => {
  const over = (t: number): SpaceFrame => frame({ lines: [line('Pay now', { under: t < 1 || (t >= 3 && t < 4) ? { share: 0.5, what: 'a photo' } : null })] });
  assert.deepEqual(scan(8, over), ['words over content from 0.00 s, scene one: "Pay now" lies on a photo for 1.0 s.']);
});

test('more of a kind than it says one by one go in one line at the end', () => {
  const said = scan(16, (t) => frame(t % 3 < 1.55 ? { empty: 0.8 } : {}));
  assert.deepEqual(said, [
    'empty space from 0.00 s, scene one: about 80% of the frame holds nothing for 1.6 s.',
    'empty space from 3.00 s, scene one: about 80% of the frame holds nothing for 1.6 s.',
    'empty space from 6.00 s (one), 9.00 s (one) too.',
  ]);
});

test('chapters with no join, and a join that cuts a line short', () => {
  const s = new SpaceScan(10, null);
  for (let t = 0; t < 1.05; t += 0.2) s.read(t, 'a', frame({ lines: [line('One two three four five six')] }));
  s.read(1.2, 'a', frame({ joining: 'out' }));
  const said = s.say(
    [
      [2, 'b'],
      [5, 'c'],
    ],
    [2],
    1.2,
  );
  assert.deepEqual(said, [
    'kit.motifs.join: the join at 1.20 s, scene a, starts when "One two three four five six" has been shown 1.2 s of the 2.8 s it needs.',
    'kit.motifs.join: chapter c comes in with no join.',
  ]);
});

test('the film as a whole: too many lines and figures', () => {
  const texts = ['$12', '$4', '$3'];
  const said = scan(10, (t) => {
    const i = Math.min(4, Math.floor(t / 1.5));
    const shown = 'Line number ' + ['one', 'two', 'three', 'four', 'five'][i] + ' here';
    return frame({ lines: [line(shown)], texts: [{ text: shown, screen: false, label: false, tall: 0.05 }, { text: texts[i % 3] ?? '', screen: false, label: false, tall: 0.05 }] });
  });
  assert.ok(said.includes('too many numbers in the film so far: $12, $4, $3; a reel holds one, two at most, the same wherever it shows.'), said.join('\n'));
  assert.ok(said.some((l) => l.startsWith('too many words in the film')), said.join('\n'));
});
