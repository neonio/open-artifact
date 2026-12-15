/**
 * Pages in the list: where a page goes when it is moved or dropped, the
 * pages above one, links and cards to pages, and a page's picture.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { composeBoard, decomposeBoard, type DocumentValue } from '../src/codec.ts';
import { elementLayoutBox } from '../src/geometry.ts';
import { boardPageAnchor, boardPageAnchorId, normalizeLinkFields, normalizeLinkHref } from '../src/links.ts';
import { linkedPageId, linkedPageIds } from '../src/anchors.ts';
import { parseBoardContent } from '../src/normalize.ts';
import { pagePicture, type PictureBox, type PictureLine } from '../src/page-picture.ts';
import { BOARD_PAGES_PATH, boardPages, dropPlace, pageAncestors, placePage, type ListedPage } from '../src/pages.ts';
import { PAGE_CARD_SIZE, LINK_CARD_SIZE, linkCardSize, type BoardContent, type BoardElement } from '../src/schema.ts';
import { TEXT_LINK_PATTERN } from '../src/text/inline-markdown.ts';
import { checkBoardDocuments } from '../src/check.ts';

/** p1, p2 (with p3, p4 under it, p5 under p4), p6. */
function listed(): ListedPage[] {
  return boardPages({
    elements: [],
    pages: [
      { id: 'p1', name: 'One', at: 1 },
      { id: 'p2', name: 'Two', at: 2 },
      { id: 'p3', name: 'Three', at: 1, parent: 'p2' },
      { id: 'p4', name: 'Four', at: 2, parent: 'p2' },
      { id: 'p5', name: 'Five', at: 1, parent: 'p4' },
      { id: 'p6', name: 'Six', at: 3 },
    ],
  });
}

describe('pages: places in the list', () => {
  it('lists the pages above one, nearest first', () => {
    assert.deepEqual(
      pageAncestors(listed(), 'p5').map((page) => page.id),
      ['p4', 'p2'],
    );
    assert.deepEqual(pageAncestors(listed(), 'p1'), []);
  });

  it('puts a page between two others with an `at` between theirs', () => {
    assert.deepEqual(placePage(listed(), 'p6', { before: 'p2' }), [{ id: 'p6', at: 1.5 }]);
  });

  it('puts a page last under another, and first at the top level', () => {
    assert.deepEqual(placePage(listed(), 'p6', { under: 'p2' }), [{ id: 'p6', at: 3, parent: 'p2' }]);
    assert.deepEqual(placePage(listed(), 'p6', { before: 'p1' }), [{ id: 'p6', at: 0 }]);
  });

  it('numbers the pages beside it again when there is no room between them', () => {
    const pages = boardPages({
      elements: [],
      pages: [
        { id: 'p1', name: 'One', at: 1 },
        { id: 'p2', name: 'Two', at: 1 },
        { id: 'p3', name: 'Three', at: 2 },
      ],
    });
    assert.deepEqual(placePage(pages, 'p3', { before: 'p2' }), [
      { id: 'p1', at: 1 },
      { id: 'p3', at: 2 },
      { id: 'p2', at: 3 },
    ]);
  });

  it('will not put a page under itself or one of its own subpages', () => {
    assert.deepEqual(placePage(listed(), 'p2', { under: 'p2' }), []);
    assert.deepEqual(placePage(listed(), 'p2', { under: 'p5' }), []);
    assert.deepEqual(placePage(listed(), 'p2', { under: 'p404' }), []);
  });

  it('takes a page dropped on a row before it, into it, or after it', () => {
    const pages = listed();
    assert.deepEqual(dropPlace(pages, 'p4', 'before'), { under: 'p2', before: 'p4' });
    assert.deepEqual(dropPlace(pages, 'p3', 'into'), { under: 'p3' });
    assert.deepEqual(dropPlace(pages, 'p3', 'after'), { under: 'p2', before: 'p4' });
    assert.deepEqual(dropPlace(pages, 'p6', 'after'), {});
  });

  it('drops a page after a row with subpages showing as its first subpage, and after it when they are folded', () => {
    const pages = listed();
    assert.deepEqual(dropPlace(pages, 'p2', 'after'), { under: 'p2', before: 'p3' });
    assert.deepEqual(dropPlace(pages, 'p2', 'after', new Set(['p2'])), { before: 'p6' });
  });
});

describe('pages: links and cards', () => {
  it('stores a link to a page of the board as #page-<id>', () => {
    assert.equal(boardPageAnchor('p3'), '#page-p3');
    assert.equal(boardPageAnchorId('#page-p3'), 'p3');
    assert.equal(boardPageAnchorId('#page-P3'), undefined);
    assert.equal(normalizeLinkHref('#page-p3'), '#page-p3');
    assert.equal(normalizeLinkHref('#page-'), undefined);
  });

  it('keeps `look: "page"` only on a link to a page', () => {
    assert.deepEqual(normalizeLinkFields({ href: '#page-p3', look: 'page', title: 'Plan' }), { href: '#page-p3', title: 'Plan', look: 'page' });
    assert.deepEqual(normalizeLinkFields({ href: '#page-p3', look: 'card' }), { href: '#page-p3' });
    assert.equal(normalizeLinkFields({ href: 'https://example.com', look: 'page' })?.look, undefined);
  });

  it('sizes a page card larger than a link card', () => {
    assert.deepEqual(linkCardSize({ look: 'page' }), { w: PAGE_CARD_SIZE.w, h: PAGE_CARD_SIZE.h });
    assert.deepEqual(linkCardSize({}), { w: LINK_CARD_SIZE.w, h: LINK_CARD_SIZE.h });
    const card: BoardElement = { type: 'link', id: 'k', x: 10, y: 20, href: '#page-p2', look: 'page' };
    assert.deepEqual(elementLayoutBox(card), { x: 10, y: 20, w: 240, h: 176 });
  });

  it('finds the pages an element links to, in text and on cards', () => {
    const note: BoardElement = { type: 'note', id: 'n', x: 0, y: 0, w: 200, h: 200, tilt: 0, color: 'yellow', text: 'See [@Plan](#page-p2) and [Two](#page-p2), [Three](#page-p3)' } as BoardElement;
    assert.deepEqual(linkedPageIds(note), ['p2', 'p3']);
    assert.ok(TEXT_LINK_PATTERN.test('#page-p2'));
    assert.equal(linkedPageId('#page-p2'), 'p2');
    assert.equal(linkedPageId('open-artifacts://artifact/art_0123456789abc#page-p2', 'art_0123456789abc'), 'p2');
    assert.equal(linkedPageId('open-artifacts://artifact/art_0123456789abc#page-p2', 'art_other0123456'), undefined);
  });

  it('saves and reads back a page card, and check takes it', () => {
    const documents = new Map<string, DocumentValue>([
      ['board/meta', { v: 1, title: 'Plan', order: ['k', 's'] }],
      [BOARD_PAGES_PATH, { pages: { p1: { name: 'One', at: 1 }, p2: { name: 'Two', at: 2 } } }],
      ['elements/k', { type: 'link', x: 0, y: 0, href: '#page-p2', look: 'page' }],
      ['elements/s', { type: 'text', x: 0, y: 300, text: 'Open [@Two](#page-p2)', page: 'p2' }],
    ]);
    const composed = composeBoard(documents);
    const content = parseBoardContent(composed.content);
    const card = content.elements.find((element) => element.id === 'k');
    assert.deepEqual(card && card.type === 'link' ? { href: card.href, look: card.look } : undefined, { href: '#page-p2', look: 'page' });
    const written = decomposeBoard({ title: composed.title, content });
    assert.deepEqual(written.get('elements/k'), { type: 'link', x: 0, y: 0, href: '#page-p2', look: 'page' });
    const findings = checkBoardDocuments(documents);
    assert.deepEqual(findings.filter((finding) => finding.level === 'error'), []);
  });
});

describe('pages: a page card\'s picture', () => {
  const content = (elements: BoardElement[]): Pick<BoardContent, 'elements'> => ({ elements });

  it('fits the page into the picture without drawing it larger than a fifth or so', () => {
    const [mark] = pagePicture(content([{ type: 'shape', id: 'a', kind: 'rect', x: 0, y: 0, w: 100, h: 50, color: 'blue' } as BoardElement]).elements, 'light') as PictureBox[];
    assert.ok(mark !== undefined);
    assert.equal(mark.w, 22);
    assert.equal(mark.h, 11);
    assert.equal(mark.x, (PAGE_CARD_SIZE.w - 22) / 2);
    assert.equal(mark.y, (PAGE_CARD_SIZE.picture - 11) / 2);
  });

  it('draws sections under what is on them, and pen lines with at most 16 points', () => {
    const points = Array.from({ length: 200 }, (_, index) => index);
    const marks = pagePicture(
      [
        { type: 'note', id: 'n', x: 40, y: 40, w: 100, h: 100, tilt: 0, color: 'yellow', text: '' } as BoardElement,
        { type: 'container', id: 's', x: 0, y: 0, w: 600, h: 400, color: 'blue', text: 'Area' } as BoardElement,
        { type: 'stroke', id: 'i', x: 0, y: 0, points, color: 'ink', width: 2 } as BoardElement,
      ],
      'light',
    );
    assert.equal(marks[0]?.id, 's');
    const line = marks.find((mark) => mark.id === 'i') as PictureLine;
    assert.ok(line.points.length <= 16);
  });

  it('draws nothing for an empty page and at most 120 items', () => {
    assert.deepEqual(pagePicture([], 'dark'), []);
    const many = Array.from({ length: 300 }, (_, index) => ({ type: 'shape', id: `e${index}`, kind: 'rect', x: index * 10, y: 0, w: 8, h: 8, color: 'blue' }) as BoardElement);
    assert.ok(pagePicture(many, 'light').length <= 120);
  });
});
