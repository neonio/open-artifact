import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FILM_SHAPES, playSeconds } from '@openartifactsai/motion-core';
import { ArtifactError } from '@openartifactsai/runtime';
import { HOST_SAVE_MAX_BYTES, SAVE_RETRY_PAUSE_MS, deliveryRoute, saveRefused, saveWithRetry } from '../src/export/deliver.ts';
import { StageFrameError, StageGoneError } from '../src/engine/frame-errors.ts';
import { frameFailure } from '../src/export/frame-source.ts';
import {
  canMakeSmaller,
  defaultVideoOptions,
  describeEstimate,
  fitVideoOptions,
  formatDuration,
  formatFileSize,
  formatFrameRate,
  frameRateMeter,
  frameRates,
  gifSizeAdvice,
  heldWhere,
  progressPercent,
  smallerVideoOptions,
  suggestsHalfRate,
  unfinishedNote,
} from '../src/export/options.ts';
import { chosenShape, ownShapeDetail, ratioOf, shapeIdOf, typedStart } from '../src/export/shapes.ts';
import * as words from '../src/export/words.ts';

const wide = { width: 1920, height: 1080 };
const MB = 1_048_576;

test('ratios read in lowest terms, or as people say them', () => {
  assert.equal(ratioOf(wide), '16:9');
  assert.equal(ratioOf({ width: 1080, height: 1350 }), '4:5');
  assert.equal(ratioOf({ width: 2520, height: 1080 }), '21:9');
  assert.equal(ratioOf({ width: 1280, height: 800 }), '16:10');
  assert.equal(ratioOf({ width: 0, height: 10 }), '');
});

test('a film knows its named shape', () => {
  assert.equal(shapeIdOf(wide), 'wide');
  assert.equal(shapeIdOf({ width: 1000, height: 1000 }), 'square');
  assert.equal(shapeIdOf({ width: 1000, height: 300 }), null);
});

test('a shape choice makes another shape, nothing, or cannot be made', () => {
  assert.equal(chosenShape({ kind: 'own' }, wide), null);
  assert.equal(chosenShape({ kind: 'named', id: 'wide' }, wide), null);
  assert.deepEqual(chosenShape({ kind: 'named', id: 'square' }, wide), FILM_SHAPES.square);
  assert.equal(chosenShape({ kind: 'typed', across: 32, down: 18 }, wide), null);
  assert.equal(chosenShape({ kind: 'typed', across: 10, down: 1 }, wide), 'unusable');
  const typed = chosenShape({ kind: 'typed', across: 3, down: 2 }, wide);
  assert.ok(typed !== null && typed !== 'unusable');
  assert.equal(typed.ratio, '3:2');
});

test('a typed ratio starts at 21:9, or 4:3 on a film that is 21:9', () => {
  assert.deepEqual(typedStart(wide), { kind: 'typed', across: 21, down: 9 });
  assert.deepEqual(typedStart({ width: 1920, height: 822 }), { kind: 'typed', across: 4, down: 3 });
});

test('a typed ratio is made as large as fits 1920 by 1080, either way up', () => {
  const made = (across: number, down: number) => chosenShape({ kind: 'typed', across, down }, wide);
  assert.deepEqual(made(21, 9), { ratio: '21:9', width: 1920, height: 822 });
  assert.deepEqual(made(4, 3), { ratio: '4:3', width: 1440, height: 1080 });
  assert.deepEqual(made(3, 4), { ratio: '3:4', width: 1080, height: 1440 });
  assert.deepEqual(made(9, 16), FILM_SHAPES.vertical);
  assert.equal(ownShapeDetail({ width: 1920, height: 804 }), '1920 × 804');
  assert.equal(ownShapeDetail({ width: 1920, height: 822 }), '21:9');
});

test('frame rates offer a quarter only at 12 fps or more', () => {
  assert.deepEqual(frameRates(60), { full: 60, half: 30, quarter: 15 });
  assert.deepEqual(frameRates(30), { full: 30, half: 15, quarter: null });
  assert.deepEqual(frameRates(24), { full: 24, half: 12, quarter: null });
});

test('video picks start at 720p, full rate, High and 2×, and keep only rates the film offers', () => {
  const picks = defaultVideoOptions(30);
  assert.deepEqual(picks, { height: 720, fps: 30, quality: 'high', supersample: true });
  assert.equal(fitVideoOptions({ ...picks, fps: 15 }, 30).fps, 15);
  assert.equal(fitVideoOptions({ ...picks, fps: 20 }, 60).fps, 60);
});

test('smaller settings are 720p and Low, at half the rate over 30 fps', () => {
  const big = { height: 1080 as const, fps: 60, quality: 'high' as const, supersample: true };
  assert.deepEqual(smallerVideoOptions(big, 60), { ...big, height: 720, fps: 30, quality: 'low' });
  assert.equal(smallerVideoOptions({ ...big, fps: 30 }, 30).fps, 30);
  assert.equal(canMakeSmaller(big, 60), true);
  assert.equal(canMakeSmaller({ height: 720, fps: 30, quality: 'low', supersample: false }, 30), false);
});

test('a very long export at full rate advises half', () => {
  const picks = defaultVideoOptions(30);
  assert.equal(suggestsHalfRate({ seconds: 120 }, picks, 30), true);
  assert.equal(suggestsHalfRate({ seconds: 120 }, { ...picks, fps: 15 }, 30), false);
  assert.equal(suggestsHalfRate({ seconds: 60 }, picks, 30), false);
});

test('sizes, times and estimates read as the dialog says them', () => {
  assert.equal(formatFileSize(512), '1 KB');
  assert.equal(formatFileSize(3.25 * MB), '3.3 MB');
  assert.equal(formatDuration(20), words.UNDER_A_MINUTE);
  assert.equal(formatDuration(150), words.aboutMinutes(3));
  const picks = defaultVideoOptions(30);
  const said = describeEstimate('video', { bytes: 2 * MB, seconds: 120, label: 'MP4' }, picks, 30, 50 * MB);
  assert.equal(said, `${words.upTo('2.0 MB')} · ${words.aboutMinutes(2)}. ${words.halfRateTip(15)}`);
  const gif = describeEstimate('gif', { bytes: 60 * MB, seconds: 10, label: 'GIF', atLeast: true }, picks, 30, 50 * MB);
  assert.equal(gif, words.atLeast('60.0 MB'));
});

test('a large GIF is advised against, with the way out', () => {
  assert.equal(gifSizeAdvice(5 * MB, 10 * MB, 50 * MB, 'standard', true), '');
  assert.equal(gifSizeAdvice(20 * MB, 10 * MB, 50 * MB, 'standard', true), `${words.GIF_LARGE} ${words.TRY_SMALL}`);
  assert.equal(gifSizeAdvice(60 * MB, 10 * MB, 50 * MB, 'small', false), words.gifOverLimit(50));
  assert.equal(gifSizeAdvice(20 * MB, 10 * MB, 50 * MB, 'standard', false), `${words.GIF_LARGE} ${words.TRY_SMALL_ONLY}`);
});

test('an unfinished film says so', () => {
  assert.equal(unfinishedNote(null), null);
  assert.equal(unfinishedNote([{ id: 'a', state: 'final' }]), null);
  assert.equal(unfinishedNote([{ id: 'a', state: 'rough' }]), words.ROUGH_CUT);
  assert.equal(unfinishedNote([{ id: 'a', state: 'todo' }, { id: 'b', state: 'todo' }, { id: 'c', state: 'rough' }]), words.scenesMissing(2));
});

test('held frames say where they were, and progress stays in 0 to 100', () => {
  assert.equal(heldWhere({ count: 0, total: 10 }), '');
  assert.match(heldWhere({ count: 1, total: 10, first: { t: playSeconds(2), message: 'x' } }), /^at /);
  assert.match(heldWhere({ count: 3, total: 10, first: { t: playSeconds(2), message: 'x' }, last: playSeconds(9) }), /^between /);
  assert.equal(progressPercent(5, 10), 50);
  assert.equal(progressPercent(5, 0), 0);
  assert.equal(progressPercent(12, 10), 100);
});

test('the frames a second an export draws are told over its last two seconds', () => {
  const rate = frameRateMeter();
  assert.equal(rate(0, 0), null);
  // Under half a second in, there is no rate yet.
  assert.equal(rate(40, 400), null);
  let done = 40;
  let last: number | null = null;
  for (let at = 500; at <= 3000; at += 100) last = rate((done += 10), at);
  assert.equal(last, 100);
  // It slows down: two seconds later it says the new rate alone.
  for (let at = 3100; at <= 5000; at += 100) last = rate((done += 1), at);
  assert.equal(last, 10);
  // A new try of the encoder starts over from its first frame.
  assert.equal(rate(3, 5100), null);
  assert.equal(rate(63, 5700), 100);
  assert.equal(formatFrameRate(106.4), '106');
  assert.equal(formatFrameRate(2.46), '2.5');
  assert.equal(words.framesProgress(82, 12352, 1, '106'), '82 / 12352 frames · 1% · 106 fps');
  assert.equal(words.framesProgress(82, 12352, 1), '82 / 12352 frames · 1%');
});

test('a failed pull is read as no film, a held frame, or the browser’s doing', () => {
  assert.deepEqual(frameFailure(new StageGoneError('no film on the stage')), { kind: 'unloaded' });
  assert.deepEqual(frameFailure(new Error('boom')), { kind: 'failed', message: 'boom', hold: true, env: false });
  const late = new StageFrameError('no answer in time', { hold: true, env: true });
  assert.deepEqual(frameFailure(late), { kind: 'failed', message: 'no answer in time', hold: true, env: true });
  assert.deepEqual(frameFailure(new StageFrameError('scene threw', { hold: false, env: false })), { kind: 'failed', message: 'scene threw', hold: false, env: false });
});

test('a file over the host’s limit goes to the browser', () => {
  assert.equal(HOST_SAVE_MAX_BYTES, 512 * 1_048_576);
  assert.equal(deliveryRoute(200 * 1_048_576, true), 'host', 'a long MOV still saves through the host');
  assert.equal(deliveryRoute(HOST_SAVE_MAX_BYTES, true), 'host');
  assert.equal(deliveryRoute(HOST_SAVE_MAX_BYTES + 1, true), 'browser');
  assert.equal(deliveryRoute(10, false), 'browser');
  // A host that saves in the browser (a cloud host) has no cap of its own: a long film still goes through it.
  assert.equal(deliveryRoute(HOST_SAVE_MAX_BYTES + 1, true, true), 'host');
});

test('a save the host never answered is asked for once more; a refusal is not', async () => {
  const waited: number[] = [];
  const wait = async (ms: number): Promise<void> => {
    waited.push(ms);
  };
  const failing = (errors: unknown[]) => {
    let calls = 0;
    const save = async (): Promise<string> => {
      const error = errors[calls++];
      if (error !== undefined) throw error;
      return 'saved';
    };
    return { save, calls: () => calls };
  };

  const dropped = failing([new TypeError('Failed to fetch')]);
  assert.equal(await saveWithRetry(dropped.save, () => true, wait), 'saved');
  assert.equal(dropped.calls(), 2);
  assert.deepEqual(waited, [SAVE_RETRY_PAUSE_MS]);

  const twice = failing([new ArtifactError('unavailable', 'no answer'), new ArtifactError('unavailable', 'still no answer')]);
  await assert.rejects(saveWithRetry(twice.save, () => true, wait), /still no answer/);
  assert.equal(twice.calls(), 2, 'asked twice, not more');

  const refused = failing([new ArtifactError('not_writer', 'The owner does not let viewers export')]);
  await assert.rejects(saveWithRetry(refused.save, () => true, wait), /does not let viewers/);
  assert.equal(refused.calls(), 1);

  const closed = failing([new TypeError('Failed to fetch')]);
  await assert.rejects(saveWithRetry(closed.save, () => false, wait), /Failed to fetch/);
  assert.equal(closed.calls(), 1, 'not asked again once the dialog is closed');

  assert.equal(saveRefused(new ArtifactError('invalid', 'too large')), true);
  assert.equal(saveRefused(new ArtifactError('unavailable', 'gone')), false);
  assert.equal(saveRefused(new TypeError('Failed to fetch')), false);
});

test('a browser that encodes only 720p exports at 720p whatever height was picked', async () => {
  const { shownVideoOptions } = await import('../src/export/store.ts');
  const picked = { ...defaultVideoOptions(30), height: 1080 as const };
  assert.equal(shownVideoOptions({ video: picked, videoOnly720: true }).height, 720);
  assert.equal(shownVideoOptions({ video: picked, videoOnly720: true }).fps, picked.fps);
  assert.equal(shownVideoOptions({ video: picked, videoOnly720: false }), picked);
  const small = { ...picked, height: 720 as const };
  assert.equal(shownVideoOptions({ video: small, videoOnly720: true }), small);
});
