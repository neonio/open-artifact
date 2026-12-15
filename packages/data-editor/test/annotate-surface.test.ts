import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { AnnotationSpace } from '@openartifactsai/editor-kit';
import { holderOf, overlapShare, sameDashboardSpace } from '../src/app/annotate.ts';

const thing = (name: string, x: number, y: number, w: number, h: number) => ({ name, box: { x, y, w, h } });
// A card holding a chart, a table below, and a value beside the chart.
const page = [
  thing('card', 100, 100, 600, 400),
  thing('chart', 120, 140, 560, 300),
  thing('value', 120, 460, 80, 24),
  thing('table', 100, 540, 600, 200),
];

it('hangs marks on the smallest thing that holds them', () => {
  assert.equal(holderOf(page, { x: 200, y: 200, w: 100, h: 40 })?.name, 'chart');
  // Inside the card but outside the chart: the card.
  assert.equal(holderOf(page, { x: 110, y: 450, w: 300, h: 40 })?.name, 'card');
});

it('takes a smaller thing the marks were drawn round, a little outside it', () => {
  // A box round the chart, overshooting it by a few pixels on each side: about the chart, not the card.
  assert.equal(holderOf(page, { x: 112, y: 132, w: 576, h: 316 })?.name, 'chart');
  // A box round the value, wider than it.
  assert.equal(holderOf(page, { x: 112, y: 454, w: 100, h: 36 })?.name, 'value');
});

it('falls back to the thing the centre is in, and to nothing off the page', () => {
  // Across the card and the table: no holder, no close match; the centre is in the table.
  assert.equal(holderOf(page, { x: 300, y: 480, w: 100, h: 200 })?.name, 'table');
  assert.equal(holderOf(page, { x: 900, y: 900, w: 10, h: 10 }), null);
});

it('measures overlap over union', () => {
  assert.equal(overlapShare({ x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 0, w: 10, h: 10 }), 1);
  assert.equal(overlapShare({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 0, w: 10, h: 10 }), 50 / 150);
  assert.equal(overlapShare({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 }), 0);
});

it('keeps marks across widths, filters and fresher data, not across tabs or versions', () => {
  const space = (at: Record<string, string>, width = 1000): AnnotationSpace => ({ kind: 'dashboard', unit: 'px', width, at: { file: 'files/index.html', ...at } });
  const now = space({ tab: 'breakdown', filters: 'season=winter', 'data as of': '2026-04-22T12:00Z' });
  assert.equal(sameDashboardSpace(now, space({ tab: 'breakdown' }, 640)), true);
  assert.equal(sameDashboardSpace(now, space({ tab: 'breakdown', filters: 'season=summer' })), true);
  assert.equal(sameDashboardSpace(now, space({ tab: 'report' })), false);
  assert.equal(sameDashboardSpace(now, space({ tab: 'breakdown', showing: 'history/3' })), false);
  assert.equal(sameDashboardSpace(now, { ...now, kind: 'slide' }), false);
});
