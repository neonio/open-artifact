/**
 * Commenting from the keyboard and the menus: the words, the box an area
 * comment starts from, the arrow keys' steps, what a box covers, where a
 * comment on an item is pinned and the empty spot a comment on the board
 * goes to.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AREA_START_SIZE,
  areaBigEnough,
  areaCoverMessage,
  commentWords,
  emptySpot,
  itemPinPoint,
  startArea,
  steppedArea,
} from '../src/lib/area-comment.ts';

describe('commentWords', () => {
  it('names the Return key in the keys hint and the armed line', () => {
    const words = commentWords('Return');
    assert.equal(words.onArea, 'Comment on an area…');
    assert.equal(words.howBox, 'Use arrow keys to move, Shift+arrow keys to resize, and Return to comment.');
    assert.equal(words.keys, 'Marking an area: arrow keys to move, Shift+arrow keys to resize, Return to comment, Escape to cancel.');
    assert.equal(words.armed, 'Press Return again to start a new comment here.');
    assert.equal(commentWords('Enter').armed, 'Press Enter again to start a new comment here.');
  });
});

describe('the box', () => {
  it('needs its shorter side 12 screen pixels long', () => {
    assert.equal(areaBigEnough({ x: 0, y: 0, w: 100, h: 12 }, 1), true);
    assert.equal(areaBigEnough({ x: 0, y: 0, w: 100, h: 11 }, 1), false);
    assert.equal(areaBigEnough({ x: 0, y: 0, w: 100, h: 6 }, 2), true);
  });

  it('moves by 24 screen pixels, and resizes from the bottom right, never under one step', () => {
    const box = { x: 0, y: 0, w: 100, h: 50 };
    assert.deepEqual(steppedArea(box, [1, 0], false, 2), { x: 12, y: 0, w: 100, h: 50 });
    assert.deepEqual(steppedArea(box, [0, -1], true, 1), { x: 0, y: 0, w: 100, h: 26 });
    assert.deepEqual(steppedArea({ x: 0, y: 0, w: 30, h: 30 }, [-1, -1], true, 1), { x: 0, y: 0, w: 24, h: 24 });
  });

  it('starts around a small item with some room, else in the middle of the view', () => {
    const view = { w: 1000, h: 800, top: 100, bottom: 100 };
    const camera = { x: 0, y: 0, zoom: 2 };
    assert.deepEqual(startArea(camera, view, { x: 10, y: 10, w: 40, h: 20 }), { x: 4, y: 4, w: 52, h: 32 });
    assert.deepEqual(startArea(camera, view, { x: 0, y: 0, w: 300, h: 20 }), { x: 208, y: 170, w: AREA_START_SIZE.w / 2, h: AREA_START_SIZE.h / 2 });
    assert.deepEqual(startArea({ x: 0, y: 0, zoom: 1 }, view, undefined), { x: 416, y: 340, w: 168, h: 120 });
  });

  it('says its size and what it covers', () => {
    const box = { x: 0, y: 0, w: 168.4, h: 119.6 };
    assert.equal(areaCoverMessage(box, []), '168 by 120, covers nothing');
    assert.equal(areaCoverMessage(box, ['Note “Plan”']), '168 by 120, covers Note “Plan”');
    assert.equal(areaCoverMessage(box, ['a', 'b', 'c']), '168 by 120, covers 3 items');
  });
});

describe('itemPinPoint', () => {
  it('pins 16 screen pixels in from the top right, less on a small item', () => {
    assert.deepEqual(itemPinPoint({ x: 0, y: 0, w: 200, h: 100 }, undefined, 2), { x: 192, y: 8 });
    assert.deepEqual(itemPinPoint({ x: 0, y: 0, w: 40, h: 20 }, undefined, 1), { x: 35, y: 5 });
  });

  it('pins inside the part of the item in view', () => {
    assert.deepEqual(itemPinPoint({ x: 0, y: 0, w: 400, h: 400 }, { x: -100, y: 100, w: 300, h: 500 }, 1), { x: 184, y: 116 });
  });
});

describe('emptySpot', () => {
  const view = { left: 0, top: 0, right: 400, bottom: 300 };
  it('takes the middle when it is free', () => {
    assert.deepEqual(emptySpot(view, [], () => true), { x: 200, y: 150 });
  });

  it('keeps 24 pixels from what is there, nearest the middle first', () => {
    const spot = emptySpot(view, [{ left: 150, top: 100, right: 250, bottom: 200 }], () => true);
    assert.ok(spot);
    assert.ok(spot.x <= 126 || spot.x >= 274 || spot.y <= 76 || spot.y >= 224, JSON.stringify(spot));
    assert.equal(Math.hypot(spot.x - 200, spot.y - 150) <= 128, true);
  });

  it('finds none when nothing is free', () => {
    assert.equal(emptySpot(view, [], () => false), undefined);
    assert.equal(emptySpot(view, [{ left: -50, top: -50, right: 450, bottom: 350 }], () => true), undefined);
  });
});
