import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AnnotationMark } from '@openartifactsai/runtime';
import {
  arrowShape,
  bendLine,
  clampMove,
  clampStep,
  clampText,
  controlPoint,
  draggedShape,
  dragHandle,
  handleAt,
  handlesOf,
  hitsMark,
  keepsShape,
  keyResize,
  markAt,
  quadAt,
  resizeBox,
  resizeText,
  snap45,
  squareCorner,
  tolerance,
} from '../src/annotate/geometry.ts';
import { bendPointOf, textBox } from '../src/annotate/model.ts';
import type { ShapeMark, TextMark } from '../src/annotate/types.ts';

const red = '#e03131';
const line = (x2: number, y2: number, extra: Partial<ShapeMark> = {}): ShapeMark => ({ kind: 'line', color: red, x1: 0, y1: 0, x2, y2, width: 4, ...extra }) as ShapeMark;
const rect = (x1: number, y1: number, x2: number, y2: number, width = 4): ShapeMark => ({ kind: 'rect', color: red, x1, y1, x2, y2, width });

describe('curves', () => {
  it('pass through the bend point at the middle', () => {
    const mark = line(100, 0, { bend: { u: 0.5, v: 0.3 } });
    const c = controlPoint(mark);
    const mid = quadAt({ x: 0, y: 0 }, c, { x: 100, y: 0 }, 0.5);
    const b = bendPointOf(mark);
    assert.ok(Math.abs(mid.x - b.x) < 1e-9 && Math.abs(mid.y - b.y) < 1e-9);
  });
});

describe('arrows', () => {
  it('have a head 4 widths long, the shaft stopping 0.7 head back', () => {
    const shape = arrowShape({ ...line(100, 0), kind: 'arrow' } as ShapeMark);
    assert.equal(shape.length, 16);
    assert.ok(Math.abs(shape.shaftEnd.x - (100 - 0.7 * 16)) < 1e-9);
    assert.deepEqual(shape.head[0], { x: 100, y: 0 });
    assert.ok(Math.abs(shape.head[1].x - 84) < 1e-9 && Math.abs(Math.abs(shape.head[1].y) - 8) < 1e-9);
  });

  it('shrink the head to a short arrow', () => {
    assert.equal(arrowShape({ ...line(10, 0), kind: 'arrow' } as ShapeMark).length, 10);
  });

  it('stop a bent shaft on the curve', () => {
    const shape = arrowShape({ ...line(100, 0, { bend: { u: 0.5, v: 0.3 } }), kind: 'arrow' } as ShapeMark);
    assert.ok(shape.shaftControl);
    const back = Math.hypot(shape.shaftEnd.x - 100, shape.shaftEnd.y);
    assert.ok(back >= 0.7 * 16 - 1e-6 && back < 0.7 * 16 + 0.5, `${back}`);
  });
});

describe('hit-testing', () => {
  it('uses tolerances of max(6, w/2 + 3), 14 for touch', () => {
    assert.equal(tolerance(2, false), 6);
    assert.equal(tolerance(12, false), 9);
    assert.equal(tolerance(2, true), 14);
  });

  it('hits a rectangle on its edges only', () => {
    const r = rect(0, 0, 100, 100);
    assert.equal(hitsMark(r, { x: 50, y: 4 }), true);
    assert.equal(hitsMark(r, { x: 50, y: 50 }), false);
    assert.equal(hitsMark(r, { x: 50, y: 12 }), false);
    assert.equal(hitsMark(r, { x: 50, y: 12 }, true), true);
  });

  it('hits an ellipse near its outline, a line along it', () => {
    const e = { ...rect(0, 0, 200, 100), kind: 'ellipse' } as ShapeMark;
    assert.equal(hitsMark(e, { x: 100, y: 2 }), true);
    assert.equal(hitsMark(e, { x: 100, y: 50 }), false);
    assert.equal(hitsMark(line(100, 0), { x: 50, y: 5 }), true);
    assert.equal(hitsMark(line(100, 0), { x: 50, y: 8 }), false);
    assert.equal(hitsMark({ ...line(100, 0), kind: 'arrow', width: 8 } as ShapeMark, { x: 50, y: 15 }), true, 'arrows: max(tol, 2w)');
  });

  it('hits stamps round, texts in their box, freehand never', () => {
    assert.equal(hitsMark({ kind: 'step', color: red, x: 0, y: 0, size: 24, value: '1' }, { x: 17, y: 0 }), true);
    assert.equal(hitsMark({ kind: 'step', color: red, x: 0, y: 0, size: 24, value: '1' }, { x: 19, y: 0 }), false);
    const text: TextMark = { kind: 'text', color: red, x: 0, y: 0, size: 10, text: 'abc' };
    assert.equal(hitsMark(text, { x: 5, y: 5 }), true);
    assert.equal(hitsMark(text, { x: 25, y: 5 }), false);
    assert.equal(hitsMark({ kind: 'freehand', color: red, width: 40, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }, { x: 5, y: 0 }), false);
  });

  it('finds the top-most mark', () => {
    const a = rect(0, 0, 100, 100);
    const b = rect(0, 0, 50, 100);
    assert.equal(markAt([a, b], { x: 0, y: 50 }), b);
    assert.equal(markAt([a, b], { x: 0, y: 50 }, { skip: b }), a);
    assert.equal(markAt([a, b], { x: 25, y: 50 }), null);
  });
});

describe('handles', () => {
  it('show corners always, edges on boxes 48 px and up', () => {
    assert.deepEqual(
      handlesOf(rect(0, 0, 40, 40)).map((h) => h.handle),
      ['nw', 'ne', 'se', 'sw'],
    );
    assert.deepEqual(
      handlesOf(rect(0, 0, 100, 40)).map((h) => h.handle),
      ['nw', 'n', 'ne', 'se', 's', 'sw'],
    );
  });

  it('show a bend handle on a long or bent line', () => {
    assert.deepEqual(
      handlesOf(line(40, 0)).map((h) => h.handle),
      ['start', 'end'],
    );
    assert.deepEqual(
      handlesOf(line(48, 0)).map((h) => h.handle),
      ['start', 'end', 'bend'],
    );
    assert.deepEqual(
      handlesOf(line(20, 0, { bend: { u: 0.5, v: 0.5 } })).map((h) => h.handle),
      ['start', 'end', 'bend'],
    );
  });

  it('are found within reach, the bend first', () => {
    assert.equal(handleAt(rect(0, 0, 100, 100), { x: 99, y: 98 })?.handle, 'se');
    assert.equal(handleAt(rect(0, 0, 100, 100), { x: 50, y: 50 }), null);
    assert.equal(handleAt(line(100, 0), { x: 51, y: 1 })?.handle, 'bend');
  });
});

describe('constraints', () => {
  it('snap lines to 45° and boxes to squares', () => {
    const p = snap45({ x: 0, y: 0 }, { x: 10, y: 9 });
    assert.ok(Math.abs(p.x - p.y) < 1e-9);
    assert.deepEqual(squareCorner({ x: 0, y: 0 }, { x: -10, y: 4 }), { x: -10, y: 10 });
    assert.deepEqual(draggedShape(rect(0, 0, 0, 0), { x: 0, y: 0 }, { x: 5, y: -20 }, true), rect(0, 0, 20, -20));
  });

  it('keeps shapes of 4 px and more', () => {
    assert.equal(keepsShape(line(3, 0)), false);
    assert.equal(keepsShape(line(4, 0)), true);
  });
});

describe('moving', () => {
  it('keeps the centre inside, never pulling in one already outside', () => {
    const bounds = { x: 0, y: 0, w: 100, h: 100 };
    assert.deepEqual(clampMove(rect(40, 40, 60, 60), 100, -100, bounds), { x: 50, y: -50 });
    assert.deepEqual(clampMove(rect(140, 40, 160, 60), -10, 0, bounds), { x: -10, y: 0 });
    assert.deepEqual(clampMove(rect(140, 40, 160, 60), 10, 0, bounds), { x: 0, y: 0 });
    assert.deepEqual(clampMove(rect(0, 0, 1, 1), 500, 500, null), { x: 500, y: 500 });
  });

  it('keeps a stamp whole inside', () => {
    assert.deepEqual(clampStep({ x: 0, y: 200, size: 20 }, { x: 0, y: 0, w: 100, h: 100 }), { x: 11.5, y: 88.5, size: 20 });
  });
});

describe('resizing', () => {
  it('moves one side by an edge handle, corners against the opposite', () => {
    assert.deepEqual(resizeBox(rect(0, 0, 100, 100), 'e', { x: 150, y: 0 }, false), rect(0, 0, 150, 100));
    assert.deepEqual(resizeBox(rect(0, 0, 100, 100), 'nw', { x: -10, y: 20 }, false), rect(100, 100, -10, 20));
    assert.deepEqual(resizeBox(rect(0, 0, 100, 100), 'se', { x: 50, y: 80 }, true), rect(0, 0, 80, 80));
  });

  it('scales text evenly from the opposite corner, never under 8', () => {
    const text: TextMark = { kind: 'text', color: red, x: 0, y: 0, size: 10, text: 'abcd' };
    const box = textBox(text);
    const out = resizeText(text, 'se', { x: box.w * 2 + 4, y: 0 });
    assert.ok(Math.abs(out.size - 20) < 1e-9);
    assert.deepEqual([out.x, out.y], [0, 0]);
    assert.equal(resizeText(text, 'se', { x: -100, y: -100 }).size, 8);
    const nw = resizeText(text, 'nw', { x: -box.w - 4, y: 0 });
    assert.ok(Math.abs(nw.size - 20) < 1e-9);
    assert.ok(Math.abs(nw.x + nw.size * 0.6 * 4 - box.w) < 1e-9, 'the right edge stays');
  });

  it('bends a line, straightening it near the middle', () => {
    assert.equal(bendLine(line(100, 0), { x: 51, y: 2 }).bend, undefined);
    assert.deepEqual(bendLine(line(100, 0), { x: 50, y: 20 }).bend, { u: 0.5, v: 0.2 });
    const end = dragHandle(line(100, 0), 'end', { x: 30, y: 31 }, true);
    assert.ok(Math.abs(end.x2 - end.y2) < 1e-9 && Math.abs(Math.hypot(end.x2, end.y2) - Math.hypot(30, 31)) < 1e-9, 'Shift: 45°, same length');
  });

  it('resizes from the keyboard', () => {
    const t: AnnotationMark = { kind: 'text', color: red, x: 0, y: 0, size: 10, text: 'a' };
    assert.equal((keyResize(t, 0, -10, null) as TextMark).size, 8);
    assert.deepEqual(keyResize(rect(10, 10, 0, 0), 5, 1, null), rect(0, 0, 15, 11));
  });
});

describe('text labels at the edges', () => {
  it('pulls a label back inside, the left and top winning when it is too big', () => {
    const bounds = { x: 0, y: 0, w: 100, h: 50 };
    assert.deepEqual(clampText({ x: 90, y: 45 }, 30, 10, bounds), { x: 70, y: 40 });
    assert.deepEqual(clampText({ x: -5, y: -5 }, 30, 10, bounds), { x: 0, y: 0 });
    assert.deepEqual(clampText({ x: 40, y: 10 }, 300, 10, bounds), { x: 0, y: 10 });
    assert.deepEqual(clampText({ x: 40, y: 10 }, 30, 10, null), { x: 40, y: 10 });
  });
});
