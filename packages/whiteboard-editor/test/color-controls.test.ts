/** Tests of the selection bar's color controls: row names, what is said, chips, fill targets, text-size boxes and line thickness. */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { Board, BoardElement, NoteElement, ShapeElement } from '@openartifactsai/whiteboard-core';
import { MIXED_LABEL, NONE_LABEL, chipStyle, currentColorText, hexOf, shownColorNames, type ColorRow } from '../src/lib/color-rows.ts';
import { boxForTextSize, type TextSizeBoxes } from '../src/lib/text-size-boxes.ts';
import { setShapeFillMode } from '../src/selection/kind-change.ts';
import { LINE_THICKNESS_LABEL, setFillColor, setLineThickness } from '../src/services/actions.ts';
import { EMPTY_BOARD, setBoardSink, setBoardSnapshot, useBoard, type ChangeOptions } from '../src/state/board.ts';

const rows: ColorRow[] = [
  { name: 'ink', label: 'Default', value: '#111' },
  { name: 'red', label: 'Red', value: '#e00' },
  { name: '#0000ff', label: '#0000FF', value: '#0000ff', code: '#0000ff' },
  { name: '#0000fe', label: '#0000FE', value: '#0000fe', code: '#0000fe' },
  { name: '#ff0000', label: '#FF0000', value: '#ff0000', code: '#ff0000' },
];

describe('color rows', () => {
  it('shows a color added by its code under its plain name, counted on from the others', () => {
    const names = shownColorNames(rows);
    assert.equal(names.get('ink'), 'Default');
    assert.equal(names.get('#0000ff'), 'Blue');
    assert.equal(names.get('#0000fe'), 'Blue 2');
    assert.equal(names.get('#ff0000'), 'Red 2', 'a palette Red is already there');
  });

  it('says None, Mixed, the row or the color code’s name', () => {
    assert.equal(currentColorText(rows, 'red', '#e00', '#ee0000', true), NONE_LABEL);
    assert.equal(currentColorText(rows, undefined, undefined, undefined, false), MIXED_LABEL);
    assert.equal(currentColorText(rows, 'red', '#e00', '#ee0000', false), 'Red');
    assert.equal(currentColorText(rows, undefined, '#808080', '#808080', false), 'Gray');
  });

  it('reads colors as lower-case six-digit hex', () => {
    assert.equal(hexOf('#ABC'), '#aabbcc');
    assert.equal(hexOf('rgb(255, 0, 0)'), '#ff0000');
    assert.equal(hexOf('not a color'), undefined);
  });

  it('paints a chip whole, in two halves when mixed, dashed when nothing reads', () => {
    assert.deepEqual(chipStyle('#f00', undefined), { style: { background: '#f00' }, dashed: false });
    const halves = chipStyle(undefined, ['#ff0000', '#0000ff', '#ff0000']);
    assert.equal(halves.dashed, false);
    assert.match(String(halves.style.background), /^linear-gradient\(90deg, #ff0000 50%, #0000ff 50%\)/);
    assert.equal(chipStyle(undefined, undefined).dashed, true);
  });
});

describe('a text size change', () => {
  const note = (over: Partial<NoteElement> = {}): NoteElement => ({ id: 'n', type: 'note', x: 10, y: 20, w: 160, h: 160, color: 'yellow', text: 'A long line of words', tilt: 0, ...over });
  const shape = (over: Partial<ShapeElement> = {}): ShapeElement => ({ id: 's', type: 'shape', kind: 'rect', x: 100, y: 100, w: 120, h: 60, color: 'blue', text: 'Some words in a box that grows', ...over });

  it('fits the box to the new size and goes back to the old box on the way back', () => {
    const boxes: TextSizeBoxes = new Map();
    const start = shape({ text: 'Plan', size: 'small' });
    const big = boxForTextSize(start, 'huge', boxes);
    assert.ok(big.w >= start.w && big.h > start.h, 'the box grows to fit the bigger text');
    assert.equal(big.x + big.w / 2, start.x + start.w / 2, 'a shape grows about its center');
    const back = boxForTextSize({ ...start, ...big, size: 'huge' }, 'small', boxes);
    assert.deepEqual(back, { x: start.x, y: start.y, w: start.w, h: start.h });
  });

  it('keeps a box the person resized since', () => {
    const boxes: TextSizeBoxes = new Map();
    const start = note({ size: 'small' });
    const big = boxForTextSize(start, 'huge', boxes);
    const resized = { ...start, ...big, w: big.w + 40, size: 'huge' as const };
    const back = boxForTextSize(resized, 'small', boxes);
    assert.equal(back.w, resized.w, 'the resized width stays');
    assert.equal(back.x, resized.x);
  });
});

describe('fill and line changes', () => {
  const changes: ChangeOptions[] = [];
  const load = (...elements: BoardElement[]): void => {
    const board: Board = { title: 'Board', content: { elements } };
    useBoard.setState({ board: EMPTY_BOARD, whole: EMPTY_BOARD, byId: new Map(), order: new Map() });
    setBoardSnapshot(board, { status: 'ready', pending: 0 });
  };
  const get = (id: string): BoardElement | undefined => useBoard.getState().byId.get(id);

  beforeEach(() => {
    changes.length = 0;
    setBoardSink((next, _previous, options) => {
      changes.push(options);
      setBoardSnapshot(next);
    });
  });
  afterEach(() => setBoardSink(null));

  it('fills only the items it was given; notes and shapes drop their text color, a table gets its header row', () => {
    load(
      { id: 'n', type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: '', tilt: 0, ink: 'terracotta' },
      { id: 's', type: 'shape', kind: 'rect', x: 0, y: 0, w: 100, h: 60, color: 'blue', text: '', hollow: true, stroke: 'ink', ink: 'terracotta' },
      { id: 't', type: 'table', x: 0, y: 0, head: false, color: 'blue', ink: 'terracotta', cols: { c: { at: 1 } }, rows: { r: { at: 1, c: 'x' } } },
      { id: 'c', type: 'container', x: 0, y: 0, w: 400, h: 300, color: 'white', text: 'Section' },
    );
    assert.equal(setFillColor('green', ['n', 's', 't']), true);
    const n = get('n');
    const s = get('s');
    const t = get('t');
    assert.ok(n?.type === 'note' && n.color === 'green' && n.ink === undefined);
    assert.ok(s?.type === 'shape' && s.color === 'green' && s.hollow === undefined && s.ink === undefined);
    assert.ok(t?.type === 'table' && t.color === 'green' && t.head === true && t.ink === 'terracotta', 'a table keeps its text color');
    const c = get('c');
    assert.ok(c?.type === 'container' && c.color === 'white', 'a section left out keeps its color');
  });

  it('hollows shapes out and drops their own text color', () => {
    const shape: ShapeElement = { id: 's', type: 'shape', kind: 'rect', x: 0, y: 0, w: 100, h: 60, color: 'blue', text: '', ink: 'terracotta' };
    const next = setShapeFillMode({ elements: [shape] }, [shape], 'none');
    const hollow = next.elements[0];
    assert.ok(hollow?.type === 'shape' && hollow.hollow === true && hollow.stroke === 'ink' && hollow.ink === undefined);
  });

  it('sets arrow weights and pen widths within their bounds, as one step per scrub', () => {
    load(
      { id: 'a', type: 'arrow', from: [0, 0], to: [100, 0], head: 'end', dash: false, color: 'ink' },
      { id: 'k', type: 'stroke', x: 0, y: 0, points: [0, 0, 10, 10], color: 'ink', width: 4 },
    );
    assert.equal(setLineThickness(12, ['a', 'k'], 'scrub-1'), true);
    const a = get('a');
    const k = get('k');
    assert.ok(a?.type === 'arrow' && a.weight === 6, 'an arrow is at most 6 thick');
    assert.ok(k?.type === 'stroke' && k.width === 12);
    assert.equal(setLineThickness(80, ['k']), true);
    const wide = get('k');
    assert.ok(wide?.type === 'stroke' && wide.width === 40, 'a pen is at most 40 wide');
    assert.deepEqual(changes.map((options) => [options.label, options.coalesce]), [
      [LINE_THICKNESS_LABEL, 'scrub-1'],
      [LINE_THICKNESS_LABEL, undefined],
    ]);
  });
});
