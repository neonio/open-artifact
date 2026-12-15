import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { faceCircle } from '../src/recording/face-circle.ts';

describe('a recorded face laid on a row', () => {
  it('is a circle around its centre, as tall in the picture as it is wide', () => {
    assert.deepEqual(faceCircle({ x: 0.9, y: 0.8, w: 0.18 }, { width: 1920, height: 1080 }), { x: 0.81, y: 0.64, w: 0.18, h: 0.32 });
    assert.deepEqual(faceCircle({ x: 0.5, y: 0.5, w: 0.2 }, { width: 1080, height: 1080 }), { x: 0.4, y: 0.4, w: 0.2, h: 0.2 });
  });
});
