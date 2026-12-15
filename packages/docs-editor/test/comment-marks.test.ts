import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { holds, overlap, pickBlock, sameDocSpace } from '../src/comments/marks-geometry.ts';

const block = (name: string, x: number, y: number, w: number, h: number) => ({ name, box: { x, y, w, h } });

describe('comment marks in a doc', () => {
  it('keeps marks in a tab\'s column, whatever width the column has', () => {
    const wide = { kind: 'doc', unit: 'px', width: 672, at: { tab: 't1' } };
    const narrow = { kind: 'doc', unit: 'px', width: 420, at: { tab: 't1' } };
    assert.equal(sameDocSpace(wide, narrow), true);
    assert.equal(sameDocSpace(wide, { ...wide, at: { tab: 't2' } }), false);
    assert.equal(sameDocSpace(wide, { kind: 'board', unit: 'units', at: { tab: 't1' } }), false);
  });

  it('measures how much of the marks a box holds', () => {
    const box = { x: 0, y: 0, w: 100, h: 20 };
    assert.equal(holds(box, { x: 10, y: 2, w: 50, h: 10 }), true);
    assert.equal(holds(box, { x: -1, y: 2, w: 50, h: 10 }), false);
    assert.equal(holds(box, { x: -1, y: 2, w: 50, h: 10 }, 1), true);
    assert.ok(overlap(box, { x: 50, y: 0, w: 100, h: 20 }) > 0.3);
    assert.equal(overlap(box, { x: 200, y: 0, w: 10, h: 10 }), 0);
  });

  it('hangs marks on the smallest block holding them, else the best match, the one under their middle, or the nearest', () => {
    const table = block('table', 0, 100, 600, 200);
    const cell = block('cell', 0, 100, 200, 50);
    const intro = block('intro', 0, 0, 600, 40);
    const outro = block('outro', 0, 400, 600, 40);
    const blocks = [table, cell, intro, outro];
    assert.equal(pickBlock(blocks, { x: 10, y: 110, w: 50, h: 20 })?.name, 'cell');
    assert.equal(pickBlock(blocks, { x: 300, y: 120, w: 100, h: 50 })?.name, 'table');
    // Drawn a little wider than the paragraph: most of it is the paragraph's.
    assert.equal(pickBlock(blocks, { x: -10, y: -6, w: 500, h: 50 })?.name, 'intro');
    // In the gap between two blocks: the nearer one.
    assert.equal(pickBlock(blocks, { x: 100, y: 310, w: 40, h: 20 })?.name, 'table');
    assert.equal(pickBlock(blocks, { x: 100, y: 380, w: 40, h: 10 })?.name, 'outro');
    assert.equal(pickBlock([], { x: 0, y: 0, w: 1, h: 1 }), null);
  });
});
