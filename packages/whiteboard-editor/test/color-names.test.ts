import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { colorName } from '../src/lib/color-names.ts';

describe('plain color names', () => {
  it('names grays by lightness', () => {
    assert.equal(colorName('#ffffff'), 'White');
    assert.equal(colorName('#000'), 'Black');
    assert.equal(colorName('#808080'), 'Gray');
    assert.equal(colorName('#d4d4d4'), 'Light gray');
  });

  it('names hues, light and dark', () => {
    assert.equal(colorName('#ff0000'), 'Red');
    assert.equal(colorName('#0000ff'), 'Blue');
    assert.equal(colorName('#00008b'), 'Dark blue');
    assert.equal(colorName('#006400'), 'Dark green');
    assert.equal(colorName('#a0c4ff'), 'Light blue');
    assert.equal(colorName('#8b4513'), 'Brown');
  });

  it('gives the opacity and refuses what is not a hex color', () => {
    assert.equal(colorName('#ff000080'), 'Red 50%');
    assert.equal(colorName('#ff000000'), undefined);
    assert.equal(colorName('red'), undefined);
  });
});
