import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ExportEstimate } from '@openartifactsai/motion-export';
import { defaultVideoOptions, describeEstimate, hasClearBackground, movSmallerWay, offeredFormats } from '../src/export/options.ts';
import * as words from '../src/export/words.ts';

const film = { width: 1920, height: 1080, fps: 60, duration: 20 };
const MB = 1_048_576;

const movEstimate = (bytesPerSecond: number): ExportEstimate => ({
  bytes: bytesPerSecond * film.duration,
  seconds: 30,
  label: 'MOV',
  mov: { bytesPerSecond },
});

test('MOV is offered next to MP4 and GIF only while its flag is on', () => {
  assert.deepEqual(offeredFormats(), ['video', 'gif']);
  assert.deepEqual(offeredFormats({ movExport: true, sourceExport: true }), ['video', 'gif', 'mov', 'zip', 'html']);
  assert.deepEqual(offeredFormats({ movExport: false, sourceExport: true }), ['video', 'gif', 'zip', 'html']);
  assert.equal(words.FORMAT_LABELS.mov, 'MOV');
});

test('a clear background is told apart from a coloured or pictured one', () => {
  assert.equal(hasClearBackground(['rgba(0, 0, 0, 0)', 'none']), true);
  assert.equal(hasClearBackground(['transparent', 'none']), true);
  assert.equal(hasClearBackground(['rgb(255, 255, 255)', 'none']), false);
  assert.equal(hasClearBackground(['rgba(0, 0, 0, 0)', 'linear-gradient(red, blue)']), false);
  assert.equal(hasClearBackground(undefined), false);
});

test('a MOV estimate is said per second of movement', () => {
  const options = { ...defaultVideoOptions(60), fps: 60 };
  assert.equal(describeEstimate('mov', movEstimate(3 * MB), options, 60, 0), 'About 3.0 MB per second of movement · under a minute');
});

test('a big MOV is said per second, with no limit', () => {
  const options = { ...defaultVideoOptions(60), height: 1080 as const, fps: 60 };
  const said = describeEstimate('mov', movEstimate(80 * MB), options, 60, 0);
  assert.equal(said, 'About 80.0 MB per second of movement · under a minute');
  assert.doesNotMatch(said, /limit|stops|fit/);
});

test('a MOV too big for the browser is told what is left to lower', () => {
  assert.equal(movSmallerWay({ height: 1080, fps: 60 }, film), words.MOV_SMALLER_720_OR_RATE);
  assert.equal(movSmallerWay({ height: 1080, fps: 15 }, film), words.MOV_SMALLER_720);
  assert.equal(movSmallerWay({ height: 720, fps: 60 }, film), words.MOV_SMALLER_RATE);
  assert.equal(movSmallerWay({ height: 720, fps: 15 }, film), words.MOV_SMALLER_SHORT);
  assert.equal(movSmallerWay({ height: 1080, fps: 15 }, { ...film, width: 1280, height: 720 }), words.MOV_SMALLER_SHORT, 'a 720p film is no smaller at 720p');
  assert.equal(words.MOV_SMALLER_720_OR_RATE, 'Try 720p, a lower frame rate, or a shorter animation.');
});

test('held frames in a MOV that start the film are clear', () => {
  assert.equal(
    words.heldFrames(1, 10, 'at 0:00', 'video', true),
    '1 of 10 frames (at 0:00) hit an error in the animation’s code, so the video repeats the previous frame there (transparent at the very start).',
  );
});
