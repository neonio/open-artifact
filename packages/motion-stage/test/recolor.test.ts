import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bytesToText, isPlainObject, longHex, readSwap, withCurrentColor, withSwappedColors } from '../src/runtime/recolor.ts';

test('a short hex is written long and in lower case', () => {
  assert.equal(longHex('#ABC'), '#aabbcc');
  assert.equal(longHex('22313F'), '#22313f');
});

test('currentColor takes the color asked, in any case', () => {
  assert.equal(withCurrentColor('<path fill="currentColor"/><g stroke="CURRENTCOLOR"/>', 'rgb(1, 2, 3)'), '<path fill="rgb(1, 2, 3)"/><g stroke="rgb(1, 2, 3)"/>');
});

test('swap changes the file’s own colors, not an id after url( or href, nor a character reference', () => {
  const svg = '<path fill="#22313F"/><rect fill="#abc"/><use href="#abc"/><path fill="url(#abc)"/><text>&#123;</text><path fill="#abcdef1"/>';
  const found = new Set<string>();
  const swapped = withSwappedColors(
    svg,
    new Map([
      ['#22313f', 'rgb(9, 9, 9)'],
      ['#aabbcc', 'red'],
      ['#123123', 'blue'],
    ]),
    found,
  );
  assert.equal(swapped, '<path fill="rgb(9, 9, 9)"/><rect fill="red"/><use href="#abc"/><path fill="url(#abc)"/><text>&#123;</text><path fill="#abcdef1"/>');
  assert.deepEqual([...found].sort(), ['#22313f', '#aabbcc']);
});

test('a swap takes up to eight hex keys; none is the color at no alpha; the rest are refused', () => {
  const color = (css: string): string => (css === 'var(--unset)' ? '' : 'c(' + css + ')');
  const given: Record<string, unknown> = { '22313f': 'var(--main)', '#3A9D5D': 'none', 'abc': 'ff0000', plum: 'red', 'ddeeff': 'var(--unset)' };
  for (let i = 0; i < 8; i++) given['00000' + i] = 'black';
  const read = readSwap(given, color);
  assert.equal(read.swap.size, 8);
  assert.equal(read.swap.get('#22313f'), 'c(var(--main))');
  assert.equal(read.swap.get('#3a9d5d'), '#3a9d5d00');
  assert.equal(read.swap.get('#aabbcc'), 'c(#ff0000)');
  assert.deepEqual(read.refused, ['plum', 'ddeeff', '000005', '000006', '000007']);
});

test('only a plain object is a swap, and bytes round-trip one character each', () => {
  assert.equal(isPlainObject({}), true);
  assert.equal(isPlainObject(Object.create(null)), true);
  assert.equal(isPlainObject(new Map()), false);
  assert.equal(isPlainObject('x'), false);
  assert.equal(bytesToText(new Uint8Array([0xe2, 0x80, 0x94])), 'â\u0080\u0094');
});
