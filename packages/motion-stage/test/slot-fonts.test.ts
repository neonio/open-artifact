import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { slotFamilies } from '../src/runtime/slot-fonts.ts';

const scenes = { name: 'scenes.json', kind: 'json' as const, text: '' };
const film = (fonts: unknown, refaced?: unknown) => [
  { ...scenes, text: JSON.stringify({ v: 1, fonts, scenes: [] }) },
  ...(refaced === undefined ? [] : [{ name: 'refaced.json', kind: 'json' as const, text: JSON.stringify(refaced) }]),
];
const urls: Record<string, string> = { 'Acme-Regular.woff2': 'data:font/woff2;base64,AA==', 'Acme-Bold.woff2': 'data:font/woff2;base64,AQ==' };
const urlOf = (file: string): string | null => urls[file] ?? null;

describe('a slot’s own font files on the stage', () => {
  it('declares the files the film holds, with their weight ranges', () => {
    const own = slotFamilies(
      film({ sans: { family: 'Acme Sans', or: 'manrope', files: [{ file: 'Acme-Regular.woff2' }, { file: 'Acme-Bold.woff2', weight: 700 }, { file: 'Acme-Black.woff2', weight: 900 }] } }),
      urlOf,
    );
    assert.deepEqual(own.sans, {
      family: 'Acme Sans',
      faces: [
        { url: urls['Acme-Regular.woff2'], style: 'normal', weight: '1 550' },
        { url: urls['Acme-Bold.woff2'], style: 'normal', weight: '551 1000' },
      ],
    });
  });

  it('leaves a slot whose files are all missing to its stand-in', () => {
    assert.deepEqual(slotFamilies(film({ sans: { family: 'Acme Sans', files: [{ file: 'Gone.woff2' }] } }), urlOf), {});
  });

  it('declares an italic file drawn from an upright stand-in as upright', () => {
    const own = slotFamilies(film({ sans: { family: 'Acme Sans', files: [{ file: 'Acme-Bold.woff2', weight: 700, style: 'italic' }] } }), urlOf, new Set(['Acme-Bold.woff2']));
    assert.deepEqual(own.sans?.faces, [{ url: urls['Acme-Bold.woff2'], style: 'normal', weight: '1 1000' }]);
  });

  it('gives way to a typeface a person picked for that slot', () => {
    const fonts = { sans: { family: 'Acme Sans', files: [{ file: 'Acme-Regular.woff2' }] }, display: { family: 'Acme Sans', files: [{ file: 'Acme-Bold.woff2', weight: 700 }] } };
    const own = slotFamilies(film(fonts, { v: 1, sans: 'fraunces' }), urlOf);
    assert.equal(own.sans, undefined);
    assert.equal(own.display?.family, 'Acme Sans');
  });
});
