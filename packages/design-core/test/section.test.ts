import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkDesignProject, emptyCanvas, normalizeCanvas, serializeCanvas } from '../src/index.ts';

function errors(item: object): string[] {
  const canvas = { ...emptyCanvas(), notes: { area: item } };
  return checkDesignProject(new Map([['canvas.json', JSON.stringify(canvas)]]))
    .filter(d => d.level === 'error' && d.message.includes('"area"')).map(d => d.message);
}
const area = { x: -100, y: 10, kind: 'section', w: 40, h: 200000, name: 'Plans', color: 'teal' };
describe('named sections', () => {
  it('keeps a named area at both size limits, without adding sticky text', () => {
    assert.deepEqual(errors(area), []);
    const record = normalizeCanvas({ ...emptyCanvas(), notes: { area } });
    assert.deepEqual(JSON.parse(serializeCanvas(record)).notes.area, area);
  });
  it('reports bad dimensions, a missing name and stray sticky text separately', () => {
    assert.equal(errors({ ...area, w: 39, h: 200001, name: undefined, text: '' }).length, 4);
    assert.equal(errors({ ...area, w: '55' }).length, 1);
    assert.equal(normalizeCanvas({ notes: { area: { ...area, text: 'Remember' } } }).notes.area?.kind, undefined);
  });
  it('checks the fields each kind draws with', () => {
    for (const kind of ['image', 'oval', 'rect', 'pen', 'line', 'arrow', 'pie']) {
      assert.ok(errors({ x: 9, y: 7, kind }).length, kind);
    }
    assert.deepEqual(errors({ kind: 'arrow', x: 0, y: 3, x2: 7, y2: 5 }), []);
    assert.deepEqual(errors({ kind: 'pen', x: 0, y: 3, w: 4, h: 5, d: 'M0 0 L4 5' }), []);
    assert.deepEqual(errors({ kind: 'rect', x: 4, y: -6, w: 30, h: 120 }), []);
  });
});
