import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ratioShape, readRatioName, sameShape, shownRatio, sizeOfRatio, sizeRatioName, wholeRatio } from '../src/shape-ratio.ts';

test('a ratio is made as large as fits 1920 by 1080, either way up, in even pixels', () => {
  assert.deepEqual(sizeOfRatio([16, 9]), { width: 1920, height: 1080 });
  assert.deepEqual(sizeOfRatio([9, 16]), { width: 1080, height: 1920 });
  assert.deepEqual(sizeOfRatio([4, 5]), { width: 1080, height: 1350 });
  assert.deepEqual(sizeOfRatio([21, 9]), { width: 1920, height: 822 });
  assert.deepEqual(sizeOfRatio([1, 3]), { width: 640, height: 1920 });
});

test('a size is named by small whole numbers that make it, else to two decimals against 1', () => {
  assert.equal(sizeRatioName({ width: 1920, height: 822 }), '21:9');
  assert.equal(sizeRatioName({ width: 2520, height: 1080 }), '21:9');
  assert.equal(sizeRatioName({ width: 1280, height: 800 }), '16:10');
  assert.equal(sizeRatioName({ width: 1200, height: 628 }), '1.91:1');
  assert.equal(sizeRatioName({ width: 804, height: 1920 }), '1:2.39');
  assert.deepEqual(wholeRatio({ width: 1920, height: 804 }), null);
  assert.deepEqual(shownRatio({ width: 1440, height: 1080 }), [4, 3]);
  assert.ok(sameShape({ width: 1920, height: 1080 }, { width: 1280, height: 720 }));
  assert.ok(!sameShape({ width: 1920, height: 1080 }, { width: 1920, height: 822 }));
});

test('a written ratio reads up to four digits and two decimals a term, and makes a shape from 1:3 to 3:1', () => {
  assert.deepEqual(readRatioName('2.39:1'), [2.39, 1]);
  assert.equal(readRatioName('2.395:1'), null);
  assert.equal(readRatioName('wide'), null);
  assert.deepEqual(ratioShape([32, 18]), { id: 'wide', ratio: '16:9', width: 1920, height: 1080 });
  assert.deepEqual(ratioShape([2.39, 1]), { id: 'custom', ratio: '2.39:1', width: 1920, height: 804 });
  assert.deepEqual(ratioShape([42, 18]), { id: 'custom', ratio: '21:9', width: 1920, height: 822 });
  assert.equal(ratioShape([3.01, 1]), null);
  assert.equal(ratioShape([0, 1]), null);
  assert.equal(ratioShape([10000, 9999]), null);
});
