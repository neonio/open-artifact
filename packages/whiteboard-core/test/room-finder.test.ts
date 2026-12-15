import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findRoom } from '../src/room-finder.ts';
import type { ArrowElement, BoardElement, ContainerElement, ShapeElement } from '../src/schema.ts';

const square = (id: string, x: number, y: number, w = 100, h = 100): ShapeElement => ({ type: 'shape', id, kind: 'rect', color: 'white', text: '', x, y, w, h });
const section = (id: string, x: number, y: number, w: number, h: number): ContainerElement => ({ type: 'container', id, x, y, w, h, color: 'yellow', text: 'Plan' });
const point = (x: number, y: number) => ({ x, y, w: 0, h: 0 });
const WIDE = { x: -2000, y: -2000, w: 5000, h: 5000 };
const room = (elements: readonly BoardElement[], anchor: { x: number; y: number; w: number; h: number }, more: { area?: typeof WIDE; size?: { w: number; h: number }; taken?: Array<typeof WIDE> } = {}) =>
  findRoom({ size: more.size ?? { w: 100, h: 100 }, anchor, area: more.area ?? WIDE, elements, ...(more.taken ? { taken: more.taken } : {}) });

describe('room for a new item', () => {
  it('centers it on a point anchor when nothing is in the way', () => {
    assert.deepEqual(room([], point(500, 400)), { x: 500, y: 400 });
  });

  it('puts it to the right of a picked item, tops lined up, 40 apart', () => {
    const picked = square('a', 0, 0);
    assert.deepEqual(room([picked], picked), { x: 190, y: 50 });
  });

  it('goes below, lined up on the left, when the right is taken', () => {
    const picked = square('a', 0, 0);
    assert.deepEqual(room([picked, square('b', 200, 0)], picked), { x: 50, y: 190 });
  });

  it('stays inside the area: below rather than sticking out on the right', () => {
    const picked = square('a', 850, 0);
    assert.deepEqual(room([picked], picked, { area: { x: 0, y: 0, w: 1000, h: 800 } }), { x: 900, y: 190 });
  });

  it('keeps off boxes already taken, lining up under the last one', () => {
    assert.deepEqual(room([], point(500, 400), { taken: [{ x: 450, y: 350, w: 100, h: 100 }] }), { x: 500, y: 540 });
  });

  it('goes into a section that holds the anchor', () => {
    assert.deepEqual(room([section('s', 0, 0, 600, 400)], point(300, 200)), { x: 300, y: 200 });
  });

  it('keeps 40 away from a section that does not hold the anchor', () => {
    assert.deepEqual(room([section('s', 0, 0, 600, 400)], point(650, 200), { area: { x: 0, y: 0, w: 1000, h: 800 } }), { x: 690, y: 200 });
  });

  it('is blocked only near a slanted arrow, not across its whole extent', () => {
    const arrow: ArrowElement = { type: 'arrow', id: 'l', from: [0, 0], to: [400, 400], head: 'end', dash: false, color: 'ink' };
    assert.deepEqual(room([arrow], point(300, 100), { size: { w: 60, h: 60 } }), { x: 300, y: 100 });
  });

  it('may cover an item that covers the whole area (a backdrop)', () => {
    assert.deepEqual(room([square('bg', -1000, -1000, 5000, 5000)], point(500, 400), { area: { x: 0, y: 0, w: 1000, h: 800 } }), { x: 500, y: 400 });
  });
});
