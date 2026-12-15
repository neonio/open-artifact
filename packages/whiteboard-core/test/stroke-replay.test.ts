import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { composeBoard, decomposeBoard } from '../src/codec.ts';
import { parseBoardContent } from '../src/normalize.ts';
import type { DrawingStroke, StrokeElement, StrokeReplay } from '../src/schema.ts';
import {
  decodeReplaySamples,
  drawingStrokeReplay,
  encodeReplaySamples,
  MAX_REPLAY_SAMPLES,
  MAX_REPLAY_TEXT,
  normalizeStrokeReplay,
  recordStrokeReplay,
  resolveStrokeReplay,
} from '../src/stroke-replay.ts';

const settings = { size: 12, seed: 42, zoom: 1.25, pen: true as const };
const points = [0, 0, 24, 0, 24, 32];
const contact = [0.15, 1500, 0, 0, 0.5, 1520, -15, 10, 0.9, 1542, 25, 30];
const recorded = () => {
  const wet = recordStrokeReplay(points, contact, settings);
  assert.ok(wet);
  return wet;
};

describe('recorded brush contact', () => {
  it('stores brush contact in a paint document and plays it back after reopening', () => {
    const wet = recorded();
    assert.deepEqual(normalizeStrokeReplay(wet), wet);
    assert.deepEqual(wet.box, [0, 0, 24, 32]);
    assert.equal(wet.count, 3);
    assert.deepEqual(decodeReplaySamples(wet.points), [
      [0, 0, 0.15, 0, 0, 0],
      [24, 0, 0.5, 20, -15, 10],
      [24, 32, 0.9, 42, 25, 30],
    ]);
    for (const brush of ['pencil', 'marker', 'watercolor'] as const) {
      const line: StrokeElement = { id: 's1', type: 'stroke', x: 500, y: 200, width: settings.size, color: 'ink', points, brush, wet };
      const docs = decomposeBoard({ title: 'Contact', content: { elements: [line] } }, undefined, undefined, () => 'k1');
      assert.deepEqual(docs.get('paint/s1~k1'), { wet });
      assert.equal(docs.get('elements/s1')?.wet, undefined);
      const saved = parseBoardContent(composeBoard(docs).content).elements[0];
      assert.ok(saved?.type === 'stroke');
      const replay = resolveStrokeReplay(saved);
      assert.ok(replay);
      assert.equal(replay.seed, settings.seed);
      assert.equal(replay.pen, true);
      assert.deepEqual(replay.samples, decodeReplaySamples(wet.points)?.flat());
      assert.ok(replay.factors[2]! > replay.factors[1]! && replay.factors[1]! > replay.factors[0]!);
    }
  });

  it('uses an existing recording at the current position and size without changing it', () => {
    const wet: StrokeReplay = { points: '0,0,1e,0 1jk,0,0,0 0,1jk,0,0', box: [0, 0, 100, 100], count: 3, seed: 7, size: 8, zoom: 1 };
    const copy = structuredClone(wet);
    const moved = [160, 70, 210, 70, 210, 270];
    const result = resolveStrokeReplay({ brush: 'marker', width: 16, points: moved, wet });
    assert.deepEqual(result?.points, moved);
    assert.equal(result?.width, 16);
    assert.equal(result?.seed, 7);
    assert.deepEqual(wet, copy);
  });

  it('falls back to the current line for missing, unrelated or invalid contact data', () => {
    const line = { brush: 'pencil' as const, points, width: 10 };
    const wet = recorded();
    assert.equal(resolveStrokeReplay(line), undefined);
    assert.equal(resolveStrokeReplay({ ...line, brush: 'highlighter', wet }), undefined);
    assert.equal(resolveStrokeReplay({ ...line, brush: undefined, wet }), undefined);
    assert.equal(resolveStrokeReplay({ ...line, points: [0, 0, 24, 32], wet }), undefined);
    assert.equal(resolveStrokeReplay({ ...line, points: [0, 0, 0, 32, 24, 32], wet }), undefined);
    assert.equal(resolveStrokeReplay({ ...line, wet: { ...wet, points: 'x' } }), undefined);
    const backward = encodeReplaySamples([[0, 0, 0.5, 0], [24, 0, 0.5, 35], [24, 32, 0.5, 20]]);
    assert.equal(resolveStrokeReplay({ ...line, wet: { ...wet, points: backward } }), undefined);
  });

  it('fits saved samples to a sparsely edited line and derives widths from pressure, tilt and elapsed time', () => {
    const stroke = { points: [0, 0, 20, 0, 60, 0], width: 7, brush: 'watercolor' as const };
    const withContact = (pressure: number, tilt: number, duration: number) => {
      const packed = encodeReplaySamples([[0, 0, 0.2, 0, 0, 0], [60, 0, pressure, duration, tilt, 0]]);
      const fitted = resolveStrokeReplay({ ...stroke, wet: { ...settings, count: 3, box: [0, 0, 60, 0], points: packed } });
      assert.ok(fitted);
      assert.equal(fitted.factors.length, 3);
      assert.ok(fitted.factors.every(share => share >= 0.25 && share <= 1.4));
      return fitted.factors[2]!;
    };
    const plain = withContact(0.6, 0, 25);
    assert.ok(withContact(1, 0, 25) > plain);
    assert.ok(withContact(0.6, 50, 25) > plain);
    assert.ok(withContact(0.6, 0, 125) > plain);
  });

  it('draws edits in their own viewBox coordinates and only for brushes', () => {
    const samples = [[-20, 4, 0.3, 0, 0, 0], [10, 55, 0.8, 42, 4, 10]];
    const stroke: DrawingStroke = { tool: 'fill', style: 'watercolor', size: 1, color: 'ink', unit: 1, seed: 123, zoom: 1, pen: true, points: encodeReplaySamples(samples) };
    const replay = drawingStrokeReplay(stroke, 15);
    assert.deepEqual(replay?.samples, samples.flat());
    assert.deepEqual(replay?.points, [-20, 4, 10, 55]);
    assert.equal(replay?.width, 15);
    assert.deepEqual(drawingStrokeReplay({ ...stroke, tool: 'line' }, 15)?.samples, samples.flat());
    assert.equal(drawingStrokeReplay({ ...stroke, style: 'blueprint', tool: 'line' }, 15), undefined);
    assert.equal(drawingStrokeReplay({ ...stroke, tool: 'away' }, 15), undefined);
  });

  it('keeps sharp turns and pen contact when a recording cannot store every point', () => {
    for (const count of [2001, 3200, 4000]) {
      const path = Array.from({ length: count }, (_, i) => [i * 3, (i % 2) * 12]).flat();
      const contact = Array.from({ length: count }, (_, i) => [i / (count - 1), i * 10, 30, -45]).flat();
      const wet = recordStrokeReplay(path, contact, settings);
      assert.ok(wet);
      const moved = path.map((v, i) => i % 2 === 0 ? 8 + v / 2 : v * 2 - 1);
      const replay = resolveStrokeReplay({ points: moved, brush: 'pencil', width: 7, wet });
      assert.ok(replay);
      assert.deepEqual(replay.points, moved);
      for (let i = 0; i < count; i++) {
        assert.ok(Math.abs(replay.samples[6 * i + 2]! - i / (count - 1)) <= 0.006);
        assert.equal(replay.samples[6 * i + 3], i * 10);
      }
      assert.deepEqual(replay.samples.slice(-2), [30, -45]);
      moved[1] = 300;
      assert.equal(resolveStrokeReplay({ points: moved, brush: 'pencil', width: 7, wet }), undefined);
    }
  });

  it('bounds long recordings, keeps their endpoints and still fits every point of the line', () => {
    const count = 3200;
    const path = Array.from({ length: count }, (_, at) => [at, 1]).flat();
    const mouse = Array.from({ length: count }, (_, at) => [0, at * 10, 0, 0]).flat();
    const wet = recordStrokeReplay(path, mouse, { seed: 0, size: 8, zoom: 1 });
    assert.ok(wet && !wet.pen && wet.points.length <= MAX_REPLAY_TEXT);
    const samples = decodeReplaySamples(wet.points);
    assert.ok(samples && samples.length <= MAX_REPLAY_SAMPLES);
    assert.equal(samples.at(-1)?.[0], count - 1);
    const fitted = resolveStrokeReplay({ points: path, brush: 'marker', width: 8, wet });
    assert.deepEqual(fitted?.points, path);
    assert.equal(fitted?.factors.length, count);
  });
});
