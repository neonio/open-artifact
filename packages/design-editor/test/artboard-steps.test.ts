import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { emptyCanvas, type BoardEntry, type Rect } from '@openartifactsai/design-core';
import { artboardStep, stepEndMessage, steppableArtboards } from '../src/lib/artboard-steps.ts';

const boxes: Record<string, Rect> = {
  a: { x: 0, y: 0, w: 400, h: 300 },
  b: { x: 500, y: 20, w: 400, h: 300 },
  c: { x: 0, y: 600, w: 400, h: 300 },
};
const boxOf = (path: string): Rect => boxes[path]!;
const order = ['a', 'b', 'c'];
const nothing = { selected: null, last: null };
const far: Rect = { x: 5000, y: 5000, w: 800, h: 600 };

describe('stepping through artboards', () => {
  it('goes through the framed artboards of the page in reading order', () => {
    const boards: Record<string, BoardEntry> = { c: { ...boxes.c! }, b: { ...boxes.b! }, a: { ...boxes.a! }, loose: { ...boxes.a!, x: 2000, frameless: true } };
    assert.deepEqual(steppableArtboards({ ...emptyCanvas(), boards, order: Object.keys(boards) }, null), ['a', 'b', 'c']);
  });

  it('counts from the selected artboard and stays put at either end', () => {
    assert.equal(artboardStep(order, boxOf, { selected: 'a', last: null }, 1, far), 'b');
    assert.equal(artboardStep(order, boxOf, { selected: 'b', last: null }, -1, far), 'a');
    assert.equal(artboardStep(order, boxOf, { selected: 'c', last: null }, 1, far), 'c');
    assert.equal(artboardStep(order, boxOf, { selected: 'a', last: null }, -1, far), 'a');
  });

  it('with nothing selected, counts from the one selected last while it shows, else from the one filling the view', () => {
    const onB: Rect = { x: 450, y: 0, w: 500, h: 400 };
    assert.equal(artboardStep(order, boxOf, { selected: null, last: 'a' }, 1, onB), 'c');
    assert.equal(artboardStep(order, boxOf, { selected: null, last: 'a' }, 1, { x: 0, y: 0, w: 1000, h: 400 }), 'b');
  });

  it('with nothing to count from, N lands on the first and ⇧N on the last', () => {
    assert.equal(artboardStep(order, boxOf, nothing, 1, far), 'a');
    assert.equal(artboardStep(order, boxOf, nothing, -1, far), 'c');
    assert.equal(artboardStep([], boxOf, nothing, 1, far), undefined);
  });

  it('says why it stayed', () => {
    assert.equal(stepEndMessage(1, 1), 'This is the only artboard');
    assert.equal(stepEndMessage(3, 1), 'This is the last artboard');
    assert.equal(stepEndMessage(3, -1), 'This is the first artboard');
  });
});
