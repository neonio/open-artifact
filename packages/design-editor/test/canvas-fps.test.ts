import assert from 'node:assert/strict';
import { it } from 'node:test';
import { CanvasFrames } from '../src/lib/canvas-fps.ts';

it('measures actual draws in a rolling second, including displays faster than 60 Hz', () => {
  const frames = new CanvasFrames();
  for (let i = 0; i <= 120; i++) frames.draw(i * 1000 / 120, true);
  assert.deepEqual(frames.sample(1000), { fps: 120, gap: 8 });
  assert.deepEqual(frames.sample(1750), { fps: 30, gap: 8 });
  assert.deepEqual(frames.sample(2000), { fps: 0, gap: 8 });
});

it('retains a stalled frame through idle time and starts the next gesture with a fresh gap', () => {
  const frames = new CanvasFrames();
  frames.draw(10, true);
  frames.draw(26, true);
  frames.draw(1250, true);
  frames.draw(1266, true);
  frames.settle();
  frames.draw(4000, false);
  assert.deepEqual(frames.sample(4000), { fps: 1, gap: 1224 });
  frames.draw(8000, true);
  frames.draw(8017, true);
  assert.deepEqual(frames.sample(8017), { fps: 2, gap: 17 });
});
