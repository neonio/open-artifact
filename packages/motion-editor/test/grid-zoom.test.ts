import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gridAction, readZoom, zoomLimits } from '../src/versions/zoom.ts';
import { GRID_CONTROLS, GRID_GAP, GRID_NAME_HEIGHT, GRID_RAIL_HEIGHT, fitGridHigh, type GridBoard } from '../src/versions/grid.ts';

test('zoom percentages accept decimals and reject ambiguous text', () => {
  assert.equal(readZoom(' 37,5 % '), 37.5);
  assert.equal(readZoom('.5'), 0.5);
  for (const invalid of ['', '0', '-3', '2e3', '32.1.2', '25%%', 'NaN', '48pt']) assert.equal(readZoom(invalid), null);
});
test('zoom steps use picture scale and always work at the endpoints', () => {
  const limits = zoomLimits(135);
  assert.equal(limits.pct(1), 25);
  assert.equal(limits.pct(limits.next(1, true)), 50);
  assert.equal(limits.pct(limits.next(1, false)), 10);
  assert.equal(limits.fromPercent(100), 4);
  assert.equal(limits.fromPercent(1), limits.min);
  assert.equal(limits.next(limits.min, false), limits.min);
  assert.equal(limits.next(limits.max, true), limits.max);
});
test('fit keeps every picture and rail clear of the controls', () => {
  const boards: GridBoard[] = [0, 1, 2].map((row) => ({
    row,
    view: null,
    version: null,
    key: String(row),
    name: '',
    size: { width: 4, height: 3 },
  }));
  const height = 600,
    high = fitGridHigh(boards, { width: 1280, height });
  assert.ok(boards.length * (high + GRID_NAME_HEIGHT + GRID_RAIL_HEIGHT + GRID_GAP) + GRID_CONTROLS <= height + 0.001);
});
test('grid shortcuts distinguish actual size, fit, and the selection', () => {
  const held = { shiftKey: true, ctrlKey: false, altKey: false, metaKey: false, code: 'Digit2', key: '@', isComposing: false };
  assert.equal(gridAction(held), 'selection');
  assert.equal(gridAction({ ...held, code: 'Digit1' }), 'fit');
  assert.equal(gridAction({ ...held, code: 'Digit0', key: '0', shiftKey: false, ctrlKey: true }), 'actual');
  assert.equal(gridAction({ ...held, isComposing: true }), null);
  assert.equal(gridAction({ ...held, keyCode: 229 }), null);
  assert.equal(gridAction({ ...held, altKey: true }), null);
});
