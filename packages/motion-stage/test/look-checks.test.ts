import assert from 'node:assert/strict';
import { test } from 'node:test';
import { colorAlpha, emptyStretch, grazedEdge, insideFrame, lettersOf, overlapOfSmaller } from '../src/runtime/look/boxes.ts';
import { clip, stackedRows, type WordRow } from '../src/runtime/look/rows.ts';

test('two boxes overlap by the share of the smaller one they have in common', () => {
  const big = { x: 0, y: 0, w: 100, h: 100 };
  const small = { x: 90, y: 0, w: 20, h: 10 };
  assert.equal(overlapOfSmaller(big, small), 0.5);
  assert.equal(overlapOfSmaller(big, { x: 200, y: 0, w: 10, h: 10 }), 0);
});

test('a box is cut to the frame, and a sliver left of it is none', () => {
  const frame = { x: 0, y: 0, w: 100, h: 100 };
  assert.deepEqual(insideFrame({ x: -10, y: 50, w: 30, h: 100 }, frame), { x: 0, y: 50, w: 20, h: 50 });
  assert.equal(insideFrame({ x: 99.5, y: 0, w: 10, h: 10 }, frame), null);
});

test('the letters of a line lie in the middle 60% of its box', () => {
  assert.deepEqual(lettersOf({ x: 0, y: 100, w: 50, h: 100 }), { x: 0, y: 122, w: 50, h: 60 });
});

test('reads the alpha of rgb, rgba and slashed colors', () => {
  assert.equal(colorAlpha('rgb(1, 2, 3)'), 1);
  assert.equal(colorAlpha('rgba(1, 2, 3, 0.4)'), 0.4);
  assert.equal(colorAlpha('color(srgb 1 0 0 / 0.2)'), 0.2);
  assert.equal(colorAlpha('oklch(0.5 0.1 20 / 50%)'), 0.5);
  assert.equal(colorAlpha('transparent'), 0);
});

test('words graze the top or bottom of a box from outside it, by up to a third of their height', () => {
  const box = { x: 0, y: 100, w: 200, h: 80 };
  assert.equal(grazedEdge({ x: 20, y: 70, w: 100, h: 30 }, box, 40), 'top');
  assert.equal(grazedEdge({ x: 20, y: 75, w: 100, h: 30 }, box, 40), 'top');
  assert.equal(grazedEdge({ x: 20, y: 85, w: 100, h: 30 }, box, 40), null, 'half inside is set on purpose');
  assert.equal(grazedEdge({ x: 20, y: 178, w: 100, h: 30 }, box, 40), 'bottom');
  assert.equal(grazedEdge({ x: 20, y: 40, w: 100, h: 30 }, box, 40), null, 'clear of it');
  assert.equal(grazedEdge({ x: 195, y: 75, w: 100, h: 30 }, box, 40), null, 'hardly across it');
});

test('a card is empty for a stretch only when two empty moments half a second apart have nothing filled between', () => {
  assert.equal(emptyStretch([1], [], 1), null);
  assert.deepEqual(emptyStretch([1, 1.6], [], 1.6), [1, 1.6]);
  assert.equal(emptyStretch([1, 1.6], [1.3], 1.6), null, 'filled between');
  assert.equal(emptyStretch([1, 1.6], [], 1.6, [1.3]), null, 'still to be drawn between');
  assert.deepEqual(emptyStretch([2, 1.2, 1.5], [], 1.5), [1.5, 2], 'the first moment far enough away');
  assert.deepEqual(emptyStretch([1, 1.6, 1.3], [], 1.3), [1, 1.6], 'a look drawing out of order');
});

const row = (owner: number, text: string, top: number, size = 100, left = 0): WordRow => ({
  owner,
  text,
  size,
  baseline: top + 0.8 * size,
  top: top + 0.1 * size,
  bottom: top + 0.9 * size,
  left,
  right: left + 60 * text.length,
});

test('three rows of one size, two of them a word each, are words stacked a word a row', () => {
  const rows = [row(1, 'Make', 0), row(1, 'every', 110), row(1, 'frame count', 220)];
  assert.deepEqual(stackedRows(rows, 50), [{ rows: 3, text: 'Make every frame count' }]);
});

test('rows of two words each, small words, and rows far apart are no stack', () => {
  assert.deepEqual(stackedRows([row(1, 'Make it', 0), row(1, 'every one', 110), row(1, 'count now', 220)], 50), []);
  assert.deepEqual(stackedRows([row(1, 'Make', 0, 30), row(1, 'every', 33, 30), row(1, 'frame', 66, 30)], 50), []);
  assert.deepEqual(stackedRows([row(1, 'Make', 0), row(1, 'every', 400), row(1, 'frame', 800)], 50), []);
  assert.deepEqual(stackedRows([row(1, 'Make', 0), row(2, 'every', 110), row(3, 'frame', 220)], 50), [], 'three elements');
});

test('Chinese or Japanese rows never read as a word each', () => {
  assert.deepEqual(stackedRows([row(1, '每一', 0), row(1, '帧都', 110), row(1, '重要', 220)], 50), []);
});

test('clips long words with an ellipsis', () => {
  assert.equal(clip('short', 10), 'short');
  assert.equal(clip('a longer line of words', 10), 'a longer …');
});
