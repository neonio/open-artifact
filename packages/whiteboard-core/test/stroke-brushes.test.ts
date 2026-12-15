import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readBoardFileItem } from '../src/board-file.ts';
import { BRUSH_LAYER_OPACITY, brushStrokeDrawing, chiselTip, highlighterOutline, pencilGrainCover, pencilGrainScale, PENCIL_GRAIN_TILE, smoothStrokeLine } from '../src/brush-strokes.ts';
import { checkBoardDocuments } from '../src/check.ts';
import { takeElementGeometry } from '../src/edits.ts';
import { LINKED_FIELD_GROUPS } from '../src/history/board-diff.ts';
import { normalizeElement } from '../src/normalize.ts';
import type { BoardContent, StrokeElement, StrokeReplay } from '../src/schema.ts';
import { MAX_HIGHLIGHTER_WIDTH, MAX_PEN_WIDTH, maxStrokeWidth } from '../src/schema.ts';
import { pagePicture, type PictureLine } from '../src/page-picture.ts';
import { applyMoveDrag, applyResizeDrag, captureRotationStart, rotatableSelection, rotateElements, type TextResizeFitting } from '../src/selection.ts';
import { decodeReplaySamples, normalizeStrokeReplay } from '../src/stroke-replay.ts';
import { brushInkColor } from '../src/theme.ts';

/** Three samples: (0, 0), (100, 0) and (100, 100), all at half pressure. */
const RECIPE: StrokeReplay = { points: '0,0,1e,0 1jk,0,0,0 0,1jk,0,0', size: 8, seed: 12345, zoom: 1, box: [0, 0, 100, 100], count: 3 };

const stroke = (extra: Record<string, unknown>): StrokeElement => {
  const element = normalizeElement({ type: 'stroke', id: 's1', x: 0, y: 0, points: [0, 0, 100, 0, 100, 100], color: 'ink', width: 6, ...extra });
  assert.equal(element?.type, 'stroke');
  return element as StrokeElement;
};

const fitting: TextResizeFitting = { fitTextToWidth: (element) => element, minResizeSizeForText: (_element, _frame, w, h) => ({ w, h }) };

describe('stroke brushes', () => {
  it('keeps a known brush and drops pressure widths with it', () => {
    const pencil = stroke({ brush: 'pencil', widths: 'ccc' });
    assert.equal(pencil.brush, 'pencil');
    assert.equal(pencil.widths, undefined);
    const plain = stroke({ brush: 'crayon', widths: 'ccc' });
    assert.equal(plain.brush, undefined, 'a brush that is not one is dropped');
    assert.equal(plain.widths, 'ccc', 'and the stroke is a plain pen line, pressure and all');
  });

  it('caps the width by brush: a highlighter reaches 400, the rest 40', () => {
    assert.equal(maxStrokeWidth('highlighter'), MAX_HIGHLIGHTER_WIDTH);
    assert.equal(maxStrokeWidth(undefined), MAX_PEN_WIDTH);
    assert.equal(stroke({ brush: 'highlighter', width: 300 }).width, 300);
    assert.equal(stroke({ brush: 'highlighter', width: 900 }).width, 400);
    assert.equal(stroke({ brush: 'marker', width: 300 }).width, 40);
    assert.equal(stroke({ width: 300 }).width, 40);
    assert.equal(stroke({ brush: 'watercolor', width: 'wide' }).width, 4);
  });

  it('reads a highlighter color from its own palette', () => {
    assert.equal(stroke({ brush: 'highlighter', color: 'yellow' }).color, 'ink');
    assert.equal(stroke({ brush: 'highlighter', color: 'grey' }).color, '#e0e0e0');
    assert.equal(stroke({ brush: 'highlighter', color: 'pink' }).color, '#fbd6e5');
    assert.equal(stroke({ brush: 'highlighter', color: 'terracotta' }).color, 'terracotta');
    assert.equal(stroke({ brush: 'highlighter', color: '#AABBCC' }).color, '#aabbcc');
    assert.equal(stroke({ brush: 'highlighter', color: 'chartreuse' }).color, 'ink');
    assert.equal(stroke({ brush: 'marker', color: 'yellow' }).color, '#f2a600', 'other brushes read names as inks');
  });

  it('keeps a replay recipe on pencil, marker and watercolor strokes only', () => {
    assert.deepEqual(stroke({ brush: 'watercolor', wet: RECIPE }).wet, RECIPE);
    assert.deepEqual(stroke({ brush: 'pencil', wet: { ...RECIPE, pen: true, joins: '12,3' } }).wet, { ...RECIPE, pen: true, joins: '12,3' });
    assert.equal(stroke({ brush: 'highlighter', wet: RECIPE }).wet, undefined);
    assert.equal(stroke({ wet: RECIPE }).wet, undefined);
  });

  it('decodes recipe samples as running totals and checks their range', () => {
    assert.deepEqual(decodeReplaySamples(RECIPE.points), [
      [0, 0, 0.5, 0, 0, 0],
      [100, 0, 0.5, 0, 0, 0],
      [100, 100, 0.5, 0, 0, 0],
    ]);
    assert.equal(decodeReplaySamples('0,0,2t,0'), undefined, 'pressure past 1');
    assert.equal(decodeReplaySamples('0,0,1e'), undefined, 'too few parts');
    assert.equal(decodeReplaySamples(''), undefined);
    assert.equal(decodeReplaySamples(Array.from({ length: 2001 }, () => '0,0,0,0').join(' ')), undefined, 'too many samples');
  });

  it('drops a recipe whose parts are missing or out of range, and optional parts that are not well formed', () => {
    assert.equal(normalizeStrokeReplay({ ...RECIPE, count: 0 }), undefined);
    assert.equal(normalizeStrokeReplay({ ...RECIPE, size: 41 }), undefined);
    assert.equal(normalizeStrokeReplay({ ...RECIPE, seed: 1.5 }), undefined);
    assert.equal(normalizeStrokeReplay({ ...RECIPE, zoom: 0.01 }), undefined);
    assert.equal(normalizeStrokeReplay({ ...RECIPE, box: [20, 0, 100, 100] }), undefined, 'the box must fit the samples');
    assert.deepEqual(normalizeStrokeReplay({ ...RECIPE, box: [-8, 8, 108, 92] }), { ...RECIPE, box: [-8, 8, 108, 92] }, 'within the slack');
    assert.equal(normalizeStrokeReplay({ ...RECIPE, points: 'x'.repeat(40_001) }), undefined);
    assert.deepEqual(normalizeStrokeReplay({ ...RECIPE, pen: false, joins: '1,234', part: [5, 1] }), RECIPE, 'part goes with a cut only');
    assert.deepEqual(normalizeStrokeReplay({ ...RECIPE, cut: [0.5, 2], part: [5, 1], box: [50, 0, 60, 100] }), { ...RECIPE, cut: [0.5, 2], part: [5, 1], box: [50, 0, 60, 100] }, 'a cut piece box may sit far inside its samples');
    assert.equal(normalizeStrokeReplay({ ...RECIPE, box: [50, 0, 60, 100] }), undefined, 'a whole stroke box may not');
  });

  it('checks brushes and recipes as the board repairs them', () => {
    const findings = (element: Record<string, unknown>, extra: Record<string, Record<string, unknown>> = {}) =>
      checkBoardDocuments(new Map([['board/meta', { v: 1, title: 'B', order: ['s1'] }], ['elements/s1', element], ...Object.entries(extra)]))
        .filter((finding) => finding.path.startsWith('elements/s1') || finding.path.startsWith('paint/'))
        .map((finding) => [finding.level, finding.message]);
    const base = { type: 'stroke', x: 0, y: 0, points: [0, 0, 100, 0, 100, 100], color: 'ink', width: 6 };
    assert.deepEqual(findings({ ...base, brush: 'pencil', wet: RECIPE }), []);
    assert.match(findings({ ...base, brush: 'crayon' })[0]?.[1] ?? '', /"brush" is "crayon".*plain pen line/);
    assert.match(findings({ ...base, brush: 'marker', widths: 'ccc' })[0]?.[1] ?? '', /"widths" is for plain pen lines/);
    assert.match(findings({ ...base, brush: 'highlighter', wet: RECIPE })[0]?.[1] ?? '', /kept only on pencil, marker and watercolor/);
    assert.match(findings({ ...base, brush: 'marker', wet: { ...RECIPE, count: 0 } })[0]?.[1] ?? '', /not a replay recipe/);
    assert.deepEqual(findings({ ...base, brush: 'marker', paint: { k1: true } }, { 'paint/s1~k1': { wet: RECIPE } }), [], 'a paint document is read with its element');
    assert.match(findings({ ...base, brush: 'marker', paint: { k1: true } }, { 'paint/s1~k1': { wet: { ...RECIPE, size: 0 } } })[0]?.[1] ?? '', /not a replay recipe/);
    assert.deepEqual(findings(base, { 'paint/bad path': {} }), [['info', 'The board does not read this document.']]);
  });

  it('keeps the recipe through a resize and caps the width the way the drag allows', () => {
    const marker: StrokeElement = { ...stroke({ brush: 'marker', wet: RECIPE }), width: 30 };
    const highlighter: StrokeElement = { ...stroke({ brush: 'highlighter' }), id: 'h1', width: 200 };
    const picture = normalizeElement({ type: 'image', id: 'i1', x: 0, y: 0, w: 100, h: 100, src: '/_blob/0123456789abcdef0123456789abcdef' })!;
    const box = { x: 0, y: 0, w: 100, h: 100 };
    const resize = (content: BoardContent, members: string[]) =>
      applyResizeDrag(content.elements, { before: content, members: new Map(members.map((id) => [id, box])), start: box, edge: { x: 'right', y: 'bottom' }, freeEnds: new Map() }, { x: 0, y: 0, w: 300, h: 300 }, fitting);
    const [grown] = resize({ elements: [marker] }, ['s1']);
    assert.equal(grown?.type === 'stroke' ? grown.width : undefined, 40, 'a marker stops at the pen width');
    assert.deepEqual(grown?.type === 'stroke' ? grown.wet : undefined, RECIPE, 'the recipe is kept as written');
    const [wide] = resize({ elements: [highlighter] }, ['h1']);
    assert.equal(wide?.type === 'stroke' ? wide.width : undefined, 200, 'past 40 already: it does not grow alone');
    const withPicture = resize({ elements: [highlighter, picture] }, ['h1', 'i1']);
    assert.equal(withPicture[0]?.type === 'stroke' ? withPicture[0].width : undefined, 400, 'with a picture it grows to its brush width');
  });

  it('keeps the recipe as written through a move and a turn', () => {
    const pencil = stroke({ brush: 'pencil', wet: RECIPE });
    const moved = applyMoveDrag({ elements: [pencil] }, { dx: 30, dy: -20, origins: new Map([['s1', { x: 0, y: 0 }]]), freeEnds: new Map() }).elements[0];
    assert.deepEqual(moved?.type === 'stroke' ? [moved.x, moved.y, moved.points, moved.wet] : undefined, [30, -20, pencil.points, RECIPE]);
    const picked = rotatableSelection([pencil], new Set(['s1']));
    const [turned] = rotateElements([pencil], captureRotationStart(picked.items, [pencil]), 90);
    assert.deepEqual(turned?.type === 'stroke' ? [turned.turn, turned.points, turned.wet] : undefined, [90, pencil.points, RECIPE]);
  });

  it('takes geometry back with the recipe left on the element, and writes points, widths and recipe together in history', () => {
    const now = stroke({ brush: 'pencil', wet: RECIPE });
    const before: StrokeElement = { ...now, points: [0, 0, 50, 0, 50, 50], x: 10 };
    const back = takeElementGeometry(now, before);
    assert.deepEqual([back.x, back.points, back.wet], [10, [0, 0, 50, 0, 50, 50], RECIPE]);
    assert.ok(LINKED_FIELD_GROUPS.some((group) => ['points', 'widths', 'wet'].every((field) => group.includes(field))));
  });

  it('colors each brush for its scheme', () => {
    assert.equal(brushInkColor('pencil', 'ink', 'light'), '#2b2b2b');
    assert.equal(brushInkColor('pencil', 'ink', 'dark'), brushInkColor(undefined, 'ink', 'dark'));
    assert.equal(brushInkColor('marker', 'blue', 'light'), '#2F7CC4');
    assert.equal(brushInkColor('highlighter', 'ink', 'light'), '#ffe45c');
    assert.equal(brushInkColor('highlighter', 'purple', 'dark'), '#d7c6ff');
    assert.equal(brushInkColor('highlighter', '#f9bebe', 'light'), '#f9bebe');
    assert.equal(brushInkColor('highlighter', '#f9bebe', 'dark'), '#f49090', 'a light tint turns to its tone on a dark board');
    assert.equal(brushInkColor('highlighter', '#123456', 'dark'), '#123456');
  });

  it('draws a brush stroke in a page card in its brush color', () => {
    const marks = pagePicture([stroke({ brush: 'highlighter' }), { ...stroke({}), id: 's2' }], 'light') as PictureLine[];
    assert.deepEqual(marks.map((mark) => mark.line), ['#ffe45c', '#0B0B0B']);
  });

  it('reads a board file stroke with its brush', () => {
    const item = { id: 's1', type: 'stroke', points: [[0, 0], [10, 0]], color: '#ffe45c', width: 20 };
    assert.deepEqual(readBoardFileItem({ ...item, brush: 'highlighter' }), { ...item, brush: 'highlighter' });
    assert.deepEqual(readBoardFileItem({ ...item, brush: 'spray' }), item);
  });
});

describe('brush strokes as vector paint', () => {
  const points = [0, 0, 40, 10, 80, 0, 120, 30];

  it('draws a marker and a watercolor as see-through lines in the brush color', () => {
    const marker = brushStrokeDrawing({ points, width: 12, color: 'blue', brush: 'marker' }, 'light');
    assert.equal(marker.scale, 1);
    assert.deepEqual(
      marker.layers.map((layer) => [layer.kind, layer.color, layer.opacity]),
      [['line', '#2F7CC4', BRUSH_LAYER_OPACITY.marker]],
    );
    const watercolor = brushStrokeDrawing({ points, width: 12, color: 'blue', brush: 'watercolor' }, 'light');
    assert.equal(watercolor.layers[0]?.opacity, 0.5);
  });

  it('draws a pencil as grain over a faint lead line, scaled so thin pencils get finer grain', () => {
    assert.equal(pencilGrainScale(8), 0.55);
    assert.equal(pencilGrainScale(4), 0.275);
    assert.equal(pencilGrainScale(30), 0.55);
    const pencil = brushStrokeDrawing({ points, width: 4, color: 'ink', brush: 'pencil' }, 'light');
    assert.equal(pencil.scale, 0.275);
    const [grain, lead] = pencil.layers;
    assert.ok(grain?.kind === 'line' && grain.grain === true && grain.opacity === 0.95);
    assert.ok(lead?.kind === 'line' && lead.grain === undefined && lead.opacity === 0.3);
    assert.equal(grain.width * pencil.scale, 4);
    assert.equal(lead.width * pencil.scale, 2);
    assert.equal(grain.color, '#2b2b2b');
    const cover = pencilGrainCover();
    assert.equal(cover.length, PENCIL_GRAIN_TILE * PENCIL_GRAIN_TILE);
    assert.ok(cover.some((alpha) => alpha < 100) && cover.some((alpha) => alpha > 200), 'the paper tooth breaks the line up');
  });

  it('draws a highlighter as a filled chisel outline, strong on light boards and faint on dark ones', () => {
    const light = brushStrokeDrawing({ points, width: 24, color: 'ink', brush: 'highlighter' }, 'light');
    const dark = brushStrokeDrawing({ points, width: 24, color: 'ink', brush: 'highlighter' }, 'dark');
    assert.deepEqual([light.layers[0]?.kind, light.layers[0]?.opacity, dark.layers[0]?.opacity], ['fill', 0.9, 0.3]);
    const tip = chiselTip(24);
    assert.equal(tip.length, 8);
    const reach = Math.max(...tip.map(([x, y]) => Math.hypot(x, y)));
    assert.ok(reach > 11 && reach <= 12.5, 'the tip spans about the width');
    const outline = highlighterOutline(points, 24);
    assert.ok(outline.startsWith('M') && outline.endsWith('Z'));
    assert.match(highlighterOutline([5, 5], 24), /^M[^M]*Z$/, 'a dot is the tip alone');
  });

  it('smooths the line through the midpoints, keeping its ends', () => {
    const line = smoothStrokeLine(points);
    assert.deepEqual(line[0], [0, 0]);
    assert.deepEqual(line[line.length - 1], [120, 30]);
    assert.ok(line.length > points.length / 2, 'curves are cut into steps');
    assert.ok(line.every((point, index) => index === 0 || Math.hypot(point[0] - line[index - 1]![0], point[1] - line[index - 1]![1]) >= 1));
  });
});
