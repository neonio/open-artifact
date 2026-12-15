import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DRAWN_NAMES, TILE_ATTR, THING_ATTR, drawThings } from '../src/motifs/draw/index.ts';
import { MARK_NAMES } from '../src/motifs/draw/marks.ts';
import type { Palette } from '../src/motifs/palette.ts';
import { readingSeconds, wordCount } from '../src/motifs/section/basics.ts';
import { JOIN_NAMES, joinNamed, joinWords, makeJoin } from '../src/motifs/section/joins.ts';
import type { JoinLook } from '../src/motifs/section/joins.ts';
import { grid, splitFrame } from '../src/motifs/section/rects.ts';
import { makeReel, seamKey } from '../src/motifs/section/reel.ts';
import { tidyOptions } from '../src/motifs/section/shell.ts';
import { evenRows, fitSize, rowsOf, rowsRead } from '../src/motifs/section/words.ts';
import { MOTIF_NAMES, namesMotifs } from '../src/runtime/kit/motif-names.ts';
import { parseRgb } from '../src/motifs/tones.ts';

// Every letter half an em wide, a space a quarter: enough to break rows the way a face would.
const ems = (text: string): number => [...text].reduce((n, c) => n + (c === ' ' ? 0.25 : 0.5), 0);

const ROLE: Record<string, string> = { 'var(--ground)': '#FFF7ED', 'var(--main)': '#C8401B', 'var(--second)': '#14213D', 'var(--accent)': '#FFC233' };
const palette: Palette = {
  read: (css) => parseRgb(ROLE[css] ?? css),
  rgb: (css) => parseRgb(ROLE[css] ?? css) ?? [0, 0, 0],
  light: (css) => {
    const [r, g, b] = parseRgb(ROLE[css] ?? css) ?? [0, 0, 0];
    return (r + g + b) / 765;
  },
  readableOn: (_ground, inks) => inks[0] ?? '#000',
};

test('rows read as a line: three at most, one lone word only at an end', () => {
  assert.equal(rowsRead([3]), true);
  assert.equal(rowsRead([2, 2, 1]), true);
  assert.equal(rowsRead([1, 3]), true);
  assert.equal(rowsRead([2, 1, 2]), false);
  assert.equal(rowsRead([1, 2, 1]), false);
  assert.equal(rowsRead([2, 2, 2, 2]), false);
});

test('rows break as evenly as their number allows', () => {
  const words = 'Every order lands in one place today'.split(' ');
  const first = rowsOf(words, ems, 10, 120);
  const even = evenRows(words, ems, 10, 120);
  assert.equal(even.length, first.length);
  const widest = (rows: string[]): number => Math.max(...rows.map((row) => ems(row) * 10));
  assert.ok(widest(even) <= widest(first));
  const widths = even.map((row) => ems(row) * 10);
  assert.ok(Math.max(...widths) - Math.min(...widths) < Math.max(...first.map((row) => ems(row) * 10)) - Math.min(...first.map((row) => ems(row) * 10)) || first.length < 2, widths.join(','));
});

test('a line is set no larger than reads: one word alone in the middle is set smaller', () => {
  const box = { x: 0, y: 0, w: 400, h: 1000 };
  const most = 300;
  const loose = fitSize(['Orders land in one place'], ems, box, most, 1.04);
  const read = fitSize(['Orders land in one place'], ems, box, most, 1.04, 0, 20);
  assert.ok(read < loose, `${read} < ${loose}`);
  const rows = evenRows('Orders land in one place'.split(' '), ems, read, box.w).map((row) => row.split(' ').length);
  assert.equal(rowsRead(rows), true, rows.join(','));
});

test('a grid keeps every cell inside its room, none over another', () => {
  for (const n of [1, 4, 7, 12, 18]) {
    const room = { x: 40, y: 60, w: 1200, h: 500 };
    const cells = grid(room, n, 4 / 3, 0.1);
    assert.equal(cells.length, n);
    for (const c of cells) {
      assert.ok(c.x >= room.x - 0.01 && c.y >= room.y - 0.01 && c.x + c.w <= room.x + room.w + 0.01 && c.y + c.h <= room.y + room.h + 0.01);
      assert.ok(Math.abs(c.w / c.h - 4 / 3) < 1e-6);
    }
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const a = cells[i];
        const b = cells[j];
        if (!a || !b) continue;
        assert.ok(a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01);
      }
  }
});

test('the frame splits into words and pictures on the side asked', () => {
  const left = splitFrame(1920, 1080, 'left', 0.4);
  assert.ok(left.words.x < left.pictures.x);
  assert.equal(left.pictures.w, 1920 * 0.6);
  const top = splitFrame(1920, 1080, 'top', 0.3);
  assert.ok(top.words.y < top.pictures.y);
  const middle = splitFrame(1920, 1080, 'middle', 0.5);
  assert.deepEqual(middle.pictures, { x: 0, y: 0, w: 1920, h: 1080 });
});

test('words are counted for reading, two characters of Chinese or Japanese as one', () => {
  assert.equal(wordCount('Every order, one place'), 4);
  assert.equal(wordCount('每一笔订单'), 3);
  assert.equal(readingSeconds('one two three'), 1 + 0.3 * 3);
});

test('speak with more than six words plays as dock, and says so', () => {
  assert.deepEqual(joinWords('speak', ['Hello there']), { name: 'speak', why: null });
  const long = joinWords('speak', ['one two three four five six seven']);
  assert.equal(long.name, 'dock');
  assert.match(long.why ?? '', /7 words/);
});

test('every join has a lead and an end, the long ones longer', () => {
  const look: JoinLook = { W: 1920, H: 1080, beat: 0.5, from: '#000', to: '#fff', sweep: '#f00', ink: '#fff', font: 'sans-serif', dir: 'left', carry: () => null, text: ['Hi'], items: ['Mon', 'Tue', 'Wed'] };
  const ends = new Map<string, number>();
  for (const name of JOIN_NAMES) {
    const join = makeJoin(name, look);
    assert.equal(join.name, name);
    assert.ok(join.lead >= 0 && join.end > 0, name);
    ends.set(name, join.end);
  }
  assert.ok((ends.get('tiles') ?? 0) > (ends.get('swipe') ?? 0));
  assert.equal(joinNamed('nope'), null);
  assert.equal(joinNamed('iris'), 'iris');
});

test('options are tidied: one picture where one is taken, nested lists flattened, a burst of the carried object', () => {
  const o = tidyOptions({ carry: ['coin.svg', 'cup.svg'], items: [['a', 'b'], 'c'], burst: true });
  assert.equal(o['carry'], 'coin.svg');
  assert.deepEqual(o['items'], ['a', 'b', 'c']);
  assert.deepEqual(o['burst'], 'coin.svg');
});

test('draw makes one bare drawing, a row of tiles, and a note for what it lacks', () => {
  const said: string[] = [];
  const say = (why: string): void => void said.push(why);
  const one = drawThings(palette, 'cup', { tile: false }, say);
  assert.equal(typeof one, 'string');
  assert.ok(String(one).includes(`${THING_ATTR}="cup"`));
  const row = drawThings(palette, 'shop', { n: 5 }, say);
  assert.ok(Array.isArray(row) && row.length === 5);
  assert.ok(row.every((x) => x.includes(`${TILE_ATTR}="shop"`)));
  const kinds = drawThings(palette, ['cup', 'bag'], {}, say);
  assert.ok(Array.isArray(kinds) && kinds.length === 2);
  assert.equal(said.length, 0);
  drawThings(palette, 'dragon', {}, say);
  assert.match(said[0] ?? '', /has no "dragon", so a note stands in/);
  drawThings(palette, 'cup', { mark: 'tick', n: 99 }, say);
  assert.ok(said.some((s) => s.startsWith('mark is one of')));
  assert.ok(said.some((s) => s.startsWith('n takes a whole number from 1 to 40')));
  assert.equal(DRAWN_NAMES.length, 67);
  assert.equal(MARK_NAMES.length, 10);
});

test('a mark turns on with the drawing, and was turns off', () => {
  const svg = String(drawThings(palette, 'clock', { tile: false, mark: 'check', was: 'clock' }, () => undefined));
  assert.ok(svg.includes('class="flip"') && svg.includes('class="was"'));
  const never = String(drawThings(palette, 'clock', { tile: false, turn: false }, () => undefined));
  assert.ok(!never.includes('class="flip"'));
});

test('the motifs ride along only with a film that names them', () => {
  assert.deepEqual([...MOTIF_NAMES], ['section', 'draw', 'join', 'logo']);
  assert.equal(namesMotifs(['kit.scene("a", { init(kit) { kit.motifs.section("place", {}) } })']), true);
  assert.equal(namesMotifs(['kit.scene("a", {})', 'W.x = 1']), false);
});

test('seams are kept by the millisecond of their cut', () => {
  const reel = makeReel();
  assert.equal(seamKey(4.1023), 4102);
  assert.equal(reel.seams.size, 0);
  assert.equal(reel.used.length, 0);
});
