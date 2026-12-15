/**
 * Aiming from the item menu: which commands an item gets, how Tab walks the
 * board, where arrow keys take an arrow end, where a carried selection lands,
 * and the Size and rotation fields' words.
 */

import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { arrowEndIds, type ArrowElement, type Board, type BoardElement, type ShapeElement } from '@openartifactsai/whiteboard-core';
import { aimCommandsFor, grabOffset, nextAimTarget, placeBy, smallestStep, steppedDrop, OFF_ITEM_DISTANCE, PLACE_GAP } from '../src/lib/aim.ts';
import { columnMessage, shownAngle, sizeFieldsAt, sizeFieldsName, unchangedMessage } from '../src/lib/size-fields.ts';
import { onAnnouncement } from '../src/services/announce.ts';
import { aimAt, cancelAim, currentAim, placeAim, startAim } from '../src/services/aim.ts';
import { setBoardSnapshot, useBoard } from '../src/state/board.ts';
import { useAim } from '../src/state/aim.ts';
import { useSelection } from '../src/state/selection.ts';
import { useTool } from '../src/state/tool.ts';

function shape(id: string, x: number, y: number, extra: Partial<ShapeElement> = {}): ShapeElement {
  return { type: 'shape', id, kind: 'rect', color: 'white', text: '', x, y, w: 100, h: 60, ...extra };
}

function arrow(id: string, from: string, to: string): ArrowElement {
  return { type: 'arrow', id, from, to, head: 'end', dash: false, color: 'ink' };
}

function load(elements: BoardElement[], selected: string[]): void {
  const board: Board = { title: 'Board', content: { elements } };
  setBoardSnapshot(board, { status: 'ready', pending: 0 });
  useSelection.getState().clear();
  useSelection.getState().select(selected);
}

function said(run: () => void): string[] {
  const heard: string[] = [];
  const stop = onAnnouncement((message) => heard.push(message));
  try {
    run();
  } finally {
    stop();
  }
  return heard;
}

afterEach(() => {
  useAim.getState().set(null);
  useSelection.getState().clear();
  useTool.getState().pick({ tool: 'select' });
});

describe('the aiming commands an item gets', () => {
  it('gives a lone shape Move, Resize and rotate, Connect to and Select more', () => {
    assert.deepEqual(aimCommandsFor([shape('s', 0, 0)], () => false), ['move', 'size-turn', 'connect', 'more']);
  });

  it('gives a lone arrow its ends, its bend when a leg can move, and no Move when both ends hold items', () => {
    const tied = arrow('a', 's', 't');
    assert.deepEqual(aimCommandsFor([tied], () => true), ['move-start', 'move-end', 'bend', 'more']);
    assert.deepEqual(aimCommandsFor([tied], () => false), ['move-start', 'move-end', 'more']);
    const loose: ArrowElement = { type: 'arrow', id: 'b', from: [0, 0], to: [50, 0], head: 'end', dash: false, color: 'ink' };
    assert.equal(arrowEndIds(loose).length, 0);
    assert.equal(aimCommandsFor([loose], () => false)[0], 'move');
  });

  it('gives several shapes no Connect to', () => {
    assert.deepEqual(aimCommandsFor([shape('s', 0, 0), shape('t', 200, 0)], () => false), ['move', 'size-turn', 'more']);
  });
});

describe('walking the board while aiming', () => {
  const order = ['a', 'b', 'c', 'd'];

  it('goes to the next item it takes, wrapping around', () => {
    assert.equal(nextAimTarget(order, 'b', 'next', () => true), 'c');
    assert.equal(nextAimTarget(order, 'd', 'next', () => true), 'a');
    assert.equal(nextAimTarget(order, 'a', 'previous', () => true), 'd');
    assert.equal(nextAimTarget(order, 'a', 'next', (id) => id !== 'b'), 'c');
  });

  it('starts from the ends with Home and End, and finds nothing when nothing is taken', () => {
    assert.equal(nextAimTarget(order, 'c', 'first', () => true), 'a');
    assert.equal(nextAimTarget(order, 'c', 'last', () => true), 'd');
    assert.equal(nextAimTarget(order, undefined, 'next', () => true), 'a');
    assert.equal(nextAimTarget(order, 'a', 'next', () => false), undefined);
  });
});

describe('arrow keys on an aimed arrow end', () => {
  const box = { x: 0, y: 0, w: 100, h: 60 };
  const boundsOf = (id: string) => (id === 't' ? box : undefined);

  it('moves a point by one, or ten with Shift', () => {
    assert.deepEqual(steppedDrop({ end: [5, 5] }, 'ArrowRight', false, boundsOf, 's'), { end: [6, 5] });
    assert.deepEqual(steppedDrop({ end: [5, 5] }, 'ArrowUp', true, boundsOf, 's'), { end: [5, -5] });
  });

  it('picks the side the key points at, then leaves the item past that side', () => {
    const side = steppedDrop({ end: 't' }, 'ArrowRight', false, boundsOf, 's');
    assert.deepEqual(side, { end: 't', side: 'right' });
    assert.deepEqual(steppedDrop(side, 'ArrowRight', false, boundsOf, 's'), { end: [100 + OFF_ITEM_DISTANCE, 30] });
  });

  it('leaves the drop as it is for other keys', () => {
    const drop = { end: [1, 2] as [number, number] };
    assert.equal(steppedDrop(drop, 'a', false, boundsOf, 's'), drop);
  });
});

describe('where a carried selection lands', () => {
  const moving = { x: 0, y: 0, w: 40, h: 20 };

  it('goes to the right of an item, or below when the right is taken', () => {
    const host = { x: 0, y: 0, w: 100, h: 60 };
    assert.deepEqual(placeBy(host, 'beside', moving, []), { x: 100 + PLACE_GAP, y: 0 });
    const blocker = { x: 100 + PLACE_GAP, y: 0, w: 50, h: 50 };
    assert.deepEqual(placeBy(host, 'beside', moving, [blocker]), { x: 0, y: 60 + PLACE_GAP });
  });

  it('fills a section from its top left', () => {
    const section = { x: 0, y: 0, w: 400, h: 300 };
    assert.deepEqual(placeBy(section, 'inside', moving, []), { x: PLACE_GAP, y: PLACE_GAP });
  });

  it('sits a sticker on its host’s top right', () => {
    assert.deepEqual(placeBy({ x: 0, y: 0, w: 100, h: 60 }, 'on', moving, []), { x: 60, y: 0 });
  });

  it('holds a selection by the middle of its part in view', () => {
    assert.deepEqual(grabOffset({ x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: 0, w: 500, h: 500 }), { x: 75, y: 50 });
    assert.deepEqual(grabOffset({ x: 0, y: 0, w: 100, h: 100 }, { x: 500, y: 500, w: 10, h: 10 }), { x: 50, y: 50 });
  });
});

describe('the smallest step that changes a bend', () => {
  it('doubles until one works, then halves back', () => {
    assert.equal(smallestStep((step) => step >= 37), 37);
    assert.equal(smallestStep(() => true), 1);
    assert.equal(smallestStep(() => false), undefined);
  });
});

describe('aiming on the board', () => {
  it('moves a shape beside the item it is placed by and says where', () => {
    load([shape('s', 0, 0), shape('t', 300, 0)], ['s']);
    assert.equal(startAim('move', { keyboard: true }), true);
    assert.notEqual(currentAim(), null);
    aimAt('t');
    const heard = said(() => placeAim());
    assert.equal(currentAim(), null);
    const moved = useBoard.getState().byId.get('s') as ShapeElement;
    assert.deepEqual([moved.x, moved.y], [300 + 100 + PLACE_GAP, 0]);
    assert.match(heard.join(' '), /Placed/);
  });

  it('puts a carried shape back when canceled', () => {
    load([shape('s', 0, 0), shape('t', 300, 0)], ['s']);
    startAim('move', { keyboard: true });
    aimAt('t');
    const heard = said(() => cancelAim());
    const back = useBoard.getState().byId.get('s') as ShapeElement;
    assert.deepEqual([back.x, back.y], [0, 0]);
    assert.deepEqual(heard, ['Canceled']);
  });

  it('connects a shape to the item it is aimed at', () => {
    load([shape('s', 0, 0), shape('t', 300, 0)], ['s']);
    assert.equal(startAim('connect', { keyboard: true }), true);
    aimAt('t');
    const heard = said(() => placeAim());
    const made = [...useBoard.getState().byId.values()].find((element): element is ArrowElement => element.type === 'arrow');
    assert.ok(made);
    assert.deepEqual(arrowEndIds(made), ['s', 't']);
    assert.deepEqual(useSelection.getState().ids, [made.id]);
    assert.match(heard.join(' '), /arrow/i);
  });

  it('adds and removes items while selecting more, and says the count when done', () => {
    load([shape('s', 0, 0), shape('t', 300, 0)], ['s']);
    startAim('more', { keyboard: true });
    aimAt('t');
    said(() => placeAim());
    assert.deepEqual([...useSelection.getState().ids].sort(), ['s', 't']);
    assert.deepEqual(said(() => cancelAim()), ['Done selecting, 2 items selected']);
  });
});

describe('the Size and rotation fields', () => {
  it('names themselves by what they change', () => {
    assert.equal(sizeFieldsName(true, false), 'Size');
    assert.equal(sizeFieldsName(true, true), 'Size and rotation');
    assert.equal(sizeFieldsName(false, true), 'Rotation');
  });

  it('says what Escape kept and which column is picked', () => {
    assert.equal(unchangedMessage('100'), 'Not changed, still 100');
    assert.equal(columnMessage(2, 'Q1', 100), 'Column 2, “Q1”, 100 pixels wide');
    assert.equal(columnMessage(1, '', 1), 'Column 1, 1 pixel wide');
  });

  it('shows a lone item’s angle, and for several how far they turned since opening', () => {
    assert.equal(shownAngle(30, 0, false), 30);
    assert.equal(shownAngle(50, 20, true), 30);
  });

  it('opens under the selection, kept inside the board', () => {
    const board = { left: 0, top: 0, right: 800, bottom: 600 };
    assert.deepEqual(sizeFieldsAt(board, { x: 100, y: 200 }, 12, { top: 0, bottom: 0 }), { x: 100, y: 220 });
    assert.deepEqual(sizeFieldsAt(board, { x: -50, y: 900 }, 12, { top: 0, bottom: 80 }), { x: 8, y: 520 });
  });
});
