import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_IMAGE_CROP, imageCropRect } from '@openartifactsai/whiteboard-core';
import { CROP_KEY_ZOOM, cropFields, cropFieldsHow, cropKeyAction, cropMoves, cropSideTo, cropZoomTo, croppedPercents, croppingKeysMessage } from '../src/lib/crop-fields.ts';

const frame = { w: 200, h: 100 };
const natural = { w: 400, h: 200 };

describe('the Exact crop fields', () => {
  it('say nothing is cropped from a picture shown whole', () => {
    const now = croppedPercents(frame, natural, DEFAULT_IMAGE_CROP);
    for (const side of ['w', 'n', 'e', 's'] as const) assert.ok(Math.abs(now[side]) < 1e-9, side);
  });

  it('crop a side to a percent of the picture, the picture staying put', () => {
    const left = cropSideTo(frame, natural, DEFAULT_IMAGE_CROP, 'w', 25);
    assert.deepEqual(left.frame, { x: 50, y: 0, w: 150, h: 100 });
    const after = croppedPercents(left.frame, natural, left.crop);
    assert.ok(Math.abs(after.w - 25) < 1e-6);
    assert.ok(Math.abs(after.e) < 1e-6);
    // The picture is where it was: its left edge 50 left of the new frame.
    assert.ok(Math.abs(imageCropRect(left.frame, natural, left.crop).x + 50) < 1e-6);

    const bottom = cropSideTo(frame, natural, DEFAULT_IMAGE_CROP, 's', 10);
    assert.deepEqual(bottom.frame, { x: 0, y: 0, w: 200, h: 90 });
    assert.ok(Math.abs(croppedPercents(bottom.frame, natural, bottom.crop).s - 10) < 1e-6);
  });

  it('never make the frame smaller than the least size', () => {
    const most = cropSideTo(frame, natural, DEFAULT_IMAGE_CROP, 'e', 100);
    assert.equal(most.frame.w, 40);
    assert.equal(most.frame.x, 0);
  });

  it('list the sides, then the zoom, with their limits and steps', () => {
    const fields = cropFields(frame, natural, DEFAULT_IMAGE_CROP);
    assert.deepEqual(
      fields.map(({ label, said }) => [label, said]),
      [
        ['Left', 'Left, percent cropped'],
        ['Top', 'Top, percent cropped'],
        ['Right', 'Right, percent cropped'],
        ['Bottom', 'Bottom, percent cropped'],
        ['Zoom', 'Zoom, percent'],
      ],
    );
    const [left, , , , zoom] = fields;
    assert.deepEqual([left!.value, left!.min, left!.max, left!.step], [0, 0, 80, 5]);
    assert.deepEqual([zoom!.value, zoom!.min, zoom!.max, zoom!.step], [100, 100, 5000, 10]);
  });

  it('zoom to a percent around the middle', () => {
    const crop = cropZoomTo(frame, natural, DEFAULT_IMAGE_CROP, 200);
    assert.equal(crop.zoom, 2);
    assert.deepEqual([crop.x, crop.y], [0.5, 0.5]);
    assert.equal(cropMoves(frame, natural, DEFAULT_IMAGE_CROP), false);
    assert.equal(cropMoves(frame, natural, crop), true);
  });

  it('say how they work, naming the key', () => {
    assert.equal(cropFieldsHow('Return'), 'Cropping. Tab for the next field, Return when done. Escape closes the fields.');
  });
});

describe('keys while cropping', () => {
  const key = (k: string, more: Partial<Pick<KeyboardEvent, 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'>> = {}) => cropKeyAction({ key: k, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, ...more }, true);

  it('move the picture a pixel with an arrow, ten with Shift', () => {
    assert.deepEqual(key('ArrowLeft'), { kind: 'pan', dx: -1, dy: 0 });
    assert.deepEqual(key('ArrowDown', { shiftKey: true }), { kind: 'pan', dx: 0, dy: 10 });
  });

  it('zoom with plus and minus', () => {
    assert.deepEqual(key('='), { kind: 'zoom', factor: CROP_KEY_ZOOM });
    assert.deepEqual(key('-'), { kind: 'zoom', factor: 1 / CROP_KEY_ZOOM });
  });

  it('finish on Return and Escape, and end on any other key', () => {
    assert.deepEqual(key('Enter'), { kind: 'done' });
    assert.deepEqual(key('Escape'), { kind: 'done' });
    assert.deepEqual(key('a'), { kind: 'leave' });
    assert.deepEqual(key('c', { metaKey: true }), { kind: 'leave' });
    assert.deepEqual(key('ArrowLeft', { altKey: true }), { kind: 'leave' });
  });

  it('leave undo, the browser zoom keys, Tab, Space and held keys alone', () => {
    for (const [k, more] of [['z', { metaKey: true }], ['=', { ctrlKey: true }], ['0', { metaKey: true }], ['Tab', {}], [' ', {}], ['Shift', {}]] as const) assert.deepEqual(key(k, more), { kind: 'pass' }, k);
  });

  it('ignores printable characters with shortcuts off, but allows crop zoom', () => {
    const ordinary = { shiftKey: false, altKey: false, metaKey: false, ctrlKey: false };
    assert.deepEqual(cropKeyAction({ ...ordinary, key: 's' }, false), { kind: 'pass' });
    assert.deepEqual(cropKeyAction({ ...ordinary, key: '+' }, false), { kind: 'zoom', factor: CROP_KEY_ZOOM });
    assert.deepEqual(cropKeyAction({ ...ordinary, key: 's', ctrlKey: true }, false), { kind: 'leave' });
  });

  it('say the keys as cropping starts', () => {
    assert.equal(croppingKeysMessage(true), 'Cropping. Press Enter when done. Drag an edge to crop. Arrow keys move the image. Plus and minus zoom it.');
  });
});
