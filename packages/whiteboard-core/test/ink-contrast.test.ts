import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  INK_COLORS,
  INK_TONE_STORED,
  chipColorOn,
  contrastRatio,
  darkInkColor,
  inkOnGround,
  inkPalette,
  inkSwatchName,
  inkTextColor,
  inkTextOnFill,
  inkTextOnPaper,
  inkTone,
  noteFillColor,
  parseRgbaColor,
  readableColor,
  readableTextOn,
  shapeFillColor,
  shapeTextColor,
  toneInkFor,
} from '../src/theme.ts';
import { textBackdrops } from '../src/backdrop.ts';
import { normalizeElement } from '../src/normalize.ts';
import { tableCellPaints, type TableTintSource } from '../src/table-tints.ts';
import { tableFromGrid } from '../src/table.ts';

const ratio = (a: string, b: string): number => contrastRatio(parseRgbaColor(a)!, parseRgbaColor(b)!);
const same = (actual: string, expected: string, message?: string): void => assert.equal(actual.toLowerCase(), expected.toLowerCase(), message);

describe('ink tones', () => {
  it('knows an ink stored as one of the nine tone hexes, in any case', () => {
    assert.equal(inkTone('#dc3c3d'), 'red');
    assert.equal(inkTone('#DC3C3D'), 'red');
    assert.equal(inkTone('#3366cc'), undefined);
    assert.equal(inkTone('blue'), undefined);
  });

  it('stores a picked named ink or tone name as that tone, terracotta as orange', () => {
    assert.equal(toneInkFor('terracotta'), INK_TONE_STORED.orange);
    assert.equal(toneInkFor('blue'), INK_TONE_STORED.blue);
    assert.equal(toneInkFor('teal'), INK_TONE_STORED.teal);
    assert.equal(toneInkFor('ink'), 'ink');
    assert.equal(toneInkFor('#3366cc'), '#3366cc');
  });

  it('names an ink by the named ink it is, also when stored as its hex', () => {
    assert.equal(inkSwatchName('blue'), 'blue');
    assert.equal(inkSwatchName(INK_COLORS.blue.toUpperCase()), 'blue');
    assert.equal(inkSwatchName('#DC3C3D'), '#dc3c3d');
  });

  it('offers the plain ink and the nine tones, a same-tone current ink standing in for its tone', () => {
    const plain = inkPalette();
    assert.deepEqual(
      plain.map((entry) => entry.ink),
      ['ink', ...Object.values(INK_TONE_STORED)],
    );
    const named = inkPalette('terracotta');
    assert.deepEqual(named[3], { ink: 'terracotta', tone: 'orange' });
    assert.equal(named.filter((entry) => entry.ink === 'terracotta').length, 1);
    assert.deepEqual(inkPalette('#257DE0')[7], { ink: '#257de0', tone: 'blue' });
    assert.deepEqual(inkPalette('#3366cc'), plain, 'a custom ink takes no tone');
  });

  it('draws a tone ink on a dark board in its light tone', () => {
    assert.equal(darkInkColor('#dc3c3d'), '#f49090');
    assert.equal(darkInkColor('#257de0'), '#84b9f3');
    same(darkInkColor('terracotta'), '#F0A77F', 'a named ink keeps its dark version');
  });
});

describe('ink as text', () => {
  it('deepens a named ink for small text on the paper and keeps it for large text', () => {
    same(inkTextColor('terracotta', 'light'), '#A54518');
    same(inkTextColor('terracotta', 'light', undefined, 'title'), '#C6613F');
    same(inkTextColor('blue', 'light'), '#196AB1');
  });

  it('draws a tone ink in its deep shade on light paper and its bright shade on dark paper', () => {
    same(inkTextColor('#dc3c3d', 'light'), '#a42528');
    same(inkTextColor('#797979', 'light'), '#5e5e5e');
    same(inkTextColor('#dc3c3d', 'dark'), '#f17778');
    same(inkTextColor('#797979', 'dark'), '#a4a4a4');
  });

  it('draws a custom ink as written on light paper and lightened on dark paper', () => {
    same(inkTextColor('#3366cc', 'light'), '#3366cc');
    same(inkTextColor('#3366cc', 'dark'), '#9ab1df');
    same(inkTextColor('terracotta', 'dark'), '#F0A77F');
  });

  it('fits an ink to a fill until it reads there', () => {
    const blue = noteFillColor('blue');
    same(inkOnGround('terracotta', blue), '#8F3400');
    same(inkOnGround('#797979', blue), '#515151');
    for (const ink of ['terracotta', 'green', '#dc3c3d', '#f2a600']) assert.ok(ratio(inkOnGround(ink, blue), blue) >= 4.5, ink);
    assert.ok(ratio(inkOnGround('terracotta', blue, 'title'), blue) >= 3, 'large text needs 3:1');
  });

  it('writes the plain ink on a fill in the text color that reads there, also beside the fill’s chips', () => {
    const purple = noteFillColor('purple');
    same(readableTextOn(purple), '#191919');
    same(inkTextColor('ink', 'light', purple), '#0B0B0B');
    same(inkTextColor('terracotta', 'light', purple), '#903400');
    const dark = '#1f3a5c';
    assert.ok(ratio(readableTextOn(dark), dark) >= 4.5);
    assert.ok(ratio(readableTextOn(dark), chipColorOn(dark)) >= 4.5);
  });

  it('keeps a fitted ink on a drawing’s paper unless it turns a colorful ink near black', () => {
    same(inkTextOnPaper('blue', '#4f7fbf', 'light'), inkTextColor('blue', 'light'));
    same(inkTextOnPaper('blue', '#6aabf1', 'light'), inkTextOnFill('blue', '#6aabf1', 'light'));
    same(inkTextOnPaper('ink', '#4f7fbf', 'light'), inkTextOnFill('ink', '#4f7fbf', 'light'), 'the plain ink is not colorful');
  });

  it('writes a shape’s words as ink on the paper when hollow and fitted to the fill when filled', () => {
    const filled = { color: 'green' as const, ink: 'terracotta' as const };
    same(shapeTextColor(filled, 'light'), inkOnGround('terracotta', shapeFillColor(filled)));
    same(shapeTextColor({ color: 'green', hollow: true, ink: 'terracotta' }, 'light'), '#A54518');
    same(shapeTextColor({ color: 'green', hollow: true, ink: 'terracotta' }, 'dark'), '#F0A77F');
    same(shapeTextColor({ color: 'green' }, 'light'), readableTextOn(shapeFillColor({ color: 'green' })));
  });
});

describe('the readable search', () => {
  it('returns a color that already reads unchanged, and a fitted one as an upper-case hex', () => {
    assert.equal(readableColor('#0b0b0b', 'text', ['#ffffff']), '#0b0b0b');
    const fitted = readableColor('#C6613F', 'text', ['#ffffff']);
    assert.match(fitted, /^#[0-9A-F]{6}$/);
    assert.ok(ratio(fitted, '#ffffff') >= 4.5 && ratio(fitted, '#ffffff') < 4.6, 'it moves no further than it has to');
  });
});

describe('what free text sits on', () => {
  it('tells a note or shape fill from no backdrop', () => {
    const taken = new Set<string>();
    const elements = [
      { id: 'card', type: 'note', x: 0, y: 0, w: 400, h: 200, color: 'purple', text: '', tilt: 0 },
      { id: 'on', type: 'text', x: 40, y: 40, text: 'On the note', color: 'terracotta' },
      { id: 'off', type: 'text', x: 800, y: 40, text: 'On the paper', color: 'terracotta' },
    ].map((raw) => {
      const element = normalizeElement(raw, taken)!;
      taken.add(element.id);
      return element;
    });
    const backdrops = textBackdrops(elements);
    assert.deepEqual(backdrops.get('on'), { color: noteFillColor('purple'), paper: false });
    assert.equal(backdrops.has('off'), false);
  });
});

describe('a table’s ink over cell fills', () => {
  it('fits the table ink to a filled cell that has no ink of its own', () => {
    const grid = tableFromGrid([['a', 'b'], ['c', 'd']]);
    const row = Object.keys(grid.rows)[1]!;
    const col = Object.keys(grid.cols)[0]!;
    const table: TableTintSource = { ...grid, head: false, ink: 'terracotta', fills: { [row]: { [col]: 'blue' } } };
    const paint = tableCellPaints(table, 'light')[row]?.[col];
    assert.ok(paint !== undefined && paint.ink !== undefined);
    assert.ok(ratio(paint.ink, paint.fill) >= 4.5);
    same(paint.ink, inkTextOnFill('terracotta', paint.fill, 'light'));
  });
});
