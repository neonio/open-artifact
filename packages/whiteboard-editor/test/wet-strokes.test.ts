/**
 * Tests of wet brush strokes in the editor: where a stroke is painted wet
 * and the cache key of its painting.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { paintsWet, wetPointsKey, wetStrokeKey, type WetPlace } from '../src/lib/wet-strokes.ts';

const way = (brush: Parameters<typeof paintsWet>[0]['brush'], place: WetPlace, extra: { paused?: boolean; capture?: boolean; engine?: boolean } = {}): boolean =>
  paintsWet({ brush, place, paused: extra.paused ?? false, capture: extra.capture ?? false, engine: extra.engine ?? true });

describe('wet brush strokes on the board', () => {
  it('paints the crayon, the marker and the brush wet everywhere, never the highlighter or the plain pen', () => {
    for (const place of ['board', 'drawing', 'picture'] as const) {
      assert.deepEqual([way('pencil', place), way('marker', place), way('watercolor', place)], [true, true, true], place);
      assert.deepEqual([way('highlighter', place), way(undefined, place)], [false, false], place);
    }
  });

  it('draws vector paint on the board and while drawing without the engine or in a frame capture, but not in pictures', () => {
    for (const extra of [{ engine: false }, { capture: true }]) {
      assert.equal(way('marker', 'board', extra), false);
      assert.equal(way('marker', 'drawing', extra), false);
      assert.equal(way('marker', 'picture', extra), true);
    }
  });

  it('while pictures are paused, draws the board in vector paint and only a crayon being drawn too', () => {
    const paused = { paused: true };
    assert.deepEqual([way('pencil', 'board', paused), way('marker', 'board', paused), way('watercolor', 'board', paused)], [false, false, false]);
    assert.deepEqual([way('pencil', 'drawing', paused), way('marker', 'drawing', paused), way('watercolor', 'drawing', paused)], [false, true, true]);
    assert.equal(way('pencil', 'picture', paused), true);
  });

  it('keys a painting by the stroke, its points, width, color and brush, the scheme and the scale', () => {
    const stroke = { id: 'a', points: [0, 0, 10, 4], width: 8, color: 'blue', brush: 'marker' as const };
    const wet = { count: 2, seed: 1, size: 6, zoom: 1, box: [0, 0, 10, 4] as [number, number, number, number], points: '0,0,4,0 5k,28,0,g' };
    const light = wetStrokeKey({ ...stroke, wet }, 'light', 2);
    const heavy = wetStrokeKey({ ...stroke, wet: { ...wet, points: '0,0,2s,0 5k,28,0,g' } }, 'light', 2);
    assert.notEqual(light, heavy);
    assert.equal(light, wetStrokeKey({ ...stroke, wet: { ...wet } }, 'light', 2));
    const key = wetStrokeKey(stroke, 'light', 2);
    assert.notEqual(wetStrokeKey(stroke, 'light', 2, 12), wetStrokeKey(stroke, 'light', 2, 42));
    assert.equal(wetStrokeKey({ ...stroke, points: [0, 0, 10, 4] }, 'light', 2), key);
    for (const other of [
      wetStrokeKey({ ...stroke, id: 'b' }, 'light', 2),
      wetStrokeKey({ ...stroke, points: [0, 0, 10, 5] }, 'light', 2),
      wetStrokeKey({ ...stroke, width: 9 }, 'light', 2),
      wetStrokeKey({ ...stroke, color: 'green' }, 'light', 2),
      wetStrokeKey({ ...stroke, brush: 'watercolor' }, 'light', 2),
      wetStrokeKey(stroke, 'dark', 2),
      wetStrokeKey(stroke, 'light', 4),
    ]) assert.notEqual(other, key);
    assert.notEqual(wetPointsKey([1, 23]), wetPointsKey([12, 3]));
  });
});
