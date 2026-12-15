import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { recordStrokeReplay } from '../src/stroke-replay.ts';
import { layWetPaint, paintWetStroke, wetLayout, type WetStroke, type WetPainting } from '../src/wet-strokes.ts';

const points = Array.from({ length: 21 }, (_, i) => [i * 10, 6]).flat();
const contact = (force: (n: number) => number) => points.flatMap((_, i) => (i % 2 === 0 ? [force(i / 2), i * 5, 0, 0] : []));
const record = (force: (n: number) => number) => {
  const data = recordStrokeReplay(points, contact(force), { size: 20, seed: 374, pen: true, zoom: 1 });
  assert.ok(data);
  return data;
};
const stroke: WetStroke = { points, width: 20, color: '#234a92', brush: 'marker' };
const weight = (painting: WetPainting, x: number) => {
  const col = Math.round((x - painting.left) * painting.wide / painting.w);
  let sum = 0;
  for (let row = 0; row < painting.tall; row++) sum += painting.rgba[(row * painting.wide + col) * 4 + 3]!;
  return sum;
};

describe('brush pixels from a recorded pen gesture', () => {
  it('aligns pressure with the run and keeps it through a file round trip', () => {
    const traced = { ...stroke, brush: 'watercolor' as const, wet: record(i => i < 10 ? 0.01 : 1) };
    const layout = wetLayout(traced, { x: -10, y: -8, scale: 2 }, 1, 'light');
    assert.equal(layout.seed, 374);
    assert.equal(layout.brush.factors?.length, layout.run.length);
    const image = paintWetStroke(traced, 1, 2, 'light');
    assert.ok(image);
    assert.ok(weight(image, 165) > 1.6 * weight(image, 40));
    const read: WetStroke = JSON.parse(JSON.stringify(traced));
    assert.deepEqual(paintWetStroke(read, 2, 2, 'light'), image, 'a copied recording keeps its grain');
  });

  it('fits very long diagonals to a bounded surface before allocating pixels', () => {
    const huge = { ...stroke, points: [-1e6, -1e6, 1e6, 1e6] };
    assert.equal(paintWetStroke(huge, 1, Infinity, 'light'), undefined);
    const painting = paintWetStroke(huge, 1, 2, 'light');
    assert.ok(painting);
    assert.ok(painting.wide <= 2048 && painting.tall <= 2048);
    assert.ok(painting.left <= -1e6 && painting.left + painting.w >= 1e6);
    assert.ok(painting.rgba.some((value, index) => index % 4 === 3 && value > 0));
  });

  it('uses the visible line after a cut, without restoring discarded ink', () => {
    const short = { ...stroke, points: points.slice(0, 8) };
    const previous = { ...short, wet: record(() => 1) };
    assert.deepEqual(paintWetStroke(previous, 3, 2, 'light'), paintWetStroke(short, 3, 2, 'light'));
  });

  it('uses pressures on a drawing in the same way as on the board', () => {
    const wet = record(i => i < 10 ? 0.03 : 0.96);
    const edit = { tool: 'fill', style: 'watercolor', color: '#234a92', size: 1, unit: 1, seed: wet.seed, zoom: wet.zoom, pen: true, points: wet.points } as const;
    const image = paintWetStroke({ ...stroke, brush: 'watercolor', edit }, 35, 1, 'light');
    assert.ok(image);
    assert.ok(weight(image, 165) > 1.5 * weight(image, 40));
  });

  it('keeps the chisel face broad under light pressure and tilts its ends', () => {
    const wet = record(i => i < 10 ? 0.01 : 1);
    const mark = paintWetStroke({ ...stroke, wet }, 3, 2, 'light');
    assert.ok(mark);
    const share = weight(mark, 145) / weight(mark, 45);
    assert.ok(share > 1 && share < 1.22, 'the broad tip responds without pinching to a line');
    const left = (y: number) => {
      const row = Math.round((y - mark.top) * 2);
      for (let col = 0; col < mark.wide; col++) if (mark.rgba[4 * (row * mark.wide + col) + 3]! > 128) return col;
      throw new Error('empty chisel mark');
    };
    assert.ok(left(11) - left(1) > 6, 'the first impression is slanted');
    const copy = JSON.parse(JSON.stringify({ ...stroke, wet }));
    assert.deepEqual(paintWetStroke(copy, 129, 2, 'light'), mark);
    const edit = { tool: 'fill', style: 'marker', color: '#234a92', size: 1, unit: 1, seed: wet.seed, zoom: 1, pen: true, points: wet.points } as const;
    const onDrawing = paintWetStroke({ ...stroke, edit }, 3, 2, 'light');
    assert.ok(onDrawing);
    const drawnShare = weight(onDrawing, 145) / weight(onDrawing, 45);
    assert.ok(drawnShare > 1 && drawnShare < 1.22);
  });

  it('lays connected wax grain that darkens under pressure without punching holes', () => {
    const wax = paintWetStroke({ ...stroke, brush: 'pencil', wet: record(i => i < 10 ? 0.14 : 0.92) }, 11, 1, 'light');
    assert.ok(wax);
    assert.ok(weight(wax, 140) > 1.6 * weight(wax, 55));
    const channels = new Set<number>();
    let gaps = 0;
    for (let y = 3; y < 10; y++) {
      for (let x = 110; x < 175; x++) {
        const at = ((y - wax.top) * wax.wide + x - wax.left) * 4;
        if (wax.rgba[at + 3]! < 20) gaps++;
        channels.add(wax.rgba[at]!);
      }
    }
    assert.ok(gaps < 5, 'the paper shows through the pigment without large blank patches');
    assert.ok(channels.size > 20, 'the paper changes the pigment as well as the alpha');
  });

  it('turns the marker across the tilt axis and shades with the side of a crayon', () => {
    const atTilt = (brush: 'marker' | 'pencil', x: number, y: number) => {
      const samples = points.flatMap((_, i) => i % 2 === 0 ? [0.6, i * 10, x, y] : []);
      const wet = recordStrokeReplay(points, samples, { size: 20, seed: 37, pen: true, zoom: 1 });
      assert.ok(wet);
      const image = paintWetStroke({ ...stroke, brush, wet }, 1, 1, 'light');
      assert.ok(image);
      return image;
    };
    assert.ok(weight(atTilt('marker', 45, 0), 100) > 2 * weight(atTilt('marker', 0, 45), 100));
    const side = atTilt('pencil', 0, 70);
    assert.ok(weight(side, 100) > 2 * weight(atTilt('pencil', 70, 0), 100));
    const stride = side.wide * 4;
    assert.ok(side.rgba.subarray(0, stride).every(c => c === 0), 'room above the tilted tip');
    assert.ok(side.rgba.subarray(-stride).every(c => c === 0), 'room below the tilted tip');
  });

  it('applies distinct fine, round and mop tips on a watercolor drawing', () => {
    const wet = record(() => 0.5);
    const edit = { style: 'watercolor', color: '#234a92', unit: 1, seed: wet.seed, zoom: 1, points: wet.points } as const;
    const dab = (tool: 'line' | 'fill', size: 1 | 2) => {
      const paint = paintWetStroke({ ...stroke, brush: 'watercolor', edit: { ...edit, tool, size } }, 1, 1, 'light');
      assert.ok(paint);
      return paint;
    };
    const fine = dab('line', 1);
    const round = dab('fill', 1);
    const mop = dab('fill', 2);
    assert.notDeepEqual(fine.rgba, round.rgba);
    assert.ok(weight(mop, 110) > weight(round, 110) * 1.2, 'a mop spreads even when moving fast');
  });

  it('redraws every fractional crop at the same pixels across tile boundaries', () => {
    for (const brush of ['pencil', 'marker', 'watercolor'] as const) {
      const layout = wetLayout({ ...stroke, brush, wet: record(i => i * 0.05) }, { x: -2.7, y: -13.2, scale: 2.25 }, 24, 'dark');
      const whole = layWetPaint(layout, { x: -20, y: 0, wide: 534, tall: 86 });
      const part = layWetPaint(layout, { x: 190, y: 8, wide: 309, tall: 62 });
      assert.ok(part.some(Boolean));
      for (let y = 0; y < 62; y++) {
        const offset = ((8 + y) * 534 + 210) * 4;
        assert.deepEqual(part.subarray(y * 309 * 4, (y + 1) * 309 * 4), whole.subarray(offset, offset + 309 * 4), brush);
      }
    }
  });
});
