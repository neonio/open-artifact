import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { nextSheetHeight, sheetHeights } from '../src/lib/panel-width.ts';

describe('properties sheet heights', () => {
  it('opens at half a short window and at 384 pixels in a tall one', () => {
    assert.deepEqual(sheetHeights(600), { home: 300, min: 160, max: 510 });
    assert.deepEqual(sheetHeights(1000), { home: 384, min: 160, max: 850 });
    assert.deepEqual(sheetHeights(1000, 20, 700), { home: 404, min: 180, max: 700 });
    assert.deepEqual(sheetHeights(240), { home: 120, min: 120, max: 204 });
  });

  it('steps from home to the tallest to the shortest and back', () => {
    const heights = sheetHeights(1000);
    assert.equal(nextSheetHeight(384, heights), 850);
    assert.equal(nextSheetHeight(850, heights), 160);
    assert.equal(nextSheetHeight(160, heights), 384);
    assert.equal(nextSheetHeight(500, heights), 384);
  });
});
