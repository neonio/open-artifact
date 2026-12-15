import { cameraMotion } from '../src/runtime/kit/lens-effects.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CAMERA_SLANT_DEG, cameraGlides, cameraSlant, type CameraKey } from '../src/runtime/kit/camera.ts';
import { unslanted } from '../src/runtime/kit/geometry.ts';

test('only a camera that glides is slanted', () => {
  const still: CameraKey[] = [{ t: 0, cx: 960, cy: 540, z: 1 }];
  const cut: CameraKey[] = [...still, { t: 2, cx: 400, cy: 300, z: 2, cut: true }];
  const eased: CameraKey[] = [...still, { t: 2, cx: 400, cy: 300, z: 2 }];
  const creeping: CameraKey[] = [{ t: 0, cx: 960, cy: 540, z: 1, drift: [0, 0, 0.01] }];
  assert.equal(cameraGlides(still), false);
  assert.equal(cameraGlides(cut), false);
  assert.equal(cameraGlides([{ t: 0, cx: 960, cy: 540, z: 1, drift: [0, 0, 0] }]), false);
  assert.equal(cameraGlides(eased), true);
  assert.equal(cameraGlides(creeping), true);
  assert.equal(cameraGlides(still, { x: 3 }), true);
});

test('the slant is smaller as the zoom grows, and still covers the stage', () => {
  assert.equal(cameraSlant(1).deg, CAMERA_SLANT_DEG);
  assert.equal(cameraSlant(2).deg, CAMERA_SLANT_DEG / 2);
  assert.equal(cameraSlant(0.25).deg, CAMERA_SLANT_DEG * 2);
  const { tan, taller } = cameraSlant(1);
  // The stage's corners, skewed about its middle and drawn taller, still reach past its top and bottom.
  assert.ok((540 * taller) - 960 * tan >= 540 - 1e-9);
});

test('a box measured through the slant is put back where it was before it', () => {
  const slant = cameraSlant(1.3);
  const state = { tx: 0, ty: 0, z: 1.3, cx: 960, cy: 540, slant };
  const box = { x: 1300, y: 200, w: 240, h: 60 };
  // What a browser reports for that box: its corners slanted about the stage's middle, and the box around them.
  const seen = (x: number, y: number): number => 540 + (y - 540) * slant.taller + (x - 960) * slant.tan;
  const top = Math.min(seen(box.x, box.y), seen(box.x + box.w, box.y));
  const bottom = Math.max(seen(box.x, box.y + box.h), seen(box.x + box.w, box.y + box.h));
  const back = unslanted({ x: box.x, y: top, w: box.w, h: bottom - top }, state);
  assert.ok(Math.abs(back.y - box.y) < 1e-9);
  assert.ok(Math.abs(back.h - box.h) < 1e-9);
  assert.deepEqual(unslanted(box, { tx: 0, ty: 0, z: 1, cx: 960, cy: 540 }), box);
});

test('camera adjustments repeat at the same instant and fall away around a drawn transition', () => {
  const read = (t: number, room: number, scene = 'trees') => cameraMotion(scene, t, 8, room, 1, 1);
  const quiet = read(6, 0);
  assert.equal(quiet.zoom, 1);
  assert.equal(quiet.x, 0);
  assert.equal(quiet.y, 0);
  const moving = read(6, Infinity);
  assert.deepEqual(read(6, 0.6), moving);
  assert.notEqual(moving.x, read(6, 1, 'lake').x);
  assert.notEqual(moving.y, read(6.1, 1).y);
  assert.ok(moving.zoom > 1.26 && moving.zoom < 1.34);
  assert.equal(read(6, 0.3).weight, 0.5);
  assert.ok(Math.abs(cameraMotion('x', 4, 8, Infinity, 1, 0).zoom - 1.12) < 1e-10);
});
