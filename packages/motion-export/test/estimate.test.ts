import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FrameRenderError } from '../src/errors.ts';
import { VIDEO_PROBE_RUN, gifSeconds, probeRuns, runTimes, videoProbeRun, videoSeconds } from '../src/estimate.ts';
import type { ProbeRun } from '../src/estimate.ts';
import { createGifEstimator, gifMeasureOf } from '../src/gif/estimator.ts';
import type { GifMeasureTools } from '../src/gif/estimator.ts';
import type { ExportSurface } from '../src/gif/surface.ts';
import type { GifPlan } from '../src/plan.ts';
import type { ExportFrame } from '../src/types.ts';

const fakeBitmap = (): ImageBitmap => ({ close: () => undefined }) as unknown as ImageBitmap;

test('estimated seconds add a second to finish', () => {
  assert.equal(videoSeconds(300, 20, 10, false), 7);
  // The sound is rendered while the frames are drawn: only the longer of the two counts.
  assert.equal(videoSeconds(300, 20, 10, true), 7);
  assert.equal(videoSeconds(25, 20, 12, false), 2);
  assert.equal(videoSeconds(25, 20, 12, true), 4);
  assert.equal(gifSeconds(100, 15, 5), 3);
});

test('a run of probed frames goes one frame at a time, never past the end', () => {
  assert.deepEqual(runTimes(5, { length: 2, step: 0.05, end: 10 }), [5, 5.05]);
  assert.deepEqual(runTimes(9.95, { length: 3, step: 0.05, end: 10 }), [9.95, 10, 10]);
  assert.deepEqual(videoProbeRun(30, 60, 1800), { length: VIDEO_PROBE_RUN, step: 1 / 30, end: 60, budgetMs: 1000 });
  // A film shorter than a run is probed for no more frames than it has, and at least two.
  assert.equal(videoProbeRun(30, 0.1, 3).length, 3);
  assert.equal(videoProbeRun(30, 0.01, 1).length, 2);
});

test('a GIF guess is the largest first frame plus the average change for each later frame', () => {
  assert.deepEqual(gifMeasureOf({ largestFirst: 1000, seconds: 300, firsts: 1500, encodeMs: 60, pairs: 3, frames: 11 }), { bytes: 2000, msPerFrame: 10 });
});

test('a GIF guess below what the first frames alone came to is a floor', () => {
  assert.deepEqual(gifMeasureOf({ largestFirst: 1000, seconds: 0, firsts: 2500, encodeMs: 60, pairs: 3, frames: 3 }), {
    bytes: 2500,
    msPerFrame: 10,
    atLeast: true,
  });
});

test('the estimator measures pairs, and sees where the film rests', async () => {
  const plan: GifPlan = { width: 2, height: 2, fps: 10, frames: 21, delayCs: 10 };
  let painted: number[] = [0, 0, 0, 0];
  const surface = (): ExportSurface => ({
    paint: (image) => {
      painted = image === null ? [0, 0, 0, 0] : [Number(image), 0, 0, 255];
    },
    pixels: () => Uint8ClampedArray.from(painted),
  });
  const tools: GifMeasureTools = {
    palette: () => new Uint8Array(3),
    encoder: () => {
      let frames = 0;
      return { add: () => (++frames === 1 ? 100 : 10), dispose: () => undefined };
    },
    yieldTask: () => Promise.resolve(),
  };
  const estimator = createGifEstimator(plan, surface, tools);
  const picture = (value: number): CanvasImageSource => value as unknown as CanvasImageSource;
  estimator.add(picture(1), 0.1, 0);
  estimator.add(picture(2), 0.1, 1);
  assert.equal(estimator.rests(), false);
  estimator.add(picture(3), 0.5, 0);
  estimator.add(picture(3), 0.5, 1);
  assert.equal(estimator.rests(), true);
  const measure = await estimator.measure();
  assert.ok(measure !== null);
  assert.equal(measure.bytes, 100 + 10 * 20);
});

/**
 * A stage that draws one frame at a time, each in a task of its own, on a clock of its own: going to a moment costs
 * `seekMs`, the frame after the one before `stepMs`. Every moment asked for is kept in `asked`.
 */
function fakeStage(seekMs: number, stepMs: number, step: number) {
  const clock = { ms: 0 };
  const asked: number[] = [];
  let last = Number.NaN;
  let queue = Promise.resolve();
  const frame: ExportFrame = (t) => {
    asked.push(t);
    const drawn = queue.then(
      () =>
        new Promise<ImageBitmap>((resolve) =>
          setTimeout(() => {
            clock.ms += Math.abs(t - last - step) < 1e-9 ? stepMs : seekMs;
            last = t;
            resolve(fakeBitmap());
          }, 0),
        ),
    );
    queue = drawn.then(() => undefined);
    return drawn;
  };
  return { clock, asked, frame, now: () => clock.ms };
}

test('probing times the frames after the first of each run, as an export draws them', async () => {
  // Going to a moment takes ten times a frame after it: an estimate from those first frames was ten times too long.
  const stage = fakeStage(100, 10, 0.1);
  const run: ProbeRun = { length: 4, step: 0.1, end: 10 };
  const ms = await probeRuns(stage.frame, [1, 5, 9], run, { width: 2, height: 2 }, undefined, undefined, stage.now);
  assert.equal(ms, 10);
  assert.deepEqual(
    stage.asked.map((t) => Math.round(t * 10) / 10),
    [1, 1.1, 1.2, 1.3, 5, 5.1, 5.2, 5.3, 9, 9.1, 9.2, 9.3],
  );
});

test('probing leaves out the time handing a frame on takes', async () => {
  const stage = fakeStage(100, 10, 0.1);
  const used: string[] = [];
  const use = (_bitmap: ImageBitmap, run: number, index: number): void => {
    used.push(`${run}:${index}`);
    stage.clock.ms += 50;
  };
  const ms = await probeRuns(stage.frame, [2, 6], { length: 3, step: 0.1, end: 10 }, { width: 2, height: 2 }, undefined, use, stage.now);
  assert.equal(ms, 10);
  assert.deepEqual(used, ['0:0', '0:1', '0:2', '1:0', '1:1', '1:2']);
});

test('a run stops asking for frames once its timed ones took the budget', async () => {
  const stage = fakeStage(100, 10, 0.1);
  const run: ProbeRun = { length: 9, step: 0.1, end: 10, budgetMs: 25 };
  const ms = await probeRuns(stage.frame, [1], run, { width: 2, height: 2 }, undefined, undefined, stage.now);
  assert.equal(ms, 10);
  // The third timed frame is past the budget; the one asked for with it is still drawn.
  assert.equal(stage.asked.length, 5);
});

test('with no frame after the first, probing says what the first frames took', async () => {
  const stage = fakeStage(100, 10, 0.1);
  const ms = await probeRuns(stage.frame, [1, 5], { length: 1, step: 0.1, end: 10 }, { width: 2, height: 2 }, undefined, undefined, stage.now);
  assert.equal(ms, 100);
});

test('probing stops when it is cancelled, and lets the frames in flight go', async () => {
  const closed: number[] = [];
  const controller = new AbortController();
  const frame: ExportFrame = (t) =>
    new Promise((resolve) =>
      setTimeout(() => {
        if (t >= 1.1) controller.abort();
        resolve({ close: () => closed.push(t) } as unknown as ImageBitmap);
      }, 1),
    );
  const used: number[] = [];
  await probeRuns(frame, [1, 5], { length: 9, step: 0.1, end: 10 }, { width: 2, height: 2 }, controller.signal, (_bitmap, _run, index) => used.push(index));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(used, [0]);
  // The first frame was handed on and closed; the ones asked for after it are closed when they come.
  assert.ok(closed.length >= 2 && closed.every((t) => t < 5), `closed ${closed}`);
});

test('probing skips held frames and times the good ones', async () => {
  const frame: ExportFrame = (t) => (t > 1 && t < 3 ? Promise.reject(new FrameRenderError('broken', t)) : Promise.resolve(fakeBitmap()));
  const used: string[] = [];
  const ms = await probeRuns(frame, [0.5, 2, 1], { length: 2, step: 0.1, end: 10 }, { width: 2, height: 2 }, undefined, (_bitmap, run, index) =>
    used.push(`${run}:${index}`),
  );
  assert.deepEqual(used, ['0:0', '0:1', '2:0']);
  assert.ok(ms >= 0);
});

test('probing throws the first held frame when every frame was held', async () => {
  const frame: ExportFrame = (t) => Promise.reject(new FrameRenderError('broken at ' + t, t));
  await assert.rejects(probeRuns(frame, [1, 2], { length: 2, step: 0.5, end: 10 }, { width: 2, height: 2 }, undefined), /broken at 1$/);
});

test('probing passes on what cannot be held', async () => {
  const frame: ExportFrame = (t) => Promise.reject(new FrameRenderError('gone', t, false));
  await assert.rejects(probeRuns(frame, [1], { length: 2, step: 0.5, end: 10 }, { width: 2, height: 2 }, undefined), /gone/);
});
