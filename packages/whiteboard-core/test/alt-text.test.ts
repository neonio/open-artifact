import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_ALT_CHARS, firstClause, imageAltText, sanitizeAltText, svgOwnAltText } from '../src/alt-text.ts';
import { checkBoardDocuments } from '../src/check.ts';
import { BOARD_OUT_OF_STORAGE, MAX_SYNC_BOARD_BYTES } from '../src/codec.ts';
import { normalizeElement } from '../src/normalize.ts';
import { MAX_BOARD_ELEMENTS, type BoardElement } from '../src/schema.ts';
import { tableTintColor } from '../src/table.ts';

const base64 = (svg: string): string => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
const svg = (attrs: string, body: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"${attrs}>${body}</svg>`;
const image = (fields: Record<string, unknown>): BoardElement | undefined => normalizeElement({ type: 'image', id: 'i1', x: 0, y: 0, w: 100, h: 100, src: 'data:image/png;base64,iVBORw0KGgo=', ...fields });

describe('alt text', () => {
  it('is kept on one line, at most 500 characters', () => {
    assert.equal(MAX_ALT_CHARS, 500);
    assert.equal(sanitizeAltText('A red\nbarn '), 'A red barn');
    assert.equal([...sanitizeAltText('x'.repeat(600))].length, 500);
    assert.equal(sanitizeAltText(42), '');
  });

  it('is stored on pictures, cleaned', () => {
    const picture = image({ alt: '  Two cats\non a sofa ' });
    assert.equal(picture?.type === 'image' ? picture.alt : undefined, 'Two cats on a sofa');
    const none = image({});
    assert.equal(none?.type === 'image' ? none.alt : 'missing', undefined);
  });

  it('is a picture’s own first, nothing for a photo or a video without one', () => {
    assert.equal(imageAltText({ src: 'data:image/png;base64,iVBORw0KGgo=', alt: 'A chart' }), 'A chart');
    assert.equal(imageAltText({ src: 'data:image/png;base64,iVBORw0KGgo=' }), '');
    assert.equal(imageAltText({ src: base64(svg(' aria-label="A tree"', '')), video: 'v.mp4' }), '');
  });

  it('keeps an empty alt on a drawing over what the drawing says', () => {
    assert.equal(imageAltText({ src: base64(svg(' aria-label="A tree"', '')), alt: '' }), '');
  });

  it('reads a drawing’s aria-label, then its title, then its desc', () => {
    assert.equal(svgOwnAltText(svg(' aria-label="A lighthouse at dusk"', '<title>Ignored</title>')), 'A lighthouse at dusk');
    assert.equal(svgOwnAltText(svg('', '<title>Sales by quarter</title><desc>Ignored</desc>')), 'Sales by quarter');
    assert.equal(svgOwnAltText(svg('', '<desc>A flow from sign-up to checkout</desc>')), 'A flow from sign-up to checkout');
  });

  it('only reads a title or desc at the top, with plain words', () => {
    assert.equal(svgOwnAltText(svg('', '<g><title>Inner</title></g>')), '');
    assert.equal(svgOwnAltText(svg('', '<title>Bold <tspan>part</tspan></title>')), '');
  });

  it('shortens what a drawing says to its first clause', () => {
    assert.equal(firstClause('A coastal lighthouse at dusk. Gulls circle above the rocks.'), 'A coastal lighthouse at dusk');
    assert.equal(firstClause('Short. Then more words after it.'), 'Short. Then more words after it');
    const long = Array.from({ length: 40 }, (_, n) => `word${n}`).join(' ');
    const cut = firstClause(long);
    assert.ok(cut.endsWith('…'));
    assert.ok([...cut].length <= 121);
    assert.ok(!cut.includes(' …'));
  });

  it('names a drawing by its shown layers, front first, when it says nothing', () => {
    const layered = svg('', '<g id="sky" data-name="Sky"><rect width="100" height="40"/></g><g id="sun" data-name="Sun"><circle cx="50" cy="20" r="8"/></g>');
    assert.equal(svgOwnAltText(layered), 'sun, sky');
  });
});

describe('colour names', () => {
  it('reads orange and gray as peach and the plain fill', () => {
    const note = (color: string) => {
      const element = normalizeElement({ type: 'note', id: 'n1', x: 0, y: 0, text: '', color });
      return element?.type === 'note' ? element.color : undefined;
    };
    assert.equal(note('orange'), 'peach');
    assert.equal(note('gray'), 'white');
    assert.equal(note('grey'), 'white');
    assert.equal(note('red'), '#f49090');
    assert.equal(note('teal'), '#77ddc7');
  });

  it('reads more ink names as fixed colours', () => {
    const ink = (color: string) => {
      const element = normalizeElement({ type: 'text', id: 't1', x: 0, y: 0, text: 'Hi', color });
      return element?.type === 'text' ? element.color : undefined;
    };
    assert.equal(ink('red'), '#dc3c3d');
    assert.equal(ink('grey'), '#797979');
    assert.equal(ink('orange'), '#d25f25');
    assert.equal(ink('terracotta'), 'terracotta');
  });

  it('tints table rows and columns by the fill names', () => {
    assert.equal(tableTintColor('orange'), 'peach');
    assert.equal(tableTintColor('gray'), 'white');
  });
});

describe('board limits', () => {
  it('holds 3,000 items and 3.5 MB', () => {
    assert.equal(MAX_BOARD_ELEMENTS, 3000);
    assert.equal(MAX_SYNC_BOARD_BYTES, 3_670_016);
    assert.match(BOARD_OUT_OF_STORAGE, /out of storage/);
  });

  it('warns past 3,000 items', () => {
    const order = Array.from({ length: 3001 }, (_, n) => `n${n}`);
    const documents = new Map<string, Record<string, unknown>>([['board/meta', { v: 1, title: 'Board', order }]]);
    for (const id of order) documents.set(`elements/${id}`, { type: 'note', x: 0, y: 0, text: '' });
    const messages = checkBoardDocuments(documents).map((finding) => finding.message);
    assert.ok(messages.some((message) => message.includes('a board shows at most 3,000, across all its pages')), messages.join('\n'));
  });
});
