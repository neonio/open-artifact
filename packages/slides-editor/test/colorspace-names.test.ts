import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { colorName, colorNames, labelIsColorCode } from '../src/lib/colorspace.ts';

describe('color names', () => {
  it('names neutrals by lightness and hues by band', () => {
    assert.equal(colorName('#ffffff'), 'White');
    assert.equal(colorName('#000000'), 'Black');
    assert.equal(colorName('#555555'), 'Dark gray');
    assert.equal(colorName('#1870e0'), 'Blue');
    assert.equal(colorName('#c0392b'), 'Red');
    assert.equal(colorName('#8b5a2b'), 'Brown');
  });

  it('adds the opacity, and names only color codes', () => {
    assert.equal(colorName('rgba(0,0,0,0.5)'), 'Black 50%');
    assert.equal(colorName('transparent'), undefined);
    assert.equal(colorName('var(--accent)'), undefined);
    assert.equal(colorName('rgba(0,0,0,0)'), undefined);
  });

  it('numbers repeated names, counting names already taken', () => {
    assert.deepEqual(colorNames(['#1870e0', '#1a72e2', '#ffffff'], ['Blue']), ['Blue 2', 'Blue 3', 'White']);
  });

  it('tells a code label from a name', () => {
    assert.equal(labelIsColorCode('#1870E0'), true);
    assert.equal(labelIsColorCode('rgb(1, 2, 3)'), true);
    assert.equal(labelIsColorCode('Accent'), false);
  });
});
