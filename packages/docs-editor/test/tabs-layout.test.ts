import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { edgeLayout, type EdgeRow, edgeScroll } from '../src/tabs/edge.ts';
import { tabsHaveRoom, tabsWidths } from '../src/tabs/layout.ts';

describe('tabs in the page margin', () => {
  it('reserves the text width, the comment gutter and enough height, with a buffer for small resizes', () => {
    assert.equal(tabsHaveRoom(972, 600, null, false), true);
    assert.equal(tabsHaveRoom(972, 600, null, true), false);
    assert.equal(tabsHaveRoom(1008, 600, null, true), true);
    assert.equal(tabsHaveRoom(992, 600, true, true), true);
    assert.equal(tabsHaveRoom(1024, 600, false, true), false);
    assert.equal(tabsHaveRoom(1280, 180, true, true), false);
  });

  it('uses extra space on wide screens and leaves room for a zoomed page', () => {
    assert.equal(tabsWidths(1280, false, 100, true).auto, 176);
    assert.equal(tabsWidths(1600, false, 100, true).auto, 320);
    assert.equal(tabsWidths(1600, true, 100, true).auto, 176);
    assert.equal(tabsWidths(1600, false, 'fit', true).auto, 176);
    assert.equal(tabsWidths(1280, false, 200, true).max, 176);
  });

  it('draws progressively shorter marks for subtabs and headings', () => {
    const rows: EdgeRow[] = [
      { kind: 'tab', depth: 0, current: false },
      { kind: 'tab', depth: 1, current: true },
      ...[0, 1, 2].map(depth => ({ kind: 'heading' as const, depth, current: depth === 1 })),
    ];
    const layout = edgeLayout(rows, 700, false);
    assert.deepEqual(layout.marks.map(mark => mark.width), [16, 12, 8, 4, 2]);
    assert.equal(layout.current, layout.marks[3]!.mid);
    assert.equal(edgeScroll(layout, 400, 0), 0);
  });

  it('keeps the current mark visible in a long list and opens near the pointer', () => {
    for (const at of [0, 35, 99]) {
      const rows = Array.from({ length: 100 }, (_, i): EdgeRow => ({ kind: 'tab', depth: 0, current: i === at }));
      const layout = edgeLayout(rows, 700, true);
      assert.equal(layout.height, 344);
      assert.ok(layout.marks[at]!.opacity > 0);
      const top = edgeScroll(layout, 400, layout.marks[at]!.y);
      assert.ok(layout.current >= top && layout.current <= top + 400);
      assert.ok(edgeScroll(layout, 400, -120) <= edgeScroll(layout, 400, 120));
    }
  });
});
