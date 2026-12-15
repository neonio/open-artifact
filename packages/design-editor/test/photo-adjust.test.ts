import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { NO_ADJUSTMENTS, readAdjustments, writeAdjustments } from '../src/lib/photo-adjust.ts';

describe('picture adjustments', () => {
  it('reads each adjustment from the filter, warm and cool', () => {
    assert.deepEqual(readAdjustments('brightness(1.2) contrast(90%) saturate(1.5) sepia(0.25)')?.adjust, { brightness: 20, contrast: -10, saturation: 50, warmth: 50 });
    assert.deepEqual(readAdjustments('invert(1) sepia(0.5) invert(1)')?.adjust, { ...NO_ADJUSTMENTS, warmth: -100 });
    assert.deepEqual(readAdjustments('')?.adjust, NO_ADJUSTMENTS);
    assert.deepEqual(readAdjustments('none')?.adjust, NO_ADJUSTMENTS);
  });

  it('writes 1 + value / 100 with three decimals, leaves out zeros and keeps the shadow last', () => {
    const read = readAdjustments('blur(2px) drop-shadow(0 2px 4px black)')!;
    assert.equal(writeAdjustments({ brightness: 12.3456, contrast: 0, saturation: -100, warmth: 33 }, read), 'blur(2px) brightness(1.123) saturate(0) sepia(0.165) drop-shadow(0 2px 4px black)');
    assert.equal(writeAdjustments({ ...NO_ADJUSTMENTS, warmth: -20 }, readAdjustments('')!), 'invert(1) sepia(0.1) invert(1)');
    assert.equal(writeAdjustments(NO_ADJUSTMENTS, readAdjustments('brightness(1.5)')!), undefined);
  });

  it('keeps an adjustment where it was written, and other functions as written', () => {
    const read = readAdjustments('contrast(1.1) grayscale(1) brightness(0.9)')!;
    assert.equal(writeAdjustments({ ...read.adjust, brightness: 10 }, read), 'contrast(1.1) grayscale(1) brightness(1.1)');
  });

  it('keeps what the sliders cannot reach as written, and refuses variables or text that is not functions', () => {
    const read = readAdjustments('brightness(3) sepia(0.8)')!;
    assert.deepEqual(read.adjust, NO_ADJUSTMENTS);
    assert.equal(writeAdjustments({ ...NO_ADJUSTMENTS, contrast: 20 }, read), 'brightness(3) sepia(0.8) contrast(1.2)');
    assert.equal(readAdjustments('brightness(var(--b))'), null);
    assert.equal(readAdjustments('url(#f)x'), null);
  });
});
