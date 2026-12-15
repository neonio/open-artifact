import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { brushOf, brushRun, type BrushTarget } from '../src/look-paint/brush.ts';
import { textureTile } from '../src/look-paint/noise.ts';
import type { Patch } from '../src/look-paint/raster.ts';

const path = [[-10, -10], [22, 35], [22, 35], [85, 30], [120, 118], [240, 160]] as const;
const brush = brushOf({
  half: 5.5, adds: true, colour: 0.75, strength: 0.8, soft: 1.6, hairs: 0.25,
  across: 7, along: 0.25, dry: 0.22, tooth: 0.18, taper: 11, vary: 0.29, pace: 0.016, shaded: 0.2,
});
const frame = { x: -15, y: -20, wide: 205, tall: 140 };

function surface(patch: Patch = frame): BrushTarget {
  return {
    patch,
    strength: new Float32Array(patch.wide * patch.tall).fill(0.25),
    cover: new Float32Array(patch.wide * patch.tall).fill(0.15),
    grain: [-580, 977],
    tooth: textureTile('rough', 0.85),
  };
}

describe('brush raster', () => {
  it('keeps existing paint, counts work between segments and samples wrapped grain', () => {
    const total = (values: Float32Array) => values.reduce((sum, n) => sum + n, 0);
    for (const [budget, expectedCover, expectedStrength] of [
      [1, 4483.77608556, 7351.75833693],
      [Infinity, 5532.97152351, 8234.43037218],
    ] as const) {
      const target = surface();
      brushRun(path, brush, 16438, target, budget);
      assert.ok(Math.abs(total(target.cover) - expectedCover) < 0.0001);
      assert.ok(Math.abs(total(target.strength) - expectedStrength) < 0.0001);
    }
  });

  it('gives identical pixels in packed rows and small tiles, including on a second pass', () => {
    const full = surface();
    const tile = surface({ x: 20, y: 10, wide: 95, tall: 71 });
    for (const target of [full, tile]) {
      brushRun(path, brush, 16438, target, Infinity);
      brushRun(path, { ...brush, adds: false, factors: [1, 1, 1, 0.25, 1.4, 1] }, 53, target, Infinity);
    }
    for (let y = 0; y < tile.patch.tall; y++) {
      const offset = (tile.patch.y + y - frame.y) * frame.wide + tile.patch.x - frame.x;
      for (const plane of ['cover', 'strength'] as const) {
        assert.deepEqual(tile[plane].subarray(y * tile.patch.wide, (y + 1) * tile.patch.wide), full[plane].subarray(offset, offset + tile.patch.wide));
      }
    }
  });

  it('limits pressure and leaves malformed or subpixel runs alone', () => {
    const render = (factors: number[]) => {
      const target = surface();
      brushRun([[0, 10], [100, 10]], { ...brush, factors }, 1, target);
      return target.cover;
    };
    assert.deepEqual(render([0, 8]), render([0.25, 1.4]));
    assert.notDeepEqual(render([0, 8]), render([]));
    assert.deepEqual(render([0.25]), render([]));
    assert.deepEqual(render([NaN, Infinity]), render([]));
    const target = surface();
    brushRun([[0, 0], [0.01, 0]], brush, 0, target);
    brushRun([[0, 0], [NaN, 4]], brush, 0, target);
    assert.deepEqual(target, surface());
  });
});
