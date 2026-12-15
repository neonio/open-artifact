import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LayerLook, LayerOutline, LayerRow } from '@openartifactsai/motion-stage/protocol';
import { handleOwners, movePoint, pointOnFilm, pointsRow, pullsByOutline, pullsOf, roundPull, shownPoints, withPulls, writePulls } from '../src/layers/points.ts';

// A curve from (0,0) to (10,0) with handles (2,5) and (8,5), then a line to (10,10); drawn at twice its size, 100 px in.
const curve: LayerOutline = {
  key: '',
  d: '',
  m: [2, 0, 0, 2, 100, 100],
  pts: [
    { x: 0, y: 0, of: -1 },
    { x: 2, y: 5, of: 0 },
    { x: 8, y: 5, of: 3 },
    { x: 10, y: 0, of: -1 },
    { x: 10, y: 10, of: -1 },
  ],
};

function row(look: Partial<LayerLook> | null, extra: Partial<LayerRow> = {}): LayerRow {
  return {
    id: '0:0/svg/path',
    kind: 'shape',
    round: false,
    name: 'Path',
    hidden: false,
    under: null,
    own: true,
    many: 0,
    texts: [],
    spans: [],
    at: 0 as LayerRow['at'],
    enter: { how: [], from: 0 as LayerRow['at'], to: 0 as LayerRow['at'] },
    leave: { how: [], from: 0 as LayerRow['at'], to: 0 as LayerRow['at'] },
    box: [100, 100, 20, 20],
    wordsBox: null,
    look: look === null ? null : (look as LayerLook),
    kids: [],
    sole: null,
    whole: false,
    drawn: 'path',
    full: false,
    ...extra,
  };
}

test('a shape offers its points only where the reading gives its outlines', () => {
  const shape = row({ points: 'k1', outlines: [curve] });
  assert.equal(pointsRow(shape), shape);
  assert.equal(pointsRow(row({})), null);
  // A group that holds one shape edits that shape's points.
  assert.equal(pointsRow(row({}, { sole: shape })), shape);
});

test('pulls read and write per outline, the key-less form for a shape’s one outline', () => {
  assert.deepEqual([...pullsByOutline('1 2 3;4 0 -1')], [['', '1 2 3;4 0 -1']]);
  assert.deepEqual([...pullsByOutline('a@1 2 3|b@0 1 1')], [['a', '1 2 3'], ['b', '0 1 1']]);
  assert.deepEqual([...pullsOf('1 2 3;4 0 -1', '')], [[1, { x: 2, y: 3 }], [4, { x: 0, y: -1 }]]);
  assert.equal(pullsOf('a@1 2 3', 'b').size, 0);
  assert.equal(writePulls(new Map([[3, { x: 1.23456, y: 0 }], [1, { x: 0, y: -2 }], [2, { x: 0.0001, y: 0 }]])), '1 0 -2;3 1.235 0');
  assert.equal(writePulls(new Map([[0, { x: 0, y: 0 }]])), null);
  assert.equal(roundPull(1e9), 99999);
  assert.equal(roundPull(-0), 0);
});

test('a thing with several outlines keeps the latest ones the record has room for', () => {
  assert.equal(withPulls('', '', new Map([[0, { x: 1, y: 1 }]])), '0 1 1');
  assert.equal(withPulls('a@0 1 1', 'b', new Map([[2, { x: 3, y: 0 }]])), 'a@0 1 1|b@2 3 0');
  assert.equal(withPulls('a@0 1 1|b@2 3 0', 'a', new Map()), 'b@2 3 0');
  assert.equal(withPulls('a@0 1 1', 'a', new Map()), null);
  const many = Array.from({ length: 13 }, (_, i) => `k${i}@0 1 1`).join('|');
  const kept = withPulls(many, 'new', new Map([[1, { x: 1, y: 0 }]]))!.split('|');
  assert.equal(kept.length, 12);
  assert.equal(kept.at(-1), 'new@1 1 0');
  assert.equal(kept[0], 'k2@0 1 1');
});

test('a point stands on the film through the outline’s matrix, pulled', () => {
  assert.deepEqual(pointOnFilm(curve, new Map(), 3), { x: 120, y: 100 });
  assert.deepEqual(pointOnFilm(curve, new Map([[3, { x: 1, y: -1 }]]), 3), { x: 122, y: 98 });
});

test('moving a point carries its curve handle, in the shape’s own units', () => {
  const moved = movePoint(curve, new Map(), 3, 4, -2);
  assert.deepEqual([...moved].sort(([a], [b]) => a - b), [[2, { x: 2, y: -1 }], [3, { x: 2, y: -1 }]]);
  // A handle moves alone.
  assert.deepEqual([...movePoint(curve, new Map([[1, { x: 1, y: 0 }]]), 1, 2, 2)], [[1, { x: 2, y: 1 }]]);
  // Through a turned matrix the move is turned back.
  const turned: LayerOutline = { ...curve, m: [0, 1, -1, 0, 0, 0] };
  assert.deepEqual([...movePoint(turned, new Map(), 4, 0, 3)], [[4, { x: 3, y: 0 }]]);
});

test('the handles shown are those about the current point', () => {
  assert.deepEqual(handleOwners(curve, 0), []);
  assert.deepEqual(handleOwners(curve, 2), [3]);
  assert.deepEqual(shownPoints(curve, 3), [0, 2, 3, 4]);
  assert.deepEqual(shownPoints(curve, 0), [0, 1, 3, 4]);
  // A quadratic curve's handle belongs to the points either side of it.
  const quad: LayerOutline = { ...curve, pts: [{ x: 0, y: 0, of: -1 }, { x: 5, y: 5, of: -2 }, { x: 10, y: 0, of: -1 }] };
  assert.deepEqual(handleOwners(quad, 1), [0, 2]);
  assert.deepEqual(shownPoints(quad, 2), [0, 1, 2]);
});
