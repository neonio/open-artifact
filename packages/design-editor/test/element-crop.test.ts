import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeElementCrop, viewBoxCrop } from '../src/lib/element-crop.ts';
import { cropZoomLimit, dragFrameEdge } from '../src/lib/note-crop.ts';

const frame = { x: 0, y: 0, w: 100, h: 100 };
const natural = { w: 400, h: 100 };

test('cover counts towards the one percent crop limit on each axis', () => {
  assert.equal(cropZoomLimit(natural, frame), 25);
  assert.equal(cropZoomLimit(frame, natural), 25);
  assert.equal(cropZoomLimit({ w: 300, h: 1 }, frame), 1);
  const clipped = dragFrameEdge(frame, { ...frame, w: 3000 }, 'e', -95, 0);
  assert.equal(clipped.w, 30);
  const { limited, patch } = changeElementCrop(natural, frame, { x: 0.5, y: 0.5, zoom: 1 }, { kind: 'zoom', factor: 999 });
  assert.equal(limited, true);
  assert.equal(patch['object-view-box'], 'inset(48% 49.5% 48% 49.5%)');
});

test('a centered zoom and arrow keys survive a CSS round trip, and zooming out clears the inset', () => {
  const read = (patch: ReturnType<typeof changeElementCrop>['patch']) => viewBoxCrop(natural, frame, patch['object-view-box'] ?? undefined, patch['object-position']);
  const start = viewBoxCrop(natural, frame, 'none', 'center');
  const zoom = read(changeElementCrop(natural, frame, start, { kind: 'zoom', factor: 2 }).patch);
  assert.deepEqual(zoom, { zoom: 2, x: 0.5, y: 0.5 });
  const pan = read(changeElementCrop(natural, frame, zoom, { kind: 'move', dx: 70, dy: -10 }).patch);
  assert.ok(Math.abs(pan.zoom - 2) < 1e-6 && Math.abs(pan.x - 0.4) < 1e-6 && Math.abs(pan.y - 0.6) < 1e-6);
  assert.equal(changeElementCrop(natural, frame, pan, { kind: 'zoom', factor: 0.25 }).patch['object-view-box'], null);
});
