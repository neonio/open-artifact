import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { COMMON_TEXT_SIZES, textSizeChoices, wholeSizeMessage } from '../src/lib/text-size-choices.ts';

describe('the sizes "Type a size" offers', () => {
  it('lists the common sizes and the ones in use, in range and in order, before anything is typed', () => {
    assert.deepEqual(textSizeChoices('', [], 8, 400), [...COMMON_TEXT_SIZES]);
    assert.deepEqual(textSizeChoices('  ', [37, 14], 8, 400).slice(0, 10), [10, 12, 14, 16, 18, 20, 24, 28, 32, 37]);
    assert.deepEqual(textSizeChoices('', [undefined], 12, 30), [12, 14, 16, 18, 20, 24, 28]);
  });

  it('lists every size in range that starts with a typed whole number', () => {
    assert.deepEqual(textSizeChoices('3', [], 8, 40), [30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40].filter((size) => String(size).startsWith('3')));
    assert.deepEqual(textSizeChoices('12', [], 8, 400), [12, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129]);
    assert.deepEqual(textSizeChoices('024px', [], 8, 99), [24]);
    assert.deepEqual(textSizeChoices('\uff19', [], 8, 100), [9, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99]);
    assert.deepEqual(textSizeChoices('\u0662\u0664 p', [], 8, 99), [24]);
    assert.deepEqual(textSizeChoices('\u06f2\u06f4PX', [], 8, 99), [24]);
    assert.deepEqual(textSizeChoices('\uff12\uff14\uff50\uff58', [], 8, 99), [24]);
  });

  it('lists nothing for text that is no whole number, or out of range', () => {
    assert.deepEqual(textSizeChoices('1.5', [], 8, 400), []);
    assert.deepEqual(textSizeChoices('abc', [], 8, 400), []);
    assert.deepEqual(textSizeChoices('0', [], 8, 400), []);
    assert.deepEqual(textSizeChoices('000px', [], 8, 400), []);
    assert.deepEqual(textSizeChoices('px', [], 8, 400), []);
    assert.deepEqual(textSizeChoices('-24', [], 8, 400), []);
    assert.deepEqual(textSizeChoices('5', [], 8, 40), []);
  });

  it('says the range when nothing fits', () => {
    assert.equal(wholeSizeMessage(8, 400), 'Enter a whole number from 8 to 400.');
  });
});
