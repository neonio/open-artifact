import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filmSeconds, playSeconds, type ClockPart, type FilmAsset, type FilmModule, type LaidItem, type LaidPart } from '@openartifactsai/motion-core';
import { namesFile } from '@openartifactsai/motion-core';
import { mediaItems, nextUseAfter, useTime } from '../src/media/items.ts';
import { pictureBox } from '../src/media/box.ts';

const part = (key: string, playStart: number, playDur: number, label = key): ClockPart => ({
  key,
  own: key,
  label,
  renamed: null,
  filmStart: filmSeconds(playStart),
  filmDur: filmSeconds(playDur),
  playStart: playSeconds(playStart),
  playDur: playSeconds(playDur),
  retimed: false,
});
const asset = (name: string, mime: string): FilmAsset => ({ name, ref: `_blob/${name}`, mime: mime as FilmAsset['mime'] });
const module = (name: string, text: string): FilmModule => ({ name, kind: name.endsWith('.json') ? 'json' : 'js', text });

test('a file is named whole, or by its stem in quotes, or for a page-added clip only through an asset call', () => {
  assert.equal(namesFile('kit.assets.url("beach.jpg")', 'beach.jpg'), true);
  assert.equal(namesFile("const pic = 'beach';", 'beach.jpg'), true);
  assert.equal(namesFile('const pic = beach;', 'beach.jpg'), false);
  assert.equal(namesFile('"video-abc123"', 'video-abc123.mp4'), false);
  assert.equal(namesFile("kit.video('video-abc123')", 'video-abc123.mp4'), true);
  assert.equal(namesFile('{"a":"beach"}', 'beach.jpg', false), false);
});

test('files are listed by when the film first shows them, a recording as one, sound files left out', () => {
  const parts = [part('intro', 0, 4, 'Intro'), part('rec-aaaaaa', 4, 6, 'My take')];
  const laidParts: LaidPart[] = [
    { key: 'intro', start: 0, dur: 4 },
    { key: 'rec-aaaaaa', start: 4, dur: 6 },
  ];
  const laid: LaidItem[] = [{ id: 'a', kind: 'photo', asset: 'logo.png', scene: 'intro', at: 1, dur: 2 }];
  const items = mediaItems(
    {
      script: '',
      modules: [module('scene-intro.js', 'kit.assets.url("beach.jpg")'), module('scene-rec-aaaaaa.js', "kit.video('rec-aaaaaa-1.mp4')"), module('extra.js', "'unused'")],
      assets: [asset('unused.png', 'image/png'), asset('rec-aaaaaa-1.mp4', 'video/mp4'), asset('rec-aaaaaa-2.mp4', 'video/mp4'), asset('rec-aaaaaa-face.mp4', 'video/mp4'), asset('logo.png', 'image/png'), asset('beach.jpg', 'image/jpeg'), asset('song.mp3', 'audio/mpeg')],
      sceneIds: ['intro', 'rec-aaaaaa'],
    },
    parts,
    laidParts,
    laid,
  );
  assert.deepEqual(
    items.map((item) => [item.asset.name, item.kind, item.uses.map((use) => use.at), item.elsewhere]),
    [
      ['beach.jpg', 'image', [0], false],
      ['logo.png', 'image', [1], false],
      ['rec-aaaaaa-1.mp4', 'video', [4], false],
      ['unused.png', 'image', [], true],
    ],
  );
  const recording = items.find((item) => item.recorded);
  assert.equal(recording?.name, 'My take');
  assert.deepEqual(recording?.pieces.map((piece) => piece.name), ['rec-aaaaaa-1.mp4', 'rec-aaaaaa-2.mp4']);
  assert.equal(recording?.lays, false);
  assert.equal(items[0]?.uses[0]?.scene, 1);
});

test('the next use is the one after the one playing, round to the first', () => {
  const uses = [
    { at: 0, dur: 2, scene: 1 },
    { at: 5, dur: 2 },
  ];
  assert.equal(nextUseAfter(uses, 1), uses[1]);
  assert.equal(nextUseAfter(uses, 6), uses[0]);
  assert.equal(nextUseAfter(uses, 3), uses[0]);
  assert.equal(nextUseAfter([], 3), undefined);
  assert.equal(useTime({ at: 2, dur: 5, scene: 1 }, 'image'), 5);
  assert.equal(useTime({ at: 2, dur: 5 }, 'image'), 2);
});

test('a picture laid from the tab fills the frame as its shape lets it, a logo further in', () => {
  assert.deepEqual(pictureBox(16 / 9, 16 / 9, false), { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(pictureBox(1, 16 / 9, false), { x: 0.219, y: 0, w: 0.563, h: 1 });
  assert.deepEqual(pictureBox(16 / 9, 16 / 9, true), { x: 0.2, y: 0.2, w: 0.6, h: 0.6 });
});
