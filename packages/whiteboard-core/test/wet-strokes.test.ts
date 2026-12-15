import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isWetBrush, layWetPaint, MAX_WET_PX, paintWetStroke, wetLayout, wetStrokeSeed, type WetPainting, type WetStroke } from '../src/wet-strokes.ts';

const wave = (length: number, count = 60): number[] =>
  Array.from({ length: count + 1 }, (_, index) => [(index / count) * length, Math.sin((index / count) * 6) * 12]).flat();

const stroke = (brush: WetStroke['brush'], extra: Partial<WetStroke> = {}): WetStroke => ({ points: wave(240), width: 14, color: 'blue', brush, ...extra });

function painted(painting: WetPainting | undefined): WetPainting {
  assert.ok(painting);
  return painting;
}

const inkPixels = (painting: WetPainting): number => {
  let count = 0;
  for (let index = 3; index < painting.rgba.length; index += 4) if (painting.rgba[index]! > 0) count++;
  return count;
};

describe('wet brush strokes', () => {
  it('paints the crayon, the marker and the brush, not the highlighter or the plain pen', () => {
    assert.deepEqual([isWetBrush('pencil'), isWetBrush('marker'), isWetBrush('watercolor'), isWetBrush('highlighter'), isWetBrush(undefined)], [true, true, true, false, false]);
  });

  it('gives a stroke the same pixels for the same id, and other pixels for another id', () => {
    for (const brush of ['pencil', 'marker', 'watercolor'] as const) {
      const first = painted(paintWetStroke(stroke(brush), wetStrokeSeed('a1'), 2, 'light'));
      const again = painted(paintWetStroke(stroke(brush), wetStrokeSeed('a1'), 2, 'light'));
      const other = painted(paintWetStroke(stroke(brush), wetStrokeSeed('b2'), 2, 'light'));
      assert.deepEqual(again.rgba, first.rgba, brush);
      assert.equal(other.wide * other.tall, first.wide * first.tall, brush);
      assert.notDeepEqual(other.rgba, first.rgba, brush);
    }
  });

  it('keeps its grain where it lies on the stroke when the stroke moves', () => {
    const points = wave(200);
    const moved = points.map((value, index) => value + (index % 2 === 0 ? 37 : -19));
    const here = painted(paintWetStroke(stroke('pencil', { points }), 7, 1, 'light'));
    const there = painted(paintWetStroke(stroke('pencil', { points: moved }), 7, 1, 'light'));
    assert.deepEqual(there.rgba, here.rgba);
    assert.equal(there.left, here.left + 37);
  });

  it('paints a live patch crossing a tile boundary exactly as in a full replay', () => {
    const layout = wetLayout(stroke('watercolor'), { x: -30, y: -24, scale: 1 }, 17, 'light');
    const whole = layWetPaint(layout, { x: -4, y: -8, wide: 290, tall: 64 });
    const crop = layWetPaint(layout, { x: 104, y: 10, wide: 58, tall: 32 });
    assert.ok(crop.some((byte) => byte !== 0));
    for (let row = 0; row < 32; row++) {
      const offset = ((row + 18) * 290 + 108) * 4;
      assert.deepEqual(crop.subarray(row * 58 * 4, (row + 1) * 58 * 4), whole.subarray(offset, offset + 58 * 4));
    }
  });

  it('paints nothing for a stroke without points', () => {
    assert.equal(paintWetStroke(stroke('marker', { points: [] }), 1, 1, 'light'), undefined);
    assert.equal(paintWetStroke(stroke('marker', { points: [5] }), 1, 1, 'light'), undefined);
  });

  it('leaves a dot for a very short stroke', () => {
    for (const brush of ['pencil', 'marker', 'watercolor'] as const) {
      for (const points of [[10, 10], [10, 10, 10.4, 10.2]]) {
        const dot = painted(paintWetStroke(stroke(brush, { points, width: 12 }), 3, 2, 'light'));
        assert.ok(inkPixels(dot) > 60, `${brush} ${points.length}`);
        assert.ok(dot.w < 30 && dot.h < 30, `${brush} ${points.length}`);
      }
    }
  });

  it('paints a broad stroke to its end', () => {
    const points = Array.from({ length: 500 }, (_, index) => [index * 2, 0]).flat();
    const line = painted(paintWetStroke(stroke('marker', { points, width: 40 }), 5, 2, 'light'));
    const endColumn = Math.floor(line.wide * 0.95);
    let inked = 0;
    for (let row = 0; row < line.tall; row++) if (line.rgba[(row * line.wide + endColumn) * 4 + 3]! > 0) inked++;
    assert.ok(inked > 40);
  });

  it('paints every pass of a stroke that goes back and forth over the same place', () => {
    const points: number[] = [];
    for (let pass = 0; pass < 60; pass++) for (let step = 0; step <= 20; step++) points.push(pass % 2 === 0 ? step * 20 : 400 - step * 20, pass * 6 + step * 0.3);
    for (const scale of [1, 2]) {
      const scribble = painted(paintWetStroke(stroke('pencil', { points, width: 10 }), 3, scale, 'light'));
      let inked = 0;
      const [from, to] = [Math.floor((59 * 6 - scribble.top) * scale), Math.floor((59 * 6 + 6 - scribble.top) * scale)];
      for (let row = from; row < to; row++) for (let column = 0; column < scribble.wide; column++) if (scribble.rgba[(row * scribble.wide + column) * 4 + 3]! > 0) inked++;
      assert.ok(inked > (to - from) * scribble.wide * 0.5, `scale ${scale}: ${inked}`);
    }
  });

  it('paints a long stroke at a coarser scale rather than past the size limit', () => {
    const points = Array.from({ length: 200 }, (_, index) => [index * 20, 0]).flat();
    const line = painted(paintWetStroke(stroke('watercolor', { points }), 5, 2, 'light'));
    assert.ok(Math.max(line.wide, line.tall) <= MAX_WET_PX);
    assert.ok(line.w > 3900);
  });

  it('uses the ink as it shows on the board', () => {
    const light = painted(paintWetStroke(stroke('marker', { color: 'ink' }), 1, 1, 'light'));
    const dark = painted(paintWetStroke(stroke('marker', { color: 'ink' }), 1, 1, 'dark'));
    const at = light.rgba.findIndex((value, index) => index % 4 === 3 && value > 0) - 3;
    assert.ok(light.rgba[at]! < 80);
    assert.ok(dark.rgba[at]! > 160);
  });
});
