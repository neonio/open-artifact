/**
 * Tests of the highlighter: its palette and switch in the pencil case, how
 * its line is laid onto text, what is said and exported about it, how it
 * is rubbed out and picked.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BoardElement, ElementsById, NoteElement, StrokeElement } from '@openartifactsai/whiteboard-core';
import { highlighterSwatches, namedInkSwatches } from '../src/lib/color-rows.ts';
import { lonePicture, mostlyDrawn } from '../src/lib/copy-picture.ts';
import { HIGHLIGHT_SMOOTHING, layHighlightOnLine, settleShare, settlingPoints, smoothedHighlightPoint } from '../src/lib/highlight-snap.ts';
import { SHEER_SWATCH_ALPHA, casePalette, sheerPickedInk, shownCaseInks, switchedMarkerInk } from '../src/lib/pen-case.ts';
import { DEFAULT_PEN_KIT, type PenKit } from '../src/lib/pen-kit.ts';
import { rubbedPieces } from '../src/lib/rub-out.ts';
import { TOOL_SHORTCUTS } from '../src/lib/tools.ts';
import { describeElement, describeElementKind } from '../src/elements/describe.ts';
import { boardFileItems } from '../src/export/board-items.ts';
import { deletedMessage } from '../src/services/announce.ts';
import { hitElementAt, secondPressPick, type HitContext } from '../src/tools/hit.ts';

const note = (id: string, x: number, y: number, extra: Partial<NoteElement> = {}): NoteElement => ({ type: 'note', id, x, y, w: 160, h: 160, color: 'yellow', text: '', tilt: 0, ...extra });

const highlight = (id: string, x: number, y: number, extra: Partial<StrokeElement> = {}): StrokeElement => ({
  type: 'stroke',
  id,
  x,
  y,
  points: [0, 0, 50, 0, 100, 0],
  color: '#ffb3c4',
  width: 20,
  brush: 'highlighter',
  ...extra,
});

const byIdOf = (elements: readonly BoardElement[]): ElementsById => new Map(elements.map((element) => [element.id, element]));

const hitAt = (elements: readonly BoardElement[], selected: readonly string[] = []): HitContext => ({
  elements,
  byId: byIdOf(elements),
  measures: new Map(),
  zoom: 1,
  view: { x: -1000, y: -1000, w: 4000, h: 4000 },
  selected: new Set(selected),
});

describe('highlighter in the pencil case', () => {
  it('offers nine light tones, yellow its own, and the bright tones while one is in hand', () => {
    const palette = casePalette('#ffe45c', true);
    assert.deepEqual(
      palette.map((entry) => entry.name),
      ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'],
    );
    assert.equal(palette.find((entry) => entry.name === 'yellow')?.ink, '#ffe45c');
    assert.equal(palette.find((entry) => entry.name === 'pink')?.ink, '#fbd6e5');
    assert.equal(casePalette('#ffb3c4', true).find((entry) => entry.name === 'pink')?.ink, '#ffb3c4');
    assert.deepEqual(
      shownCaseInks(palette, false, true).map((entry) => entry.name),
      ['yellow', 'green', 'blue', 'purple', 'pink'],
    );
    assert.equal(shownCaseInks(palette, true, true).length, 9);
  });

  it('lightens a color of one\u2019s own as its see-through swatch looks', () => {
    assert.equal(SHEER_SWATCH_ALPHA, 'b3');
    assert.equal(sheerPickedInk('#000000'), '#4c4c4c');
    assert.equal(sheerPickedInk('#ffffff'), '#ffffff');
  });

  it('switches to the same tone of the other marker, and back to its own color when pressed again', () => {
    const kit: PenKit = { ...DEFAULT_PEN_KIT, pen: 'marker', sheer: false, color: { ...DEFAULT_PEN_KIT.color, marker: 'blue', highlighter: '#ffe45c' } };
    const given = switchedMarkerInk(kit, false, undefined);
    assert.equal(given, casePalette('', true).find((entry) => entry.name === 'blue')?.ink);
    const back: PenKit = { ...kit, pen: 'highlighter', sheer: true, color: { ...kit.color, highlighter: given } };
    assert.equal(switchedMarkerInk(back, true, given), 'blue', 'the color the switch gave goes back to the marker\u2019s own');
  });

  it('is in hand with U', () => {
    assert.ok(TOOL_SHORTCUTS.some((entry) => entry.key === 'U' && entry.pen === 'highlighter'));
  });
});

describe('highlighter lines', () => {
  it('trails the pointer', () => {
    const next = smoothedHighlightPoint([0, 0], { x: 100, y: 20 });
    assert.deepEqual(next, { x: 100 * HIGHLIGHT_SMOOTHING, y: 20 * HIGHLIGHT_SMOOTHING });
  });

  it('lies on the line of text it was drawn along, straight and as tall as the text', () => {
    const line = { x: 100, y: 200, w: 200, h: 20 };
    const drawn = [108, 214, 200, 211, 296, 213];
    const laid = layHighlightOnLine(drawn, 10, [{ x: 100, y: 150, w: 200, h: 20 }, line], 0, 24);
    assert.ok(laid !== undefined);
    assert.deepEqual(laid.points.filter((_, index) => index % 2 === 1), [210.6, 210.6, 210.6]);
    assert.equal(laid.points[0], 96, 'an end near the line\u2019s start reaches past it');
    assert.equal(laid.points.at(-2), 304);
    assert.equal(laid.width, 20);
    assert.equal(layHighlightOnLine(drawn, 10, [line], 0, 12)?.width, 12, 'no wider than the pen\u2019s size');
  });

  it('is left as drawn when short, wavy or off every line', () => {
    const line = { x: 100, y: 200, w: 200, h: 20 };
    assert.equal(layHighlightOnLine([110, 210, 120, 210], 10, [line], 0, 24), undefined, 'short');
    assert.equal(layHighlightOnLine([110, 200, 200, 230, 290, 200], 10, [line], 0, 24), undefined, 'wavy');
    assert.equal(layHighlightOnLine([110, 300, 290, 300], 10, [line], 0, 24), undefined, 'off the line');
    assert.equal(layHighlightOnLine([0, 210, 290, 210], 10, [line], 0, 24), undefined, 'far past its start');
  });

  it('slides from where it was drawn, easing out', () => {
    assert.equal(settleShare(0), 0);
    assert.equal(settleShare(1), 1);
    assert.ok(settleShare(0.5) > 0.5);
    assert.deepEqual(settlingPoints([10, 10], [0, 0], 0.5), [5, 5]);
    assert.deepEqual(settlingPoints([10, 10, 20, 20], [0, 0], 0.5), [10, 10, 20, 20], 'as it is when the counts differ');
  });
});

describe('highlighter words and files', () => {
  it('is a highlight on the item it is drawn on', () => {
    const host = note('n1', 0, 0, { text: 'Ship it' });
    const drawn = highlight('h', 20, 40, { on: ['n1', 0, 0, 20, 40] });
    assert.equal(describeElementKind(drawn), 'highlight');
    assert.equal(describeElement(drawn, byIdOf([host, drawn])), 'Highlight on yellow sticky note, \u201cShip it\u201d');
    assert.equal(describeElement(drawn, byIdOf([{ ...host, text: '' }, drawn])), 'Highlight on yellow sticky note');
    assert.equal(describeElement(highlight('h', 20, 40), byIdOf([host])), 'Highlight');
    assert.equal(deletedMessage([drawn]), 'Highlight deleted');
    assert.equal(deletedMessage([drawn], 2), 'Highlight and 2 arrows deleted');
  });

  it('comes in a board file right before the item it is drawn on', () => {
    const host = note('n1', 0, 0);
    const other = note('n2', 400, 0);
    const drawn = highlight('h', 20, 40, { on: ['n1', 0, 0, 20, 40] });
    const loose = highlight('l', 900, 900);
    const items = boardFileItems([other, host, drawn, loose], { rowHeights: () => [], picture: () => undefined, now: 0 });
    assert.deepEqual(
      items.map((item) => item.id),
      ['l', 'n2', 'h', 'n1'],
    );
  });

  it('rides along when a picture is copied with it', () => {
    const picture: BoardElement = { type: 'image', id: 'i', x: 0, y: 0, w: 200, h: 200, src: '/_blob/0123456789abcdef0123456789abcdef' };
    const drawn = highlight('h', 20, 40);
    assert.equal(lonePicture([picture, drawn], new Set(['i']))?.id, 'i');
    assert.equal(mostlyDrawn([drawn]), true, 'all riders');
    assert.equal(mostlyDrawn([note('n', 0, 0, { text: 'Hi' }), drawn]), false, 'a highlight is not a drawing');
  });
});

describe('highlighter swatches in the selection bar', () => {
  it('lists the highlighter tones, or the named inks among other lines', () => {
    const tones = highlighterSwatches('#ffe45c', (ink) => ink);
    assert.equal(tones.length, 9);
    assert.deepEqual(tones.find((row) => row.label === 'Yellow'), { name: '#ffe45c', value: '#ffe45c', label: 'Yellow' });
    assert.deepEqual(
      namedInkSwatches((ink) => ink).map((row) => row.label),
      ['Default', 'Orange', 'Blue', 'Green', 'Purple'],
    );
  });
});

describe('rubbing out and picking a highlight', () => {
  it('rubs out where the eraser meets its slanted tip', () => {
    const drawn = highlight('h', 0, 0, { width: 40, points: [0, 0, 100, 0] });
    assert.ok(rubbedPieces(drawn, { x: 50, y: -40 }, { x: 50, y: 40 }, 4) !== undefined, 'across it');
    assert.equal(rubbedPieces(drawn, { x: 0, y: -30 }, { x: 100, y: -30 }, 4), undefined, 'past the tip\u2019s reach');
  });

  it('picks the item under an unselected highlight, then the highlight on a second press', () => {
    const host = note('n1', 0, 0);
    const drawn = highlight('h', 20, 40);
    const point = { x: 70, y: 40 };
    assert.equal(hitElementAt(hitAt([host, drawn]), point, 'mouse')?.id, 'n1');
    assert.equal(hitElementAt(hitAt([host, drawn], ['h']), point, 'mouse')?.id, 'h', 'a selected highlight is pressed itself');
    assert.equal(hitElementAt(hitAt([host, drawn]), point, 'mouse', 'top')?.id, 'h');
    assert.equal(secondPressPick(hitAt([host, drawn], ['n1']), host, point, 'mouse').id, 'h');
    assert.equal(secondPressPick(hitAt([host, drawn], ['n1']), host, { x: 70, y: 140 }, 'mouse').id, 'n1', 'off the highlight');
    assert.equal(secondPressPick(hitAt([host, drawn], ['n1', 'x']), host, point, 'mouse').id, 'n1', 'only when selected alone');
  });
});
