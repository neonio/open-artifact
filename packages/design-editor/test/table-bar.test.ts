import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TABLE_BAR_TALL, tableBarBox } from '../src/lib/table-bar.ts';

describe('the selection bar beside a table', () => {
  const cell = { left: 140, top: 260, width: 120, height: 32 };
  const room = { above: 12, below: 12 };

  it('anchors on the whole table, grown by the handle band, and keeps the cell across', () => {
    const table = { left: 100, top: 228, width: 400, height: 160 };
    assert.deepEqual(tableBarBox(cell, table, room), { left: 140, width: 120, top: 216, height: 184 });
  });

  it('keeps the bar on the cell when the table is taller than the limit', () => {
    const table = { left: 100, top: 20, width: 400, height: TABLE_BAR_TALL + 1 };
    assert.equal(tableBarBox(cell, table, room), cell);
  });

  it('still moves off a table exactly at the limit', () => {
    const table = { left: 100, top: 20, width: 400, height: TABLE_BAR_TALL };
    assert.equal(tableBarBox(cell, table, room).top, 8);
  });
});
