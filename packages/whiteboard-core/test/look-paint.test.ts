/**
 * Tests of the painted looks (draft, marker, watercolor, paper): the size of a
 * painting, that it is the same every time, what makes a drawing too much
 * to paint, and the ink outlines given to drawings made of fills alone.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { drawnWithFillsAlone, outlineLoneFills } from '../src/drawn-svg/look-fill-outlines.ts';
import { readLookMarks } from '../src/drawn-svg/look-marks.ts';
import { drawingViewBox } from '../src/drawn-svg/looks.ts';
import { parseSvgTree, XmlElement } from '../src/drawn-svg/xml.ts';
import { paintDrawingLook } from '../src/look-paint/index.ts';

const LOOKS = ['marker', 'watercolor', 'paper', 'draft'] as const;
const OPEN = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 240' stroke='currentColor' fill='none' stroke-width='3'>";
const shapes = `${OPEN}<rect x='20' y='20' width='110' height='80' fill='#c0573e'/><path d='M170 30 L280 100'/><circle cx='75' cy='170' r='45' fill='#5a8fd0' stroke='none'/><path d='M170 200 Q220 120 280 200' stroke-width='6'/></svg>`;

function tree(svg: string): XmlElement {
  const root = parseSvgTree(svg);
  assert.ok(root instanceof XmlElement, `unreadable: ${String(root)}`);
  return root;
}

const paint = (svg: string, look: (typeof LOOKS)[number], px: number, dark = false) => paintDrawingLook(tree(svg), new Set(), look, px, dark);

/** How many pixels of two paintings of one size differ. */
function differing(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let count = 0;
  for (let index = 0; index < a.length; index += 4) if (a[index] !== b[index] || a[index + 1] !== b[index + 1] || a[index + 2] !== b[index + 2] || a[index + 3] !== b[index + 3]) count++;
  return count;
}

describe('paintDrawingLook', () => {
  it('lays a textured draft wash, leaving screen sketches to their SVG renderer', () => {
    const rect = `${OPEN}<rect x="30" y="30" width="240" height="180" fill="#3f6cab" stroke="none"/></svg>`;
    const painted = paint(rect, 'draft', 300);
    assert.ok(painted);
    const reds = new Set<number>();
    for (let y = 55; y < 165; y++) {
      for (let x = 75; x < 225; x++) {
        const offset: number = (y * painted.wide + x) * 4;
        assert.equal(painted.rgba[offset + 3], 255);
        reds.add(painted.rgba[offset]!);
      }
    }
    assert.ok(reds.size > 20, 'streaks of stronger and weaker pigment');
    assert.equal(paint(rect.replace('<svg ', '<svg data-look="clean" '), 'draft', 300), undefined);
  });

  it('carries broad draft strokes just outside the contour and leaves a window open', () => {
    const window = `${OPEN}<path fill-rule="evenodd" fill="#236ca2" stroke="none" d="M36 38H264V202H36Z M104 90H196V150H104Z"/></svg>`;
    const picture = paint(window, 'draft', 300);
    assert.ok(picture);
    let pastEdge = 0;
    for (let y = 0; y < picture.tall; y++) {
      for (let x = 0; x < picture.wide; x++) {
        const alpha: number = picture.rgba[(y * picture.wide + x) * 4 + 3]!;
        if (x > 126 && x < 174 && y > 111 && y < 129) assert.equal(alpha, 0, 'the middle of the hole stays clear');
        if (x < 33 || x > 267 || y < 35 || y > 205) {
          if (alpha > 20) pastEdge++;
          if (x < 12 || x > 287 || y < 10 || y > 229) assert.equal(alpha, 0, 'strokes stay near their contour');
        }
      }
    }
    assert.ok(pastEdge > 30, 'some sweeps cross the outline');
  });

  it('paints the asked width, in the drawing’s proportions', () => {
    for (const look of LOOKS) {
      const painting = paint(shapes, look, 300);
      assert.ok(painting, look);
      assert.deepEqual([painting.wide, painting.tall], [300, 240], look);
      assert.equal(painting.rgba.length, 300 * 240 * 4);
    }
    const long = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 600 150' fill='none' stroke='currentColor'><rect x='20' y='30' width='560' height='90' fill='#7fb36a'/></svg>`;
    const painting = paint(long, 'marker', 400);
    assert.deepEqual(painting && [painting.wide, painting.tall], [400, 100]);
  });

  it('paints the same pixels every time', () => {
    for (const look of LOOKS)
      for (const dark of [false, true]) {
        const [first, again] = [paint(shapes, look, 200, dark), paint(shapes, look, 200, dark)];
        assert.ok(first && again);
        assert.equal(differing(first.rgba, again.rgba), 0, `${look} ${dark ? 'dark' : 'light'}`);
      }
  });

  it('paints each look its own way, and differently on a dark board', () => {
    const [marker, watercolor, paper] = LOOKS.map((look) => paint(shapes, look, 200)!);
    assert.ok(differing(marker!.rgba, watercolor!.rgba) > 5_000);
    assert.ok(differing(marker!.rgba, paper!.rgba) > 5_000);
    assert.ok(differing(watercolor!.rgba, paper!.rgba) > 5_000);
    for (const look of LOOKS) assert.ok(differing(paint(shapes, look, 200)!.rgba, paint(shapes, look, 200, true)!.rgba) > 100, look);
  });

  it('leaves the board bare where nothing is drawn, but lays watercolor on a sheet on a dark board', () => {
    const alphaAt = (painting: { rgba: Uint8ClampedArray; wide: number }, x: number, y: number) => painting.rgba[(y * painting.wide + x) * 4 + 3];
    for (const look of LOOKS) assert.equal(alphaAt(paint(shapes, look, 300)!, 150, 120), 0, look);
    assert.equal(alphaAt(paint(shapes, 'marker', 300, true)!, 150, 120), 0);
    assert.ok(alphaAt(paint(shapes, 'watercolor', 300, true)!, 150, 120)! > 200);
  });

  it('paints nothing for a drawing too busy or too thin to paint', () => {
    const dots = Array.from({ length: 401 }, (_, index) => `<circle cx='${String(10 + (index % 20) * 14)}' cy='${String(10 + Math.floor(index / 20) * 11)}' r='3' fill='#c0573e'/>`).join('');
    assert.equal(paint(`${OPEN}${dots}</svg>`, 'marker', 300), undefined);
    const strip = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1300 100' fill='none' stroke='currentColor'><rect x='0' y='0' width='1300' height='100' fill='#c0573e'/></svg>`;
    assert.equal(paint(strip, 'paper', 300), undefined);
    assert.equal(paint(`${OPEN}<path d='M10 10 L290 230' stroke-width='300'/></svg>`, 'marker', 300), undefined);
  });
});

describe('outlineLoneFills', () => {
  const fills = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 240' stroke='none'><rect x='20' y='20' width='200' height='150' fill='#e9d8b8'/><rect x='60' y='60' width='40' height='40' fill='#eadabb'/><circle cx='250' cy='60' r='30' fill='#f2b33d' fill-opacity='0.5'/><rect x='120' y='60' width='60' height='60' fill='#6b4a35'/></svg>";

  it('outlines each solid fill in ink, but not a patch of the paint under it or a faint fill', () => {
    const root = tree(fills);
    assert.equal(drawnWithFillsAlone(root), true);
    const read = readLookMarks(root, drawingViewBox(root)!, new Set(), new Set());
    assert.ok(read);
    const outlined = outlineLoneFills(read.marks, 300);
    assert.equal(outlined.length, 4);
    const [wall, patch, faint, door] = outlined;
    assert.ok(wall!.stroke && door!.stroke, 'solid fills get an outline');
    assert.equal(patch!.stroke, undefined, 'a patch of the same paint keeps none');
    assert.equal(faint!.stroke, undefined, 'a faint fill keeps none');
    assert.equal(wall!.stroke!.width, door!.stroke!.width);
  });

  it('leaves a drawing with strokes of its own as read', () => {
    assert.equal(drawnWithFillsAlone(tree(shapes)), false);
  });
});
