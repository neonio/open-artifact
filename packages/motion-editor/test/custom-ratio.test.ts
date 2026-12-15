import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ratioShape, type FilmViewTile, type RatioShape } from '@openartifactsai/motion-core';
import { customRatioProblem, customRatiosFull, readRatioTerm, sizeLabel, termText } from '../src/versions/custom-ratio.ts';

const shape = (across: number, down: number): RatioShape => {
  const made = ratioShape([across, down]);
  if (made === null) throw new Error('no shape');
  return made;
};
const tile = (made: RatioShape | null, size = made ?? { width: 1920, height: 1080 }): FilmViewTile => ({
  view: { version: null, ratio: made?.ratio ?? null },
  size: { width: size.width, height: size.height },
  shape: made,
});

test('a typed term reads up to four digits and two decimals', () => {
  assert.equal(readRatioTerm('21'), 21);
  assert.equal(readRatioTerm(' 2.39 '), 2.39);
  assert.equal(readRatioTerm('2,39'), 2.39);
  assert.equal(readRatioTerm('2.395'), null);
  assert.equal(readRatioTerm('12345'), null);
  assert.equal(readRatioTerm(''), null);
  assert.equal(termText(2.39), '2.39');
});

test('a ratio the open version has or waits for is not asked again', () => {
  const tiles = [tile(null), tile(shape(9, 16))];
  assert.equal(customRatioProblem(shape(32, 18), tiles, []), 'Wide, 16:9 is already added.');
  assert.equal(customRatioProblem(shape(9, 16), tiles, []), 'Tall, 9:16 is already added.');
  assert.equal(customRatioProblem(shape(21, 9), tiles, [shape(42, 18)]), 'On its way');
  assert.equal(customRatioProblem(shape(4, 3), tiles, []), null);
  assert.equal(sizeLabel({ width: 1920, height: 804 }), '2.39:1');
});

test('six ratios beyond the four, listed or on their way, fill the film', () => {
  const listed = [tile(null), tile(shape(21, 9)), tile(shape(4, 3)), tile(shape(3, 4)), tile(shape(9, 16))];
  assert.equal(customRatiosFull(listed, [shape(2, 1), shape(1, 2)]), false);
  assert.equal(customRatiosFull(listed, [shape(2, 1), shape(1, 2), shape(5, 4)]), true);
});
