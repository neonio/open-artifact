import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  distributeOffsets,
  boundsOf,
  boxesTouch,
  composeView,
  coversFilm,
  fitShift,
  keyedScale,
  layerIdInside,
  limitScale,
  nudgeOf,
  oppositeCorner,
  togglePick,
  viewRect,
  zoomAbout,
  type Pick,
} from '../src/group/picks.ts';

const film = { width: 1000, height: 500 };

test('a press toggles a pick, and a layer drops what holds it', () => {
  const a: Pick = { kind: 'layer', id: '0/svg' };
  const b: Pick = { kind: 'title', id: 't1' };
  assert.deepEqual(togglePick([a], b), [a, b]);
  assert.deepEqual(togglePick([a, b], a), [b]);
  const inner: Pick = { kind: 'layer', id: '0.1/path' };
  const inside = (outer: Pick, kid: Pick) => layerIdInside(outer.id, kid.id);
  assert.deepEqual(togglePick([a, b], inner, inside), [b, inner]);
  assert.equal(layerIdInside('0/svg', '0.1/path'), true);
  assert.equal(layerIdInside('0/svg', '01/path'), false);
});

test('views compose, and zooming holds its origin', () => {
  const zoom = zoomAbout({ x: 100, y: 50 }, 2);
  assert.deepEqual(viewRect(zoom, { x: 100, y: 50, w: 0, h: 0 }), { x: 100, y: 50, w: 0, h: 0 });
  assert.deepEqual(composeView({ k: 2, x: 10, y: 0 }, { k: 1, x: 5, y: 5 }), { k: 2, x: 15, y: 5 });
  assert.deepEqual(viewRect({ k: 1, x: 20, y: 10 }, { x: 0, y: 0, w: 40, h: 20 }), { x: 20, y: 10, w: 40, h: 20 });
});

test('boxes: bounds, touching, the backdrop, the far corner', () => {
  assert.deepEqual(
    boundsOf([
      { x: 0, y: 0, w: 10, h: 10 },
      { x: 20, y: 5, w: 5, h: 20 },
    ]),
    { x: 0, y: 0, w: 25, h: 25 },
  );
  assert.equal(boundsOf([]), null);
  assert.equal(boxesTouch({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 10, w: 5, h: 5 }), true);
  assert.equal(boxesTouch({ x: 0, y: 0, w: 10, h: 10 }, { x: 11, y: 0, w: 5, h: 5 }), false);
  assert.equal(coversFilm({ x: 0, y: 0, w: 1000, h: 450 }, film), true);
  assert.equal(coversFilm({ x: 0, y: 0, w: 1000, h: 400 }, film), false);
  assert.deepEqual(oppositeCorner({ x: 10, y: 20, w: 30, h: 40 }, 'nw'), { x: 40, y: 60 });
  assert.deepEqual(oppositeCorner({ x: 10, y: 20, w: 30, h: 40 }, 'se'), { x: 10, y: 20 });
});

test('keys: arrows move a hundredth (a tenth with Shift); on a corner, out grows', () => {
  assert.deepEqual(nudgeOf('ArrowLeft', false), [-0.01, 0]);
  assert.deepEqual(nudgeOf('ArrowDown', true), [0, 0.1]);
  assert.equal(nudgeOf('a', false), undefined);
  assert.equal(keyedScale(1, 'se', [0.01, 0]), 1.01);
  assert.equal(keyedScale(1, 'nw', [0.01, 0]), 0.99);
});

test('the group scales only as far as every member can', () => {
  assert.equal(limitScale(5, [[0.1, 0.025, 0.1, 0.25]]), 2.5);
  assert.equal(limitScale(0.01, [[0.1, 0.025, 0.1, 0.25]]), 0.25);
  assert.equal(limitScale(1.5, []), 1.5);
});

test('a shift stops where the member that went least stopped', () => {
  assert.deepEqual(
    fitShift(
      { x: 100, y: 0 },
      [
        { x: 100, y: 0 },
        { x: 40, y: 0 },
      ],
      film,
    ),
    { x: 40, y: 0 },
  );
  assert.deepEqual(fitShift({ x: -50, y: 20 }, [{ x: -50, y: 20 }], film), { x: -50, y: 20 });
});

test('distribution preserves the outside objects and equalizes the gaps in selection order', () => {
  const boxes = [
    { x: 125, y: 15, w: 12, h: 10 },
    { x: 0, y: 0, w: 10, h: 5 },
    { x: 30, y: 60, w: 60, h: 15 },
  ];
  assert.deepEqual(distributeOffsets(boxes, 'x'), [
    { dx: 0, dy: 0 },
    { dx: 0, dy: 0 },
    { dx: 7.5, dy: 0 },
  ]);
  assert.deepEqual(distributeOffsets(boxes, 'y'), [
    { dx: 0, dy: 12.5 },
    { dx: 0, dy: 0 },
    { dx: 0, dy: 0 },
  ]);
  assert.deepEqual(distributeOffsets(boxes.slice(1), 'x'), [
    { dx: 0, dy: 0 },
    { dx: 0, dy: 0 },
  ]);
});
