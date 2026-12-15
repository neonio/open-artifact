/**
 * Tests of drawing on a drawing: the tools' names, the colors a drawing
 * offers and what they are called, what a screen reader hears about the
 * edits, when the edits show, and which lines get a paper edge on a dark
 * board.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decodeSvgDataUrl, drawingFillShapes, drawingLayersOf, encodeReplaySamples, svgToBase64DataUrl, type BoardElement, type DrawingStroke } from '@openartifactsai/whiteboard-core';
import {
  colorShapeAt,
  drawingLayerSeats,
  drawingPalette,
  editsDescription,
  editsShown,
  eraserAimAt,
  erasedMessage,
  layerCovers,
  layerIdAt,
  layerUnders,
  paintColorName,
  paintToolName,
  paintUnder,
  paletteColorName,
  pictureCutAt,
  pointOnLayer,
  shapeColorMessage,
  shapeLabel,
  startingColor,
  strokeAddedMessage,
  strokeGroups,
  drawingPaintPasses,
  strokeOnLayer,
  visibleColorShapes,
  whereOnDrawing,
} from '../src/lib/drawing-paint.ts';
import { LINE_EDGE, edgesLinesInHand, overlapsAnyBox, styledDrawingBoxes } from '../src/lib/line-edges.ts';

function stroke(points: readonly (readonly number[])[], fields: Partial<DrawingStroke> = {}): DrawingStroke {
  return { tool: 'pencil', style: 'comic', size: 1, color: '#3f7fbf', unit: 1, zoom: 1, seed: 7, points: encodeReplaySamples(points), ...fields };
}

describe('drawing on a drawing: names', () => {
  it('names the four tools, the marker a brush on watercolor', () => {
    assert.deepEqual(
      (['line', 'pencil', 'fill', 'away'] as const).map((tool) => paintToolName(tool, 'comic')),
      ['Pen', 'Crayon', 'Marker', 'Eraser'],
    );
    assert.equal(paintToolName('fill', 'watercolor'), 'Brush');
  });

  it('says what a stroke or an eraser did, and on which layer', () => {
    assert.equal(strokeAddedMessage(), 'Stroke added');
    assert.equal(strokeAddedMessage('Sky'), 'Stroke added to Sky');
    assert.equal(erasedMessage(), 'Erased part of the drawing');
    assert.equal(erasedMessage('Sky'), 'Erased from Sky');
  });

  it('calls colors by the nearest name, numbering repeats', () => {
    assert.equal(paintColorName('ink'), 'Ink');
    assert.equal(paintColorName('#3f7fbf'), 'Blue');
    assert.equal(paintColorName('#d62828'), 'Red');
    const palette = ['#3f7fbf', '#2a60c0', '#ffffff', 'ink'];
    assert.equal(paletteColorName('#3f7fbf', palette), 'Blue');
    assert.equal(paletteColorName('#2a60c0', palette), 'Blue 2');
    assert.equal(shapeLabel('#2a60c0', palette), 'Shape, Blue 2');
    assert.equal(shapeLabel('#ffffff', palette, 'Sky'), 'Shape in Sky, White');
    assert.equal(shapeColorMessage('#ffffff', palette), 'Shape color: White');
  });
});

describe('drawing on a drawing: palette', () => {
  it('takes the drawing\u2019s own colors, the larger and more colorful first, then white and the ink', () => {
    const palette = drawingPalette(
      [
        { color: '#3f7fbf', area: 400 },
        { color: '#d62828', area: 900 },
        { color: '#fafafa', area: 10000 },
        { color: '#111111', area: 10000 },
      ],
      'comic',
      false,
    );
    assert.deepEqual(palette, ['#d62828', '#3f7fbf', '#d97757', '#ffffff', 'ink']);
  });

  it('leaves out colors close to one already taken and pads with stock colors', () => {
    const palette = drawingPalette(
      [
        { color: '#3f7fbf', area: 900 },
        { color: '#4080c0', area: 100 },
      ],
      'comic',
      false,
    );
    assert.deepEqual(palette, ['#3f7fbf', '#d97757', '#e8b93e', '#ffffff', 'ink']);
  });

  it('offers paper white only, the ink only on watercolor, blueprint and dark boards, and no drawing colors on blueprint', () => {
    assert.equal(drawingPalette([], 'paper', false).at(-1), '#ffffff');
    assert.ok(!drawingPalette([], 'paper', false).includes('ink'));
    assert.equal(drawingPalette([], 'watercolor', false).at(-1), 'ink');
    assert.ok(!drawingPalette([], 'comic', true).includes('#ffffff'));
    assert.deepEqual(drawingPalette([{ color: '#d62828', area: 900 }], 'blueprint', false), ['#d97757', '#3f7fbf', '#e8b93e', 'ink']);
  });

  it('starts the pen and blueprint tools on the ink, the others on the first color', () => {
    const palette = ['#d62828', '#ffffff', 'ink'];
    assert.equal(startingColor('line', 'comic', palette), 'ink');
    assert.equal(startingColor('pencil', 'comic', palette), '#d62828');
    assert.equal(startingColor('fill', 'blueprint', palette), 'ink');
    assert.equal(startingColor('line', 'paper', ['#d62828', '#ffffff']), '#d62828');
  });
});

describe('drawing on a drawing: reachable shapes', () => {
  const size = [100, 100] as const;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
    '<g id="bottom"><rect width="20" height="20" fill="#ff0000"/><rect x="75" y="75" width="20" height="20" fill="#444444"/></g>' +
    '<g id="top" transform="translate(10 10)"><rect x="-10" y="-10" width="20" height="20" fill="#00ff00"/></g></svg>';
  const image = { src: svgToBase64DataUrl(svg), w: 100, h: 100 };
  const shapes = drawingFillShapes(svg);
  const [back, far, top] = shapes;

  it('leaves covered and cropped shapes out of the list and keeps navigation order', () => {
    assert.deepEqual(visibleColorShapes(image, size, shapes), [far, top]);
    assert.deepEqual(visibleColorShapes({ ...image, crop: { zoom: 2, x: 0, y: 0 } }, size, shapes), [top]);
    assert.deepEqual(visibleColorShapes(image, size, [back!]), [back]);
  });

  it('lists and picks through the rubbed-out part of a transformed layer', () => {
    const erased = { ...image, brushed: { a: stroke([[0, 0]], { layer: 'top', tool: 'away' }) } };
    assert.deepEqual(visibleColorShapes(erased, size, shapes), [back, far]);
    assert.equal(colorShapeAt(erased, shapes, [10, 10]), back);
    assert.equal(colorShapeAt(image, shapes, [10, 10]), top);
  });

  it('still lets the pointer hit a sliver between keyboard probes', () => {
    const slim = drawingFillShapes(svg.replace('x="-10" y="-10"', 'x="-9" y="-10"'));
    assert.deepEqual(visibleColorShapes(image, size, slim), slim.slice(1));
    assert.equal(colorShapeAt(image, slim, [0.5, 10]), slim[0]);
  });

  it('stops probing at the time limit, retaining the frontmost shapes first', () => {
    let time = 0;
    assert.deepEqual(visibleColorShapes(image, size, shapes, () => (time += 50)), [top]);
  });
});

describe('drawing on a drawing: screen reader text', () => {
  const frame = [0, 0, 300, 300] as const;

  it('says where a box lies, by thirds, or across the drawing', () => {
    assert.equal(whereOnDrawing([10, 10, 40, 40], frame, 0), 'At the top left.');
    assert.equal(whereOnDrawing([130, 130, 170, 170], frame, 0), 'In the middle.');
    assert.equal(whereOnDrawing([260, 130, 290, 170], frame, 0), 'On the right.');
    assert.equal(whereOnDrawing([0, 0, 250, 40], frame, 0), 'Across the drawing.');
    assert.equal(whereOnDrawing([260, 130, 290, 170], frame, 180), 'On the left.');
  });

  it('counts drawn strokes, says where or on which layer, and that parts are erased', () => {
    const one = { a: stroke([[20, 20], [40, 40]]) };
    assert.equal(editsDescription(one, frame, 0, () => undefined), 'Edits: 1 stroke. At the top left.');
    const layered = { a: stroke([[20, 20], [40, 40]], { layer: 'sky' }), b: stroke([[250, 250], [260, 260]], { layer: 'sky' }) };
    assert.equal(editsDescription(layered, frame, 0, (id) => (id === 'sky' ? 'Sky' : undefined)), 'Edits: 2 strokes. On Sky.');
    const erased = { a: stroke([[20, 20], [40, 40]]), b: stroke([[10, 10], [280, 280]], { tool: 'away' }) };
    assert.equal(editsDescription(erased, frame, 0, () => undefined), 'Edits: 1 stroke. At the top left. Parts are erased.');
    assert.equal(editsDescription({ b: stroke([[10, 10], [20, 20]], { tool: 'away' }) }, frame, 0, () => undefined), 'Parts are erased.');
  });

  it('leaves out strokes outside the frame or on a layer the drawing no longer has', () => {
    const strokes = { a: stroke([[500, 500], [520, 520]]), b: stroke([[20, 20], [40, 40]], { layer: 'gone' }) };
    assert.equal(editsDescription(strokes, frame, 0, () => undefined), '');
  });
});

describe('drawing on a drawing: showing the edits', () => {
  const brushed = { a: stroke([[1, 1], [2, 2]]) };

  it('shows them unless hidden, paused or empty, only the cuts in a frame capture, and nothing without wet paint', () => {
    assert.equal(editsShown({ brushed }, false, true, false), 'all');
    assert.equal(editsShown({ brushed, brushedOff: true }, false, true, false), 'none');
    assert.equal(editsShown({ brushed }, true, true, false), 'none');
    assert.equal(editsShown({ brushed: {} }, false, true, false), 'none');
    assert.equal(editsShown({ brushed }, false, true, true), 'cuts');
    assert.equal(editsShown({ brushed }, false, false, false), 'none');
  });
});

describe('drawing on a drawing: paper edges on a dark board', () => {
  const svg = 'data:image/svg+xml;base64,PHN2Zy8+';
  const elements: BoardElement[] = [
    { type: 'image', id: 'd1', x: 0, y: 0, w: 100, h: 100, src: svg, style: 'comic' },
    { type: 'image', id: 'd2', x: 300, y: 0, w: 100, h: 100, src: svg, style: 'plain' },
    { type: 'image', id: 'd3', x: 600, y: 0, w: 100, h: 100, src: svg },
  ];

  it('counts only styled drawings, and none on a light board', () => {
    assert.deepEqual(styledDrawingBoxes(elements, 'dark'), [{ x: 0, y: 0, w: 100, h: 100 }]);
    assert.deepEqual(styledDrawingBoxes(elements, 'light'), []);
    assert.equal(styledDrawingBoxes(elements, 'dark'), styledDrawingBoxes(elements, 'dark'));
  });

  it('edges lines over them, not ones that only touch', () => {
    const boxes = styledDrawingBoxes(elements, 'dark');
    assert.ok(overlapsAnyBox({ x: 50, y: 50, w: 200, h: 10 }, boxes));
    assert.ok(!overlapsAnyBox({ x: 100, y: 0, w: 50, h: 50 }, boxes));
    assert.ok(!overlapsAnyBox({ x: 310, y: 10, w: 20, h: 20 }, boxes));
    assert.equal(LINE_EDGE, 1.5);
  });

  it('edges lines being drawn whenever a styled drawing is on a dark board', () => {
    assert.equal(edgesLinesInHand(elements, 'dark'), true);
    assert.equal(edgesLinesInHand(elements, 'light'), false);
    assert.equal(edgesLinesInHand(elements.slice(1), 'dark'), false);
  });
});

describe('drawing on a drawing: layers', () => {
  const src = svgToBase64DataUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 240">' +
      '<g id="sky"><rect width="400" height="120" fill="#bfdbfe"/></g>' +
      '<g id="hill" transform="translate(10 20)"><path d="M0 240 L0 140 Q200 40 400 140 L400 240 Z" fill="#16a34a"/></g>' +
      '<g id="sun"><circle cx="300" cy="70" r="30" fill="#facc15"/></g></svg>',
  );

  it('knows where each shown layer stands, and keeps points in its own units', () => {
    const seats = drawingLayerSeats(src);
    assert.deepEqual([...seats.keys()], ['sky', 'hill', 'sun']);
    assert.deepEqual(seats.get('hill'), { n: 1, place: [1, 0, 0, 1, 10, 20] });
    assert.deepEqual(pointOnLayer([110, 70], seats.get('hill')!.place), [100, 50]);
    assert.deepEqual(pointOnLayer([3, 4], [2, 0, 0, 2, 1, 2]), [1, 1]);
  });

  it('keeps a stroke on a grown layer thinner in its units, so it looks as drawn', () => {
    assert.deepEqual(strokeOnLayer({ unit: 1, zoom: 1 }, [2, 0, 0, 2, 5, 5]), { unit: 0.5, zoom: 2 });
    const same = { unit: 1, zoom: 1 };
    assert.equal(strokeOnLayer(same, [1, 0, 0, 1, 10, 20]), same);
  });

  it('finds whose paint lies under a point, newest first, on the whole drawing or on a layer where it stands', () => {
    const seats = drawingLayerSeats(src);
    const brushed = {
      a: stroke([[100, 50], [200, 50]], { layer: 'hill', tool: 'line', size: 1, unit: 1 }),
      b: stroke([[0, 200], [50, 200]], { tool: 'line', size: 1, unit: 1 }),
      c: stroke([[0, 0], [400, 240]], { tool: 'away', size: 0, unit: 1 }),
    };
    assert.equal(paintUnder(brushed, seats, [160, 70]), 'hill');
    assert.equal(paintUnder(brushed, seats, [160, 50]), undefined);
    assert.equal(paintUnder(brushed, seats, [25, 201]), null);
    assert.equal(paintUnder(brushed, seats, [300, 10]), undefined);
  });

  it('spares a picture while rubbing out paint, then reaches the picture on the next press', () => {
    const seats = drawingLayerSeats(src);
    const a = stroke([[100, 50], [200, 50]], { tool: 'line', layer: 'hill' });
    const b = stroke([[150, 10], [150, 70]], { tool: 'away', layer: 'hill', spares: true });
    assert.deepEqual(eraserAimAt({ src, brushed: { a } }, seats, [160, 70], 'hill'), { layer: undefined, spares: true });
    assert.deepEqual(eraserAimAt({ src, brushed: { a } }, seats, [160, 70], 'sky'), { layer: undefined, spares: false });
    assert.deepEqual(eraserAimAt({ src, brushed: { a, b } }, seats, [160, 70], 'hill'), { layer: undefined, spares: false });
    assert.equal(paintUnder({ a, b }, seats, [160, 70]), undefined);
    assert.equal(paintUnder({ a, b, c: a }, seats, [160, 70]), 'hill');
    const plain = { src: '', brushed: { a: stroke([[0, 0], [10, 10]]) } };
    assert.deepEqual(eraserAimAt(plain, new Map(), [5, 5]), { layer: undefined, spares: true });
  });

  it('keeps strokes on lower layers when only the paint on top was rubbed out', () => {
    const seats = drawingLayerSeats(src);
    const a = stroke([[20, 20]], { layer: 'sky' });
    const b = stroke([[20, 20]]);
    const c = stroke([[20, 20]], { tool: 'away', spares: true });
    assert.equal(paintUnder({ a, b }, seats, [20, 20]), null);
    assert.equal(paintUnder({ a, b, c }, seats, [20, 20]), 'sky');
  });

  it('aims through a hole and at a line without a fill', () => {
    const cut = stroke([[300, 70]], { tool: 'away', layer: 'sun' });
    assert.equal(layerIdAt({ src }, [300, 70]), 'sun');
    assert.equal(layerIdAt({ src, brushed: { a: cut } }, [300, 70]), 'sky');
    const line = svgToBase64DataUrl('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g id="sky"><rect width="100" height="100" fill="#1188ee"/></g><g id="line"><path d="M0 20L80 20" fill="none" stroke="#ff0000" stroke-width="5"/></g></svg>');
    assert.equal(layerIdAt({ src: line }, [50, 20]), 'line');
  });

  it('counts only visible edits after a layer moves or is hidden', () => {
    const seats = drawingLayerSeats(src);
    const a = stroke([[100, 50], [200, 50]], { layer: 'hill' });
    const b = stroke([[160, 70]], { layer: 'hidden' });
    assert.equal(editsDescription({ a, b }, [140, 60, 170, 90], 0, (id) => id, seats), 'Edits: 1 stroke. On hill.');
    assert.equal(editsDescription({ a, b }, [140, 40, 170, 55], 0, (id) => id, seats), '');
  });

  it('keeps white crayon above a watercolor wash and cuts through both with the eraser', () => {
    const line = [[5, 10], [90, 10]];
    const passes = drawingPaintPasses([
      ['a', stroke(line, { style: 'watercolor', tool: 'fill' })],
      ['b', stroke(line, { style: 'watercolor', tool: 'pencil', color: '#ffffff' })],
      ['c', stroke(line, { tool: 'away' })],
    ], new Map());
    assert.deepEqual(passes.map(({ multiply, entries }) => [multiply, entries.map(([key]) => key)]), [[true, ['a', 'c']], [false, ['b', 'c']]]);
  });

  it('lays each layer\u2019s strokes in layer order, then the whole drawing\u2019s, with the whole drawing\u2019s eraser in each', () => {
    const brushed: [string, DrawingStroke][] = [
      ['a', stroke([[0, 0], [10, 10]], { layer: 'sun' })],
      ['b', stroke([[0, 0], [10, 10]])],
      ['c', stroke([[0, 0], [10, 10]], { layer: 'hill' })],
      ['d', stroke([[0, 0], [10, 10]], { tool: 'away' })],
      ['e', stroke([[0, 0], [10, 10]], { layer: 'gone' })],
      ['f', stroke([[0, 0], [10, 10]], { layer: 'sky', tool: 'away' })],
    ];
    const groups = strokeGroups(brushed, drawingLayerSeats(src));
    assert.deepEqual(
      groups.map((group) => [group.layer ?? '-', group.entries.map(([key]) => key).join('')]),
      [
        ['hill', 'cd'],
        ['sun', 'ad'],
        ['-', 'bd'],
      ],
    );
  });

  it('shows the drawing without a layer where that layer alone was rubbed out, and covers a layer\u2019s strokes with the layers above', () => {
    const element = {
      src,
      brushed: {
        a: stroke([[0, 0], [10, 10]], { layer: 'hill', tool: 'away' }),
        b: stroke([[0, 0], [10, 10]], { tool: 'away' }),
        c: stroke([[0, 0], [10, 10]], { layer: 'hill' }),
        d: stroke([[0, 0], [10, 10]], { layer: 'sun' }),
      },
    };
    const unders = layerUnders(element);
    assert.deepEqual(unders.map((under) => [under.layer, under.reveal.length, under.remove.length]), [['hill', 1, 1]]);
    const hidden = (data: string): string[] => (drawingLayersOf(decodeSvgDataUrl(data) ?? '') ?? []).filter((layer) => layer.hidden).map((layer) => layer.id);
    assert.deepEqual(hidden(unders[0]!.src), ['hill']);
    const covers = layerCovers(element);
    assert.deepEqual(covers.map((cover) => cover.layer), ['hill']);
    assert.deepEqual(hidden(covers[0]!.src), ['sky', 'hill']);
  });

  it('leaves both layers cut where their eraser paths cross, including on a moved layer', () => {
    const a = stroke([[100, 10], [100, 180]], { tool: 'away', layer: 'sky', size: 0 });
    const b = stroke([[0, 95], [300, 95]], { tool: 'away', layer: 'hill', size: 0 });
    const c = stroke([[150, 115]], { tool: 'away', size: 0 });
    const pieces = layerUnders({ src, brushed: { a, b, c } });
    const seats = drawingLayerSeats(src);
    const visible = (at: readonly [number, number]): string[] => {
      const reaches = (paths: readonly DrawingStroke[]) => paths.some((path) => pictureCutAt({ path }, seats, at, path.layer));
      return pieces.flatMap((part) => {
        if (!reaches(part.reveal) || reaches(part.remove)) return [];
        return (drawingLayersOf(decodeSvgDataUrl(part.src) ?? '') ?? []).map((layer) => layer.id);
      });
    };
    assert.deepEqual(visible([100, 115]), ['sun']);
    assert.deepEqual(visible([100, 60]), ['hill', 'sun']);
    assert.deepEqual(visible([200, 115]), ['sky', 'sun']);
    assert.deepEqual(visible([150, 115]), []);
  });

  it('keeps neighboring uncut layers together instead of making a picture per combination', () => {
    const ids = Array.from({ length: 20 }, (_, n) => 'layer' + n);
    const body = ids.map((id) => `<g id="${id}"><rect width="50" height="50" fill="#cc4444"/></g>`).join('');
    const source = svgToBase64DataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 50">${body}</svg>`);
    const cuts = ids.map((layer) => stroke([[10, 10]], { tool: 'away', layer }));
    assert.equal(layerUnders({ src: source, brushed: { a: cuts[1]!, b: cuts[16]! } }).length, 5);
    assert.equal(layerUnders({ src: source, brushed: Object.fromEntries(cuts.entries()) }).length, ids.length);
  });
});
