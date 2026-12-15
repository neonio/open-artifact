import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardKeyTarget, boardLayout, boardRatio, innerHeight, isBoardMoveKey, leastCell, stillWidth } from '../src/storyboard/layout.ts';
import { describeWithRetyped } from '../src/storyboard/described.ts';

test('a scene is at least 136 px wide for wide films, 104 for tall ones, 120 between, more with larger text', () => {
  assert.equal(leastCell(16 / 9), 136);
  assert.equal(leastCell(9 / 16), 104);
  assert.equal(leastCell(1), 120);
  assert.equal(leastCell(16 / 9, 1.5), 204);
  assert.equal(leastCell(16 / 9, 0.8), 136);
});

test('stills keep the film’s shape between 0.4 and 2.5', () => {
  assert.equal(boardRatio(16 / 9), 16 / 9);
  assert.equal(boardRatio(0.1), 0.4);
  assert.equal(boardRatio(4), 2.5);
});

test('the grid’s height leaves out its padding, and is 0 while the box is not laid out', () => {
  assert.equal(innerHeight(0, 500), 0);
  assert.equal(innerHeight(600, 500), 468);
  assert.equal(innerHeight(10, 20), 1);
});

test('six wide scenes fill a roomy box in three columns, all in view', () => {
  const layout = boardLayout({ width: 1200, height: 700 }, 16 / 9, 6);
  assert.deepEqual(layout, { columns: 3, cell: 389, fits: true });
});

test('a box too small to show every scene scrolls, with columns as even as they can be', () => {
  const layout = boardLayout({ width: 700, height: 300 }, 16 / 9, 10);
  assert.equal(layout.fits, false);
  assert.equal(layout.beside, undefined);
  assert.equal(layout.columns, 4);
  assert.ok(layout.cell >= leastCell(16 / 9));
});

test('without a height the grid is laid out by width alone', () => {
  const layout = boardLayout({ width: 900, height: 0 }, 16 / 9, 12);
  assert.equal(layout.fits, false);
  assert.equal(layout.columns, 6);
});

test('a short box puts each still beside its caption', () => {
  const layout = boardLayout({ width: 1000, height: 40 }, 16 / 9, 8);
  assert.equal(layout.fits, false);
  assert.ok(layout.beside !== undefined && layout.beside >= 8);
  assert.ok(layout.columns >= 1 && layout.columns <= 8);
  assert.equal(layout.lines, 2);
  const shorter = boardLayout({ width: 1000, height: 2 }, 16 / 9, 8);
  assert.equal(shorter.lines, 1);
});

test('no scenes or no width: one column as wide as the box', () => {
  assert.deepEqual(boardLayout({ width: 640.7, height: 400 }, 1, 0), { columns: 1, cell: 640, fits: false });
  assert.deepEqual(boardLayout({ width: 0, height: 400 }, 1, 3), { columns: 1, cell: 0, fits: false });
});

test('at most twelve scenes in a row', () => {
  const layout = boardLayout({ width: 5000, height: 120 }, 16 / 9, 30);
  assert.ok(layout.columns <= 12);
});

test('stills are drawn 640 wide for big scenes on a sharp screen, else 320, under a pixel count', () => {
  assert.equal(stillWidth(400, 2, false), 640);
  assert.equal(stillWidth(150, 2, false), 320);
  assert.equal(stillWidth(400, 2, true), 320);
  assert.equal(stillWidth(400, 1, false), 640);
  assert.equal(stillWidth(400, 2, false, 9 / 16), 480);
  assert.equal(stillWidth(0, 1, true, 0.01), 64);
});

test('arrow keys move through the grid; right-to-left flips the side arrows', () => {
  assert.equal(boardKeyTarget('ArrowRight', 0, 6, 3), 1);
  assert.equal(boardKeyTarget('ArrowLeft', 0, 6, 3), null);
  assert.equal(boardKeyTarget('ArrowDown', 1, 6, 3), 4);
  assert.equal(boardKeyTarget('ArrowDown', 4, 6, 3), null);
  assert.equal(boardKeyTarget('ArrowUp', 4, 6, 3), 1);
  assert.equal(boardKeyTarget('Home', 4, 6, 3), 0);
  assert.equal(boardKeyTarget('End', 0, 6, 3), 5);
  assert.equal(boardKeyTarget('ArrowRight', 2, 6, 3, true), 1);
  assert.equal(boardKeyTarget('ArrowLeft', 2, 6, 3, true), 3);
  assert.equal(boardKeyTarget('a', 2, 6, 3), null);
  assert.equal(isBoardMoveKey('End'), true);
  assert.equal(isBoardMoveKey('Tab'), false);
});

test('a scene’s description says what the viewer retyped, word for word, longest first', () => {
  const retyped = { lines: [{ was: 'Bread', v: 'Loaves' }, { was: 'Fresh bread', v: 'Warm loaves' }, { was: 'same', v: 'same' }] };
  assert.equal(describeWithRetyped('Fresh bread, then Bread again; Breadth stays.', retyped), 'Warm loaves, then Loaves again; Breadth stays.');
  assert.equal(describeWithRetyped('', retyped), '');
  assert.equal(describeWithRetyped('Bread', null), 'Bread');
  assert.equal(describeWithRetyped('the same', retyped), 'the same');
});
