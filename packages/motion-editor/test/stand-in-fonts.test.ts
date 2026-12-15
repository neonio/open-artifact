import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FilmAsset, FontFetcher, FontModule } from '@openartifactsai/motion-core';
import { ownFaceOfFile, standInFontReader } from '../src/engine/stand-in-fonts.ts';

const scenes = (fonts: unknown): FontModule => ({ name: 'scenes.json', kind: 'json', text: JSON.stringify({ v: 1, fonts }) });
const font = (name: string): FilmAsset => ({ name, ref: name, mime: 'font/woff2' });

/** A fetcher that serves one face per family with the given range, and records what it was asked. */
function fakeFetcher(range: string, asked: string[] = []): FontFetcher {
  return async (requests) =>
    requests.map((request) => {
      asked.push(`${request.family} ${request.weights.join(',')}`);
      return { family: request.family, faces: [{ url: '', weight: '400', range, sample: 'a', bytes: new Uint8Array([1, 2, 3]), data: '' }] };
    });
}

describe('a font file the film no longer serves', () => {
  it('is drawn from the Google Fonts family the film lists it under', async () => {
    const asked: string[] = [];
    const modules = [scenes({ display: { family: 'Lora', files: [{ file: 'brand-600.woff2', weight: 600 }] } })];
    const read = standInFontReader({ script: 'title("Hello")', modules, assets: [font('brand-600.woff2')], fetcher: fakeFetcher('', asked), note: () => {} });
    const got = await read('brand-600.woff2');
    assert.ok(got !== null && got !== 'unshown');
    assert.deepEqual([...new Uint8Array(got.bytes)], [1, 2, 3]);
    assert.equal(got.upright, false);
    assert.deepEqual(asked, ['Lora 600']);
  });

  it('draws an italic file upright and says so; an italic file with an upright file has none', async () => {
    const notes: string[] = [];
    const listed = { display: { family: 'Lora', files: [{ file: 'brand-i.woff2', style: 'italic' }] } };
    const read = standInFontReader({ script: '', modules: [scenes(listed)], assets: [font('brand-i.woff2')], fetcher: fakeFetcher(''), note: (text) => notes.push(text) });
    const got = await read('brand-i.woff2');
    assert.ok(got !== null && got !== 'unshown' && got.upright);
    assert.deepEqual(notes, ['font asset brand-i.woff2 is drawn from Google Fonts in the upright Lora, since its own file is no longer served.']);
    const both = { display: { family: 'Lora', files: [{ file: 'brand.woff2' }, { file: 'brand-i.woff2', style: 'italic' }] } };
    const assets = [font('brand.woff2'), font('brand-i.woff2')];
    assert.equal(ownFaceOfFile('brand-i.woff2', [scenes(both)], assets)?.hasUpright, true);
    const none = standInFontReader({ script: '', modules: [scenes(both)], assets, fetcher: fakeFetcher(''), note: () => {} });
    assert.equal(await none('brand-i.woff2'), null);
  });

  it('is read by its file name when the film does not list it, and has none where Google Fonts cannot be reached', async () => {
    const read = standInFontReader({ script: '', modules: [], assets: [font('Roboto-700.woff2')], fetcher: fakeFetcher(''), note: () => {} });
    assert.notEqual(await read('Roboto-700.woff2'), null);
    assert.equal(await read('brand.woff2'), null);
    const off = standInFontReader({ script: '', modules: [], assets: [], fetcher: undefined, note: () => {} });
    assert.equal(await off('Roboto-700.woff2'), null);
  });

  it('is left out when its subset holds none of the letters the film shows', async () => {
    const read = standInFontReader({ script: 'title("Hello")', modules: [], assets: [], fetcher: fakeFetcher('U+0400-045F'), note: () => {} });
    assert.equal(await read('Roboto-Regular-cyrillic.woff2'), 'unshown');
    const shows = standInFontReader({ script: 'title("Привет")', modules: [], assets: [], fetcher: fakeFetcher('U+0400-045F'), note: () => {} });
    assert.notEqual(await shows('Roboto-Regular-cyrillic.woff2'), 'unshown');
    const latin = standInFontReader({ script: 'title("Hello")', modules: [], assets: [], fetcher: fakeFetcher('U+0400-045F'), note: () => {} });
    assert.equal(await latin('Roboto-Regular.woff2'), null);
  });
});
