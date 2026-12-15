/**
 * Tests of drawing looks: which look a style names and how it is made, the
 * SVG rewrites of the vector looks, the paint plan of the textured ones,
 * and text over a drawing reading against its paper.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ImageElement, TextElement } from '../src/schema.ts';
import { textBackdropColors } from '../src/backdrop.ts';
import { svgToBase64DataUrl } from '../src/image-source.ts';
import { findUnknownSvgParts } from '../src/drawn-svg/vetting.ts';
import { BLUEPRINT_PALETTES, blueprintLineUnit, blueprintTone, isBlueprintInk } from '../src/drawn-svg/look-blueprint.ts';
import { hexToLch } from '../src/drawn-svg/look-color.ts';
import {
  blueprintDrawnSvg,
  blueprintWordInk,
  comicDrawnSvg,
  drawingCutParts,
  DRAWING_LOOK_TONES,
  drawingLookOf,
  drawingLookPaper,
  drawingLookRenderer,
  drawingPaintPlan,
  imageDrawingLook,
  sketchDrawnSvg,
  solidHex,
} from '../src/drawn-svg/looks.ts';
import { parseSvgTree, serializeXml, XmlElement } from '../src/drawn-svg/xml.ts';
import { BOARD_THEME_COLORS } from '../src/theme.ts';
import { DRAWING_STYLES } from '../src/schema.ts';

const SVG_OPEN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" fill="none" stroke="currentColor" stroke-width="2">';
const drawing = `${SVG_OPEN}<rect x="20" y="20" width="80" height="50" fill="#3b82f6" stroke="none"/><path d="M110 20L180 80" stroke-dasharray="4 4"/><circle cx="150" cy="40" r="15" fill="#f59e0b"/></svg>`;

function tree(svg: string): XmlElement {
  const root = parseSvgTree(svg);
  assert.ok(root instanceof XmlElement, `unreadable: ${String(root)}`);
  return root;
}

describe('drawingLookOf', () => {
  it('names each known style and draws no style or an unknown word plain', () => {
    for (const style of DRAWING_STYLES) assert.equal(drawingLookOf(style), style);
    assert.equal(drawingLookOf('oil-paint'), 'plain');
    assert.equal(drawingLookOf(undefined), 'plain');
  });

  it('gives a look only to SVG drawings', () => {
    assert.equal(imageDrawingLook({ src: svgToBase64DataUrl(drawing), style: 'comic' }), 'comic');
    assert.equal(imageDrawingLook({ src: '/_blob/photo', style: 'comic' }), undefined);
  });
});

describe('drawingLookRenderer', () => {
  it('rewrites the vector looks and paints the textured ones', () => {
    const renderers = Object.fromEntries(DRAWING_STYLES.map((style) => [style, drawingLookRenderer(style)]));
    assert.deepEqual(renderers, { plain: 'svg', draft: 'svg', comic: 'svg', blueprint: 'svg', marker: 'raster', watercolor: 'raster', paper: 'raster' });
  });
});

describe('look tones', () => {
  it('has a light and a dark tone for every look', () => {
    for (const style of DRAWING_STYLES) {
      const { light, dark } = DRAWING_LOOK_TONES[style];
      assert.notEqual(light.ink, dark.ink, style);
    }
  });

  it('lays paper only under watercolor: the vector looks draw on the board', () => {
    const papered = DRAWING_STYLES.filter((style) => drawingLookPaper(style, 'light') !== undefined);
    assert.deepEqual(papered, ['watercolor']);
  });
});

describe('look colors', () => {
  it('reads solid hex colors and their alpha', () => {
    assert.deepEqual(solidHex('#ABC'), { hex: '#aabbcc', alpha: 1 });
    assert.equal(solidHex('url(#g)'), undefined);
    assert.equal(solidHex('currentColor'), undefined);
  });
});

/** Elements of a rewritten drawing with a given attribute value. */
function withAttribute(root: XmlElement, name: string, value: string): XmlElement[] {
  return root.descendants().filter((node) => node.getAttribute(name) === value);
}

describe('sketchDrawnSvg', () => {
  it('draws on the board: no paper, the pen in its ink, fills shaded in pencil over a backing of the board', () => {
    const root = tree(drawing);
    assert.equal(sketchDrawnSvg(root, 'light'), true);
    assert.equal(root.getAttribute('color'), DRAWING_LOOK_TONES.draft.light.ink);
    assert.equal(root.getAttribute('fill'), null);
    assert.equal(root.children[0]?.localName, 'rect', 'a filled part is first backed by the board');
    assert.equal(root.children[0]?.getAttribute('fill'), '#ffffff');
    const strokes = root.descendants().filter((node) => node.localName === 'path' && node.getAttribute('fill') === DRAWING_LOOK_TONES.draft.light.ink);
    assert.ok(strokes.length >= 2, 'lines are drawn as filled pencil ribbons');
    const shading = root.children.filter((node) => node.localName === 'g' && /^translate\(/.test(node.getAttribute('transform') ?? ''));
    assert.ok(shading.length >= 2, 'each fill gets pencil layers');
    const hueOf = (node: XmlElement): number => (((hexToLch(node.getAttribute('fill') ?? '#000000').hue * 180) / Math.PI) + 360) % 360;
    const blues = shading.flatMap((group) => group.children).filter((node) => hueOf(node) > 230 && hueOf(node) < 290);
    assert.ok(blues.length > 0, 'the blue stays blue');
    assert.ok(blues.every((node) => Number(node.getAttribute('fill-opacity')) < 1), 'pencil strokes are washed');
  });

  it('backs fills with the dark board and inks in chalk on a dark board', () => {
    const root = tree(drawing);
    assert.equal(sketchDrawnSvg(root, 'dark'), true);
    assert.equal(root.getAttribute('color'), DRAWING_LOOK_TONES.draft.dark.ink);
    assert.equal(root.children[0]?.getAttribute('fill'), BOARD_THEME_COLORS.dark.paper);
  });

  it('is the same every time for the same drawing', () => {
    const [a, b] = [tree(drawing), tree(drawing)];
    sketchDrawnSvg(a, 'light');
    sketchDrawnSvg(b, 'light');
    assert.equal(serializeXml(a), serializeXml(b));
  });

  it('needs a viewBox from the origin', () => {
    assert.equal(sketchDrawnSvg(tree('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L9 9" stroke="#000"/></svg>'), 'light'), false);
  });
});

describe('comicDrawnSvg', () => {
  it('fills flat, screens the shade in dots clipped to the shape, and inks heavy outlines', () => {
    const root = tree(drawing);
    assert.equal(comicDrawnSvg(root, 'light'), true);
    assert.equal(root.getAttribute('color'), DRAWING_LOOK_TONES.comic.light.ink);
    assert.equal(root.children[0]?.localName, 'defs');
    assert.equal(root.children[0]?.children.filter((node) => node.localName === 'clipPath').length, 2, 'one clip per filled part');
    const screened = root.children.filter((node) => /^url\(#/.test(node.getAttribute('clip-path') ?? ''));
    assert.equal(screened.length, 2);
    assert.ok(screened.every((group) => group.children.every((node) => node.getAttribute('stroke-linecap') === 'round')), 'dots are round');
    assert.equal(withAttribute(root, 'fill', DRAWING_LOOK_TONES.comic.light.ink).length, 2, 'the line and the circle outline in black');
  });

  it('rims dark lines on a dark board so they read', () => {
    const root = tree(drawing);
    assert.equal(comicDrawnSvg(root, 'dark'), true);
    const rim = root.children.find((node) => node.localName === 'path' && node.getAttribute('stroke') === DRAWING_LOOK_TONES.comic.dark.ink);
    assert.ok(rim !== undefined, 'the black outline over a light fill gets a light rim');
    assert.equal(rim.getAttribute('fill'), 'none');
  });
});

describe('blueprintDrawnSvg', () => {
  it('draws in blue on the board: fills as pale tones with fine hatching, dashes kept', () => {
    const root = tree(drawing);
    assert.equal(blueprintDrawnSvg(root, 'light'), true);
    const palette = BLUEPRINT_PALETTES.light;
    assert.equal(root.getAttribute('color'), palette.ink);
    assert.equal(root.getAttribute('fill'), null, 'no paper');
    const rect = root.children.find((node) => node.localName === 'rect');
    assert.equal(rect?.getAttribute('fill'), blueprintTone(palette, '#3b82f6'));
    assert.equal(root.children[1]?.getAttribute('stroke'), palette.fine, 'the fill is hatched');
    assert.equal(withAttribute(root, 'stroke-dasharray', '4 4')[0]?.getAttribute('stroke'), palette.ink);
    const circles = root.children.filter((node) => node.localName === 'circle');
    assert.deepEqual(circles.map((node) => node.getAttribute('fill')), [blueprintTone(palette, '#f59e0b'), 'none']);
  });

  it('turns dark fills solid and keeps a strongly colored part in its hue', () => {
    const root = tree(`${SVG_OPEN}<rect x="10" y="10" width="40" height="40" fill="#111827" stroke="none"/><circle cx="120" cy="40" r="20" fill="#f59e0b" stroke="#f59e0b"/></svg>`);
    blueprintDrawnSvg(root, 'light');
    assert.equal(root.children.find((node) => node.localName === 'rect')?.getAttribute('fill'), BLUEPRINT_PALETTES.light.solid);
    const amber = root.children.find((node) => node.localName === 'circle' && node.getAttribute('fill') !== 'none')?.getAttribute('fill') ?? '#000000';
    const { lightness, hue } = hexToLch(amber);
    assert.ok(Math.abs(lightness - BLUEPRINT_PALETTES.light.accent[0]) < 0.02, `fixed lightness: ${amber}`);
    assert.ok((hue * 180) / Math.PI > 40 && (hue * 180) / Math.PI < 90, `the amber stays amber: ${amber}`);
  });

  it('hatches section cuts in ink, a pattern per material', () => {
    const cut = `${SVG_OPEN}<rect class="cut" x="10" y="10" width="20" height="80" fill="#999999"/><g class="wall cut"><rect x="40" y="10" width="20" height="80" fill="#3b82f6" stroke="none"/></g><rect x="70" y="10" width="20" height="80" fill="#3b82f6" stroke="none"/></svg>`;
    for (const scheme of ['light', 'dark'] as const) {
      const root = tree(cut);
      assert.equal(blueprintDrawnSvg(root, scheme), true);
      const palette = BLUEPRINT_PALETTES[scheme];
      const hatches = root.children.filter((node) => node.localName === 'path' && node.getAttribute('stroke') === palette.ink && node.getAttribute('stroke-opacity') === '0.95');
      assert.equal(hatches.length, 2, 'both cuts are hatched in ink');
      assert.notEqual(hatches[0]?.getAttribute('d'), hatches[1]?.getAttribute('d'));
      assert.equal(root.descendants().some((node) => node.hasAttribute('class')), false);
    }
  });

  it('reads cut parts from class tokens, not substrings', () => {
    const root = tree(`${SVG_OPEN}<g class="cut"><rect x="1" y="1" width="2" height="2"/></g><rect class="cutout" x="5" y="5" width="2" height="2"/></svg>`);
    assert.deepEqual([...drawingCutParts(root)].map((node) => node.localName), ['g', 'rect']);
  });

  it('frames a large drawing with corner marks and register crosses', () => {
    const big = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" fill="none" stroke="currentColor" stroke-width="2"><rect x="40" y="40" width="320" height="220"/></svg>`;
    const root = tree(big);
    blueprintDrawnSvg(root, 'dark');
    const palette = BLUEPRINT_PALETTES.dark;
    assert.equal(root.children[0]?.getAttribute('stroke'), palette.crosses[0]);
    assert.equal(root.children[1]?.getAttribute('stroke'), palette.corners[0]);
    const small = tree(drawing);
    blueprintDrawnSvg(small, 'dark');
    assert.equal(small.children.some((node) => node.getAttribute('stroke') === palette.corners[0] && node.getAttribute('stroke-opacity') === String(palette.corners[1])), false, 'a small drawing gets no frame');
  });

  it('runs heavy lines past their sharp corners', () => {
    const square = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" fill="none" stroke="currentColor" stroke-width="4"><rect x="100" y="60" width="200" height="180"/></svg>`;
    const root = tree(square);
    blueprintDrawnSvg(root, 'light');
    const ticks = root.children.find((node) => node.localName === 'path' && node.getAttribute('stroke-opacity') === '0.8' && node.getAttribute('stroke') === BLUEPRINT_PALETTES.light.ink && (node.getAttribute('d') ?? '').split('M').length - 1 === 4);
    assert.ok(ticks !== undefined, 'one tick per corner');
  });

  it('cuts a line away where it lies on a fill of its own color', () => {
    const svg = `${SVG_OPEN}<rect x="20" y="20" width="60" height="60" fill="#3b82f6" stroke="none"/><path d="M0 50H200" stroke="#3b82f6" stroke-width="2"/></svg>`;
    const root = tree(svg);
    blueprintDrawnSvg(root, 'light');
    const line = root.children.at(-1);
    assert.equal(line?.localName, 'path');
    assert.equal((line?.getAttribute('d') ?? '').split('M').length - 1, 2, 'the line runs either side of the box');
  });

  it('sizes its lines to the drawing', () => {
    assert.equal(blueprintLineUnit(800), 1);
    assert.equal(blueprintLineUnit(45), 0.5);
    assert.equal(blueprintLineUnit(300), 0.65);
  });

  it('reads the pen and dark colors as ink', () => {
    assert.equal(isBlueprintInk('currentColor'), true);
    assert.equal(isBlueprintInk('#111827'), true);
    assert.equal(isBlueprintInk('#f59e0b'), false);
  });

  it('sets words on a box in whichever ink reads on its blue', () => {
    assert.equal(blueprintWordInk('#111827', 'light'), BOARD_THEME_COLORS.dark.ink, 'a dark box is filled solid blue');
    assert.equal(blueprintWordInk('#F9E56F', 'light'), BOARD_THEME_COLORS.light.ink);
    assert.equal(blueprintWordInk('#F9E56F', 'dark'), BOARD_THEME_COLORS.dark.ink);
    assert.equal(blueprintWordInk('#F9E56F80', 'light'), undefined);
  });
});

describe('the cut marker', () => {
  const marked = `${SVG_OPEN}<rect class="cut" x="20" y="20" width="80" height="50" fill="#3b82f6"/></svg>`;

  it('passes vetting as a plain marker', () => {
    assert.deepEqual(findUnknownSvgParts(marked), []);
  });

  it('is ignored by the other looks', () => {
    for (const rewrite of [sketchDrawnSvg, comicDrawnSvg]) {
      const [a, b] = [tree(marked), tree(marked.replace(' class="cut"', ''))];
      rewrite(a, 'light');
      rewrite(b, 'light');
      assert.equal(serializeXml(a), serializeXml(b), rewrite.name);
    }
  });
});

describe('drawingPaintPlan', () => {
  it('flattens shapes with their resolved paint, back to front', () => {
    const plan = drawingPaintPlan(tree(drawing));
    assert.ok(plan !== undefined);
    assert.equal(plan.width, 200);
    assert.equal(plan.parts.length, 3);
    assert.deepEqual(plan.parts[0]?.fill, { color: '#3b82f6', alpha: 1 });
    assert.equal(plan.parts[0]?.stroke, undefined);
    assert.equal(plan.parts[1]?.stroke?.dashed, true);
    assert.equal(plan.parts[1]?.fill, undefined);
    assert.equal(plan.parts[2]?.stroke?.color, 'currentColor');
  });
});

describe('text over a drawing', () => {
  const image = (style: string | undefined): ImageElement => ({ id: 'img', type: 'image', x: 0, y: 0, w: 400, h: 200, src: svgToBase64DataUrl(drawing), ...(style !== undefined ? { style } : {}) });
  const text: TextElement = { id: 'txt', type: 'text', x: 50, y: 50, text: 'Label', size: 'body', color: 'ink' };
  const measures = new Map([['txt', { w: 100, h: 30 }]]);

  it('reads against the paper of its look', () => {
    assert.equal(textBackdropColors([image('watercolor'), text], measures, 'light').get('txt'), DRAWING_LOOK_TONES.watercolor.light.paper);
    assert.equal(textBackdropColors([image('watercolor'), text], measures, 'dark').get('txt'), DRAWING_LOOK_TONES.watercolor.dark.paper);
  });

  it('reads against the board when the look has no paper', () => {
    for (const style of ['comic', 'draft', 'blueprint']) assert.equal(textBackdropColors([image(style), text], measures, 'light').has('txt'), false, style);
    assert.equal(textBackdropColors([image(undefined), text], measures, 'light').has('txt'), false);
  });
});
