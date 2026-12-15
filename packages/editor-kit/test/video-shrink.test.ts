import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  baselineCodec,
  encoderQueueSize,
  isWebKitBrowser,
  soundCopyFits,
  SOUND_COPY_MAX_BYTES,
  MAX_VIDEO_BYTES,
  firstShrinkPlan,
  longestFittingLength,
  setVideoLimit,
  shrinkTarget,
  videoLimit,
  shrinkFailureMessage,
  SHRINK_SOUND_BITRATE,
  SHRINK_TARGET_BYTES,
  smallerShrinkPlan,
  type ShrinkPlan,
  type ShrinkProbe,
} from '../src/video-shrink/plan.ts';
import { cancelShrink, EncoderMissing, queueShrink, shrinkCancelled, setShrinkWorkerFactory, ShrinkCancelled, ShrinkFailed, useVideoShrink, type ShrinkWorkerPort } from '../src/video-shrink/queue.ts';
import type { ShrinkAnswer, ShrinkJob } from '../src/video-shrink/protocol.ts';

const probe = (change: Partial<ShrinkProbe> = {}): ShrinkProbe => ({ width: 1920, height: 1080, duration: 20, fps: 60, decodable: true, codec: 'avc', sound: true, ...change });

describe('first shrink plan', () => {
  it('takes the largest step the budget pays for, sound bitrate off the picture, at 30 fps', () => {
    const plan = firstShrinkPlan(probe()) as ShrinkPlan;
    assert.equal(plan.step, 0);
    assert.deepEqual([plan.width, plan.height, plan.fps, plan.withSound], [1920, 1080, 30, true]);
    assert.equal(plan.bitrate, 6_000_000);
    const long = firstShrinkPlan(probe({ duration: 60 })) as ShrinkPlan;
    assert.equal(long.step, 1);
    assert.equal(long.bitrate, Math.floor((SHRINK_TARGET_BYTES * 8) / 60 - SHRINK_SOUND_BITRATE));
    assert.deepEqual([long.width, long.height], [1280, 720]);
  });

  it('never scales up, and starts no larger than the encoder took', () => {
    const small = firstShrinkPlan(probe({ width: 640, height: 360, fps: 24 })) as ShrinkPlan;
    assert.deepEqual([small.width, small.height, small.step, small.fps], [640, 360, 2, undefined]);
    const capped = firstShrinkPlan(probe({ largestShort: 720 })) as ShrinkPlan;
    assert.equal(capped.step, 1);
  });

  it('aims at a larger target the same way', () => {
    // Ten minutes fit no step under 20 MB, and 720p under 200 MB.
    const target = shrinkTarget(200 * 1024 * 1024);
    assert.equal(firstShrinkPlan(probe({ duration: 600 })), 'too-long');
    const plan = firstShrinkPlan(probe({ duration: 600 }), target) as ShrinkPlan;
    assert.deepEqual([plan.step, plan.height], [1, 720]);
    assert.equal(smallerShrinkPlan(probe({ duration: 600 }), plan, target * 1.2, target)!.step, 1, 'a little over: the same step at a lower bitrate');
  });

  it('refuses what it cannot read, write or fit', () => {
    assert.equal(firstShrinkPlan(probe({ decodable: false })), 'unreadable');
    assert.equal(firstShrinkPlan(probe({ codec: null })), 'no-encoder');
    assert.equal(firstShrinkPlan(probe({ duration: 600 })), 'too-long');
  });
});

describe('smaller shrink plan', () => {
  it('scales the bitrate down by how far over it came out', () => {
    const plan = firstShrinkPlan(probe()) as ShrinkPlan;
    const next = smallerShrinkPlan(probe(), plan, SHRINK_TARGET_BYTES * 1.2)!;
    assert.equal(next.step, 0);
    assert.equal(next.bitrate, Math.floor(plan.bitrate * (1 / 1.2) * 0.95));
  });

  it('drops a step, then the sound, then gives up', () => {
    const p = probe({ duration: 150 });
    const plan = firstShrinkPlan(p) as ShrinkPlan;
    assert.equal(plan.step, 2);
    const silent = smallerShrinkPlan(p, plan, SHRINK_TARGET_BYTES * 3)!;
    assert.equal(silent.withSound, false);
    assert.equal(smallerShrinkPlan(p, silent, SHRINK_TARGET_BYTES * 3), null);
    const big = firstShrinkPlan(probe()) as ShrinkPlan;
    assert.equal(smallerShrinkPlan(probe(), big, SHRINK_TARGET_BYTES * 3)!.step, 1);
  });
});

describe('shrink words', () => {
  it('names the limit in MB', () => {
    assert.match(shrinkFailureMessage('too-long'), /fit in 20 MB/);
    assert.equal(shrinkFailureMessage('too-large'), 'Videos over 20 MB can’t be added. Trim or compress this one first.');
    assert.equal(shrinkFailureMessage('failed'), 'Couldn’t shrink this video. Trim or compress it first.');
    assert.match(shrinkFailureMessage('too-long'), /about two and a half minutes or less/);
  });

  it('follows the limit the host gives, and goes back to 20 MB without one', () => {
    const local = 200 * 1024 * 1024;
    try {
      setVideoLimit(local);
      assert.equal(videoLimit(), local);
      assert.equal(shrinkFailureMessage('too-large'), 'Videos over 200 MB can’t be added. Trim or compress this one first.');
      assert.equal(shrinkFailureMessage('too-long'), 'This video is too long to fit in 200 MB. Trim it to about 25 minutes or less.');
      for (const nonsense of [0, -1, 1.5, Number.NaN]) {
        setVideoLimit(nonsense);
        assert.equal(videoLimit(), MAX_VIDEO_BYTES);
      }
    } finally {
      setVideoLimit(undefined);
    }
    assert.equal(videoLimit(), MAX_VIDEO_BYTES);
    assert.deepEqual([10, 50, 100].map((mb) => longestFittingLength(mb * 1024 * 1024)), ['a minute', '6 minutes', '12 minutes']);
  });
  it('holds H.264 High and Main to Baseline at the same level', () => {
    assert.equal(baselineCodec('avc1.640028'), 'avc1.420028');
    assert.equal(baselineCodec('avc1.4d401f'), 'avc1.42001f');
    assert.equal(baselineCodec('vp09.00.10.08'), 'vp09.00.10.08');
  });
});

/** A worker that answers each job with `reply(job)`; a function that throws makes it fail to load. */
function fakeWorkers(reply: (job: ShrinkJob) => ShrinkAnswer[] | 'load-error'): { started: () => number } {
  let started = 0;
  setShrinkWorkerFactory(() => {
    started++;
    const port: ShrinkWorkerPort = {
      onmessage: null,
      onerror: null,
      postMessage(job) {
        queueMicrotask(() => {
          const answers = reply(job);
          if (answers === 'load-error') {
            port.onerror?.({ preventDefault() {} } as ErrorEvent);
            return;
          }
          for (const data of answers) port.onmessage?.({ data } as MessageEvent<ShrinkAnswer>);
        });
      },
      terminate() {},
    };
    return port;
  });
  return { started: () => started };
}

const source = (): File => new File([new Uint8Array(8)], 'clip.mov', { type: 'video/quicktime' });
const encoded = (bytes: number): ShrinkAnswer => ({ kind: 'encoded', bytes: new ArrayBuffer(bytes), type: 'video/mp4', sound: 'kept', baseline: false });

describe('shrink queue', () => {
  it('shrinks to fit, names the result .mp4, and holds it until placed', async () => {
    fakeWorkers((job) => (job.kind === 'probe' ? [{ kind: 'probed', probe: probe() }] : [{ kind: 'progress', value: 0.5 }, encoded(1000)]));
    const ticket = queueShrink(source());
    const video = await ticket.result;
    assert.equal(video.file.name, 'clip.mp4');
    assert.equal(video.file.size, 1000);
    assert.equal(useVideoShrink.getState().jobs[0]?.phase, 'placing');
    ticket.placed();
    assert.equal(useVideoShrink.getState().jobs.length, 0);
  });

  it('keeps a result that fits under a larger limit the host gives', async () => {
    let encodes = 0;
    fakeWorkers((job) => (job.kind === 'probe' ? [{ kind: 'probed', probe: probe({ duration: 600 }) }] : (encodes++, [encoded(MAX_VIDEO_BYTES + 1)])));
    setVideoLimit(200 * 1024 * 1024);
    try {
      const ticket = queueShrink(source());
      const video = await ticket.result;
      assert.equal(video.file.size, MAX_VIDEO_BYTES + 1);
      assert.equal(encodes, 1);
      ticket.placed();
    } finally {
      setVideoLimit(undefined);
    }
  });

  it('tries smaller and gives up as too big after three tries', async () => {
    let encodes = 0;
    fakeWorkers((job) => (job.kind === 'probe' ? [{ kind: 'probed', probe: probe() }] : (encodes++, [encoded(MAX_VIDEO_BYTES + 1)])));
    const ticket = queueShrink(source());
    await assert.rejects(ticket.result, (error) => error instanceof ShrinkFailed && error.failure === 'too-big');
    assert.equal(encodes, 3);
  });

  it('starts a worker that failed to load again, then reports the encoder missing', async (t) => {
    const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let loads = 0;
    const workers = fakeWorkers((job) => (loads++ < 1 ? 'load-error' : job.kind === 'probe' ? [{ kind: 'probed', probe: probe() }] : [encoded(10)]));
    const ticket = queueShrink(source());
    await settle();
    t.mock.timers.tick(1500);
    await settle();
    const video = await ticket.result;
    assert.equal(video.file.size, 10);
    assert.equal(workers.started(), 3);
    ticket.placed();

    fakeWorkers(() => 'load-error');
    const failing = queueShrink(source());
    await settle();
    t.mock.timers.tick(1500);
    await settle();
    t.mock.timers.tick(6000);
    await settle();
    await assert.rejects(failing.result, (error) => error instanceof EncoderMissing);
  });

  it('refuses as over the limit a video it cannot read or write', async () => {
    const tooLarge = (error: unknown): boolean => error instanceof ShrinkFailed && error.failure === 'too-large';
    fakeWorkers(() => [{ kind: 'probed', probe: probe({ decodable: false }) }]);
    await assert.rejects(queueShrink(source()).result, tooLarge);
    fakeWorkers(() => [{ kind: 'probed', probe: probe({ codec: null }) }]);
    await assert.rejects(queueShrink(source()).result, tooLarge);
    fakeWorkers(() => [{ kind: 'failed', message: 'not a video' }]);
    await assert.rejects(queueShrink(source()).result, tooLarge);
    assert.equal(useVideoShrink.getState().jobs.length, 0);
  });

  it('lets a shrunk video rest out of the queue and takes it up again until it is placed', async () => {
    fakeWorkers((job) => (job.kind === 'probe' ? [{ kind: 'probed', probe: probe() }] : [encoded(1000)]));
    const ticket = queueShrink(source());
    await ticket.result;
    ticket.rest();
    assert.equal(useVideoShrink.getState().jobs.length, 0);
    assert.equal(ticket.resume(), true);
    assert.equal(useVideoShrink.getState().jobs[0]?.phase, 'placing');
    assert.equal(ticket.resume(), true);
    assert.equal(useVideoShrink.getState().jobs.length, 1);
    ticket.placed();
    assert.equal(ticket.resume(), false);
    assert.equal(useVideoShrink.getState().jobs.length, 0);
  });

  it('a cancellation after encoding still prevents placement and cannot be resumed', async () => {
    fakeWorkers((job) => (job.kind === 'probe' ? [{ kind: 'probed', probe: probe() }] : [encoded(1000)]));
    const ticket = queueShrink(source());
    await ticket.result;
    assert.equal(shrinkCancelled(ticket.id), false);
    cancelShrink(ticket.id);
    assert.equal(shrinkCancelled(ticket.id), true);
    assert.equal(ticket.resume(), false);
    ticket.placed();
    assert.equal(useVideoShrink.getState().jobs.length, 0);
  });

  it('cancels a queued video and the one being shrunk', async () => {
    fakeWorkers((job) => (job.kind === 'probe' ? [{ kind: 'probed', probe: probe() }] : []));
    const first = queueShrink(source());
    const second = queueShrink(source());
    cancelShrink(second.id);
    await assert.rejects(second.result, (error) => error instanceof ShrinkCancelled);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(useVideoShrink.getState().jobs[0]?.phase, 'shrinking');
    cancelShrink(first.id);
    await assert.rejects(first.result, (error) => error instanceof ShrinkCancelled);
    assert.equal(useVideoShrink.getState().jobs.length, 0);
  });
});

describe('encoders and sound the shrink works around', () => {
  it('copies a sound track as it is only up to 64 MiB', () => {
    assert.equal(SOUND_COPY_MAX_BYTES, 64 * 1024 * 1024);
    assert.equal(soundCopyFits(320_000, 60), true);
    assert.equal(soundCopyFits(1_536_000, 60 * 60), false);
    assert.equal(soundCopyFits(0, 600), true, 'an unknown bitrate is copied');
  });

  it('tells Safari from the Chromium browsers that also say AppleWebKit', () => {
    assert.equal(isWebKitBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 15_2) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15'), true);
    assert.equal(isWebKitBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'), false);
    assert.equal(isWebKitBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'), false);
    assert.equal(isWebKitBrowser('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'), false);
  });

  it('counts frames in flight as the queue until the encoder shows it counts its own', () => {
    assert.equal(encoderQueueSize(0, 12, 4, false), 8);
    assert.equal(encoderQueueSize(3, 12, 4, false), 8);
    assert.equal(encoderQueueSize(0, 12, 4, true), 0);
    assert.equal(encoderQueueSize(2, 12, 12, false), 2);
  });
});
