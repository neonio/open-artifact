import assert from 'node:assert/strict';
import { test } from 'node:test';
import { outlineText } from '../src/runtime/fx/painted.ts';
import { readOutline } from '../src/runtime/retouch/outline.ts';

const step = (op: string, ...args: unknown[]) => ({ op, args });

test('lines, curves and a closed subpath read as path data', () => {
  assert.equal(outlineText([step('moveTo', 0, 0), step('lineTo', 10, 0), step('lineTo', 10, 10), step('closePath')]), 'M0 0L10 0L10 10Z');
  assert.equal(outlineText([step('quadraticCurveTo', 1, 2, 3, 4)]), 'M1 2Q1 2 3 4');
  assert.equal(outlineText([step('lineTo', 5, 6)]), 'M5 6');
});

test('a whole circle is four curves and closes; one after a line does not', () => {
  const circle = outlineText([step('arc', 50, 50, 10, 0, Math.PI * 2)]);
  assert.match(circle ?? '', /^M60 50(C[^C]+){4}Z$/);
  const after = outlineText([step('moveTo', 0, 0), step('arc', 50, 50, 10, 0, Math.PI * 2)]);
  assert.ok(after !== null && !after.endsWith('Z'));
  assert.ok(readOutline(circle, 'path') !== null);
});

test('a box and a rounded box read as closed outlines', () => {
  assert.equal(outlineText([step('rect', 0, 0, 20, 10)]), 'M0 0L20 0L20 10L0 10Z');
  const rounded = outlineText([step('roundRect', 0, 0, 20, 10, [4])]);
  assert.match(rounded ?? '', /^M0 4C.*Z$/);
  assert.equal(outlineText([step('roundRect', 0, 0, 20, 10, [1, 2])]), null);
  assert.equal(outlineText([step('roundRect', 0, 0, -20, 10, 3)]), null);
});

test('arcTo, a NaN and too many steps are not outlines a person can pull', () => {
  assert.equal(outlineText([step('arcTo', 0, 0, 1, 1, 2)]), null);
  assert.equal(outlineText([step('moveTo', 0, Number.NaN)]), null);
  assert.equal(outlineText(Array.from({ length: 61 }, (_, i) => step('lineTo', i, i))), null);
  assert.equal(outlineText([]), null);
});
