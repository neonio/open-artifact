import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { outlineAttributes, outlineData, outlineKey, pullOutline, readOutline } from '../src/runtime/retouch/outline.ts';

describe('outlines pulled by hand', () => {
  it('counts a curve’s handles before the point it ends on, and writes them back', () => {
    const outline = readOutline('M0 0 C10 0 20 10 20 20 L0 20', 'path')!;
    assert.deepEqual(
      outline.points.map((point) => [point.x, point.y, point.of]),
      [
        [0, 0, -1],
        [10, 0, 0],
        [20, 10, 3],
        [20, 20, -1],
        [0, 20, -1],
      ],
    );
    assert.equal(outlineData(pullOutline(outline, '1 5 -2;4 -1 0')), 'M0 0C15 -2 20 10 20 20L-1 20');
  });

  it('writes out a smooth curve’s implied handle and relative points', () => {
    const outline = readOutline('m10 10 c0 10 10 10 10 0 s10 -10 10 0', 'path')!;
    assert.equal(outline.points.length, 7);
    assert.deepEqual([outline.points[4]!.x, outline.points[4]!.y], [20, 0]);
    assert.equal(outlineData(outline), 'M10 10C10 20 20 20 20 10C20 0 30 0 30 10');
  });

  it('keeps one point where a closed outline comes back to its start', () => {
    const outline = readOutline('M0 0 L10 0 L10 10 L0 0 Z', 'path')!;
    assert.equal(outline.points.length, 3);
    assert.equal(outlineData(outline), 'M0 0L10 0L10 10L0 0Z');
  });

  it('reads polygons and lines, and refuses what cannot be pulled', () => {
    const polygon = readOutline('0,0 10,0 10,10', 'polygon')!;
    assert.deepEqual(outlineAttributes(pullOutline(polygon, '2 1 1'), 'polygon'), { points: '0 0 10 0 11 11' });
    assert.deepEqual(outlineAttributes(readOutline('0 0 5 5', 'line')!, 'line'), { x1: '0', y1: '0', x2: '5', y2: '5' });
    assert.equal(readOutline('0 0 5', 'line'), null);
    assert.equal(readOutline('L0 0 10 10', 'path'), null);
    assert.equal(readOutline('M0 0', 'path'), null, 'one point is no outline');
    assert.equal(readOutline('M0 0 A5 5 0 1010 10', 'path')!.steps[1]!.arc!.join(' '), '5 5 0 1 0');
  });

  it('hashes the outline as written', () => {
    assert.equal(outlineKey(''), (5381).toString(36));
    assert.notEqual(outlineKey('M0 0 L1 1'), outlineKey('M0 0 L1 2'));
  });
});
