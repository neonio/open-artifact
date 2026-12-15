import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { elementLayoutBox, recordStrokeReplay, resolveStrokeReplay, type StrokeElement } from '@openartifactsai/whiteboard-core';
import {
  CASE_SLOTS,
  DEFAULT_PEN_KIT,
  nibAtZoom,
  penNib,
  readPenKit,
  steppedSize,
  stepsSize,
  withMarker,
  withPen,
  withSlotSize,
  withoutKitInk,
} from '../src/lib/pen-kit.ts';
import { SWELL, startSwell, steadySwell, swellTo, taperedEnd } from '../src/lib/pen-swell.ts';
import { MOST_PIECES, pieceStroke, rubPass, rubbedPieces, settledPieces } from '../src/lib/rub-out.ts';
import { penSessionKey, readPenSession } from '../src/services/pen-session.ts';
import { PEN_HEIGHTS, caseLeavesSlowly, caseMotion, casePalette, extraCaseInks, keepsPickedInk, moveCase, paletteInkFor, penGoal, rollWheel, shownCaseInks, wheelRoll } from '../src/lib/pen-case.ts';
import { nibCursor, nibCursorSize } from '../src/lib/nib-cursor.ts';
import { penSizeKeyStep } from '../src/services/keyboard.ts';

describe('the drawing tools in hand', () => {
  it('starts with the pen, each pen in its own color, every size medium and the eraser rubbing out', () => {
    assert.equal(DEFAULT_PEN_KIT.pen, 'pen');
    assert.deepEqual(DEFAULT_PEN_KIT.color, { pen: 'ink', pencil: 'green', marker: 'purple', highlighter: '#ffe45c', watercolor: 'blue' });
    assert.ok(Object.values(DEFAULT_PEN_KIT.size).every((step) => step === 1));
    assert.equal(DEFAULT_PEN_KIT.rubs, true);
  });

  it('gives each pen its width at its step, its brush, and the eraser its reach', () => {
    assert.deepEqual(penNib(DEFAULT_PEN_KIT), { kind: 'ink', color: 'ink', width: 10 });
    assert.deepEqual(penNib({ ...DEFAULT_PEN_KIT, pen: 'pencil' }), { kind: 'ink', color: 'green', width: 14, brush: 'pencil' });
    assert.deepEqual(penNib({ ...DEFAULT_PEN_KIT, pen: 'watercolor', size: { ...DEFAULT_PEN_KIT.size, watercolor: 2 } }), { kind: 'ink', color: 'blue', width: 40, brush: 'watercolor' });
    assert.deepEqual(penNib({ ...DEFAULT_PEN_KIT, pen: 'eraser' }), { kind: 'rub', px: 28 });
    assert.deepEqual(penNib({ ...DEFAULT_PEN_KIT, pen: 'eraser', rubs: false }), { kind: 'erase', px: 20 });
  });

  it('thins ink when zoomed in so it looks as wide on screen', () => {
    assert.deepEqual(nibAtZoom({ kind: 'ink', color: 'ink', width: 10 }, 3), { kind: 'ink', color: 'ink', width: 3.3 });
    assert.deepEqual(nibAtZoom({ kind: 'ink', color: 'ink', width: 5 }, 8), { kind: 'ink', color: 'ink', width: 1 });
    assert.deepEqual(nibAtZoom({ kind: 'ink', color: 'ink', width: 10 }, 0.5), { kind: 'ink', color: 'ink', width: 10 });
  });

  it('steps the size of the pen in hand, held at the ends; the two markers share one; sizing the eraser makes it rub out', () => {
    const thick = steppedSize(DEFAULT_PEN_KIT, 1);
    assert.equal(thick.size.pen, 2);
    assert.equal(steppedSize(thick, 1), thick);
    const marker = withSlotSize(DEFAULT_PEN_KIT, 'marker', 0);
    assert.equal(marker.size.highlighter, 0);
    const wholeLine = { ...DEFAULT_PEN_KIT, pen: 'eraser' as const, rubs: false };
    assert.equal(stepsSize(wholeLine), false);
    assert.equal(steppedSize(wholeLine, 1), wholeLine);
    assert.equal(withSlotSize(wholeLine, 'eraser', 2).rubs, true);
  });

  it('picks a pen, the marker slot saying whether it is see-through', () => {
    assert.equal(withPen(DEFAULT_PEN_KIT, 'pen'), DEFAULT_PEN_KIT);
    assert.equal(withPen(DEFAULT_PEN_KIT, 'highlighter').sheer, true);
    assert.equal(withPen({ ...DEFAULT_PEN_KIT, sheer: true }, 'marker').sheer, false);
    assert.equal(withPen({ ...DEFAULT_PEN_KIT, sheer: true }, 'eraser').sheer, true);
  });

  it('keeps the last two marker colors, each once', () => {
    const kit = withMarker(withMarker(DEFAULT_PEN_KIT, { color: '#111111', sheer: false }), { color: '#ffe45c', sheer: true });
    assert.deepEqual(kit.markers, [
      { color: '#111111', sheer: false },
      { color: '#ffe45c', sheer: true },
    ]);
  });

  it('puts every pen holding a removed color back to its own default', () => {
    const kit = { ...DEFAULT_PEN_KIT, color: { ...DEFAULT_PEN_KIT.color, pen: '#123456' as const, watercolor: '#123456' as const } };
    assert.deepEqual(withoutKitInk(kit, '#123456').color, DEFAULT_PEN_KIT.color);
    assert.equal(withoutKitInk(DEFAULT_PEN_KIT, '#123456'), DEFAULT_PEN_KIT);
  });

  it('reads the defaults for whatever it cannot read', () => {
    assert.deepEqual(readPenKit({ pen: 'quill', color: { pen: 'chartreuse' }, size: { pen: 3 }, rubs: 'no', markers: 4 }), DEFAULT_PEN_KIT);
    assert.equal(readPenKit({ pen: 'eraser', rubs: false }).rubs, false);
  });
});

describe('a mouse line swelling with how it moves', () => {
  it('grows out of a thin start', () => {
    const swell = startSwell(0, 0, 0, 10);
    assert.equal(swell.share, SWELL.tip);
    const first = swellTo(swell, 2, 0, 16, 1);
    assert.ok(first < 1, 'still thin after two pixels');
  });

  it('comes out wider drawn slowly than fast, and wider going down than up', () => {
    const line = (dx: number, dy: number, ms: number): number => {
      const swell = startSwell(0, 0, 0, 4);
      let share = 0;
      for (let step = 1; step <= 60; step++) share = swellTo(swell, dx * step, dy * step, ms * step, 1);
      return share;
    };
    assert.ok(line(2, 0, 16) > line(40, 0, 8), 'slow is wider than fast');
    assert.ok(line(0, 2, 16) > line(0, -2, 16), 'down is wider than up');
    assert.ok(Math.abs(line(2, 0, 16) - SWELL.slow) < 0.05);
  });

  it('measures the length on the board, so zoomed in the start takes longer to grow', () => {
    const near = startSwell(0, 0, 0, 10);
    const far = startSwell(0, 0, 0, 10);
    swellTo(near, 10, 0, 16, 1);
    swellTo(far, 10, 0, 16, 4);
    assert.equal(near.gone, 10);
    assert.equal(far.gone, 2.5);
  });

  it('holds the plain width while straightened', () => {
    const swell = startSwell(0, 0, 0, 10);
    steadySwell(swell);
    assert.equal(swell.share, 1);
    assert.equal(swell.gone, 10 * SWELL.taper);
  });

  it('thins the end to the tip, leaving the rest alone', () => {
    const points = Array.from({ length: 40 }, (_, at) => [at * 2, 0]).flat();
    const factors = Array.from({ length: 40 }, () => 1);
    const ended = taperedEnd(factors, points, { width: 10, gone: 78 });
    assert.equal(ended.at(-1), SWELL.tip);
    assert.ok((ended.at(-5) ?? 0) > SWELL.tip && (ended.at(-5) ?? 0) < 1);
    assert.equal(ended[0], 1);
    assert.equal(ended.length, factors.length);
  });
});

const line = (id: string, points: number[], extra: Partial<StrokeElement> = {}): StrokeElement => ({ id, type: 'stroke', x: 0, y: 0, points, color: 'ink', width: 4, ...extra });
const straight = (id: string, length: number, extra: Partial<StrokeElement> = {}): StrokeElement =>
  line(
    id,
    Array.from({ length: length / 5 + 1 }, (_, at) => [at * 5, 0]).flat(),
    extra,
  );

describe('rubbing out', () => {
  it('cuts a line where the eraser crossed it, the ends at the eraser\u2019s edge', () => {
    const pieces = rubbedPieces(straight('s', 100), { x: 50, y: -20 }, { x: 50, y: 20 }, 10);
    assert.equal(pieces?.length, 2);
    const [left, right] = pieces ?? [];
    assert.ok(left !== undefined && right !== undefined);
    assert.equal(left[0]?.x, 0);
    assert.ok(Math.abs((left.at(-1)?.x ?? 0) - 38) <= 2, `left ends near 38, at ${String(left.at(-1)?.x)}`);
    assert.ok(Math.abs((right[0]?.x ?? 0) - 62) <= 2, `right starts near 62, at ${String(right[0]?.x)}`);
    assert.equal(right.at(-1)?.x, 100);
  });

  it('leaves a line the eraser missed alone', () => {
    assert.equal(rubbedPieces(straight('s', 100), { x: 50, y: 40 }, { x: 60, y: 40 }, 10), undefined);
  });

  it('drops bits shorter than half the pen\u2019s width', () => {
    const pieces = rubbedPieces(straight('s', 100, { width: 30 }), { x: 10, y: -40 }, { x: 10, y: 40 }, 2);
    assert.ok(pieces !== undefined);
    assert.ok(pieces.every((piece) => piece.length > 1));
    assert.equal(pieces.length, 1);
  });

  it('keeps each point\u2019s width with it', () => {
    const stroke = straight('s', 100, { widths: 'abcdefghijklmnopqrstu' });
    const piece = rubbedPieces(stroke, { x: 50, y: -20 }, { x: 50, y: 20 }, 5)?.[0];
    assert.ok(piece !== undefined);
    const own = pieceStroke(stroke, piece, 's');
    assert.equal(own.widths?.[0], 'a');
    assert.equal(own.widths?.length, own.points.length / 2);
  });

  it('places a piece of a turned stroke where it was drawn', () => {
    const stroke = straight('s', 100, { turn: 90 });
    const pieces = rubbedPieces(stroke, { x: 0, y: 0 }, { x: 100, y: 0 }, 5);
    assert.equal(pieces?.length, 2);
    const first = pieceStroke(stroke, pieces?.[0] ?? [], 's');
    assert.equal(first.turn, 90);
    const box = elementLayoutBox(first);
    assert.ok(box !== undefined);
    const centerX = box.x + box.w / 2;
    assert.ok(Math.abs(centerX - 50) < 3, `stays on the turned line, centre x ${String(centerX)}`);
  });

  it('cuts again where it crosses the pieces left before; the largest piece keeps the stroke\u2019s id', () => {
    let next = 0;
    const newId = () => `n${String(++next)}`;
    const stroke = straight('s', 200);
    const once = rubPass([stroke], { x: 40, y: -20 }, { x: 40, y: 20 }, 5, new Map(), newId);
    const twice = rubPass([stroke], { x: 160, y: -20 }, { x: 160, y: 20 }, 5, once, newId);
    const record = twice.get('s');
    assert.equal(record?.left.length, 3);
    assert.equal(record?.was, stroke);
    const settled = settledPieces(record ?? { was: stroke, left: [] });
    const own = settled.find((piece) => piece.id === 's');
    assert.ok(own !== undefined && (own.points.at(-2) ?? 0) - (own.points[0] ?? 0) > 100, 'the middle piece is the stroke now');
    assert.equal(new Set(settled.map((piece) => piece.id)).size, 3);
  });

  it('leaves locked strokes, and strokes cut into too many pieces, as they were', () => {
    const locked = straight('s', 100, { locked: true });
    assert.equal(rubPass([locked], { x: 50, y: -20 }, { x: 50, y: 20 }, 5, new Map(), () => 'n').size, 0);
    const zigzag = line('z', Array.from({ length: (MOST_PIECES + 2) * 2 }, (_, at) => [at * 3, at % 2 === 0 ? -20 : 20]).flat(), { width: 1 });
    assert.equal(rubPass([zigzag], { x: -10, y: 0 }, { x: 2000, y: 0 }, 1, new Map(), () => 'n').size, 0);
  });

  it('interpolates pressure and tilt at cut points and restarts the clock for each piece', () => {
    const points = [0, 0, 100, 0];
    const wet = recordStrokeReplay(points, [0, 200, -50, 0, 1, 300, 50, 0], { size: 4, seed: 19, zoom: 2, pen: true });
    assert.ok(wet);
    const stroke = line('s', points, { brush: 'marker', wet });
    const pieces = rubbedPieces(stroke, { x: 50, y: -30 }, { x: 50, y: 30 }, 5);
    assert.equal(pieces?.length, 2);
    for (const [index, piece] of pieces!.entries()) {
      const own = pieceStroke(stroke, piece, 'part' + index);
      const replay = resolveStrokeReplay(own);
      assert.ok(replay);
      assert.equal(replay.seed, wet.seed);
      assert.equal(replay.pen, true);
      assert.equal(replay.zoom, 2);
      assert.equal(own.wet?.count, piece.length);
      assert.deepEqual(replay.points, own.points);
      for (const [i, point] of piece.entries()) {
        const sample: number[] = replay.samples.slice(i * 6, i * 6 + 6);
        assert.ok(Math.abs(sample[2]! - point.x / 100) <= 0.0051);
        assert.equal(sample[3], Math.round(point.x - piece[0]!.x));
        assert.equal(sample[4], Math.round(point.x - 50));
      }
      assert.ok(index === 0 ? replay.samples.at(-4)! < 0.5 : replay.samples[2]! > 0.5);
    }
  });

  it('keeps a rotated brush recording through repeated cuts and a change of id', () => {
    const points = [0, 0, 100, 0, 200, 0];
    const wet = recordStrokeReplay(points, [0.1, 0, 0, 0, 0.5, 500, 0, 12, 1, 1000, 0, 36], { size: 8, seed: 32, zoom: 1, pen: true });
    assert.ok(wet);
    const stroke = line('s', points, { brush: 'watercolor', width: 8, wet, turn: 90 });
    let next = 0;
    const ids = () => 'n' + ++next;
    const first = rubPass([stroke], { x: 80, y: -60 }, { x: 120, y: -60 }, 4, new Map(), ids);
    const second = rubPass([stroke], { x: 80, y: 60 }, { x: 120, y: 60 }, 4, first, ids);
    const record = second.get('s');
    assert.ok(record);
    const pieces = settledPieces(record);
    assert.equal(pieces.length, 3);
    for (const piece of pieces) {
      const replay = resolveStrokeReplay(piece);
      assert.ok(replay);
      assert.equal(replay.seed, wet.seed);
      assert.equal(piece.turn, 90);
      assert.equal(replay.samples[3], 0);
      assert.ok(replay.samples.at(-4)! > replay.samples[2]!);
    }
    assert.equal(record.was.wet, wet);
  });

  it('keeps recipes on curved pieces without attaching one to an unrecorded brush', () => {
    const points = [0, 0, 50, 80, 100, 0];
    const wet = recordStrokeReplay(points, [0.1, 0, 0, 0, 0.6, 80, 0, 0, 1, 160, 0, 0], { size: 6, seed: 45, zoom: 1, pen: true });
    assert.ok(wet);
    for (const recording of [wet, undefined]) {
      const stroke = line('s', points, { brush: 'pencil', width: 6, wet: recording });
      const parts = rubbedPieces(stroke, { x: 60, y: -20 }, { x: 60, y: 120 }, 3);
      assert.equal(parts?.length, 2);
      for (const piece of parts!) {
        const cut = pieceStroke(stroke, piece, 'piece');
        if (recording) assert.ok(resolveStrokeReplay(cut));
        else assert.equal(cut.wet, undefined);
      }
    }
  });

  it('does not keep an invalid replay recipe on a piece', () => {
    const stroke = straight('s', 100, { brush: 'watercolor', wet: { points: 'x', size: 32, seed: 1, zoom: 1, box: [0, 0, 100, 4], count: 21 } });
    const piece = rubbedPieces(stroke, { x: 50, y: -20 }, { x: 50, y: 20 }, 5)?.[0];
    const own = pieceStroke(stroke, piece ?? [], 's');
    assert.equal(own.wet, undefined);
    assert.equal(own.brush, 'watercolor');
  });
});

describe('the drawing tools kept for the tab', () => {
  it('keys the copy by board', () => {
    assert.equal(penSessionKey('a/b'), 'wb-pens:a/b');
  });

  it('reads the pen, the eraser\u2019s way, the see-through choice and the arrow shape', () => {
    assert.deepEqual(readPenSession(JSON.stringify({ pen: 'eraser', rubs: false, sheer: true, route: 'straight' })), { pen: 'eraser', rubs: false, sheer: true, route: 'straight' });
    assert.deepEqual(readPenSession(JSON.stringify({ pen: 'marker' })), { pen: 'marker', rubs: true, sheer: false, route: 'elbow' });
    assert.equal(readPenSession(JSON.stringify({ pen: 'quill' })), undefined);
    assert.equal(readPenSession('nope'), undefined);
    assert.equal(readPenSession(null), undefined);
  });
});

describe('the drawing tools\u2019 case', () => {
  it('lays out the whole palette when wide, five colors when short', () => {
    const palette = casePalette('green');
    assert.equal(palette.length, 10);
    assert.equal(palette[0]?.label, 'Default');
    assert.ok(palette.some((entry) => entry.ink === 'green'), 'a named ink stands in for its tone');
    assert.deepEqual(
      shownCaseInks(palette, false).map((entry) => entry.name),
      ['ink', 'orange', 'green', 'blue', 'purple'],
    );
    assert.equal(shownCaseInks(palette, true).length, 10);
  });

  it('offers the board\u2019s colors and one\u2019s own past the palette, or a marker\u2019s last marker colors', () => {
    const palette = casePalette('ink');
    const kit = { ...DEFAULT_PEN_KIT, markers: [{ color: '#111111' as const, sheer: false }, { color: '#ffe45c' as const, sheer: true }] };
    assert.deepEqual(extraCaseInks('pen', kit, ['#123456'], ['#abcdef', '#123456'], palette), ['#123456', '#abcdef']);
    assert.deepEqual(extraCaseInks('marker', kit, ['#123456'], ['#abcdef'], palette), ['#111111']);
    assert.deepEqual(extraCaseInks('highlighter', kit, [], [], palette), ['#ffe45c']);
  });

  it('keeps a color picked in Any color as a recent one unless it is in the palette or already the board\u2019s', () => {
    const palette = casePalette('ink');
    assert.equal(keepsPickedInk('pen', '#123456', palette, []), true);
    assert.equal(keepsPickedInk('pen', '#123456', palette, ['#123456']), false);
    assert.equal(keepsPickedInk('marker', '#123456', palette, ['#123456']), true);
    assert.equal(keepsPickedInk('pen', 'blue', palette, []), false);
    assert.equal(paletteInkFor('#0a0b0c', palette), '#0a0b0c');
  });

  it('steps the size once the wheel rolls 24px, thicker going up, once per hold in one direction', () => {
    const roll = wheelRoll();
    assert.equal(rollWheel(roll, -10, 0, 0), 0);
    assert.equal(rollWheel(roll, -20, 0, 50), 1);
    assert.equal(rollWheel(roll, -40, 0, 100), 0, 'held');
    assert.equal(rollWheel(roll, -40, 0, 900), 1, 'a pause starts a new roll');
    assert.equal(rollWheel(roll, 1, 1, 950), -1, 'a line counts as 24px, and the other way is not held');
    assert.equal(rollWheel(roll, 1, 1, 1000), 0, 'rolling on that way is held');
  });

  it('puts the pens away as it comes, raises the one in hand, and drops them as it goes', () => {
    const motion = caseMotion(CASE_SLOTS);
    const scene = { slot: 'pencil' as const, leaving: false, busy: false, open: undefined, still: false };
    assert.equal(penGoal(motion, scene, 'pen', 0).rise, PEN_HEIGHTS.hidden);
    for (let step = 0; step < 120; step++) moveCase(motion, scene, 1 / 60);
    assert.ok(Math.abs((motion.pens.get('pencil')?.rise.at ?? 0) - PEN_HEIGHTS.up) < 0.5);
    assert.ok(Math.abs((motion.pens.get('pen')?.rise.at ?? 0) - PEN_HEIGHTS.rest) < 0.5);
    motion.hovered = 'pen';
    motion.across = 1;
    assert.deepEqual(penGoal(motion, scene, 'pen', 0), { rise: PEN_HEIGHTS.hover, lean: 3 });
    const leaving = { ...scene, leaving: true };
    for (let step = 0; step < 60; step++) moveCase(motion, leaving, 1 / 60);
    assert.equal(penGoal(motion, leaving, 'pen', 0).rise, PEN_HEIGHTS.hidden);
    assert.ok(motion.grown.at < 0.1);
  });

  it('jumps without motion when motion is reduced', () => {
    const motion = caseMotion(CASE_SLOTS);
    moveCase(motion, { slot: 'pen', leaving: false, busy: false, open: 40, still: true }, 0.016);
    assert.equal(motion.pens.get('pen')?.rise.at, PEN_HEIGHTS.up);
    assert.equal(motion.lip.at, 40);
  });

  it('stays to drop its pens when put down, unless a tool with its own tray takes the room or motion is reduced', () => {
    assert.equal(caseLeavesSlowly('select', false), true);
    assert.equal(caseLeavesSlowly('text', false), true);
    for (const tool of ['arrow', 'shape', 'table', 'container', 'sticker'] as const) assert.equal(caseLeavesSlowly(tool, false), false, tool);
    assert.equal(caseLeavesSlowly('select', true), false);
  });
});

describe('the drawing tools\u2019 pointer', () => {
  it('is as wide as the nib draws on screen, within 4 to 110px', () => {
    assert.deepEqual(nibCursorSize('pen', 10), { r: 5, half: 9 });
    assert.equal(nibCursorSize('pen', 1).r, 2);
    assert.equal(nibCursorSize('pen', 400).r, 55);
    assert.ok(nibCursorSize('pencil', 400).half <= 64, 'the picture stays within 128px');
  });

  it('centres on the drawing point and falls back to the crosshair', () => {
    const cursor = nibCursor(DEFAULT_PEN_KIT, 1, 'light');
    assert.match(cursor, /^url\("data:image\/svg\+xml,.+"\) 9 9, crosshair$/);
    assert.match(decodeURIComponent(cursor), /<ellipse /);
    assert.match(decodeURIComponent(nibCursor({ ...DEFAULT_PEN_KIT, pen: 'eraser', rubs: false }, 1, 'light')), /stroke-dasharray/);
    assert.match(decodeURIComponent(nibCursor({ ...DEFAULT_PEN_KIT, pen: 'marker' }, 1, 'light')), /rotate\(15\.5\)/);
  });

  it('keeps the nib as wide on screen when zoomed in', () => {
    assert.equal(nibCursor(DEFAULT_PEN_KIT, 4, 'light'), nibCursor(DEFAULT_PEN_KIT, 1, 'light'));
    assert.notEqual(nibCursor(DEFAULT_PEN_KIT, 0.5, 'light'), nibCursor(DEFAULT_PEN_KIT, 1, 'light'));
  });
});

describe('the pen\u2019s size keys', () => {
  it('takes a bare ] or [ while single keys are on', () => {
    const press = (key: string, extra: Partial<KeyboardEvent> = {}) => ({ key, code: key === ']' ? 'BracketRight' : key === '[' ? 'BracketLeft' : 'KeyA', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...extra });
    assert.equal(penSizeKeyStep(press(']'), true, false), 1);
    assert.equal(penSizeKeyStep(press('['), true, false), -1);
    assert.equal(penSizeKeyStep(press(']'), false, false), 0);
    assert.equal(penSizeKeyStep(press(']', { metaKey: true }), true, true), 0, 'a layer shortcut');
    assert.equal(penSizeKeyStep(press(']', { ctrlKey: true }), true, false), 0, 'a layer shortcut');
    assert.equal(penSizeKeyStep(press(']', { ctrlKey: true, altKey: true }), true, false), 1, 'typed with AltGr');
    assert.equal(penSizeKeyStep(press('a'), true, false), 0);
  });
});
