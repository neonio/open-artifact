/**
 * Tests of drawings drawn layer by layer in a look: which groups are its
 * layers, when it is drawn whole instead, and the vector and painted looks
 * of a layered drawing (each layer drawn in its own coordinates, then
 * placed).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { drawingLayerGroups, readLookLayers } from '../src/drawn-svg/look-layers.ts';
import { blueprintDrawnSvg, comicDrawnSvg, drawingViewBox, sketchDrawnSvg } from '../src/drawn-svg/looks.ts';
import { parseSvgTree, serializeXml, XmlElement } from '../src/drawn-svg/xml.ts';
import { paintDrawingLook } from '../src/look-paint/index.ts';
import { paintLayers, type PaintLayer } from '../src/look-paint/layers.ts';
import type { ColorScheme } from '../src/theme.ts';

const OPEN = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 240' stroke='currentColor' fill='none' stroke-width='2.5'>";
const scene = (house = 'translate(20 6)'): string =>
  `${OPEN}<rect x='0' y='0' width='300' height='150' fill='#dfe9f2' stroke='none'/><path d='M20 60 Q50 40 80 60'/>` +
  "<g id='hill'><path d='M0 200 Q150 130 300 190 L300 240 L0 240 Z' fill='#2f5d3a'/></g>" +
  `<g id='house' transform='${house}'><rect x='60' y='120' width='90' height='70' fill='#e9d8b8'/><path d='M50 124 L105 80 L160 124 Z' fill='#b4483a'/></g>` +
  "<g id='sun' transform='translate(240 50) rotate(20) scale(1.3) translate(-240 -50)'><circle cx='240' cy='50' r='18' fill='#f2b33d'/></g></svg>";
const star = (move: string): string =>
  `${OPEN}<g id='star' transform='${move}'><path d='M50 0 L62 36 L100 36 L69 58 L81 95 L50 72 L19 95 L31 58 L0 36 L38 36 Z' fill='#e0a23a'/></g></svg>`;

/** A drawing read for a look: its root and its layer groups. */
function read(svg: string): { root: XmlElement; layers: XmlElement[] } {
  const root = parseSvgTree(svg);
  assert.ok(root instanceof XmlElement, `unreadable: ${String(root)}`);
  return { root, layers: drawingLayerGroups(root, svg) };
}

const ids = (groups: readonly XmlElement[]): string[] => groups.map((group) => group.getAttribute('id') ?? '');

function layered(svg: string) {
  const { root, layers } = read(svg);
  return readLookLayers(root, drawingViewBox(root)!, new Set(), new Set(), layers, undefined);
}

describe('drawingLayerGroups', () => {
  it('takes the named groups at the top of the drawing, in order', () => {
    assert.deepEqual(ids(read(scene()).layers), ['hill', 'house', 'sun']);
  });

  it('has none when the drawing names no group, links to a part, points at a layer or runs past its closing tag', () => {
    assert.deepEqual(read(`${OPEN}<g><rect width='10' height='10'/></g></svg>`).layers, []);
    assert.deepEqual(read(scene().replace('</svg>', "<use href='#hill'/></svg>")).layers, []);
    assert.deepEqual(read(scene().replace("<path d='M20 60", "<path clip-path='url(#hill)' d='M20 60")).layers, []);
    assert.deepEqual(read(`${scene()}\n`).layers, []);
  });
});

describe('readLookLayers', () => {
  it('reads each layer in its own coordinates, the parts between layers together', () => {
    const drawing = layered(scene());
    assert.ok(drawing);
    assert.deepEqual(
      drawing.layers.map((layer) => [layer.n, layer.marks.length]),
      [
        [undefined, 2],
        [0, 1],
        [1, 2],
        [2, 1],
      ],
    );
    const house = drawing.layers[2]!;
    assert.deepEqual(house.place, [1, 0, 0, 1, 20, 6]);
    assert.equal(Math.round(house.box[0]), 49, 'the house is read where it is drawn, before its move');
  });

  it('draws the drawing whole when it is translucent, a layer is scaled too far, or the layers cover too much', () => {
    assert.equal(layered(scene().replace(`fill='none'`, `fill='none' opacity='0.8'`)), undefined);
    assert.equal(layered(star('scale(9)')), undefined);
    assert.equal(layered(star('scale(0.04)')), undefined);
    assert.equal(layered(star('translate(150 120) scale(5) translate(-50 -48)')), undefined);
    assert.ok(layered(star('translate(150 120) scale(2) translate(-50 -48)')));
  });
});

describe('layered vector looks', () => {
  const looks: Array<[string, (root: XmlElement, scheme: ColorScheme, layers: readonly XmlElement[]) => boolean]> = [
    ['draft', (root, scheme, layers) => sketchDrawnSvg(root, scheme, new Set(), layers)],
    ['comic', (root, scheme, layers) => comicDrawnSvg(root, scheme, new Set(), layers)],
    ['blueprint', (root, scheme, layers) => blueprintDrawnSvg(root, scheme, new Set(), new Set(), layers)],
  ];
  const drawn = (svg: string, look: (typeof looks)[number][1], scheme: ColorScheme, withLayers = true): string => {
    const { root, layers } = read(svg);
    assert.ok(look(root, scheme, withLayers ? layers : []));
    return serializeXml(root);
  };

  for (const [name, look] of looks)
    for (const scheme of ['light', 'dark'] as const)
      it(`${name} on a ${scheme} board places each moved layer, its references whole`, () => {
        const out = drawn(scene(), look, scheme);
        assert.ok((out.match(/<g transform="matrix\(/g) ?? []).length >= 2);
        assert.notEqual(out, drawn(scene(), look, scheme, false));
        const defined = [...out.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
        assert.equal(new Set(defined).size, defined.length, 'ids are unique');
        for (const [, id] of out.matchAll(/url\(#([^)]+)\)/g)) assert.ok(defined.includes(id), `url(#${String(id)}) is defined`);
        assert.equal(out, drawn(scene(), look, scheme), 'the same every time');
      });

  it('draws a moved layer the same, only placed elsewhere', () => {
    const inner = (svg: string): string => svg.replace(/<g transform="matrix\([^)]*\)">/g, '<g>');
    for (const [name, look] of looks)
      for (const scheme of ['light', 'dark'] as const) {
        const [here, there] = [drawn(star('translate(40 60)'), look, scheme), drawn(star('translate(140 60)'), look, scheme)];
        assert.notEqual(here, there, name);
        assert.equal(inner(here), inner(there), `${name} ${scheme}`);
      }
  });
});

describe('layered painted looks', () => {
  const paint = (svg: string, look: 'draft' | 'marker' | 'watercolor' | 'paper', px: number, dark = false) => {
    const { root, layers } = read(svg);
    return paintDrawingLook(root, new Set(), look, px, dark, layers);
  };

  it('paints a moved layer the same, only placed elsewhere', () => {
    for (const look of ['draft', 'marker', 'paper'] as const)
      for (const dark of [false, true]) {
        const [here, there] = [paint(star('translate(40 60)'), look, 300, dark), paint(star('translate(140 60)'), look, 300, dark)];
        assert.ok(here && there);
        let [same, painted] = [0, 0];
        for (let y = 0; y < here.tall; y++)
          for (let x = 0; x + 100 < here.wide; x++) {
            const [a, b] = [(y * here.wide + x) * 4, (y * here.wide + x + 100) * 4];
            if (here.rgba[a + 3] === 0 && there.rgba[b + 3] === 0) continue;
            painted++;
            if ([0, 1, 2, 3].every((channel) => here.rgba[a + channel] === there.rgba[b + channel])) same++;
          }
        assert.ok(painted > 3_000, `${look}: the star is painted`);
        assert.equal(same, painted, `${look} ${dark ? 'dark' : 'light'}`);
      }
  });

  it('paints a layered drawing the same every time, the asked width', () => {
    for (const look of ['draft', 'marker', 'watercolor', 'paper'] as const) {
      const [first, again] = [paint(scene(), look, 240), paint(scene(), look, 240)];
      assert.ok(first && again);
      assert.deepEqual([first.wide, first.tall], [240, 192]);
      assert.deepEqual(first.rgba, again.rgba, look);
    }
  });

  it('paints layers flat when one cannot be painted alone, unless a layer is skewed', () => {
    // Shrunk to 0.4, these fills are small where they are placed but cover the layer's own frame many times over.
    const sheets = (count: number, move: string): string =>
      `${OPEN}<g id='sheets' transform='${move}'>${Array.from({ length: count }, (_, index) => `<rect x='${String(index * 10)}' y='0' width='700' height='560' fill='#c0573e' stroke='none'/>`).join('')}</g></svg>`;
    const layer = (svg: string): PaintLayer[] => {
      const { root, layers } = read(svg);
      return readLookLayers(root, drawingViewBox(root)!, new Set(), new Set(), layers, undefined)!.layers.map((part) => ({ marks: part.marks, place: part.place }));
    };
    assert.ok(paintLayers(layer(sheets(1, 'scale(0.4)')), [300, 240], 'paper', 300, false), 'one sheet is painted as a layer');
    assert.equal(paintLayers(layer(sheets(2, 'scale(0.4)')), [300, 240], 'paper', 300, false), undefined, 'two are too much for one layer');
    for (const look of ['marker', 'paper'] as const) {
      assert.ok(paint(sheets(2, 'scale(0.4)'), look, 300), `${look}: two are painted flat`);
      assert.ok(paint(sheets(2, 'translate(20 10) rotate(5) scale(0.4)'), look, 300), `${look}: turned, they are painted flat`);
      assert.equal(paint(sheets(2, 'matrix(0.4 0 0.1 0.4 0 0)'), look, 300), undefined, `${look}: skewed, they are not painted`);
    }
  });
});
