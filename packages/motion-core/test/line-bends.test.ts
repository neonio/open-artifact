import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bendAt,
  bendLine,
  chord,
  curveBox,
  laidCurve,
  lineDrawing,
  lineTarget,
  moveLaidLineEnd,
  onCurve,
  parseLaidItem,
  parseLaidRecord,
  serializeLaidRecord,
  shapeBounds,
  type LaidItem,
} from '../src/index.ts';
const flat: LaidItem = {
  id: 'l',
  kind: 'shape',
  scene: 'one',
  shape: 'arrow',
  ink: 'main',
  box: { x: 0.2, y: 0.4, w: 0.5, h: 0.2 },
  points: ['w', 'e'],
  at: 0,
  dur: 3,
};
const size = { width: 800, height: 450 };
const bend = { u: 0.5, v: -0.25 };

test('the midpoint and the handle are the same in landscape, in portrait and after moving an end', () => {
  const bent = bendLine(flat, bend);
  for (const item of [bent, moveLaidLineEnd(bent, 'start', { x: 0.95, y: 0.1 })])
    for (const frame of [size, { width: 400, height: 920 }]) {
      const curve = laidCurve(item, frame);
      const mid = onCurve(curve, 0.5);
      assert.ok(Math.hypot(mid.x - curve.middle.x, mid.y - curve.middle.y) < 1e-6);
      assert.deepEqual(bendAt(curve, mid), bend);
      const rect = shapeBounds(item, frame);
      for (let n = 0; n <= 100; n++) {
        const p = onCurve(curve, n / 100);
        assert.ok(p.x >= rect.x - 1e-6 && p.y >= rect.y - 1e-6 && p.x <= rect.x + rect.w + 1e-6 && p.y <= rect.y + rect.h + 1e-6);
      }
    }
});
test('straight and curved arrowheads have a shortened shaft and a narrow pointer path', () => {
  const arc = laidCurve(bendLine(flat, bend), size);
  assert.deepEqual(curveBox(arc), { x: 160, y: 125, w: 400, h: 100 });
  const { d, head } = lineDrawing(arc, true, 4);
  assert.match(d, / Q/);
  assert.ok(head?.startsWith('560,225 '));
  assert.notEqual(d, lineDrawing(arc, false, 4).d);
  const straight = laidCurve(flat, size);
  assert.match(lineDrawing(straight, true, 4).d, / L/);
  assert.equal(bendAt(straight, { x: 350, y: 227 }, 3), undefined);
  assert.deepEqual(lineTarget(arc, 6).w, 412);
  assert.match(lineTarget(arc, 6).clipPath, /^polygon\(/);
  const point = chord(arc.a, arc.a, bend);
  assert.equal(bendAt(point, arc.b), undefined);
  assert.doesNotMatch(lineDrawing(point, true, 25).d, /Infinity|NaN/);
});
test('bends survive the row record and are refused on a rectangle or outside bounds', () => {
  const item = bendLine(flat, bend);
  const text = serializeLaidRecord({ items: [item], mutes: [] });
  assert.deepEqual(parseLaidRecord(text).items[0]?.bend, bend);
  assert.deepEqual(bendLine(item), flat);
  for (const b of [{ u: 0.5, v: 20 }, { u: Infinity, v: 0.2 }, [0.2, 0.1], { v: 1 }]) {
    assert.equal(parseLaidItem({ ...flat, bend: b }), null);
  }
  const { points, ...rect } = item;
  assert.equal(parseLaidItem({ ...rect, shape: 'rect' }), null);
});
