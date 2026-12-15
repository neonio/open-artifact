import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { emptyCanvas, normalizeCanvas } from '@openartifactsai/design-core';
import { rememberNoteSize, withContents as renderedContents } from '../src/services/note-metrics.ts';
import { noteTouches } from '../src/lib/notes.ts';
import { inSection, nextSectionName, onSectionEdge, sectionAt, withContents } from '../src/lib/sections.ts';

const area = { x: 0, y: 0, w: 300, h: 300 };
describe('section membership', () => {
  it('uses both axes, including the boundary, and never takes a surrounding object', () => {
    const item = { x: -50, y: 250, w: 100, h: 100 };
    assert.ok(inSection(area, item, false));
    assert.ok(!inSection(area, { ...item, y: 251 }, false));
    assert.ok(!inSection(area, item, true));
    assert.ok(!inSection(area, { ...area, h: 500 }, false));
    assert.ok(inSection(area, { ...item, x: 10, y: 10 }, true));
    assert.ok(!inSection(area, { ...item, x: -1, w: 0 }, false));
  });
  it('includes an equal artboard, excludes larger backdrops and measures notes after rotation', () => {
    assert.ok(inSection(area, area, false));
    assert.ok(!inSection(area, area, true));
    assert.ok(!inSection(area, { ...area, x: 40, w: 310 }, false));
    const card = { ...area, h: 40, rotate: 45 };
    assert.equal(noteTouches(card, card, { x: 50, y: 75, w: 25, h: 20 }), false);
    assert.equal(noteTouches(card, card, { x: 220, y: 75, w: 25, h: 20 }), true);
    const canvas = normalizeCanvas({ ...emptyCanvas(), notes: {
      zone: { kind: 'section', ...area, h: 800 },
      label: { kind: 'rect', x: -250, y: 390, w: 800, h: 20, rotate: 90 },
    } });
    assert.deepEqual(withContents(canvas, [], ['zone']).notes, ['zone', 'label']);
  });
  it('keeps a group together and uses the measured height of a tall sticky', () => {
    const canvas = normalizeCanvas({ ...emptyCanvas(), notes: {
      zone: { kind: 'section', ...area },
      one: { x: 20, y: 20, w: 60, text: 'In', groups: ['pair'] },
      two: { x: 500, y: 20, w: 60, text: 'Out', groups: ['pair'] },
      long: { x: 20, y: 210, w: 100, text: 'Tall' },
    } });
    assert.ok(renderedContents(canvas, [], ['zone']).notes.includes('long'));
    assert.equal(rememberNoteSize('long', 100, 240), true);
    assert.equal(rememberNoteSize('long', 100, 240), false);
    assert.deepEqual(renderedContents(canvas, [], ['zone']).notes, ['zone', 'one', 'two']);
  });
  it('picks the smallest eligible section and keeps the edge target constant on screen', () => {
    const canvas = normalizeCanvas({ ...emptyCanvas(), notes: {
      a: { kind: 'section', ...area },
      b: { kind: 'section', ...area, w: 180 },
      c: { kind: 'section', ...area, w: 120, locked: true },
    } });
    assert.equal(sectionAt(canvas, ['a', 'b', 'c'], { x: 10, y: 10 }, { ...area, w: 500 }), 'b');
    assert.equal(sectionAt(canvas, ['a', 'b', 'c'], { x: 10, y: 10 }, { ...area, w: 120 }), undefined);
    assert.equal(onSectionEdge(area, { x: 2, y: 20 }, 2), true);
    assert.equal(onSectionEdge(area, { x: -3, y: 20 }, 2), false);
    assert.equal(onSectionEdge(area, { x: 0, y: 320 }, 1), false);
  });
  it('collects once on the same page and leaves a locked section unexpanded', () => {
    const section = { ...area, kind: 'section', name: 'Section 2' };
    const canvas = normalizeCanvas({ ...emptyCanvas(), pages: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
      boards: { 'A.dc.html': { ...area, x: 20, y: 70, w: 170, h: 120 }, 'B.dc.html': { ...area, w: 100, page: 'b' } },
      notes: { outer: { ...section, locked: true }, child: { ...section, name: 'Section 1', w: 150, h: 200 },
        stick: { x: 10, y: 10, w: 60, h: 60, text: 'Go' }, far: { x: 80, y: 100, text: 'Go', page: 'b' } },
    });
    assert.equal(nextSectionName(canvas), 'Section 3');
    assert.deepEqual(withContents(canvas, [], ['outer']), { boards: [], notes: ['outer'] });
    assert.deepEqual(withContents(canvas, ['A.dc.html'], ['outer', 'child']), { boards: ['A.dc.html'], notes: ['outer', 'child', 'stick'] });
  });
});
