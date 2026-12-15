import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PLAIN_SUBSET_LETTER, fontFileSubsetLetter, guessFontFileFace, standInFontFace } from '../src/index.ts';

describe('the face a font file name tells', () => {
  it('reads a weight number, an i or italic after it, and weight words', () => {
    assert.deepEqual(guessFontFileFace('Lora-700italic.woff2'), { family: 'Lora', weight: 700, italic: true });
    assert.deepEqual(guessFontFileFace('Lora-300i.woff2'), { family: 'Lora', weight: 300, italic: true });
    assert.deepEqual(guessFontFileFace('Roboto_Bold.ttf'), { family: 'Roboto', weight: 700, italic: false });
    assert.deepEqual(guessFontFileFace('Roboto-BoldItalic.ttf'), { family: 'Roboto', weight: 700, italic: true });
    assert.deepEqual(guessFontFileFace('Roboto-Italic.ttf'), { family: 'Roboto', weight: 400, italic: true });
    assert.deepEqual(guessFontFileFace('Open Sans-SemiBold-latin.woff2'), { family: 'Open Sans', weight: 600, italic: false });
    assert.deepEqual(guessFontFileFace('Lora-Regular-cyrillic-italic.woff2'), { family: 'Lora', weight: 400, italic: true });
  });

  it('tells nothing for a family the catalog lacks or spells otherwise, or a name it cannot read', () => {
    assert.equal(guessFontFileFace('MyBrand-Bold.woff2'), null);
    assert.equal(guessFontFileFace('OpenSans-Bold.woff2'), null);
    assert.equal(guessFontFileFace('lora-Bold.woff2'), null);
    assert.equal(guessFontFileFace('Lora.woff2'), null);
    assert.equal(guessFontFileFace('Lora-Wide.woff2'), null);
    assert.equal(guessFontFileFace('Lora-050.woff2'), null);
    assert.equal(guessFontFileFace('Lora-700-a-b-c-d.woff2'), null);
    assert.equal(guessFontFileFace('Lora-700.font-file'), null);
  });
});

describe('the Google Fonts face standing in for a file', () => {
  it('takes the family and weight from how the film lists the file, nearest 400 within what it holds', () => {
    assert.deepEqual(standInFontFace('brand.woff2', { family: 'Lora', style: 'normal', holds: [600, 800], hasUpright: false }), {
      family: 'Lora',
      weight: 600,
      italic: false,
      asUpright: false,
    });
    assert.deepEqual(standInFontFace('brand.woff2', { family: 'Lora', style: 'normal', holds: [100, 900], hasUpright: false })?.weight, 400);
    assert.deepEqual(standInFontFace('brand.woff2', { family: 'Lora', style: 'normal', holds: [250, 250], hasUpright: false })?.weight, 300);
  });

  it('fetches an italic file upright, and none when the film has an upright file for it', () => {
    assert.deepEqual(standInFontFace('brand-i.woff2', { family: 'Lora', style: 'italic', holds: [400, 400], hasUpright: false }), {
      family: 'Lora',
      weight: 400,
      italic: true,
      asUpright: true,
    });
    assert.equal(standInFontFace('brand-i.woff2', { family: 'Lora', style: 'italic', holds: [400, 400], hasUpright: true }), null);
  });

  it('falls back on the file name when the listed family is not in the catalog', () => {
    assert.deepEqual(standInFontFace('Roboto-700.woff2', { family: 'Brand', style: 'normal', holds: [700, 700], hasUpright: false }), {
      family: 'Roboto',
      weight: 700,
      italic: false,
      asUpright: false,
    });
    assert.deepEqual(standInFontFace('Roboto-700italic.woff2'), { family: 'Roboto', weight: 700, italic: true, asUpright: false });
    assert.equal(standInFontFace('brand.woff2', { family: 'Brand', style: 'normal', holds: [400, 400], hasUpright: false }), null);
  });
});

describe('the script a font file name tells', () => {
  it('reads the subset after the family, latin first, ext joined on', () => {
    assert.equal(fontFileSubsetLetter('Lora-cyrillic-ext.woff2', 'Lora'), 0x460);
    assert.equal(fontFileSubsetLetter('Open-Sans-greek.woff2', 'Open Sans'), 0x3ac);
    assert.equal(fontFileSubsetLetter('Lora-cyrillic-latin.woff2', 'Lora'), PLAIN_SUBSET_LETTER);
    assert.equal(fontFileSubsetLetter('Lora-Bold.woff2', 'Lora'), null);
  });
});
