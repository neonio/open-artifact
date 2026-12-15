import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HAND_TITLES_MODULE,
  LAID_MODULE,
  LEFT_OUT_ASSET,
  addedFileTag,
  filmForExport,
  namesFile,
  parseHandTitles,
  parseLaidRecord,
  serializeHandTitles,
  serializeLaidRecord,
  type FilmAsset,
  type FilmModule,
  type HandTitle,
  type LaidItem,
} from '../src/index.ts';

const video = (id: string, asset: string, extra: Partial<LaidItem> = {}): LaidItem => ({ id, kind: 'video', asset, scene: 'a', at: 0, dur: 2, from: 0, level: 1, box: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 }, ...extra });
const title = (id: string, extra: Partial<HandTitle> = {}): HandTitle => ({ id, scene: 'a', text: 'Hi', x: 0.5, y: 0.5, size: 0.07, ink: 'main', ...extra });
const asset = (name: string): FilmAsset => ({ name, ref: `_blob/${name}`, mime: name.endsWith('.png') ? 'image/png' : 'video/mp4' });
const laidModule = (items: LaidItem[]): FilmModule => ({ name: LAID_MODULE, kind: 'json', text: serializeLaidRecord({ items, mutes: [] })! });
const titlesModule = (titles: HandTitle[]): FilmModule => ({ name: HAND_TITLES_MODULE, kind: 'json', text: serializeHandTitles(titles)! });

test('the exports leave out hidden titles and laid items, and the files only they showed', () => {
  const film = {
    script: 'kit.scene("a", {});',
    modules: [
      laidModule([video('v1', 'video-aaaaaa.mp4', { hidden: true }), video('v2', 'video-bbbbbb.mp4'), video('v3', 'video-cccccc.mp4', { hidden: true, was: 'cut', next: 'b' })]),
      titlesModule([title('t1', { hidden: true }), title('t2')]),
    ],
    assets: [asset('video-aaaaaa.mp4'), asset('video-bbbbbb.mp4'), asset('video-cccccc.mp4'), asset('logo.png')],
  };
  const out = filmForExport(film, [], null);
  const laid = parseLaidRecord(out.modules.find((module) => module.name === LAID_MODULE)!.text);
  assert.deepEqual(laid.items.map((item) => item.id), ['v2', 'v3']);
  assert.equal(laid.items[1]!.asset, LEFT_OUT_ASSET);
  assert.equal(laid.items[1]!.was, 'cut');
  assert.deepEqual(parseHandTitles(out.modules.find((module) => module.name === HAND_TITLES_MODULE)!.text).map((each) => each.id), ['t2']);
  assert.deepEqual(out.assets.map((each) => each.name), ['video-bbbbbb.mp4', 'logo.png']);
  // Nothing hidden, nothing pruned: the film goes as it is.
  const plain = { script: '', modules: [laidModule([video('v2', 'video-bbbbbb.mp4')])], assets: [asset('video-bbbbbb.mp4')] };
  assert.equal(filmForExport(plain, [], null), plain);
});

test('a hidden file stays when the code still names it, and added files nothing names go when pruned', () => {
  const film = {
    script: 'kit.assets.url("video-aaaaaa.mp4")',
    modules: [laidModule([video('v1', 'video-aaaaaa.mp4', { hidden: true })])],
    assets: [asset('video-aaaaaa.mp4'), asset('photo-dddddd.png'), asset('logo.png')],
  };
  assert.deepEqual(filmForExport(film, [], null).assets.map((each) => each.name), ['video-aaaaaa.mp4', 'photo-dddddd.png', 'logo.png']);
  assert.deepEqual(filmForExport(film, [], []).assets.map((each) => each.name), ['video-aaaaaa.mp4', 'logo.png']);
  // Code that builds a name from parts may use any added file.
  const built = { ...film, script: 'kit.assets.url(`photo-${id}.png`)' };
  assert.ok(filmForExport(built, [], []).assets.some((each) => each.name === 'photo-dddddd.png'));
});

test('added files are told apart by name, and code names a clip by its stem only in a call that reads it', () => {
  assert.equal(addedFileTag('video-abc123.mp4'), 'abc123');
  assert.equal(addedFileTag('rec-abc123-2.webm'), 'abc123');
  assert.equal(addedFileTag('rec-abc123-face.jpg'), 'abc123');
  assert.equal(addedFileTag('rec-abc123.webm'), null);
  assert.equal(addedFileTag('voice-abc123.mp4'), 'abc123');
  assert.equal(addedFileTag('voice-abc123.wav'), null);
  assert.equal(addedFileTag('logo.png'), null);
  assert.ok(namesFile('video("video-abc123")', 'video-abc123.mp4'));
  assert.ok(!namesFile('// video-abc123 here', 'video-abc123.mp4'));
  assert.ok(namesFile('const a = "logo";', 'logo.png'));
});
