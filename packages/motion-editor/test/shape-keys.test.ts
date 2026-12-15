import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { shapeForKey } from '../src/laid/shape-keys.ts';

const press = (key: string, more: Partial<{ code: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; repeat: boolean; isComposing: boolean }> = {}) => ({
  key,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  repeat: false,
  isComposing: false,
  ...more,
});

describe('letter keys in the open shapes', () => {
  it('picks R, O, L and Shift+L', () => {
    assert.equal(shapeForKey(press('r')), 'rect');
    assert.equal(shapeForKey(press('O', { shiftKey: false })), 'oval');
    assert.equal(shapeForKey(press('l')), 'line');
    assert.equal(shapeForKey(press('L', { shiftKey: true })), 'arrow');
  });

  it('takes no key with a modifier, held, or mid-composition', () => {
    assert.equal(shapeForKey(press('r', { metaKey: true })), null);
    assert.equal(shapeForKey(press('r', { repeat: true })), null);
    assert.equal(shapeForKey(press('r', { isComposing: true })), null);
    assert.equal(shapeForKey(press('x')), null);
    assert.equal(shapeForKey(press('R', { shiftKey: true })), null);
  });
});
