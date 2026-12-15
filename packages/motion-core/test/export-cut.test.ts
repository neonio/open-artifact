import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HAND_TITLES_MODULE,
  LAID_MODULE,
  RECUT_MODULE,
  SCENES_MODULE,
  blankSceneModule,
  cutForExport,
  filmSeconds,
  filmForExport,
  parseHandTitles,
  parseLaidRecord,
  parseRecutRecord,
  readSaidLine,
  sceneModuleName,
  serializeHandTitles,
  serializeLaidRecord,
  serializeRecutRecord,
  videoSceneModule,
  withClipFrom,
  withSceneId,
  type FilmAsset,
  type FilmModule,
  type HandTitle,
  type LaidItem,
  type RecutEntry,
  type SaidLine,
} from '../src/index.ts';

const written = (text: string | null): string => {
  assert.ok(text !== null);
  return text;
};
const json = (name: string, text: string | null): FilmModule => ({ name, kind: 'json', text: written(text) });
const scenes = (list: Array<{ id: string; dur: number; name?: string; desc?: string }>): FilmModule => json(SCENES_MODULE, JSON.stringify({ scenes: list }));
const recut = (entries: RecutEntry[]): FilmModule => json(RECUT_MODULE, serializeRecutRecord({ scenes: entries }));
const sceneCode = (id: string, text: string): FilmModule => ({ name: sceneModuleName(id), kind: 'js', text });
const title = (id: string, scene: string): HandTitle => ({ id, scene, text: 'Hi', x: 0.5, y: 0.5, size: 0.07, ink: 'main' });
const laid = (id: string, scene: string, extra: Partial<LaidItem> = {}): LaidItem => ({ id, kind: 'photo', asset: 'logo.png', scene, at: 0.5, dur: 1, box: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 }, ...extra });
const mp4 = (name: string): FilmAsset => ({ name, ref: `_blob/${name}`, mime: 'video/mp4' });
const module = (modules: readonly FilmModule[], name: string): FilmModule => {
  const found = modules.find((each) => each.name === name);
  assert.ok(found !== undefined, name);
  return found;
};

test('a scene added by hand and hidden is exported as an empty scene with no name, and what was on it goes', () => {
  const film = {
    script: 'window.CUT = kit.scenes();',
    modules: [
      scenes([
        { id: 'intro', dur: 3 },
        { id: 'video-aaaaaa', dur: 4, name: 'Video', desc: 'The beach' },
        { id: 'outro', dur: 2 },
      ]),
      recut([{ target: { by: 'id', id: 'video-aaaaaa' }, gone: { was: filmSeconds(4) }, name: { was: 'Video', v: 'Beach clip' } }]),
      sceneCode('video-aaaaaa', videoSceneModule('video-aaaaaa')),
      json(HAND_TITLES_MODULE, serializeHandTitles([title('t1', 'intro'), title('t2', 'video-aaaaaa')])),
      json(
        LAID_MODULE,
        serializeLaidRecord({
          items: [laid('l1', 'intro'), laid('l2', 'video-aaaaaa'), { id: 's1', kind: 'sound', asset: 'video-aaaaaa.mp4', scene: 'outro', at: 0, dur: 1, of: 'video-aaaaaa' }],
          mutes: [{ scene: 'video-aaaaaa', asset: 'video-aaaaaa.mp4' }],
        }),
      ),
    ],
    assets: [mp4('video-aaaaaa.mp4'), { name: 'logo.png', ref: '_blob/logo', mime: 'image/png' } satisfies FilmAsset],
  };
  const played = [{ key: 'intro' }, { key: 'outro' }];
  const out = filmForExport(film, [], played);
  assert.equal(module(out.modules, sceneModuleName('video-aaaaaa')).text, blankSceneModule('video-aaaaaa'));
  const listed = JSON.parse(module(out.modules, SCENES_MODULE).text).scenes;
  assert.deepEqual(listed[1], { id: 'video-aaaaaa', dur: 4, name: 'video-aaaaaa' });
  assert.equal(parseRecutRecord(module(out.modules, RECUT_MODULE).text).scenes[0]?.name, undefined);
  assert.deepEqual(parseHandTitles(module(out.modules, HAND_TITLES_MODULE).text).map((each) => each.id), ['t1']);
  const record = parseLaidRecord(module(out.modules, LAID_MODULE).text);
  assert.deepEqual(record.items.map((item) => item.id), ['l1']);
  assert.deepEqual(record.mutes, []);
  assert.deepEqual(out.assets.map((asset) => asset.name), ['logo.png']);
});

test('a clip split in two keeps only the captions said in the piece that still plays', () => {
  const said: SaidLine[] = [
    { at: 0.5, dur: 1, text: 'First' },
    { at: 3.5, dur: 1, text: 'Across' },
    { at: 6, dur: 1, text: 'Later' },
  ];
  const whole = videoSceneModule('video-aaaaaa', { said });
  const second = withClipFrom(withSceneId(whole, 'video-aaaaaa', 'video-aaaaaa-2'), 4);
  const modules = [
    scenes([
      { id: 'video-aaaaaa', dur: 4 },
      { id: 'video-aaaaaa-2', dur: 4 },
      { id: 'outro', dur: 2 },
    ]),
    recut([{ target: { by: 'id', id: 'video-aaaaaa-2' }, gone: { was: filmSeconds(4) } }]),
    sceneCode('video-aaaaaa', whole),
    sceneCode('video-aaaaaa-2', second),
  ];
  const cut = cutForExport(modules, [{ key: 'video-aaaaaa' }, { key: 'outro' }], () => 'video/mp4');
  const kept = readSaidLine(module(cut.modules, sceneModuleName('video-aaaaaa')).text);
  assert.deepEqual(kept?.lines.map((line) => line.text), ['First', 'Across']);
  assert.equal(module(cut.modules, sceneModuleName('video-aaaaaa-2')).text, blankSceneModule('video-aaaaaa-2'));
  // The file still plays in the first piece: it is not given up.
  assert.ok(filmForExport({ script: '', modules, assets: [mp4('video-aaaaaa.mp4')] }, [], [{ key: 'video-aaaaaa' }, { key: 'outro' }]).assets.length === 1);
});

test('a film in chapters, or one with nothing hidden, is exported as it is', () => {
  const modules = [scenes([{ id: 'intro', dur: 3 }]), json(HAND_TITLES_MODULE, serializeHandTitles([title('t1', 'gone')]))];
  assert.deepEqual(cutForExport(modules, [{ key: null }], () => undefined).modules, modules);
  const cut = cutForExport(modules, [{ key: 'intro' }], () => undefined);
  assert.equal(module(cut.modules, HAND_TITLES_MODULE).text, modules[1]?.text);
  assert.equal(cut.leftFiles.size, 0);
});
