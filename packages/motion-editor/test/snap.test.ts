import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { guidesOf, guidesToDraw, snapHandle, snapPoint, snapRect } from '../src/snap/geometry.ts';

const picture = guidesOf([{ x: 0, y: 0, w: 800, h: 450 }]);

describe('snapping on the picture', () => {
  it('gives each rect its two edges and its middle on both axes', () => {
    const lines = guidesOf([{ x: 10, y: 20, w: 100, h: 50 }]);
    assert.deepEqual(
      lines.map((line) => `${line.axis}${line.kind[0]}${line.at}`),
      ['xe10', 'xc60', 'xe110', 'ye20', 'yc45', 'ye70'],
    );
  });

  it('catches a moved rect on the nearest line of the same kind within reach', () => {
    const caught = snapRect({ x: 5, y: 100, w: 100, h: 40 }, picture);
    assert.equal(caught.dx, -5);
    assert.equal(caught.dy, 0);
    assert.deepEqual(caught.hits, [{ axis: 'x', at: 0, kind: 'edge' }]);
    const middle = snapRect({ x: 346, y: 203, w: 100, h: 40 }, picture);
    assert.equal(middle.dx, 4);
    assert.equal(middle.dy, 2);
    assert.equal(middle.hits.length, 2);
  });

  it('leaves a rect alone past the reach, and lets a middle win a tie', () => {
    assert.deepEqual(snapRect({ x: 30, y: 100, w: 100, h: 40 }, picture), { dx: 0, dy: 0, hits: [] });
    const tie = snapRect({ x: 0, y: 0, w: 20, h: 20 }, [
      { axis: 'x', at: 2, kind: 'edge' },
      { axis: 'x', at: 8, kind: 'center' },
    ]);
    assert.equal(tie.hits[0]?.kind, 'center');
  });

  it('catches a point, or slides it along a direction', () => {
    assert.deepEqual(snapPoint({ x: 397, y: 6 }, picture), { x: 400, y: 0, hits: [picture[1]!, picture[3]!] });
    const along = snapPoint({ x: 396, y: 100 }, picture, 8, { x: true, y: true }, { x: 2, y: 1 });
    assert.equal(along.x, 400);
    assert.equal(along.y, 102);
  });

  it('catches a dragged corner only on lines in front of it', () => {
    const rect = { x: 100, y: 100, w: 200, h: 100 };
    const caught = snapHandle(rect, { x: 1, y: 1 }, 95, 0, picture);
    assert.equal(caught.dx, 100);
    assert.equal(caught.hits[0]?.at, 400);
    const behind = snapHandle(rect, { x: 1, y: 0 }, -296, 0, [{ axis: 'x', at: 1, kind: 'edge' }]);
    assert.deepEqual(behind.hits, []);
    assert.equal(behind.dx, -296);
  });

  it('draws only the lines the rect lies on, the far edge pulled inside', () => {
    const drawn = guidesToDraw(
      [
        { axis: 'x', at: 800, kind: 'edge' },
        { axis: 'y', at: 30, kind: 'edge' },
      ],
      { x: 700, y: 0, w: 100, h: 20 },
      800,
      450,
    );
    assert.deepEqual(drawn, [{ axis: 'x', at: 799, kind: 'edge' }]);
  });
});
