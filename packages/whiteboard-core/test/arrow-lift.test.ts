import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isCustomArrowSide, liftArrow } from '../src/arrows/lift.ts';
import { arrowGeometry, indexElementsById, type ElementLayoutBoxResolver } from '../src/arrows/layout.ts';
import { gridLayoutOfRects } from '../src/geometry.ts';
import type { ArrowElement, BoardElement, ShapeElement } from '../src/schema.ts';

const layoutBox: ElementLayoutBoxResolver = (element) => ('w' in element && 'h' in element && 'x' in element && 'y' in element ? { x: element.x, y: element.y, w: element.w, h: element.h } : undefined);
const shape = (id: string, x: number, y: number): ShapeElement => ({ type: 'shape', id, kind: 'rect', color: 'white', text: '', x, y, w: 100, h: 60 });
const arrow = (fields: Partial<ArrowElement> = {}): ArrowElement => ({ type: 'arrow', id: 'a', from: 'l', to: 'r', head: 'end', dash: false, color: 'ink', ...fields });
const board = (...elements: BoardElement[]) => indexElementsById(elements);

describe('lifting an arrow off its items', () => {
  it('tells a spot of its own on an item from the four sides', () => {
    assert.equal(isCustomArrowSide(undefined), false);
    assert.equal(isCustomArrowSide('left'), false);
    assert.equal(isCustomArrowSide('0.25,1'), true);
  });

  it('turns both ends into the points where the line meets its items, drawn the same', () => {
    const joined = arrow();
    const items = board(shape('l', 0, 0), shape('r', 300, 0), joined);
    const before = arrowGeometry(joined, items, layoutBox)!;
    const lifted = liftArrow(joined, items, layoutBox)!;
    assert.deepEqual([lifted.from, lifted.to], [[before.x1, before.y1], [before.x2, before.y2]]);
    const after = arrowGeometry(lifted, board(shape('l', 0, 0), shape('r', 300, 0), lifted), layoutBox)!;
    assert.deepEqual([after.x1, after.y1, after.x2, after.y2], [before.x1, before.y1, before.x2, before.y2]);
    assert.equal(after.curve, undefined, 'a straight line stays straight');
  });

  it('keeps a curve as the bow that draws it', () => {
    const joined = arrow({ bow: 0.3 });
    const items = board(shape('l', 0, 0), shape('r', 300, 120), joined);
    const before = arrowGeometry(joined, items, layoutBox)!;
    const lifted = liftArrow(joined, items, layoutBox)!;
    assert.ok(before.curve !== undefined);
    const after = arrowGeometry(lifted, board(lifted), layoutBox)!;
    assert.ok(Math.abs(after.curve!.c.x - before.curve!.c.x) < 2 && Math.abs(after.curve!.c.y - before.curve!.c.y) < 2, 'the curve bends through the same point');
  });
});

describe('tidying items into a grid', () => {
  const item = (id: string, x: number, y: number) => ({ id, rect: { x, y, w: 100, h: 60 } });

  it('keeps a row of four as one row', () => {
    const placed = gridLayoutOfRects([item('a', 0, 0), item('b', 130, 6), item('c', 250, -4), item('d', 400, 2)]);
    assert.deepEqual([...placed.values()].map((at) => at.y), [-4, -4, -4, -4]);
    assert.deepEqual(['a', 'b', 'c', 'd'].map((id) => placed.get(id)!.x), [0, 124, 248, 372]);
  });

  it('keeps two rows in their order along them', () => {
    const placed = gridLayoutOfRects([item('b', 140, 0), item('a', 0, 10), item('d', 150, 100), item('c', 10, 90)]);
    assert.deepEqual(['a', 'b', 'c', 'd'].map((id) => [placed.get(id)!.x, placed.get(id)!.y]), [[0, 0], [124, 0], [0, 84], [124, 84]]);
  });
});
