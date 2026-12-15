import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkBoardDocuments } from '../src/check.ts';
import { composeBoard, decomposeBoard, type DocumentValue } from '../src/codec.ts';
import {
  DRAWING_EDIT_LIMITS,
  drawingEditSummaries,
  drawingStrokeChars,
  drawingStrokesFit,
  drawingStrokeWidth,
  editedDrawingStyle,
  isDrawingStrokeKey,
  nextDrawingStrokeKey,
  normalizeDrawingStrokes,
  normalizeRecolored,
  pairedDrawingStrokeKey,
} from '../src/drawing-edits.ts';
import { changeRefills, drawingFillShapes, fillShapeAt, matchingRefills, refillDrawing, refillFor, refillsOnLayer } from '../src/drawn-svg/refill.ts';
import { duplicateSelection, removeElements } from '../src/edits.ts';
import { applyBoardDiff, diffBoardContents } from '../src/history/board-diff.ts';
import { svgToBase64DataUrl } from '../src/image-source.ts';
import { parseBoardContent } from '../src/normalize.ts';
import type { Board, BoardContent, DrawingStroke, ImageElement } from '../src/schema.ts';
import { decodeReplaySamples, encodeReplaySamples } from '../src/stroke-replay.ts';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><g id="sky"><rect x="0" y="0" width="200" height="50" fill="#88ccff"/></g><g id="ground"><rect x="0" y="50" width="200" height="50" fill="#448844"/><circle cx="100" cy="75" r="10" fill="#ffcc00"/></g></svg>';
const SRC = svgToBase64DataUrl(SVG);

const stroke = (extra: Partial<DrawingStroke> = {}): DrawingStroke => ({
  tool: 'line',
  style: 'watercolor',
  size: 1,
  color: 'ink',
  unit: 0.25,
  zoom: 1,
  seed: 42,
  points: encodeReplaySamples([
    [10, 10, 0.5, 0, 0, 0],
    [60, 30, 0.5, 16, 0, 0],
  ]),
  ...extra,
});

const drawing = (extra: Partial<ImageElement> = {}): ImageElement => ({ type: 'image', id: 'd1', x: 0, y: 0, w: 200, h: 100, src: SRC, style: 'watercolor', ...extra });
const board = (elements: BoardContent['elements']): Board => ({ title: 'B', content: { elements } });
const readBack = (documents: ReadonlyMap<string, DocumentValue>): BoardContent => parseBoardContent(composeBoard(documents).content);
const keys = (...names: string[]): (() => string) => {
  const queue = [...names];
  return () => queue.shift() ?? 'zzzz';
};

describe('strokes on a drawing', () => {
  it('packs samples so they read back', () => {
    const samples = [
      [1.25, 2.5, 0.5, 0, 0, 0],
      [3, -4, 0.75, 16, 0, 0],
    ];
    assert.deepEqual(decodeReplaySamples(encodeReplaySamples(samples)), samples);
  });

  it('keeps well-formed strokes oldest first and drops broken ones and keys', () => {
    const kept = normalizeDrawingStrokes({
      zzzzzzzzzzz1: stroke({ seed: 2 }),
      '000000000001': stroke(),
      bad: stroke(),
      '000000000002': { ...stroke(), tool: 'spray' },
      '000000000003': { ...stroke(), layer: 'x'.repeat(81), behind: 'nope' },
    });
    assert.deepEqual(Object.keys(kept ?? {}), ['000000000001', '000000000003', 'zzzzzzzzzzz1']);
    assert.equal(kept?.['000000000003']?.layer, undefined);
    assert.equal(kept?.['000000000003']?.behind, undefined);
  });

  it('reads a little more than the page writes, and no more', () => {
    const many = Object.fromEntries(Array.from({ length: 400 }, (_, index) => [index.toString(36).padStart(12, '0'), stroke()]));
    assert.equal(Object.keys(normalizeDrawingStrokes(many) ?? {}).length, 345);
    const heavy = stroke({ points: encodeReplaySamples(Array.from({ length: 1800 }, (_, index) => [index * 3.7, (index * 7.3) % 400, 0.5, index, 0, 0])) });
    const read = Object.keys(normalizeDrawingStrokes(Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`00000000000${index.toString(36)}`, heavy]))) ?? {}).length;
    assert.equal(read, Math.floor((DRAWING_EDIT_LIMITS.chars * 1.15) / drawingStrokeChars(heavy)));
  });

  it('refuses a stroke past what the page writes', () => {
    const full = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [index.toString(36).padStart(12, '0'), stroke()]));
    assert.equal(drawingStrokesFit(full), true);
    assert.equal(drawingStrokesFit(full, stroke()), false);
    assert.equal(drawingStrokesFit({}, { points: ' '.repeat(DRAWING_EDIT_LIMITS.chars) }), false);
  });

  it('names new strokes in the order they were made', () => {
    const first = nextDrawingStrokeKey(undefined, 1_000_000, () => 0.5);
    assert.equal(isDrawingStrokeKey(first), true);
    const later = nextDrawingStrokeKey({ [first]: true }, 5, () => 0);
    assert.ok(later > first, 'a key made with an earlier clock still sorts after');
    assert.notEqual(pairedDrawingStrokeKey(later), later);
  });

  it('draws a plain drawing in the style of its newest stroke', () => {
    assert.equal(editedDrawingStyle({}, 'plain'), undefined);
    assert.equal(editedDrawingStyle({ brushed: { a00000000000: stroke({ style: 'comic' }), b00000000000: stroke({ style: 'marker' }) } }, 'plain'), 'marker');
    assert.equal(editedDrawingStyle({}, 'paper'), 'paper');
  });

  it('sizes each tool by the drawing', () => {
    assert.equal(drawingStrokeWidth('watercolor', 'fill', 2, 1), 96);
    assert.equal(drawingStrokeWidth('blueprint', 'pencil', 0, 0.01), 0.1);
  });

  it('sums strokes up by where they are and on which layer', () => {
    const summary = drawingEditSummaries(
      {
        a00000000000: stroke(),
        b00000000000: stroke({ tool: 'away', layer: 'ground' }),
        c00000000000: stroke({ tool: 'away', spares: true }),
        d00000000000: stroke({ tool: 'away', layer: 'gone' }),
      },
      ['sky', 'ground'],
    );
    assert.deepEqual(summary, [
      { did: 'drew', box: [5, 5, 66, 36] },
      { did: 'erased', layer: 'ground', box: [5, 5, 66, 36] },
    ]);
  });

  it('keeps well-formed refills only, sorted', () => {
    assert.deepEqual(normalizeRecolored({ b_1_0_1: '#fff #000000', a_1_0_1: ' currentColor', bad: '#fff #000000', c_1_0_1: '#fff red' }), { a_1_0_1: ' currentColor', b_1_0_1: '#fff #000000' });
  });
});

describe('refilling shapes of a drawing', () => {
  it('reads a stored shape key across attribute ordering and color changes', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="1" y="1" width="98" height="98" fill="#ff0000"/></svg>';
    const key = '_ob4lkd_0_1';
    const records = { [key]: '#11cc22 #ff0000' };
    assert.deepEqual(matchingRefills(svg, records, false), records);
    const hidden = svg.replace('#ff0000', '#11cc22').replace('x="1" y="1"', 'y="1" x="1"');
    assert.deepEqual(matchingRefills(hidden, records, true), records);
    assert.deepEqual(matchingRefills(hidden, records, false), {});
  });

  it('takes a refill back to its first color, with undo and redo', () => {
    const sun = drawingFillShapes(SVG)[2]!;
    const records = { [sun.key]: refillFor(sun, undefined, '#ff0000')! };
    const changed = changeRefills(SVG, {}, false, {}, records);
    assert.equal(changed.svg, SVG.replace('#ffcc00', '#ff0000'));
    const red = drawingFillShapes(changed.svg)[2]!;
    assert.equal(refillFor(red, records[sun.key], '#ffcc00'), undefined);
    assert.deepEqual(changeRefills(changed.svg, records, false, records, {}), { svg: SVG, recolored: {} });
    assert.deepEqual(changeRefills(SVG, {}, true, {}, records), { svg: SVG, recolored: records });
  });

  it('does not undo, hide or clear a fill that someone else changed', () => {
    const key = drawingFillShapes(SVG)[2]!.key;
    const edits = { [key]: '#ffcc00 #ff0000' };
    const blue = SVG.replace('#ffcc00', '#0000ff');
    const later = { [key]: '#ffcc00 #0000ff' };
    assert.deepEqual(changeRefills(blue, later, false, edits, {}), { svg: blue, recolored: later });
    assert.deepEqual(changeRefills(blue, edits, false, edits, {}), { svg: blue, recolored: {} });
    assert.deepEqual(changeRefills(blue, {}, false, {}, edits), { svg: blue, recolored: {} });
    assert.deepEqual(matchingRefills(blue, edits, false), {});
    assert.equal(refillFor(drawingFillShapes(blue)[2]!, edits[key], '#112233'), '#0000ff #112233');
  });

  it('finds the shape under a point and gives it another fill', () => {
    const shapes = drawingFillShapes(SVG);
    assert.equal(shapes.length, 3);
    const sun = fillShapeAt(shapes, 100, 75);
    assert.equal(sun?.color, '#ffcc00');
    assert.equal(sun?.layer?.id, 'ground');
    assert.equal(fillShapeAt(shapes, 100, 75, 'sky'), undefined);
    const next = refillDrawing(SVG, { [sun!.key]: '#ff0000' });
    assert.match(next, /<circle cx="100" cy="75" r="10" fill="#ff0000"\/>/);
    assert.equal(refillDrawing(next, { [sun!.key]: '#ffcc00' }), SVG);
    assert.deepEqual(Object.keys(refillsOnLayer({ [sun!.key]: '#ffcc00 #ff0000' }, 'sky')), []);
    assert.deepEqual(Object.keys(refillsOnLayer({ [sun!.key]: '#ffcc00 #ff0000' }, 'ground')), [sun!.key]);
  });
});

describe('edits in documents', () => {
  const edited = drawing({ brushed: { a00000000000: stroke() }, recolored: { a_b_0_1: '#fff #000000' } });

  it('keeps edits only on SVG drawings, and hidden only with something to hide', () => {
    const content = parseBoardContent({ elements: [{ ...edited, brushedOff: true }, { ...edited, id: 'p1', src: '/_blob/0123456789abcdef0123456789abcdef' }, drawing({ id: 'd2', brushedOff: true })] });
    const [first, picture, bare] = content.elements as ImageElement[];
    assert.deepEqual([first?.brushed !== undefined, first?.brushedOff], [true, true]);
    assert.deepEqual([picture?.brushed, picture?.recolored], [undefined, undefined]);
    assert.equal(bare?.brushedOff, undefined);
  });

  it('stores edits in a paint document and a summary in the element, and reads them back', () => {
    const documents = decomposeBoard(board([edited]), undefined, undefined, keys('k1'));
    const element = documents.get('elements/d1');
    assert.deepEqual(element?.paint, { k1: true });
    assert.equal(element?.brushed, undefined);
    assert.deepEqual(element?.edits, [{ did: 'drew', box: [5, 5, 66, 36] }]);
    assert.deepEqual(documents.get('paint/d1~k1'), { brushed: edited.brushed, recolored: edited.recolored });
    const back = readBack(documents).elements[0] as ImageElement;
    assert.deepEqual([back.brushed, back.recolored, 'edits' in back], [edited.brushed, edited.recolored, false]);
    const again = decomposeBoard(board([back]), documents);
    for (const [path, value] of documents) assert.equal(again.get(path), value, `${path} is not written again`);
    assert.deepEqual(checkBoardDocuments(documents), []);
  });

  it('leaves out the summary while edits are hidden', () => {
    const documents = decomposeBoard(board([{ ...edited, brushedOff: true }]), undefined, undefined, keys('k1'));
    assert.equal(documents.get('elements/d1')?.edits, undefined);
    assert.equal(documents.get('paint/d1~k1')?.brushedOff, true);
  });

  it('gives a copy and an undone delete their own paint documents', () => {
    const documents = decomposeBoard(board([edited]), undefined, undefined, keys('k1'));
    const content = readBack(documents);
    const duplicated = duplicateSelection(content, new Set(['d1']));
    const copyId = duplicated.newIds[0]!;
    const withCopy = decomposeBoard(board(duplicated.content.elements), documents, undefined, keys('c1'));
    assert.deepEqual(withCopy.get(`paint/${copyId}~c1`)?.brushed, edited.brushed);
    const deleted = decomposeBoard(board(removeElements(content, new Set(['d1'])).elements), documents);
    assert.equal(deleted.has('paint/d1~k1'), false);
    const restored = decomposeBoard(board(content.elements), deleted, undefined, keys('u1'));
    assert.deepEqual(restored.get('paint/d1~u1')?.brushed, edited.brushed);
  });

  it('keeps edits as they are now when a step of the board is undone', () => {
    const before: BoardContent = { elements: [drawing()] };
    const moved: BoardContent = { elements: [drawing({ x: 50 })] };
    const diff = diffBoardContents(before, moved);
    assert.ok(diff !== null);
    const now: BoardContent = { elements: [drawing({ x: 50, brushed: { a00000000000: stroke() } })] };
    const undone = applyBoardDiff(now, diff, 'back').elements[0] as ImageElement;
    assert.deepEqual([undone.x, Object.keys(undone.brushed ?? {})], [0, ['a00000000000']]);
  });
});
