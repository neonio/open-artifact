import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FILM_VERSIONS_PATH,
  VERSION_SCRIPT,
  joinedPreview,
  parseFilmAsset,
  playSeconds,
  previewCovers,
  previewRanges,
  soundInPreview,
  videoSceneModule,
  type JsonObject,
} from '../src/index.ts';

const id = 'video-123abc';
const name = id + '.mp4';
const ref = 'local:v1-45-' + 'a'.repeat(32);
const path = '/_blob/' + 'b'.repeat(32);
const asset = { ref, mime: 'video/mp4', local: { bytes: 45 } };
const clip = (from: number) => ({ kind: 'js', text: videoSceneModule(id, { from }) });
const scenes = {
  kind: 'json',
  text: JSON.stringify({ v: 1, prompt: '2', stage: 'final', height: 600, width: 1066, scenes: [{ id, name: 'Half moon', dur: 3 }] }),
};
function film() {
  return new Map<string, JsonObject>([
    ['film/script', { code: VERSION_SCRIPT }],
    ['modules/scenes.json', scenes],
    ['assets/' + name, asset],
    ['modules/scene-' + id + '.js', clip(5)],
  ]);
}

test('local asset references bind the file size and allow only a bounded, uploaded video preview', () => {
  const withCopy = (data: JsonObject) => parseFilmAsset(name, { ...asset, local: { bytes: 45, copies: true, preview: data } })?.local?.preview;
  assert.equal(parseFilmAsset(name, { ...asset, local: { bytes: 46 } }), null);
  assert.equal(parseFilmAsset(name, { ...asset, mime: 'image/png' }), null);
  assert.deepEqual(withCopy({ ref: path, at: 2, dur: 3, muted: true, end: true }), {
    ref: path.slice(1),
    at: 2,
    dur: 3,
    muted: true,
    end: true,
  });
  for (const data of [{ ref: 'https://example.org' }, { dur: 301 }, { at: -1 }, { at: Infinity }, { dur: 0 }])
    assert.equal(withCopy({ ref: path, at: 0, dur: 4, ...data }), undefined);
});
test('share only short, continuous selections, leaving half a second for fine adjustments', () => {
  assert.deepEqual(
    joinedPreview([
      { at: 4, dur: 1 },
      { at: 1, dur: 1 },
    ]),
    { at: 0.5, dur: 5 },
  );
  assert.deepEqual(joinedPreview([{ at: 0.1, dur: 2 }]), { at: 0, dur: 2.6 });
  for (const uses of [
    [],
    [
      { at: 1, dur: 1 },
      { at: 4.01, dur: 2 },
    ],
    [{ at: 0, dur: 303 }],
    [{ at: NaN, dur: 1 }],
    [{ at: 1, dur: 0 }],
  ]) {
    assert.equal(joinedPreview(uses), null);
  }
  const copy = { ref: path, at: 0.5, dur: 2.5, end: true as const };
  assert.ok(previewCovers(copy, { at: 0.5, dur: 3 }));
  assert.ok(!previewCovers(copy, { at: 0, dur: 1 }));
  assert.ok(!previewCovers(copy, { at: 1, dur: 40 }));
});
test('collect source times across pages and refuse a custom scene or distant second use', () => {
  const docs = film();
  const range = () => previewRanges(docs, [name]).get(name);
  assert.deepEqual(range(), { at: 4.5, dur: 4 });
  docs.set(FILM_VERSIONS_PATH, { v: 1 });
  docs.set('versions/vblue', { v: 1, name: 'Blue', n: 3 });
  docs.set('version-modules/vblue.scenes.json', { ...scenes, of: 'vblue' });
  const mod = 'version-modules/vblue.scene-' + id + '.js';
  docs.set(mod, { ...clip(7), of: 'vblue' });
  assert.deepEqual(range(), { at: 4.5, dur: 6 });
  docs.set(mod, { ...clip(18), of: 'vblue' });
  assert.equal(range(), undefined);
  docs.set(mod, { kind: 'js', text: 'const file="' + name + '"; useFile(file);', of: 'vblue' });
  assert.equal(range(), undefined);
});
test('a video on a row uses its source offset and the portion that fits its rate', () => {
  const docs = film();
  docs.set('modules/scene-' + id + '.js', { kind: 'js', text: 'day();' });
  docs.set('modules/laid.json', {
    kind: 'json',
    text: JSON.stringify({ v: 1, items: [{ id: 'a12bc3', kind: 'video', scene: id, at: 1, from: 8, dur: 2, asset: name, fit: 'cover' }] }),
  });
  assert.deepEqual(previewRanges(docs, [name]).get(name), { at: 7.5, dur: 3 });
  const use = { name, at: playSeconds(4), level: 1, rate: 2, dur: 3, second: 5, loop: false };
  assert.deepEqual(soundInPreview(use, { at: 6, dur: 3 }), { ...use, second: 0, dur: 1.5, at: 4.5 });
  assert.equal(soundInPreview(use, { at: 20, dur: 1 }), null);
});
