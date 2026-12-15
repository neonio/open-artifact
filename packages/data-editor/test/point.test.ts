import assert from 'node:assert/strict';
import { it } from 'node:test';
import { pointLabel } from '../src/page/point.ts';

it('reads flat chart values, including wrapped data and dates, without running getters', () => {
  const row = { traffic__bridge: 'Union', bikes: 468, date: new Date('2026-10-01') };
  let called = false;
  Object.defineProperty(row, 'label', { enumerable: true, get() { called = true; return 'ignore'; } });
  assert.equal(pointLabel({ data: row }), 'bridge = Union, bikes = 468, date = 2026-10-01T00:00:00.000Z');
  assert.equal(called, false);
  assert.equal(pointLabel({ labels: [], ...row }), '');
  assert.equal(pointLabel({ bikes: 123 }), '');
  assert.equal(pointLabel([row]), '');
  assert.equal(pointLabel({ enabled: true, bikes: null }), 'enabled = true, bikes = null');
});

it('bounds the detail of unfamiliar charts', () => {
  assert.equal(pointLabel({ name: 't'.repeat(750), value: 2 }).length, 600);
  assert.equal(pointLabel(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i, i]))).split(', ').length, 12);
  const proxy = new Proxy({}, { ownKeys() { throw new Error('internal'); } });
  assert.equal(pointLabel(proxy), '');
});
