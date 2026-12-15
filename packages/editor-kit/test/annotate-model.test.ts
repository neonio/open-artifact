import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ANNOTATION_COLORS, ANNOTATION_LIMITS, ANNOTATION_WIDTHS, type AnnotationMark } from '@openartifactsai/runtime';
import {
  aspectMatches,
  bendFromPoint,
  bendPointOf,
  boxToScreen,
  boxToSpace,
  commitMarks,
  EMPTY_HISTORY,
  HISTORY_LIMIT,
  historyReport,
  keptFreehand,
  markBounds,
  marksBounds,
  markToScreen,
  markToSpace,
  redoMarks,
  renumberSteps,
  roundMark,
  sameSpace,
  scaleMarks,
  stepNumber,
  stepSize,
  thinPoints,
  undoMarks,
} from '../src/annotate/model.ts';
import { ANNOTATE_COLORS, ANNOTATE_LIMITS, ANNOTATE_WIDTHS } from '../src/annotate/types.ts';

const red = '#e03131';
const step = (x: number, value = '?'): AnnotationMark => ({ kind: 'step', color: red, x, y: 0, size: 24, value });
const rect = (x1: number, y1: number, x2: number, y2: number): AnnotationMark => ({ kind: 'rect', color: red, x1, y1, x2, y2, width: 4 });

describe('annotation constants', () => {
  it('are the runtime’s', () => {
    assert.equal(ANNOTATE_COLORS, ANNOTATION_COLORS);
    assert.equal(ANNOTATE_WIDTHS, ANNOTATION_WIDTHS);
    assert.equal(ANNOTATE_LIMITS, ANNOTATION_LIMITS);
    assert.equal(ANNOTATE_COLORS[0], '#e03131');
    assert.equal(ANNOTATE_WIDTHS[1], 4);
  });
});

describe('step numbers', () => {
  it('run 1, 2, 3 …', () => {
    assert.equal(stepNumber(0), '1');
    assert.equal(stepNumber(1), '2');
    assert.equal(stepNumber(9), '10');
    assert.equal(stepNumber(59), '60');
  });

  it('follow z-order and keep marks that already have theirs', () => {
    const a = step(0, '1');
    const marks = renumberSteps([rect(0, 0, 1, 1), step(1, '3'), a, step(2, '7')]);
    assert.deepEqual(
      marks.filter((m) => m.kind === 'step').map((m) => (m as { value: string }).value),
      ['1', '2', '3'],
    );
    const same = [a];
    assert.equal(renumberSteps(same), same, 'nothing changed: the same array');
  });

  it('size with the width: 20, 24, 32, 40', () => {
    assert.deepEqual([2, 4, 8, 12].map(stepSize), [20, 24, 32, 40]);
  });
});

describe('mark history', () => {
  it('commits, undoes and redoes whole snapshots', () => {
    let h = commitMarks(EMPTY_HISTORY, [rect(0, 0, 10, 10)]);
    h = commitMarks(h, [...h.present, rect(5, 5, 20, 20)]);
    assert.equal(h.present.length, 2);
    assert.deepEqual(historyReport(h), { count: 2, canUndo: true, canRedo: false });
    h = undoMarks(h);
    assert.equal(h.present.length, 1);
    assert.equal(historyReport(h).canRedo, true);
    h = redoMarks(h);
    assert.equal(h.present.length, 2);
    h = undoMarks(undoMarks(h));
    assert.equal(h.present.length, 0);
    h = commitMarks(h, [step(1)]);
    assert.equal(h.future.length, 0, 'a new step drops the future');
  });

  it('numbers stamps when it commits', () => {
    const h = commitMarks(EMPTY_HISTORY, [step(0), step(1)]);
    assert.deepEqual(
      h.present.map((m) => (m as { value: string }).value),
      ['1', '2'],
    );
  });

  it('keeps 100 snapshots, then undoes by removing the last mark', () => {
    let h = EMPTY_HISTORY;
    for (let i = 0; i < 120; i++) h = commitMarks(h, [...h.present, rect(i, 0, i + 10, 10)]);
    assert.equal(h.past.length, HISTORY_LIMIT);
    for (let i = 0; i < HISTORY_LIMIT; i++) h = undoMarks(h);
    assert.equal(h.past.length, 0);
    assert.equal(h.present.length, 20);
    h = undoMarks(h);
    assert.equal(h.present.length, 19, 'past used up: the last mark goes');
    h = redoMarks(h);
    assert.equal(h.present.length, 20);
    assert.equal(undoMarks(EMPTY_HISTORY), EMPTY_HISTORY);
  });
});

describe('thinning a stroke', () => {
  it('keeps at most 400 points, its ends included', () => {
    const points = Array.from({ length: 3000 }, (_, i) => ({ x: i, y: Math.sin(i / 30) * 100 }));
    const thin = thinPoints(points);
    assert.ok(thin.length <= ANNOTATION_LIMITS.points, `${thin.length}`);
    assert.ok(thin.length > 20);
    assert.deepEqual(thin[0], { x: 0, y: 0 });
    assert.deepEqual(thin.at(-1), points.at(-1));
  });

  it('keeps a short stroke, without repeats', () => {
    assert.deepEqual(
      thinPoints([
        { x: 1, y: 1 },
        { x: 1, y: 1 },
        { x: 2, y: 3 },
      ]),
      [
        { x: 1, y: 1 },
        { x: 2, y: 3 },
      ],
    );
  });

  it('falls back to even picks when no tolerance gets under the limit', () => {
    const noise = Array.from({ length: 2000 }, (_, i) => ({ x: i % 2 ? 0 : 1000, y: i }));
    assert.ok(thinPoints(noise, 50).length <= 50);
  });

  it('rounds kept strokes to one decimal', () => {
    const mark = keptFreehand({ kind: 'freehand', color: red, width: 4.04, points: [{ x: 1.234, y: 5.678 }, { x: 2.25, y: 0.04 }] });
    assert.deepEqual(mark.points, [{ x: 1.2, y: 5.7 }, { x: 2.3, y: 0 }]);
    assert.equal(mark.width, 4);
  });

  it('rounds other marks too, sizes at least 0.1', () => {
    const r = roundMark({ kind: 'line', color: red, x1: 0.04, y1: 1.26, x2: 3, y2: 4, width: 0.01, bend: { u: 0.33333, v: 0.1 } });
    assert.deepEqual(r, { kind: 'line', color: red, x1: 0, y1: 1.3, x2: 3, y2: 4, width: 0.1, bend: { u: 0.333, v: 0.1 } });
  });
});

describe('bounds', () => {
  it('cover strokes, stamps, texts and bent lines', () => {
    assert.deepEqual(markBounds(rect(10, 10, 0, 0)), { x: -2, y: -2, w: 14, h: 14 });
    assert.deepEqual(markBounds(step(50)), { x: 38, y: -12, w: 24, h: 24 });
    assert.deepEqual(markBounds({ kind: 'text', color: red, x: 0, y: 0, size: 10, text: 'ab\nabcd' }), { x: 0, y: 0, w: 24, h: 24 });
    const bent = markBounds({ kind: 'line', color: red, x1: 0, y1: 0, x2: 100, y2: 0, width: 2, bend: { u: 0.5, v: 0.5 } });
    assert.equal(bent.y + bent.h, 51, 'the bend point counts');
    assert.equal(marksBounds([]), null);
    assert.deepEqual(marksBounds([rect(0, 0, 10, 10), rect(20, 20, 30, 30)]), { x: -2, y: -2, w: 34, h: 34 });
  });
});

describe('bends', () => {
  it('turn round between a point and u, v', () => {
    const line = { x1: 10, y1: 10, x2: 110, y2: 10 };
    const bend = bendFromPoint({ x: 10, y: 10 }, { x: 110, y: 10 }, { x: 60, y: 40 })!;
    assert.deepEqual(bend, { u: 0.5, v: 0.3 });
    assert.deepEqual(bendPointOf({ ...line, bend }), { x: 60, y: 40 });
    assert.equal(bendFromPoint({ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 5, y: 5 }), null);
  });
});

describe('scaling marks between boxes', () => {
  it('moves and scales each axis, texts by the height', () => {
    const from = { x: 0, y: 0, w: 100, h: 50 };
    const to = { x: 200, y: 100, w: 200, h: 100 };
    const [r, t] = scaleMarks([rect(10, 10, 20, 20), { kind: 'text', color: red, x: 50, y: 25, size: 10, text: 'hi' }], from, to);
    assert.deepEqual(r, { ...rect(220, 120, 240, 140) });
    assert.deepEqual(t, { kind: 'text', color: red, x: 300, y: 150, size: 20, text: 'hi' });
  });

  it('keeps a curve through its bend point', () => {
    const line: AnnotationMark = { kind: 'arrow', color: red, x1: 0, y1: 0, x2: 100, y2: 0, width: 4, bend: { u: 0.5, v: 0.2 } };
    const [out] = scaleMarks([line], { x: 0, y: 0, w: 100, h: 100 }, { x: 0, y: 0, w: 200, h: 100 });
    assert.ok(out!.kind === 'arrow' && out.bend);
    const p = bendPointOf(out as { x1: number; y1: number; x2: number; y2: number; bend: { u: number; v: number } });
    assert.ok(Math.abs(p.x - 100) < 1e-9 && Math.abs(p.y - 20) < 1e-9);
  });

  it('translates only along an axis the frame has no extent on', () => {
    const [out] = scaleMarks([step(5)], { x: 0, y: 0, w: 0, h: 0 }, { x: 10, y: 10, w: 50, h: 50 });
    assert.deepEqual(out, { ...step(15), y: 10 });
  });
});

describe('the aspect rule', () => {
  it('falls back past 25% either way', () => {
    const frame = { x: 0, y: 0, w: 100, h: 100 };
    assert.equal(aspectMatches(frame, { x: 9, y: 9, w: 200, h: 200 }), true);
    assert.equal(aspectMatches(frame, { x: 0, y: 0, w: 125, h: 100 }), true);
    assert.equal(aspectMatches(frame, { x: 0, y: 0, w: 126, h: 100 }), false);
    assert.equal(aspectMatches(frame, { x: 0, y: 0, w: 100, h: 126 }), false);
    assert.equal(aspectMatches({ x: 0, y: 0, w: 0, h: 0 }, { x: 0, y: 0, w: 5, h: 50 }), true, 'a point always matches');
  });
});

describe('space and screen', () => {
  const camera = { x: 100, y: 50, zoom: 2 };

  it('projects marks and boxes and back', () => {
    const mark: AnnotationMark = { kind: 'freehand', color: red, width: 4, points: [{ x: 1, y: 2 }] };
    const screen = markToScreen(mark, camera);
    assert.deepEqual(screen, { kind: 'freehand', color: red, width: 8, points: [{ x: 102, y: 54 }] });
    assert.deepEqual(markToSpace(screen, camera), mark);
    assert.deepEqual(boxToScreen({ x: 1, y: 1, w: 10, h: 5 }, camera), { x: 102, y: 52, w: 20, h: 10 });
    assert.deepEqual(boxToSpace({ x: 102, y: 52, w: 20, h: 10 }, camera), { x: 1, y: 1, w: 10, h: 5 });
  });

  it('compares spaces by kind, unit and place', () => {
    assert.equal(sameSpace({ kind: 'slide', unit: 'px', at: { slide: 's1', index: 1 } }, { kind: 'slide', unit: 'px', width: 5, at: { index: 1, slide: 's1' } }), true);
    assert.equal(sameSpace({ kind: 'slide', unit: 'px', at: { slide: 's1' } }, { kind: 'slide', unit: 'px', at: { slide: 's2' } }), false);
    assert.equal(sameSpace({ kind: 'board', unit: 'px' }, null), false);
  });
});
