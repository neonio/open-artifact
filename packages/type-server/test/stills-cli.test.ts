import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { playSeconds } from '@openartifactsai/motion-core';
import { StillsError, levelsLine, parseStillScale, parseStillTimes, stillFileName, stillsDocumentsFor } from '@openartifactsai/motion-stage/stills';
import { stillsRequest } from '../src/stills-cli.ts';

const flags = (entries: [string, string | true][] = []): Map<string, string | true> => new Map(entries);

test('stills takes the folder and the times by --at, at full size and final by default', () => {
  assert.deepEqual(stillsRequest(['film'], flags([['at', '1.5,4']])), { root: resolve('film'), times: [1.5, 4], scale: 1, mode: 'final', out: null });
});

test('stills takes the times as a second argument too, with a scale, a folder and rough scenes', () => {
  const request = stillsRequest(['film', '0,2.25'], flags([['scale', '0.5'], ['out', 'stills'], ['rough', true]]));
  assert.deepEqual(request, { root: resolve('film'), times: [0, 2.25], scale: 0.5, mode: 'rough', out: resolve('stills') });
});

test('stills --json prints one object', () => {
  assert.equal(stillsRequest(['film'], flags([['at', '1'], ['json', true]])).json, true);
});

test('a scene\'s levels print as one line, the band\'s tracks in order', () => {
  const tracks = { drums: [-1, 2], keys: [-12, -9], lead: [3, 6] } as const;
  assert.equal(
    levelsLine({ scene: 'dawn', at: playSeconds(0), dur: 2.5, all: 0, tracks }),
    'levels dawn 0-2.5s: all 0 dB; lead +3 (loudest +6), keys -12 (loudest -9), drums -1 (loudest +2)',
  );
  assert.equal(levelsLine({ scene: 'end', at: playSeconds(10), dur: 2.5, all: -60, tracks: {} }), 'levels end 10-12.5s: all -60 dB; no track heard');
});

test('stills refuses what it cannot draw', () => {
  const refuses = (positional: string[], entries: [string, string | true][], message: RegExp): void =>
    assert.throws(() => stillsRequest(positional, flags(entries)), (error: unknown) => error instanceof StillsError && message.test(error.message));
  refuses([], [], /Pass the artifact folder/);
  refuses(['film'], [], /Pass the times/);
  refuses(['film'], [['at', true]], /--at takes/);
  refuses(['film', '1'], [['at', '2']], /Unexpected argument: 1/);
  refuses(['film'], [['at', '1,-2']], /played seconds/);
  refuses(['film'], [['at', '1,,2']], /played seconds/);
  refuses(['film'], [['at', '1'], ['scale', '5']], /--scale/);
  refuses(['film'], [['at', '1'], ['scale', true]], /--scale/);
  refuses(['film'], [['at', '1'], ['out', true]], /--out/);
});

test('times, scales and file names', () => {
  assert.deepEqual(parseStillTimes('0.8, 2.4,5'), [0.8, 2.4, 5]);
  assert.equal(parseStillTimes('a'), null);
  assert.equal(parseStillScale(undefined), 1);
  assert.equal(parseStillScale('4'), 4);
  assert.equal(parseStillScale('0'), null);
  assert.equal(stillFileName(1.5), 't_1.500.png');
});

test('stills draws another version or another listed aspect ratio when asked', () => {
  assert.deepEqual(stillsRequest(['film'], flags([['at', '1'], ['version', 'vnight1'], ['ratio', '9:16']])), {
    root: resolve('film'),
    times: [1],
    scale: 1,
    mode: 'final',
    out: null,
    version: 'vnight1',
    ratio: '9:16',
  });
  assert.deepEqual(stillsRequest(['film'], flags([['at', '1'], ['version', 'vnight1'], ['ratio', '9:16'], ['json', true], ['scale', '0.5']])), {
    root: resolve('film'),
    times: [1],
    scale: 0.5,
    mode: 'final',
    out: null,
    version: 'vnight1',
    ratio: '9:16',
    json: true,
  });
  const refuses = (entries: [string, string | true][], message: RegExp): void =>
    assert.throws(() => stillsRequest(['film'], flags([['at', '1'], ...entries])), (error: unknown) => error instanceof StillsError && message.test(error.message));
  refuses([['version', true]], /--version/);
  refuses([['version', 'Night-1']], /--version/);
  refuses([['ratio', 'tall']], /--ratio/);
  refuses([['ratio', '2.395:1']], /--ratio/);
  assert.equal(stillsRequest(['film'], flags([['at', '1'], ['ratio', '2.39:1']])).ratio, '2.39:1');
});

test('the documents stills draws for a version and a ratio', () => {
  const scenes = (width: number, height: number, extra: Record<string, unknown> = {}): string =>
    JSON.stringify({ kind: 'json', text: JSON.stringify({ v: 1, stage: 'final', prompt: '2', width, height, scenes: [{ id: 'one', name: 'One', dur: 2 }], ...extra }) });
  const documents: Record<string, string> = {
    'film/script': JSON.stringify({ code: 'window.CUT = kit.scenes();' }),
    'modules/scenes.json': scenes(1920, 1080, { ratios: ['9:16'] }),
    'modules/scene-one.js': JSON.stringify({ kind: 'js', text: 'day();' }),
    'film/versions': JSON.stringify({ v: 1 }),
    'versions/vnight1': JSON.stringify({ v: 1, name: '', n: 2 }),
    'version-modules/vnight1.scenes.json': JSON.stringify({ ...JSON.parse(scenes(1920, 1080, { ratios: ['9:16'] })), of: 'vnight1' }),
    'version-modules/vnight1.scene-one.js': JSON.stringify({ kind: 'js', text: 'night();', of: 'vnight1' }),
  };
  const first = stillsDocumentsFor(documents, {});
  assert.deepEqual(Object.keys(first).sort(), ['film/script', 'film/versions', 'modules/scene-one.js', 'modules/scenes.json']);
  const night = stillsDocumentsFor(documents, { version: 'vnight1', ratio: '9:16' });
  assert.equal(JSON.parse(night['modules/scene-one.js'] ?? '{}').text, 'night();');
  const size = JSON.parse(JSON.parse(night['modules/scenes.json'] ?? '{}').text);
  assert.ok(size.width < size.height);
  assert.throws(() => stillsDocumentsFor(documents, { version: 'vday1' }), /No version vday1: the film's other versions are vnight1/);
  assert.throws(() => stillsDocumentsFor(documents, { ratio: '1:1' }), /not laid out in 1:1: it lists 9:16/);
  const wide = { ...documents, 'modules/scenes.json': scenes(1920, 1080, { ratios: ['42:18'] }) };
  const cinema = JSON.parse(JSON.parse(stillsDocumentsFor(wide, { ratio: '21:9' })['modules/scenes.json'] ?? '{}').text);
  assert.deepEqual([cinema.width, cinema.height], [1920, 822]);
});
