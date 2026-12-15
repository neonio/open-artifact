import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { emptyCanvas, normalizeCanvas, serializeCanvas } from '@openartifactsai/design-core';
import { parseTemplate } from '@openartifactsai/dc';
import { lineElement } from '../src/lib/line-element.ts';
import { gripPoint, moveGrip, readShaft, shaftData, shaftTouches } from '../src/lib/line-route.ts';
import { noteBounds, noteTouches } from '../src/lib/notes.ts';
import { noteItem } from '../src/lib/scene.ts';

describe('quadratic connectors', () => {
  it('moves a bend through the requested point and preserves it relative to the endpoints', () => {
    const line = readShaft('M0 80L0 -120')!;
    const changed = moveGrip(line, 'bend', [60, -30]);
    assert.deepEqual(changed.bend, { bendU: 0.55, bendV: 0.3 });
    assert.deepEqual(gripPoint(changed, 'bend').map(Math.round), [60, -30]);
    assert.deepEqual(moveGrip(changed, 'from', [0, 120]).bend, changed.bend);
    assert.equal(moveGrip(changed, 'bend', [0, -20]).bend, null);
    assert.equal(moveGrip(changed, 'bend', [900, 0], true).bend?.bendV, 0.75);
    assert.equal(moveGrip(changed, 'bend', [60, -30], true).bend?.bendU, 0.5);
  });

  it('a straight SVG line keeps its marker and title when changed to a curve', () => {
    const model = parseTemplate('<svg><line x1="8" y1="30" x2="88" y2="30" marker-end="url(#end)" stroke="red"><title>T</title></line></svg>');
    const info = lineElement(model, model.elements.find(el => el.tag === 'line')!)!;
    const op = info.change(moveGrip(info.line, 'bend', [48, 10]));
    assert.ok(op.kind === 'replace');
    const html = op.edits[0]!.html;
    assert.ok(html.includes('d="M 8 30 Q 48 -10 88 30"'));
    assert.ok(html.includes('marker-end="url(#end)"') && html.includes('stroke="red"'));
    assert.ok(html.includes('<title>T</title>'));
  });

  it('keeps the bend on rotated and reversed paths, including relative coordinates', () => {
    const bend = { bendU: 0.65, bendV: 0.35 };
    const shaft = { from: [240, 20], to: [40, 120], bend } as const;
    assert.deepEqual(readShaft(shaftData(shaft)), shaft);
    assert.equal(shaftData(readShaft('m5,6 q50 -40 100,0')!), 'M 5 6 Q 55 -34 105 6');
    assert.deepEqual(readShaft('M10 10 l200 0'), { from: [10, 10], to: [210, 10], bend: null });
    for (const d of ['M0 0L0 0', 'M1 2C5 4 3 1 1 0', 'M0 0L1 2L3 4', 'M0 0Q2 5 5 0Z']) assert.equal(readShaft(d), null);
  });
  it('distinguishes the arc from its bounding box and detects a tangent in either direction', () => {
    const line = readShaft('M0 100Q100 -100 200 100')!;
    const { from, to } = line;
    const reversed = { from: to, to: from, bend: { bendU: 0.5, bendV: 0.5 } };
    for (const shaft of [line, reversed]) {
      assert.equal(shaftTouches(shaft, { x: 90, y: -30, w: 20, h: 30 }), true);
      assert.equal(shaftTouches(shaft, { x: 5, y: 5, w: 30, h: 10 }), false);
      assert.equal(shaftTouches(shaft, { x: 48, y: 20, w: 5, h: 8 }), true);
      assert.equal(shaftTouches(shaft, { x: 198, y: 90, w: 20, h: 20 }), true);
    }
    const note = { kind: 'arrow' as const, x: 500, y: 310, points: [[0, 0], [200, 0]] as [number, number][], bendV: -0.5, stroke: 4 };
    const point = { x: 600, y: 206, w: 0, h: 0 };
    assert.equal(noteTouches(note, noteBounds(note), point), false);
    assert.equal(noteTouches(note, noteBounds(note), point, 5), true);
    assert.equal(shaftTouches(readShaft('M35 -5L35 55')!, { x: 0, y: 10, w: 40, h: 20 }), true);
  });

  it('uses the drawn limits and a curved hit path with a tangent head after a save', () => {
    const arrow = { kind: 'arrow', x: 10, y: 80, x2: 210, y2: 80, bendU: 0.5, bendV: -0.2 };
    const canvas = normalizeCanvas({ ...emptyCanvas(), notes: { a: arrow } });
    const note = canvas.notes.a!;
    assert.deepEqual(noteBounds(note), { x: 10, y: 40, w: 200, h: 40 });
    assert.deepEqual(JSON.parse(serializeCanvas(canvas)).notes.a, arrow);
    const item = noteItem('a', note, { editable: true, z: 0 });
    assert.ok(item.kind === 'path' && item.d?.includes('Q 100 -40 200 40'));
  });
});
