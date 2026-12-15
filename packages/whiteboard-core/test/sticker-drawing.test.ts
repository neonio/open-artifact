import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { composeBoard, decomposeBoard } from '../src/codec.ts';
import { normalizeElement } from '../src/normalize.ts';
import type { Board, StickerElement } from '../src/schema.ts';
import {
  DRAWN_STICKER_GLYPH,
  LINE_STICKER_LIMITS,
  MAX_POSE_CHANGES,
  cleanStickerTitle,
  measureStroke,
  readLineDrawing,
  readPathRuns,
  readPixelDrawing,
  readStickerDrawing,
  stickerDrawingKey,
  stickerDrawingOf,
} from '../src/sticker-drawing/index.ts';
import { stickerLabel } from '../src/stickers.ts';
import { readBoardClipboardElements } from '../src/clipboard.ts';
import { duplicateSelection, pasteElements } from '../src/edits.ts';

const square = 'M -20 -20 L 20 -20 L 20 20 L -20 20 Z';
const lines = (extra: Record<string, unknown> = {}) => readLineDrawing({ title: 'box', strokes: [square], ...extra });

/** A 12-wide grid with `painted` ink cells at the start, the rest empty. */
const grid12 = (painted: number, cell = '#'): string => cell.repeat(painted) + '.'.repeat(144 - painted);
/** The same grid with the first `count` empty cells painted red. */
const changed = (grid: string, count: number): string => {
  const cells = [...grid];
  let left = count;
  for (let i = 0; i < cells.length && left > 0; i++) {
    if (cells[i] === '.') {
      cells[i] = 'r';
      left--;
    }
  }
  return cells.join('');
};

describe('sticker titles', () => {
  it('keeps one line of visible characters, spaces collapsed, at most 40', () => {
    assert.equal(cleanStickerTitle('  a\n\tsmall\u0000  cat  '), 'a small cat');
    assert.equal(cleanStickerTitle('x'.repeat(41)), 'x'.repeat(40));
    assert.equal(cleanStickerTitle('\u200b\u2060'), '');
    assert.equal(cleanStickerTitle(7), '');
  });

  it('keeps joiners inside emoji and drops them at word ends', () => {
    assert.equal(cleanStickerTitle('👩\u200d🚀'), '👩\u200d🚀');
    assert.equal(cleanStickerTitle('\u200dcat\u200d\u200d'), 'cat');
  });
});

describe('stroke paths', () => {
  it('reads absolute and relative commands, curves and arcs', () => {
    for (const path of ['M0 0L10 10', 'm0 0 l10 0 h5 v5 z', 'M0 0 C10 0 10 10 0 10 S-10 20 0 20', 'M0 0 Q5 10 10 0 T20 0', 'M0 0 A10 10 0 0 1 20 0', 'M1e1 -2.5 l.5-.5']) {
      assert.ok(readPathRuns(path, 400), path);
    }
  });

  it('refuses numbers without a command, short argument lists and far points', () => {
    assert.equal(readPathRuns('10 10 L 0 0', 400), undefined);
    assert.equal(readPathRuns('M 0 0 L 10', 400), undefined);
    assert.equal(readPathRuns('M 0 0 Z 4', 400), undefined);
    assert.equal(readPathRuns('M 0 0 L 400 0', 400)?.runs.length, 1);
    assert.equal(readPathRuns('M 0 0 L 401 0', 400), undefined);
    assert.equal(readPathRuns('M 300 0 l 101 0', 400), undefined);
    assert.equal(readPathRuns('M 0 0 L 1 x', 400), undefined);
  });

  it('counts a sharp corner twice and splits curves into pieces', () => {
    const straight = readPathRuns('M 0 0 L 10 0 L 20 0', 400)!;
    const corner = readPathRuns('M 0 0 L 10 0 L 10 10', 400)!;
    assert.equal(corner.points, straight.points + 1);
    const curve = readPathRuns('M 0 0 C 0 50 50 50 50 0', 400)!;
    assert.ok(curve.points > 10 && curve.points <= 29);
    assert.ok(Math.abs(readPathRuns('M 0 0 L 30 40', 400)!.length - 50) < 1e-9);
  });

  it('caps one path at 600 characters, spaces at its ends not counted', () => {
    const body = (chars: number) => `M0 0${' L1 1'.repeat((chars - 4) / 5)}`;
    assert.equal(`${body(594)} L1 10`.length, 600);
    assert.ok(measureStroke(`   ${body(594)} L1 10   `));
    assert.equal(measureStroke(`${body(594)} L1 100`), undefined);
    assert.equal(measureStroke(`${' '.repeat(700)}M0 0 L1 1${' '.repeat(600)}`), undefined);
  });
});

describe('hand-drawn stickers', () => {
  it('reads a title and strokes, with an optional hue', () => {
    assert.deepEqual(lines(), { title: 'box', strokes: [square] });
    assert.deepEqual(lines({ hue: 'green' }), { title: 'box', strokes: [square], hue: 'green' });
    assert.deepEqual(lines({ hue: 'teal' }), { title: 'box', strokes: [square] });
  });

  it('takes 1 to 32 strokes and a title', () => {
    assert.equal(readLineDrawing({ title: 'box', strokes: [] }), undefined);
    assert.ok(readLineDrawing({ title: 'box', strokes: Array(LINE_STICKER_LIMITS.strokes).fill('M0 0 L1 1') }));
    assert.equal(readLineDrawing({ title: 'box', strokes: Array(LINE_STICKER_LIMITS.strokes + 1).fill('M0 0 L1 1') }), undefined);
    assert.equal(lines({ title: '  ' }), undefined);
    assert.equal(lines({ strokes: [square, 'not a path'] }), undefined);
  });

  it('caps all paths at 3000 characters together', () => {
    const strokes = Array(30).fill(`M0 0${' L1 1'.repeat(19)}`); // 30 × 99
    assert.ok(readLineDrawing({ title: 'zig', strokes: [...strokes, 'M0 0 L1 1 L1 1 L1 1 L1 1 L10 1'] }));
    assert.equal(readLineDrawing({ title: 'zig', strokes: [...strokes, 'M0 0 L1 1 L1 1 L1 1 L1 1 L10 10'] }), undefined);
  });

  it('caps points and length across the drawing', () => {
    const long = 'M -390 0 L 390 0 L -390 0 L 390 0 L -390 0 L 390 0';
    assert.ok(readLineDrawing({ title: 'long', strokes: [long] }));
    assert.equal(readLineDrawing({ title: 'long', strokes: [long, long] }), undefined);
  });

  it('keeps fills of one letter per stroke, and then no move', () => {
    assert.deepEqual(lines({ fills: 'f', move: 'hop' }), { title: 'box', strokes: [square], fills: 'f' });
    assert.deepEqual(lines({ fills: 'p', hue: 'blue' }), { title: 'box', strokes: [square], hue: 'blue', fills: 'p' });
    assert.deepEqual(lines({ fills: 'fp', move: 'hop' }), { title: 'box', strokes: [square], move: 'hop' });
    assert.deepEqual(lines({ fills: 'x' }), { title: 'box', strokes: [square] });
    assert.deepEqual(lines({ fills: 'f', hue: 'vermilion' }), { title: 'box', strokes: [square], hue: 'vermilion' });
    assert.deepEqual(lines({ move: 'dance' }), { title: 'box', strokes: [square] });
  });
});

describe('pixel stickers', () => {
  it('reads a 12 or 16 grid in its own letters', () => {
    assert.ok(readPixelDrawing({ title: 'dot', grid: grid12(12) }));
    assert.ok(readPixelDrawing({ title: 'dot', grid: 'k'.repeat(12) + '2'.repeat(4) + '.'.repeat(240) }));
    assert.equal(readPixelDrawing({ title: 'dot', grid: grid12(12, 'k') }), undefined);
    assert.equal(readPixelDrawing({ title: 'dot', grid: 'k'.repeat(12) + '#' + '.'.repeat(243) }), undefined);
    assert.equal(readPixelDrawing({ title: 'dot', grid: grid12(12) + '.' }), undefined);
  });

  it('needs 12 painted cells and a title', () => {
    assert.equal(readPixelDrawing({ title: 'dot', grid: grid12(11) }), undefined);
    assert.equal(readPixelDrawing({ title: '', grid: grid12(12) }), undefined);
  });

  it('keeps a pose that changes 1 to 48 cells, and a known move', () => {
    const grid = grid12(12);
    assert.equal(readPixelDrawing({ title: 'dot', grid, pose: grid })?.pose, undefined);
    assert.equal(readPixelDrawing({ title: 'dot', grid, pose: changed(grid, MAX_POSE_CHANGES) })?.pose, changed(grid, MAX_POSE_CHANGES));
    assert.equal(readPixelDrawing({ title: 'dot', grid, pose: changed(grid, MAX_POSE_CHANGES + 1) })?.pose, undefined);
    assert.equal(readPixelDrawing({ title: 'dot', grid, pose: 'k'.repeat(256) })?.pose, undefined);
    assert.equal(readPixelDrawing({ title: 'dot', grid, move: 'hop' })?.move, 'hop');
    assert.equal(readPixelDrawing({ title: 'dot', grid, move: 'spin' })?.move, undefined);
  });

  it('wins over strokes on the same element', () => {
    assert.equal(readStickerDrawing({ title: 'both', grid: grid12(12), strokes: [square] })?.kind, 'pixels');
    assert.equal(readStickerDrawing({ title: 'both', grid: grid12(3), strokes: [square] })?.kind, 'lines');
  });
});

describe('drawn sticker elements', () => {
  const sticker = (fields: Record<string, unknown>) => normalizeElement({ type: 'sticker', id: 's1', x: 10, y: 20, ...fields }) as StickerElement | undefined;

  it('stores the drawing, drops art and stands for ✏️', () => {
    const drawn = sticker({ title: 'box', strokes: [square], art: 'heart', move: 'spin' })!;
    assert.equal(drawn.art, undefined);
    assert.equal(drawn.glyph, DRAWN_STICKER_GLYPH);
    assert.deepEqual(stickerDrawingOf(drawn), { kind: 'lines', title: 'box', strokes: [square], move: 'spin' });
    assert.equal(stickerLabel(drawn), 'box');
    assert.equal(sticker({ title: 'box', strokes: [square], glyph: '📦' })!.glyph, '📦');
  });

  it('reads as a catalog sticker when the drawing is not one', () => {
    const plain = sticker({ title: 'box', strokes: ['nope'], art: 'heart' })!;
    assert.equal(plain.art, 'heart');
    assert.equal(plain.title, undefined);
    assert.equal(stickerDrawingOf(plain), undefined);
    assert.equal(sticker({ title: 'box', strokes: ['nope'] }), undefined);
  });

  it('keeps a pixel sticker through the board documents', () => {
    const grid = grid12(12);
    const pixel = sticker({ title: 'dot', grid, pose: changed(grid, 3), move: 'bob' })!;
    const drawn = sticker({ title: 'box', strokes: [square], hue: 'plum', fills: 'p' })!;
    const board: Board = { title: 'Stickers', content: { elements: [pixel, { ...drawn, id: 's2' }] } };
    const back = composeBoard(decomposeBoard(board)).content;
    assert.deepEqual(back.elements.map((element) => stickerDrawingOf(element as StickerElement)), [stickerDrawingOf(pixel), stickerDrawingOf(drawn)]);
  });

  it('gives the same key to the same picture', () => {
    const a = readStickerDrawing({ title: 'box', strokes: [square] })!;
    const b = readStickerDrawing({ title: 'box', strokes: [` ${square} `] })!;
    assert.equal(stickerDrawingKey(a), stickerDrawingKey(b));
    assert.notEqual(stickerDrawingKey(a), stickerDrawingKey(readStickerDrawing({ title: 'box', strokes: [square], hue: 'red' })!));
  });
});

describe('copies of drawn stickers', () => {
  it('keep their drawing when duplicated, or copied and pasted', () => {
    const leaf = normalizeElement({ type: 'sticker', id: 's1', x: 0, y: 0, title: 'leaf', strokes: [square], hue: 'green', fills: 'f' }) as StickerElement;
    const dot = normalizeElement({ type: 'sticker', id: 's2', x: 60, y: 0, title: 'dot', grid: grid12(20), move: 'hop' }) as StickerElement;
    const content = { elements: [leaf, dot] };
    const duplicated = duplicateSelection(content, new Set([leaf.id, dot.id]));
    const fromClipboard = readBoardClipboardElements(JSON.parse(JSON.stringify([leaf, dot])));
    const pasted = pasteElements(content, fromClipboard, 30, 30);
    for (const { content: after, newIds } of [duplicated, pasted]) {
      assert.equal(newIds.length, 2);
      const copies = after.elements.filter((element) => newIds.includes(element.id)) as StickerElement[];
      assert.deepEqual(
        copies.map((copy) => stickerDrawingOf(copy)),
        [stickerDrawingOf(leaf), stickerDrawingOf(dot)],
      );
    }
  });
});

