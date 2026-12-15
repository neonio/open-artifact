import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { startsNearWash, washArea, watercolorBloom, type WashArea } from '../src/lib/watercolor-bloom.ts';

const red = [210, 10, 10] as const;
const blue = [10, 10, 210] as const;
const area: WashArea = { x: 24, y: -12, w: 10, h: 10, wide: 5, tall: 5 };
const offset = (x: number, y: number) => (x + y * area.wide) * 4;

function dab(x: number, y: number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(area.wide * area.tall * 4);
  pixels[offset(x, y) + 3] = 255;
  return pixels;
}

describe('watercolor drying on the drawing layer', () => {
  it('clips the wash to the visible canvas and limits its pixel cost at high zoom', () => {
    const grid = { x: 12, y: -10, scale: 4 };
    const canvas = { width: 4096, height: 4096 };
    assert.deepEqual(washArea([-12, 24, 36, 40], grid, canvas, 4), { x: 12, y: -5, w: 10, h: 6, wide: 40, tall: 24 });
    const fill = washArea([-500, -100, 5000, 5000], grid, canvas, 32)!;
    assert.equal(fill.wide * fill.tall, 360 * 360);
    assert.equal(washArea([4500, 20, 5000, 60], grid, canvas, 32), undefined);
  });

  it('decides whether the next stroke starts nearby at the current zoom', () => {
    assert.ok(startsNearWash(area, [30, -8], 16));
    assert.ok(startsNearWash(area, [300, -8], 1));
    assert.ok(!startsNearWash(area, [300, -8], 2));
  });

  it('spreads in both directions, leaving saturated and distant pixels alone', () => {
    const pixels = dab(2, 2);
    const wash = watercolorBloom(pixels, area, red, 4);
    assert.equal(pixels[offset(2, 2) + 3], 0);
    assert.equal(pixels[offset(0, 0) + 3], 0);
    assert.ok(pixels[offset(1, 2) + 3]! > 0);
    assert.equal(pixels[offset(1, 2) + 3], pixels[offset(2, 3) + 3]);
    assert.ok(Math.abs(wash.moisture.reduce((sum, v) => sum + v, 0) - 1) < 1e-6);
  });

  it('writes only to the supplied portion of a canvas buffer', () => {
    const canvas = new Uint8ClampedArray(108).fill(42);
    const pixels = canvas.subarray(4, 104);
    pixels.set(dab(2, 2));
    watercolorBloom(pixels, area, blue, 4);
    assert.deepEqual([...canvas.subarray(0, 4), ...canvas.subarray(104)], Array(8).fill(42));
    assert.deepEqual([...pixels.subarray(offset(1, 2), offset(1, 2) + 3)], blue);
  });

  it('mixes pigments only where two damp areas touch in board coordinates', () => {
    const first = watercolorBloom(dab(2, 2), area, red, 4);
    const next = dab(2, 2);
    const shifted = { ...area, x: area.x + 4 };
    watercolorBloom(next, shifted, blue, 4, first);
    const colorAt = (x: number) => [...next.slice(offset(x, 2), offset(x, 2) + 3)];
    assert.deepEqual(colorAt(1), [110, 10, 110]);
    assert.deepEqual(colorAt(3), blue);
    assert.ok(next[offset(1, 2) + 3]! > next[offset(3, 2) + 3]!);
    const distant = dab(2, 2);
    watercolorBloom(distant, { ...area, x: area.x + 200 }, blue, 4, first);
    const alone = dab(2, 2);
    watercolorBloom(alone, area, blue, 4);
    assert.deepEqual(distant, alone);
  });
});
