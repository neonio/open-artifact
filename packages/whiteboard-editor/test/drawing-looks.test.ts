/**
 * Tests of drawing looks in the editor: which looks are painted, the zoom
 * steps and pixel sizes they are painted at, their cache keys, and drawings
 * rewritten in a look.
 */

import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { describe, it } from 'node:test';
import { paintDrawingLook } from '@openartifactsai/whiteboard-core';
import { BLUEPRINT_PALETTES, GRAPHITE_INK, decodeSvgDataUrl, type BoardElement, type ImageElement, DRAWING_LOOK_TONES, DRAWING_STYLES, svgToBase64DataUrl, UNREADABLE_DRAWING_SVG } from '@openartifactsai/whiteboard-core';
import { applyLookToDrawnSvg, applyPenToDrawnSvg, drawnImagePenFor, drawnImageSrc, drawnImageSrcForPen, drawnPenScheme, parseRestylableDrawnSvg } from '../src/export/drawn-svg.ts';
import { drawingLookScale, drawingSourceId, isRasterLook, LOOK_SCALE_RANGE, lookPaintKey, lookPaintKeySource, lookPaintSize, MAX_LOOK_PX } from '../src/lib/drawing-looks.ts';
import { canvasReadsBackFaithfully, type ProbeContext } from '../src/lib/canvas-probe.ts';
import { paintLooksForExport, requestDrawingLook, startDrawingLooks } from '../src/services/drawing-looks.ts';

const SVG_OPEN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" fill="none" stroke="currentColor" stroke-width="2">';
const drawing = `${SVG_OPEN}<rect x="20" y="20" width="80" height="50" fill="#3b82f6"/><path d="M110 20L180 80"/></svg>`;
const src = svgToBase64DataUrl(drawing);

/** A canvas stand-in that gives back what was put, each channel shifted by `noise`. */
function probeCanvas(noise: number): ProbeContext {
  let stored = new Uint8ClampedArray(0);
  const image = (data: ImageData['data'], width: number, height: number): ImageData => ({ data, width, height, colorSpace: 'srgb' });
  return {
    createImageData: (width, height) => image(new Uint8ClampedArray(width * height * 4), width, height),
    putImageData: (data) => void (stored = Uint8ClampedArray.from(data.data)),
    getImageData: (_x, _y, width, height) => image(stored.map((value, index) => value + (index % 7 === 3 ? noise : 0)), width, height),
  };
}

describe('canvasReadsBackFaithfully', () => {
  it('trusts a canvas that gives its pixels back within a small error', () => {
    assert.equal(canvasReadsBackFaithfully(probeCanvas(0)), true);
    assert.equal(canvasReadsBackFaithfully(probeCanvas(16)), true);
  });

  it('turns down a canvas that adds noise, or cannot be read', () => {
    assert.equal(canvasReadsBackFaithfully(probeCanvas(17)), false);
    assert.equal(canvasReadsBackFaithfully({ ...probeCanvas(0), getImageData: () => { throw new Error('blocked'); } }), false);
  });
});

describe('isRasterLook', () => {
  it('paints draft, marker, watercolor and paper', () => {
    assert.deepEqual(DRAWING_STYLES.filter(isRasterLook).sort(), ['draft', 'marker', 'paper', 'watercolor']);
  });
});

it('paints draft layers for the board and export and keeps clean sketches as SVG', async (t) => {
  // Keep the RGBA bytes in the blob so the test can inspect the pixels without a PNG decoder.
  class Canvas {
    context = probeCanvas(0);
    getContext() { return this.context; }
    async convertToBlob() {
      const pixels = this.context.getImageData(0, 0, 1, 1).data;
      return new Blob([Uint8Array.from(pixels)]);
    }
  }
  class Pixels {
    data: Uint8ClampedArray;
    constructor(bytes: Uint8ClampedArray) { this.data = bytes; }
  }
  for (const [key, value] of Object.entries({ OffscreenCanvas: Canvas, ImageData: Pixels, Worker: undefined })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  t.after(startDrawingLooks());
  const svg = `${SVG_OPEN}<g id="test"><rect x="4" y="8" width="90" height="75" fill="#bd5538"/></g></svg>`;
  const image: ImageElement = { id: 'a', type: 'image', x: 0, y: 0, w: 200, h: 100, src: svgToBase64DataUrl(svg), style: 'draft' };
  const clean = { ...image, id: 'b', src: svgToBase64DataUrl(svg.replace('<svg ', '<svg data-look="clean" ')) };
  const source = parseRestylableDrawnSvg(svg);
  assert.ok(source && source.layers.length);
  const check = async (url: string | undefined, width: number) => {
    const blob = url && resolveObjectURL(url);
    const painting = paintDrawingLook(source.root, source.shut, 'draft', width, false, source.layers);
    assert.ok(blob && painting && painting.rgba.some((channel) => channel > 0));
    assert.deepEqual(new Uint8ClampedArray(await blob.arrayBuffer()), painting.rgba);
  };
  await check(await requestDrawingLook({ ...image, look: 'draft', scheme: 'light', scale: 1 }), 200);
  const exported = await paintLooksForExport([image, clean], 'light', 2);
  try {
    assert.deepEqual([...exported.looks.keys()], ['a']);
    await check(exported.looks.get('a'), 400);
  } finally {
    exported.release();
  }
  assert.equal(exported.looks.size, 0);
});

describe('drawingLookScale', () => {
  it('steps up to the next power of two of zoom times pixel ratio', () => {
    assert.equal(drawingLookScale(1, 1), 1);
    assert.equal(drawingLookScale(1.1, 1), 2);
    assert.equal(drawingLookScale(0.6, 2), 2);
    assert.equal(drawingLookScale(0.3, 1), 0.5);
  });

  it('stays within its range', () => {
    assert.equal(drawingLookScale(0.01, 1), LOOK_SCALE_RANGE.min);
    assert.equal(drawingLookScale(40, 2), LOOK_SCALE_RANGE.max);
    assert.equal(drawingLookScale(0, 1), LOOK_SCALE_RANGE.min);
  });
});

describe('lookPaintSize', () => {
  it('is the element size at the scale', () => {
    assert.deepEqual(lookPaintSize(300, 150, 2), { width: 600, height: 300, scale: 2 });
  });

  it('halves the scale until the painting fits', () => {
    const size = lookPaintSize(1500, 500, 4);
    assert.ok(Math.max(size.width, size.height) <= MAX_LOOK_PX);
    assert.equal(size.scale, 1);
  });
});

describe('lookPaintKey', () => {
  it('names the source, look, scheme and pixel size', () => {
    const key = lookPaintKey(src, 'watercolor', 'dark', 400, 200);
    assert.equal(key, `${drawingSourceId(src)}|watercolor|dark|400x200`);
    assert.equal(lookPaintKeySource(key), drawingSourceId(src));
  });

  it('differs for every part', () => {
    const keys = new Set([
      lookPaintKey(src, 'watercolor', 'light', 400, 200),
      lookPaintKey(src, 'paper', 'light', 400, 200),
      lookPaintKey(src, 'watercolor', 'dark', 400, 200),
      lookPaintKey(src, 'watercolor', 'light', 800, 400),
      lookPaintKey(svgToBase64DataUrl(drawing.replace('#3b82f6', '#ef4444')), 'watercolor', 'light', 400, 200),
    ]);
    assert.equal(keys.size, 5);
  });
});

describe('drawings in a look', () => {
  it('draws draft differently from plain for the same source, on the board', () => {
    const plain = applyLookToDrawnSvg(drawing, 'plain', 'ink');
    const draft = applyLookToDrawnSvg(drawing, 'draft', 'ink');
    assert.notEqual(draft, plain);
    assert.match(draft, new RegExp(`color="${DRAWING_LOOK_TONES.draft.light.ink}"`, 'i'));
  });

  it('draws plain drawings as the board always has, with the pen', () => {
    assert.equal(applyLookToDrawnSvg(drawing, 'plain', 'ink'), applyPenToDrawnSvg(drawing, 'ink'));
    assert.equal(applyLookToDrawnSvg(drawing, 'plain', 'chalk'), applyPenToDrawnSvg(drawing, 'chalk'));
    assert.equal(drawnImageSrc({ src, style: 'plain' }, 'ink'), drawnImageSrcForPen(src, 'ink'));
  });

  it('draws painted looks plain until they are painted', () => {
    for (const look of ['marker', 'watercolor', 'paper'] as const) assert.equal(applyLookToDrawnSvg(drawing, look, 'ink'), applyLookToDrawnSvg(drawing, 'plain', 'ink'));
  });

  it('draws drawings without a style, or with an unknown one, plain', () => {
    assert.equal(drawnImageSrc({ src }, 'ink'), drawnImageSrc({ src, style: 'plain' }, 'ink'));
    assert.equal(drawnImageSrc({ src, style: 'gouache' }, 'ink'), drawnImageSrc({ src, style: 'plain' }, 'ink'));
  });

  it('leaves pictures alone and draws unreadable drawings grey in every look', () => {
    assert.equal(drawnImageSrc({ src: '/_blob/photo', style: 'comic' }, 'ink'), '/_blob/photo');
    const unreadable = svgToBase64DataUrl('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>x()</script></svg>');
    for (const style of DRAWING_STYLES) assert.equal(decodeSvgDataUrl(drawnImageSrc({ src: unreadable, style }, 'ink')), UNREADABLE_DRAWING_SVG, style);
  });

  it('hatches section cuts in blueprint only', () => {
    const plan = `${SVG_OPEN}<rect class="cut" x="20" y="20" width="20" height="60" fill="#999999"/><rect x="60" y="20" width="20" height="60" fill="#999999"/></svg>`;
    const marked = svgToBase64DataUrl(plan);
    const cutHatch = `stroke="${BLUEPRINT_PALETTES.light.ink}" stroke-width="0.7" stroke-opacity="0.95"`;
    const blueprint = decodeSvgDataUrl(drawnImageSrc({ src: marked, style: 'blueprint' }, 'ink')) ?? '';
    assert.equal(blueprint.split(cutHatch).length - 1, 1);
    assert.doesNotMatch(blueprint, /\sclass=/);
    for (const style of ['plain', 'draft', 'comic'] as const) {
      const drawn = decodeSvgDataUrl(drawnImageSrc({ src: marked, style }, 'ink')) ?? '';
      assert.notEqual(drawn, UNREADABLE_DRAWING_SVG, style);
      assert.equal(drawn.includes(cutHatch), false, style);
    }
  });

  it('gives each look of the dark board its own tone', () => {
    const blueprint = (pen: 'ink' | 'chalk'): string => applyLookToDrawnSvg(drawing, 'blueprint', pen);
    assert.match(blueprint('ink'), new RegExp(`color="${BLUEPRINT_PALETTES.light.ink}"`, 'i'));
    assert.match(blueprint('chalk'), new RegExp(`color="${BLUEPRINT_PALETTES.dark.ink}"`, 'i'));
  });
});

describe('the pen of a drawing', () => {
  const drawingAt = (x: number, y: number, extra: Partial<ImageElement> = {}): ImageElement => ({ id: 'drawing', type: 'image', x, y, w: 100, h: 80, src, style: 'draft', ...extra });
  const note = (color: string): BoardElement => ({ id: 'note', type: 'note', x: 0, y: 0, w: 200, h: 200, text: '', color } as BoardElement);
  const darkBox: BoardElement = { id: 'box', type: 'shape', kind: 'rect', x: 0, y: 0, w: 200, h: 200, text: '', color: '#1f2937' };

  it('is ink on a light board and chalk on a dark one', () => {
    const image = drawingAt(500, 500);
    assert.equal(drawnImagePenFor(image, [image], 'light'), 'ink');
    assert.equal(drawnImagePenFor(image, [image], 'dark'), 'chalk');
  });

  it('turns to graphite on a dark board over a light note, a picture or a page', () => {
    const image = drawingAt(50, 50);
    assert.equal(drawnImagePenFor(image, [note('yellow'), image], 'dark'), 'graphite');
    assert.equal(drawnImagePenFor(image, [note('yellow'), image], 'light'), 'ink');
    const photo = { id: 'photo', type: 'image', x: 0, y: 0, w: 300, h: 300, src: '/_blob/photo' } as BoardElement;
    assert.equal(drawnImagePenFor(image, [photo, image], 'dark'), 'graphite');
  });

  it('keeps the chalk over a dark fill, above the plate, or for a screen sketch', () => {
    const image = drawingAt(50, 50);
    assert.equal(drawnImagePenFor(image, [darkBox, image], 'dark'), 'chalk');
    assert.equal(drawnImagePenFor(image, [note('yellow'), darkBox, image], 'dark'), 'chalk', 'a dark box over the note hides it');
    assert.equal(drawnImagePenFor(image, [image, note('yellow')], 'dark'), 'chalk', 'a note drawn above does not count');
    assert.equal(drawnImagePenFor(drawingAt(50, 50, { sketchAt: { w: 100, h: 80 } }), [note('yellow'), image], 'dark'), 'chalk');
  });

  it('does not count another styled drawing as a plate, but counts watercolor', () => {
    const image = drawingAt(50, 50);
    const under = (style: string): BoardElement => ({ id: 'under', type: 'image', x: 0, y: 0, w: 300, h: 300, src, style } as BoardElement);
    assert.equal(drawnImagePenFor(image, [under('comic'), image], 'dark'), 'chalk');
    assert.equal(drawnImagePenFor(image, [under('watercolor'), image], 'dark'), 'graphite');
  });

  it('draws graphite in its grey, as on light paper', () => {
    assert.equal(drawnPenScheme('graphite'), 'light');
    assert.match(applyPenToDrawnSvg(drawing, 'graphite'), new RegExp(`color="${GRAPHITE_INK}"`, 'i'));
    assert.match(applyLookToDrawnSvg(drawing, 'blueprint', 'graphite'), new RegExp(`color="${BLUEPRINT_PALETTES.light.ink}"`, 'i'));
  });
});

describe('layered drawings in a look', () => {
  const layered = `${SVG_OPEN}<rect x="0" y="0" width="200" height="60" fill="#dfe9f2" stroke="none"/><g id="hill"><path d="M0 80 Q100 50 200 80 L200 100 L0 100 Z" fill="#2f5d3a"/></g><g id="hut" transform="translate(30 4)"><rect x="60" y="40" width="40" height="30" fill="#e9d8b8"/></g></svg>`;

  it('keeps the layer groups when the drawing is read, though their names are dropped', () => {
    const parsed = parseRestylableDrawnSvg(layered);
    assert.ok(parsed);
    assert.equal(parsed.layers.length, 2);
    assert.ok(parsed.layers.every((layer) => layer.getAttribute('id') === null));
  });

  it('draws each moved layer in its own place', () => {
    for (const look of ['draft', 'comic', 'blueprint'] as const) {
      const out = applyLookToDrawnSvg(layered, look, 'ink');
      assert.match(out, /<g transform="matrix\(1 0 0 1 30 4\)">/, look);
    }
    assert.doesNotMatch(applyLookToDrawnSvg(layered.replace(' id="hut"', ''), 'comic', 'ink'), /<g transform="matrix\(/);
  });
});
