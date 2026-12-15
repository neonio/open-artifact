import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { alignKey, commonSizes, nextSizeStep, sizeStepKey, type ModKeyPress } from '../src/layers/text-bar-place.ts';

const press = (key: string, code: string, extra: Partial<ModKeyPress> = {}): ModKeyPress => ({ key, code, metaKey: true, ctrlKey: false, altKey: false, shiftKey: true, ...extra });

describe('the text bar’s size and alignment keys', () => {
  it('reads Cmd+Shift+L/E/R as alignment and Cmd+Shift+. / , as a size step', () => {
    assert.equal(alignKey(press('L', 'KeyL'), true), 'left');
    assert.equal(alignKey(press('e', 'KeyE'), true), 'center');
    assert.equal(alignKey(press('r', 'KeyR', { shiftKey: false }), true), null);
    assert.equal(sizeStepKey(press('>', 'Period'), true), 1);
    assert.equal(sizeStepKey(press('<', 'Comma'), true), -1);
    assert.equal(sizeStepKey(press('?', 'Slash'), true), null);
    assert.equal(sizeStepKey(press('>', 'Period', { metaKey: false, ctrlKey: true }), false), 1);
  });

  it('steps through the common sizes, and by a quarter past them', () => {
    assert.equal(nextSizeStep(30, 1, 4, 600), 32);
    assert.equal(nextSizeStep(30, -1, 4, 600), 28);
    assert.equal(nextSizeStep(200, 1, 4, 600), 250);
    assert.equal(nextSizeStep(300, -1, 4, 600), 240);
    assert.equal(nextSizeStep(9, -1, 8, 600), 8);
  });

  it('offers the common sizes in range with the current one', () => {
    assert.deepEqual(commonSizes(33, 30, 41), [32, 33, 40]);
  });
});
