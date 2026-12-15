/**
 * Tests of the board's surface of the annotation tools: its space, its camera
 * in the kit's terms, the box of a stored anchor, and the items a comment
 * picture draws.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ArrowElement, BoardElement, NoteElement } from '@openartifactsai/whiteboard-core';
import { anchorBox, areaCommentDraft, boardSpace, itemCommentDraft, kitCamera, pointCommentDraft } from '../src/collab/comment-places.ts';
import { itemsInArea } from '../src/export/area-items.ts';

const note = (id: string, x: number, y: number): NoteElement => ({ type: 'note', id, x, y, w: 100, h: 100, color: 'yellow', text: id, tilt: 0 });
const arrow = (id: string, from: string, to: string): ArrowElement => ({ type: 'arrow', id, from, to, head: 'end', dash: false, color: 'ink' }) as ArrowElement;

describe('the board as the annotation tools see it', () => {
  it('speaks board units on the open page, with no size', () => {
    assert.deepEqual(boardSpace('p2'), { kind: 'board', unit: 'units', at: { page: 'p2' } });
  });

  it('turns the board camera (the board point at the top left) into the kit\'s offset', () => {
    assert.deepEqual(kitCamera({ x: -100, y: 50, zoom: 2 }), { x: 200, y: -100, zoom: 2 });
    // A board point lands where the board draws it: (board − camera) × zoom.
    const camera = kitCamera({ x: 380, y: 180, zoom: 4 });
    assert.deepEqual([400 * camera.zoom + camera.x, 200 * camera.zoom + camera.y], [(400 - 380) * 4, (200 - 180) * 4]);
  });

  it('finds the box of an item, a point and an area anchor, and none for a deleted item or the whole board', () => {
    const elements: BoardElement[] = [note('a', 0, 0), note('b', 300, 40)];
    assert.deepEqual(anchorBox(itemCommentDraft(elements[1]!, { x: 350, y: 90 }, elements).anchor, elements), { x: 300, y: 40, w: 100, h: 100 });
    assert.deepEqual(anchorBox(pointCommentDraft({ x: 700, y: 20 }, elements).anchor, elements), { x: 700, y: 20, w: 0, h: 0 });
    const area = anchorBox(areaCommentDraft({ x: -10, y: -10, w: 450, h: 200 }, { x: 440, y: -10 }, elements).anchor, elements);
    assert.ok(area);
    assert.deepEqual([Math.round(area.x), Math.round(area.y), Math.round(area.w), Math.round(area.h)], [-10, -10, 450, 200]);
    const onB = itemCommentDraft(elements[1]!, { x: 350, y: 90 }, elements).anchor;
    assert.equal(anchorBox(onB, [elements[0]!]), null);
    assert.equal(anchorBox('', elements), null);
  });

  it('draws the items in a picture\'s box and the ends of arrows that cross it, in board order', () => {
    const elements: BoardElement[] = [note('a', 0, 0), note('far', 2000, 0), note('b', 300, 0), arrow('link', 'a', 'far')];
    const ids = (box: { x: number; y: number; w: number; h: number }) => itemsInArea(elements, box).map((element) => element.id);
    assert.deepEqual(ids({ x: 250, y: -20, w: 200, h: 150 }), ['a', 'far', 'b', 'link']);
    assert.deepEqual(ids({ x: 250, y: 200, w: 200, h: 150 }), []);
    // The arrow leaves the note at its edge: a box inside the note draws the note alone.
    assert.deepEqual(ids({ x: -10, y: -10, w: 50, h: 50 }), ['a']);
  });
});
