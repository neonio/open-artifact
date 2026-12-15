/**
 * The Ask pane's width (#160): it was fixed at 360px, too narrow to read a long answer, a table or code. The person now
 * drags its inner edge or moves it with the keys; the width is kept in this browser for every artifact.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASK_WIDTH_CAP, ASK_WIDTH_KEY, ASK_WIDTH_MIN, askEdgeDistance, askWidthMax, clampAskWidth, keyedAskWidth, readAskWidth, writeAskWidth } from '../src/shell/ask-width.ts';

test('the widest the pane gets: three quarters of the window, between the first width and the cap', () => {
  assert.equal(askWidthMax(1440), ASK_WIDTH_CAP, 'a wide window stops at the cap');
  assert.equal(askWidthMax(800), 600);
  assert.equal(askWidthMax(801), 600, 'whole pixels');
  assert.equal(askWidthMax(400), ASK_WIDTH_MIN, 'a narrow window still allows the first width');
});

test('a width is whole pixels between the first width and the widest', () => {
  assert.equal(clampAskWidth(500.4, 720), 500);
  assert.equal(clampAskWidth(100, 720), ASK_WIDTH_MIN);
  assert.equal(clampAskWidth(9000, 600), 600);
  assert.equal(clampAskWidth(Number.NaN, 720), ASK_WIDTH_MIN);
});

test('a drag keeps the edge under the pointer, on either side', () => {
  // The pane is 360 wide in a 1200 window: its edge is at 840. Pressed 2px right of the edge, moved 100px left.
  const grip = askEdgeDistance(842, 1200, false) - 360;
  assert.equal(askEdgeDistance(742, 1200, false) - grip, 460);
  // Right to left, the pane is on the left: its edge is at 360.
  const rtlGrip = askEdgeDistance(358, 1200, true) - 360;
  assert.equal(askEdgeDistance(458, 1200, true) - rtlGrip, 460);
});

test('keys: the arrow toward the page widens it, Home and End go to the ends, Enter swaps them', () => {
  assert.equal(keyedAskWidth('ArrowLeft', false, 400, 720, false), 408);
  assert.equal(keyedAskWidth('ArrowLeft', true, 400, 720, false), 432);
  assert.equal(keyedAskWidth('ArrowRight', false, 400, 720, false), 392);
  assert.equal(keyedAskWidth('ArrowRight', false, 400, 720, true), 408, 'right to left, the page is to the right');
  assert.equal(keyedAskWidth('ArrowRight', false, ASK_WIDTH_MIN, 720, false), ASK_WIDTH_MIN, 'not narrower than the first width');
  assert.equal(keyedAskWidth('Home', false, 600, 720, false), ASK_WIDTH_MIN);
  assert.equal(keyedAskWidth('End', false, 400, 720, false), 720);
  assert.equal(keyedAskWidth('Enter', false, 400, 720, false), 720);
  assert.equal(keyedAskWidth('Enter', false, 720, 720, false), ASK_WIDTH_MIN);
  assert.equal(keyedAskWidth('a', false, 400, 720, false), undefined);
});

test('the width is kept in this browser, and a browser that keeps nothing still works', () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
  assert.equal(readAskWidth(storage), undefined);
  writeAskWidth(512, storage);
  assert.equal(kept.get(ASK_WIDTH_KEY), '512');
  assert.equal(readAskWidth(storage), 512);
  kept.set(ASK_WIDTH_KEY, 'wide');
  assert.equal(readAskWidth(storage), undefined);
  const refusing = {
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('denied');
    },
  };
  assert.equal(readAskWidth(refusing), undefined);
  writeAskWidth(512, refusing);
});
