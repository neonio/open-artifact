import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_ADDED_VIDEO_SECONDS,
  MAX_FILM_SECONDS,
  PHOTO_PLATES,
  SCENES_CUT,
  addPhotoRoom,
  addPhotoScene,
  addedSceneAsset,
  checkFilm,
  cleanPhotoDesc,
  fitVideosToRoom,
  newPhotoSceneId,
  parsePhotoSceneModule,
  parseScenesFile,
  photoPlateFor,
  photoSceneDesc,
  photoSceneModule,
  readPhotoPixels,
  removeVideoScene,
  restoreVideoBlock,
  restoreVideoScene,
  restoredRecutText,
  sniffImageMime,
  mediaSceneDesc,
  withMediaSceneDesc,
  withPhotoSceneDesc,
  type AddVideoFilm,
} from '../src/index.ts';

const blank: AddVideoFilm = { script: '', scenes: null, moduleCount: 0, assetCount: 0 };
const scenesText = (scenes: unknown[]): string => `${JSON.stringify({ v: 1, stage: 'final', width: 1920, height: 1080, fps: 30, background: '#000000', scenes }, null, 2)}\n`;

describe('photo scenes', () => {
  it('writes a module that reads back, full frame or inset on a plate', () => {
    for (const look of [
      { mime: 'image/webp', logo: false, plate: null },
      { mime: 'image/png', logo: true, plate: '#ffffff' },
    ]) {
      const text = photoSceneModule('photo-abc123', look);
      assert.deepEqual(parsePhotoSceneModule(text), { sceneId: 'photo-abc123', asset: look.mime === 'image/png' ? 'photo-abc123.png' : 'photo-abc123.webp' });
    }
    assert.equal(parsePhotoSceneModule(`${photoSceneModule('photo-abc123', { mime: 'image/webp', logo: false, plate: null })}// edited\n`), null);
  });

  it('makes fresh ids', () => {
    const values = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6];
    let at = 0;
    assert.match(newPhotoSceneId(() => false, () => values[at++ % values.length]!)!, /^photo-[a-z0-9]{6}$/);
    assert.equal(newPhotoSceneId(() => true), null);
  });

  it('keeps a readable description of at most 200 characters', () => {
    assert.equal(cleanPhotoDesc('  Our shop\u0000 at night​ '), 'Our shop at night');
    assert.equal(cleanPhotoDesc('⠀￼'), '');
    assert.equal(cleanPhotoDesc('x'.repeat(300)).length, 200);
  });

  it('tells pictures by their first bytes', () => {
    assert.equal(sniffImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
    assert.equal(sniffImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
    assert.equal(sniffImageMime(new TextEncoder().encode('<?xml version="1.0"?>\n<svg xmlns="x">')), 'image/svg+xml');
    assert.equal(sniffImageMime(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])), 'image/heic');
    assert.equal(sniffImageMime(new TextEncoder().encode('hello')), null);
  });

  it('shows a see-through dark logo on a light plate over a dark ground', () => {
    const pixels = [0, 0, 0, 255, 0, 0, 0, 0];
    const read = readPhotoPixels(pixels);
    assert.equal(read.logo, true);
    assert.equal(photoPlateFor(read.light, [0, 0, 0]), PHOTO_PLATES[0]);
    assert.equal(photoPlateFor(read.light, [255, 255, 255]), null);
  });

  it('starts a blank film from a photo, with its description, and the film checks clean', () => {
    const added = addPhotoScene(blank, {
      id: 'photo-abc123',
      dur: 4,
      look: { mime: 'image/webp', logo: false, plate: null },
      desc: 'Our shop at night',
      width: 1200,
      height: 800,
      after: null,
    })!;
    assert.equal(added.script, SCENES_CUT);
    const scenes = parseScenesFile(added.scenes);
    assert.ok(scenes.ok);
    assert.equal(scenes.file.scenes[0]?.desc, 'Our shop at night');
    const files = new Map<string, string>([
      ['film/meta', JSON.stringify({ v: 1, title: 'Photo', updatedAt: '2026-01-01T00:00:00Z' })],
      ['film/script', JSON.stringify({ code: added.script })],
      ['modules/scenes.json', JSON.stringify({ kind: 'json', text: added.scenes })],
      ['modules/scene-photo-abc123.js', JSON.stringify({ kind: 'js', text: added.module })],
      ['assets/photo-abc123.webp', JSON.stringify({ ref: `/_blob/${'a'.repeat(32)}`, mime: 'image/webp' })],
    ]);
    const syntaxError = (code: string): { message: string } | null => {
      try {
        new Function('kit', code);
        return null;
      } catch (error) {
        return { message: String(error) };
      }
    };
    assert.deepEqual(checkFilm(files, { syntaxError }), []);
  });

  it('takes no video room', () => {
    const videos = Array.from({ length: 12 }, (_, index) => ({ id: `video-aaaa${String(index).padStart(2, '0')}`, name: 'Video', dur: 1 }));
    const film = { ...blank, script: SCENES_CUT, scenes: scenesText(videos), moduleCount: 13, assetCount: 12 };
    assert.equal(addPhotoRoom(film).ok, true);
  });

  it('can be taken out like an added video, its picture with it', () => {
    const module = photoSceneModule('photo-abc123', { mime: 'image/png', logo: false, plate: null });
    assert.equal(addedSceneAsset('photo-abc123', module), 'photo-abc123.png');
    const film = {
      script: SCENES_CUT,
      modules: new Map([
        ['scenes.json', scenesText([{ id: 'intro', dur: 2 }, { id: 'photo-abc123', dur: 4 }])],
        ['scene-photo-abc123.js', module],
      ]),
      assets: new Set(['photo-abc123.png']),
    };
    const result = removeVideoScene(film, 'photo-abc123')!;
    assert.equal(result.removed.asset, 'photo-abc123.png');
    assert.equal(result.removed.assetGone, true);
    assert.equal(restoreVideoBlock({ ...film, modules: new Map([['scenes.json', result.scenes]]), assets: new Set() }, result.removed), null);
  });
});

describe('a scene taken out and put back', () => {
  it('keeps what the hand set on it: its trim, split pieces and name come back, its hiding does not', () => {
    const module = photoSceneModule('photo-abc123', { mime: 'image/png', logo: false, plate: null });
    const recut = JSON.stringify({
      v: 1,
      scenes: [
        { id: 'photo-abc123', trim: { was: 4, from: 1, to: 3 }, name: { was: 'Photo', v: 'Beach' }, gone: { was: 4 } },
        { id: 'intro', dur: { was: 2, v: 3 } },
      ],
    });
    const film = {
      script: SCENES_CUT,
      modules: new Map([
        ['scenes.json', scenesText([{ id: 'intro', name: 'Intro', dur: 2 }, { id: 'photo-abc123', name: 'Photo', dur: 4 }])],
        ['scene-photo-abc123.js', module],
        ['recut.json', recut],
      ]),
      assets: new Set(['photo-abc123.png']),
    };
    const result = removeVideoScene(film, 'photo-abc123')!;
    assert.deepEqual(result.removed.recut, [{ target: { by: 'id', id: 'photo-abc123' }, trim: { was: 4, from: 1, to: 3 }, name: { was: 'Photo', v: 'Beach' } }]);
    // The recut has since lost the scene's entries (nothing on the timeline names it).
    const after = { ...film, modules: new Map([['scenes.json', result.scenes], ['recut.json', JSON.stringify({ v: 1, scenes: [{ id: 'intro', dur: { was: 2, v: 3 } }] })]]), assets: new Set<string>() };
    assert.ok(restoreVideoScene(after, result.removed));
    const back = JSON.parse(restoredRecutText(after, result.removed)!) as { scenes: Array<Record<string, unknown>> };
    assert.deepEqual(back.scenes.map((entry) => entry.id), ['intro', 'photo-abc123']);
    assert.deepEqual(back.scenes[1], { id: 'photo-abc123', trim: { was: 4, from: 1, to: 3 }, name: { was: 'Photo', v: 'Beach' } });
    // Its own entries win when the recut kept them; nothing to write then.
    assert.equal(restoredRecutText(film, result.removed), undefined);
    // No recut at all: one is made.
    const bare = { ...after, modules: new Map([['scenes.json', result.scenes]]) };
    assert.match(restoredRecutText(bare, result.removed)!, /"Beach"/);
  });
});

describe('adding several videos at once', () => {
  it('shares the room in order, each up to the longest one add keeps', () => {
    assert.deepEqual(fitVideosToRoom([10, 90, 0.2], blank), [10, MAX_ADDED_VIDEO_SECONDS, 0]);
  });

  it('stops when the film is full', () => {
    const film = { ...blank, script: SCENES_CUT, scenes: scenesText([{ id: 'a', dur: MAX_FILM_SECONDS - 5 }]), moduleCount: 1, assetCount: 0 };
    assert.deepEqual(fitVideosToRoom([3, 3, 3], film), [3, 2, 0]);
  });
});

describe('photo scenes after they are added', () => {
  const film = scenesText([
    { id: 'photo-abc123', name: 'Photo', dur: 4, desc: 'Old words' },
    { id: 'intro', dur: 2 },
  ]);

  it('reads and sets a photo scene’s description, an empty one taken out', () => {
    assert.equal(photoSceneDesc(film, 'photo-abc123'), 'Old words');
    assert.equal(photoSceneDesc(film, 'intro'), null);
    const next = withPhotoSceneDesc(film, 'photo-abc123', '  Our  shop\nat night ')!;
    assert.equal(photoSceneDesc(next, 'photo-abc123'), 'Our shop at night');
    const none = withPhotoSceneDesc(next, 'photo-abc123', '   ')!;
    assert.equal(JSON.parse(none).scenes[0].desc, undefined);
    assert.equal(withPhotoSceneDesc(film, 'photo-zzzzzz', 'x'), null);
  });

  it('starts a blank film wide from a see-through logo, whatever its own shape', () => {
    const added = addPhotoScene(blank, {
      id: 'photo-abc123',
      dur: 4,
      look: { mime: 'image/png', logo: true, plate: null },
      desc: '',
      width: 600,
      height: 600,
      after: null,
    })!;
    const record = JSON.parse(added.scenes);
    assert.deepEqual([record.width, record.height], [1920, 1080]);
  });
});

describe('an added scene’s description', () => {
  const list = scenesText([
    { id: 'video-abc123', dur: 4 },
    { id: 'rec-def456-2', dur: 3, desc: 'A copy' },
    { id: 'intro', dur: 2, desc: 'Not added' },
  ]);

  it('reads a video’s, a recording copy’s, and none for a scene not added by hand', () => {
    assert.equal(mediaSceneDesc(list, 'video-abc123'), '');
    assert.equal(mediaSceneDesc(list, 'rec-def456-2'), 'A copy');
    assert.equal(mediaSceneDesc(list, 'intro'), null);
    assert.equal(mediaSceneDesc(list, 'video-zzzzzz'), null);
  });

  it('sets it, cleaned, and takes an empty one out', () => {
    const next = withMediaSceneDesc(list, 'video-abc123', '  Bread  rising\n')!;
    assert.equal(mediaSceneDesc(next, 'video-abc123'), 'Bread rising');
    assert.equal(JSON.parse(withMediaSceneDesc(next, 'video-abc123', ' ')!).scenes[0].desc, undefined);
    assert.equal(withMediaSceneDesc(list, 'intro', 'x'), null);
  });
});
