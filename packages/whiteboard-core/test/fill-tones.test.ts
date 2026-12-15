import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CONTRAST_NEEDS,
  DARK_CONTRAST_TEXT,
  FILL_TONES,
  FILL_TONE_STORED,
  NOTE_TONE_FILLS,
  SHAPE_TONE_FILLS,
  contrastRatio,
  contrastTextColorOn,
  darkModeBlockColor,
  fillTone,
  mixHexColors,
  noteFillColor,
  parseRgbaColor,
  readableColor,
  sectionFillColor,
  sectionLineColor,
  shapeFillForColor,
  tableToneFill,
} from '../src/theme.ts';

const ratio = (a: string, b: string): number => contrastRatio(parseRgbaColor(a)!, parseRgbaColor(b)!);

describe('fill palette', () => {
  it('offers nine colors and reads every stored fill back as its palette color', () => {
    assert.deepEqual([...FILL_TONES], ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink']);
    for (const tone of FILL_TONES) assert.equal(fillTone(FILL_TONE_STORED[tone]), tone);
    assert.equal(fillTone('white'), 'gray');
    assert.equal(fillTone('peach'), 'orange');
    assert.equal(fillTone('#F49090'), 'red', 'hexes are matched in any case');
    assert.equal(fillTone('#f4e187'), 'yellow', 'an old stored hex of a palette color');
    assert.equal(fillTone('#123456'), undefined);
  });

  it('draws notes and shapes in their own shades, and colors of one’s own as they are', () => {
    assert.equal(noteFillColor('white'), NOTE_TONE_FILLS.gray);
    assert.equal(noteFillColor('peach'), '#f6b293');
    assert.equal(noteFillColor('green'), '#90da8e');
    assert.equal(shapeFillForColor('white'), SHAPE_TONE_FILLS.gray);
    assert.equal(shapeFillForColor('#f49090'), '#eb6263');
    assert.equal(shapeFillForColor('#77ddc7'), '#2bc6a5');
    assert.equal(noteFillColor('#123456'), '#123456');
    assert.equal(shapeFillForColor('#123456'), '#123456');
  });

  it('picks text for a fill by the note shade, and gives red and teal their shape shade on a dark board', () => {
    assert.equal(contrastTextColorOn('white'), DARK_CONTRAST_TEXT);
    assert.equal(darkModeBlockColor('#f49090'), SHAPE_TONE_FILLS.red);
    assert.equal(darkModeBlockColor('#77ddc7'), SHAPE_TONE_FILLS.teal);
  });

  it('gives tables their own shade per scheme, none for a color of one’s own', () => {
    assert.equal(tableToneFill('blue', 'light'), '#cce3fd');
    assert.equal(tableToneFill('blue', 'dark'), '#063167');
    assert.equal(tableToneFill('#123456', 'light'), undefined);
  });

  it('tints sections with the note shade on a light board', () => {
    assert.equal(sectionFillColor('green', 'light'), 'rgba(144,218,142,0.1)');
  });
});

describe('readableColor', () => {
  it('keeps a color that already reads', () => {
    assert.equal(readableColor('#000000', 'text', ['#ffffff']), '#000000');
  });

  it('moves a color that does not read to the nearest shade that does', () => {
    const shade = readableColor('#f2a600', 'text', ['#ffffff']);
    assert.notEqual(shade, '#f2a600');
    assert.ok(ratio(shade, '#ffffff') >= CONTRAST_NEEDS.text - 1e-9);
    assert.ok(ratio(shade, '#ffffff') < CONTRAST_NEEDS.text + 0.2, 'no darker than it needs');
    const light = readableColor('#5e5e5e', 'graphic', ['#191919']);
    assert.ok(ratio(light, '#191919') >= CONTRAST_NEEDS.graphic - 1e-9);
    assert.ok(parseRgbaColor(light)!.r > parseRgbaColor('#5e5e5e')!.r, 'lighter on a dark ground');
  });

  it('reads on every ground it is given', () => {
    const shade = readableColor('#888888', 'text', ['#ffffff', '#f2f2f2']);
    assert.ok(ratio(shade, '#ffffff') >= 4.5 - 1e-9 && ratio(shade, '#f2f2f2') >= 4.5 - 1e-9);
  });
});

describe('sectionLineColor', () => {
  it('shows against the section’s own tint on either board', () => {
    for (const scheme of ['light', 'dark'] as const) {
      for (const color of ['white', 'yellow', 'peach', 'blue', '#f49090', '#336699']) {
        const line = sectionLineColor(color, scheme);
        const base = scheme === 'dark' ? darkModeBlockColor(color) : noteFillColor(color);
        const ground = mixHexColors(scheme === 'light' ? '#F9E7E9' : '#2C2A1B', base, scheme === 'light' ? 0.1 : 0.04);
        assert.ok(ratio(line, ground) >= CONTRAST_NEEDS.graphic - 1e-9, `${scheme} ${color} ${line}`);
      }
    }
    assert.equal(sectionLineColor('green', 'light').length, 7);
  });
});
