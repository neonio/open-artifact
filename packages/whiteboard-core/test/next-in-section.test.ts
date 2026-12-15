import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NEXT_ITEM_GAP, placeNextItemInSection } from '../src/next-item.ts';
import type { BoardElement, ContainerElement, ShapeElement } from '../src/schema.ts';

const shape = (id: string, x: number, y: number): ShapeElement => ({ type: 'shape', id, kind: 'rect', color: 'white', text: '', x, y, w: 100, h: 60 });
const section = (x: number, y: number, w: number, h: number, extra: Partial<ContainerElement> = {}): ContainerElement =>
  ({ type: 'container', id: 's', x, y, w, h, text: 'Ideas', ...extra }) as ContainerElement;
const template = shape('next', 0, 0);

describe('the next item in a section', () => {
  it('leaves an item outside any section to the usual placement', () => {
    const from = shape('a', 0, 0);
    assert.equal(placeNextItemInSection(from, template, [from]), undefined);
  });

  it('goes beside the item while that stays inside the section', () => {
    const from = shape('a', 20, 20);
    const placed = placeNextItemInSection(from, template, [section(0, 0, 400, 200), from]);
    assert.deepEqual(placed && { x: placed.item.x, y: placed.item.y, grows: placed.grows }, { x: 20 + 100 + NEXT_ITEM_GAP.shape, y: 20, grows: undefined });
  });

  it('starts a new row under the first item of the row, growing the section to hold it', () => {
    const first = shape('a', 20, 20);
    const last = shape('b', 170, 20);
    const box = section(0, 0, 300, 100);
    const placed = placeNextItemInSection(last, template, [box, first, last]);
    assert.ok(placed);
    assert.equal(placed.item.x, 20, 'the new row starts under the first item');
    assert.equal(placed.item.y, 20 + 60 + NEXT_ITEM_GAP.shape);
    assert.deepEqual(placed.grows, { id: 's', h: placed.item.y + 60 + NEXT_ITEM_GAP.note });
  });

  it('adds nothing when the section cannot grow: locked, or something sits below it', () => {
    const first = shape('a', 20, 20);
    const last = shape('b', 170, 20);
    assert.equal(placeNextItemInSection(last, template, [section(0, 0, 300, 100, { locked: true }), first, last]), null);
    const below: BoardElement = shape('c', 20, 400);
    assert.equal(placeNextItemInSection(last, template, [section(0, 0, 300, 100), first, last, { ...below, y: 160 } as BoardElement]), null);
  });
});
