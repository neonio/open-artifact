import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decodeFilm, type FilmAsset, type JsonObject } from '@openartifactsai/motion-core';
import type { StageAsset } from '@openartifactsai/motion-stage';
import { buildStageFilm, readsAsJson, stageKey, withBlankPictures } from '../src/engine/stage-film.ts';

const bytesOf = (text: string): ArrayBuffer => new TextEncoder().encode(text).slice().buffer;

describe('assets the stage is given', () => {
  it('keeps separate excerpts and permissions for two cuts from the same source', async () => {
    const ref = 'local:v1-100-' + 'a'.repeat(32);
    const clip = (at: number, id: string) => ({ mime: 'video/mp4', ref, local: { bytes: 100, copies: true, preview: { ref: '_blob/' + id.repeat(32), at, dur: 2 } } });
    const film = decodeFilm([
      ['assets/open.mp4', clip(0.25, '1')],
      ['assets/close.mp4', clip(2.75, '2')],
      ['assets/middle.mp4', { mime: 'video/mp4', ref, local: { bytes: 100, copies: false } }],
    ]);
    const { stageFilm, missing } = await buildStageFilm(film, {script: '', modules: [], faces: null}, 'final', {
      bytes: async () => null,
      url: (ref) => ref.startsWith('_blob/') ? ref : null,
    });
    assert.deepEqual(missing, ['middle.mp4']);
    const files = new Map(stageFilm.assets.map((a) => [a.name, [a.url, a.preview?.at]]));
    assert.deepEqual(files.get('open.mp4'), ['_blob/' + '1'.repeat(32), 0.25]);
    assert.deepEqual(files.get('close.mp4'), ['_blob/' + '2'.repeat(32), 2.75]);
    const adjusted = decodeFilm([['assets/open.mp4', clip(1.5, '1')]]);
    assert.notEqual(stageKey(adjusted),stageKey(decodeFilm([['assets/open.mp4', clip(0.25, '1')]])));
  });

  it('keeps a JSON asset only when it is UTF-8 text that parses', () => {
    assert.equal(readsAsJson(bytesOf('{"a":[1,2]}')), true);
    assert.equal(readsAsJson(bytesOf('{"a":')), false);
    assert.equal(readsAsJson(new Uint8Array([0x7b, 0xff, 0x7d]).buffer), false);
  });

  it('gives stills a blank picture for each picture that could not be read, an empty SVG for an SVG', () => {
    const assets: FilmAsset[] = [
      { name: 'logo.png', ref: '_blob/a', mime: 'image/png', w: 40, h: 20 },
      { name: 'mark.svg', ref: 'data:x', mime: 'image/svg+xml' },
      { name: 'clip.mp4', ref: '_blob/b', mime: 'video/mp4' },
    ];
    const stageFilm: { assets: StageAsset[] } = { assets: [] };
    const withBlanks = withBlankPictures(stageFilm, assets, ['logo.png', 'mark.svg', 'clip.mp4']);
    assert.deepEqual(
      withBlanks.assets.map((asset) => [asset.name, asset.mime, asset.w, asset.h]),
      [
        ['logo.png', 'image/png', 40, 20],
        ['mark.svg', 'image/svg+xml', 0, 0],
      ],
    );
    const png = new Uint8Array(withBlanks.assets[0]?.bytes ?? new ArrayBuffer(0));
    assert.deepEqual([...png.slice(1, 4)], [0x50, 0x4e, 0x47]);
    assert.match(new TextDecoder().decode(withBlanks.assets[1]?.bytes), /^<svg /);
    assert.equal(withBlankPictures(stageFilm, assets, []), stageFilm);
  });
});

describe('the key the stage reloads by', () => {
  const docs = (retouched: string): Map<string, JsonObject> =>
    new Map<string, JsonObject>([
      ['film/meta', { v: 1, title: 'Bakery' }],
      ['film/script', { code: 'window.CUT = kit.scenes();' }],
      ['modules/retouched.json', { kind: 'json', text: retouched }],
    ]);
  const line = (extra: JsonObject): string => JSON.stringify({ v: 1, layers: [{ id: 'one:1/h1', cls: '', kin: '0/1', at: 1, ...extra }] });

  it('changes with the typefaces picked for lines, not with other changes by hand', () => {
    const plain = stageKey(decodeFilm(docs(line({ ink: { was: '#000000', v: '#2244aa' } }))));
    assert.equal(stageKey(decodeFilm(docs(line({ ink: { was: '#000000', v: '#aa2244' } })))), plain);
    assert.notEqual(stageKey(decodeFilm(docs(line({ face: { was: 'sans', v: 'fraunces' } })))), plain);
  });
});
