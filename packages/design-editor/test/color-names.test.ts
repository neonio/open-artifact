import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { colorCode, colorName, colorsInSource, isColorCode, nameColors, typedColor } from '../src/lib/color-names.ts';

describe('plain color names', () => {
  it('names hues, grays and warm darks the way they look', () => {
    assert.equal(colorName('#2563eb'), 'Blue');
    assert.equal(colorName('#dc2626'), 'Red');
    assert.equal(colorName('#16a34a'), 'Green');
    assert.equal(colorName('#ffffff'), 'White');
    assert.equal(colorName('#000000'), 'Black');
    assert.equal(colorName('#808080'), 'Gray');
    assert.equal(colorName('#7c4a1e'), 'Brown');
    assert.equal(colorName('#bfdbfe'), 'Light blue');
    assert.equal(colorName('#1e3a8a'), 'Dark blue');
    assert.equal(colorName('rgba(37, 99, 235, 0.5)'), 'Blue 50%');
    assert.equal(colorName('transparent'), null);
    assert.equal(colorName('var(--x)'), null);
  });

  it('numbers repeats and steps past names already taken', () => {
    assert.deepEqual(nameColors(['#2563eb', '#1d4ed8', '#dc2626']), ['Blue', 'Blue 2', 'Red']);
    assert.deepEqual(nameColors(['#2563eb'], ['Blue']), ['Blue 2']);
    assert.deepEqual(nameColors(['rgba(37,99,235,.5)', 'rgba(29,78,216,.5)']), ['Blue 50%', 'Blue 2 50%']);
  });

  it('knows codes, reads typed colors and shows codes in upper case', () => {
    assert.ok(isColorCode('#2563EB'));
    assert.ok(isColorCode('rgb(1, 2, 3)'));
    assert.ok(!isColorCode('Primary'));
    assert.equal(typedColor('2563eb'), '#2563eb');
    assert.equal(typedColor('#2563eb80', true), '#2563eb');
    assert.equal(typedColor('blue'), null);
    assert.equal(colorCode('#2563eb'), '#2563EB');
  });

  it('lists the colors a source writes, most used first, ignoring links and entities', () => {
    const source = '<a href="#top" style="color:#2563eb">&#123;</a><p style="color: #2563EB; background: rgb(220, 38, 38)"></p><i style="color:#fff"></i>';
    assert.deepEqual(colorsInSource(source), ['#2563eb', '#dc2626', '#ffffff']);
  });
});
