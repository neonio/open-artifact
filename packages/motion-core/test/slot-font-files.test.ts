import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_SLOT_FONT_FILES, readFilmFontSlots, readSlotFontFiles, slotFontWeights } from '../src/index.ts';

const scenes = (fonts: unknown) => [{ name: 'scenes.json', kind: 'json', text: JSON.stringify({ v: 1, fonts, scenes: [] }) }];

describe('font files listed in a slot', () => {
  it('reads the family, each file and the weights it holds', () => {
    const own = readSlotFontFiles({
      sans: {
        family: 'Acme Sans',
        files: [
          { file: 'Acme-Regular.woff2', weight: 400 },
          { file: 'Acme-Bold.woff2', weight: 'bold' },
          { file: 'Acme-Italic.woff2', weight: 400, style: 'italic' },
          { file: 'Acme-VF.woff2', weight: '800 300' },
          { file: 'nope/../Acme-Regular.woff2' },
          { file: 'bad name.woff2' },
          { weight: 400 },
        ],
        or: 'manrope',
      },
    });
    assert.equal(own.sans?.family, 'Acme Sans');
    assert.deepEqual(
      own.sans?.files.map((file) => [file.file, file.style, file.holds]),
      [
        ['Acme-Regular.woff2', 'normal', [400, 400]],
        ['Acme-Bold.woff2', 'normal', [700, 700]],
        ['Acme-Italic.woff2', 'italic', [400, 400]],
        ['Acme-VF.woff2', 'normal', [300, 800]],
      ],
    );
    assert.equal(own.sans?.skipped, 2);
  });

  it('ignores a slot without files, a family it cannot name and the stage’s own names', () => {
    assert.deepEqual(readSlotFontFiles({ sans: { family: 'Inter', or: 'manrope' } }), {});
    assert.deepEqual(readSlotFontFiles({ sans: { family: 'Film Sans', files: [{ file: 'a.woff2' }] } }), {});
    assert.deepEqual(readSlotFontFiles({ sans: { family: '"quoted"', files: [{ file: 'a.woff2' }] } }), {});
    assert.deepEqual(readSlotFontFiles('manrope'), {});
  });

  it('reads at most the limit and counts the rest as skipped', () => {
    const files = Array.from({ length: MAX_SLOT_FONT_FILES + 3 }, (_, n) => ({ file: `f${n}.woff2`, weight: 100 + n }));
    const own = readSlotFontFiles({ display: { family: 'Many', files } });
    assert.equal(own.display?.files.length, MAX_SLOT_FONT_FILES);
    assert.equal(own.display?.skipped, 3);
  });

  it('spans every weight between the files, each style apart', () => {
    const weights = slotFontWeights([
      { file: 'r', style: 'normal', holds: [400, 400] },
      { file: 'b', style: 'normal', holds: [700, 700] },
      { file: 'i', style: 'italic', holds: [400, 400] },
    ]);
    assert.equal(weights.get('r'), '1 550');
    assert.equal(weights.get('b'), '551 1000');
    assert.equal(weights.get('i'), '1 1000');
  });

  it('keeps a file inside another file’s range to its own weights', () => {
    const weights = slotFontWeights([
      { file: 'vf', style: 'normal', holds: [100, 900] },
      { file: 'mid', style: 'normal', holds: [500, 500] },
    ]);
    assert.equal(weights.get('vf'), '1 1000');
    assert.equal(weights.get('mid'), '500 500');
  });

  it('is never fetched from Google Fonts: its `or` stands in underneath', () => {
    const modules = scenes({ sans: { family: 'Acme Sans', files: [{ file: 'Acme.woff2' }], or: 'manrope' } });
    const asked = readFilmFontSlots(modules, 'asked');
    assert.equal(asked.other.sans, undefined);
    assert.equal(asked.faces.sans?.id, 'manrope');
    assert.notEqual(readFilmFontSlots(modules, 'shown').other.sans, undefined);
  });
});
