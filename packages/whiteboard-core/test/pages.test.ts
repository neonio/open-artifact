/**
 * Pages: what `board/pages` and an element's `page` become on the board,
 * the page lists people see, and one page's view put back into the board.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { composeBoard, decomposeBoard, type DocumentValue } from '../src/codec.ts';
import { parseBoardContent } from '../src/normalize.ts';
import {
  BOARD_PAGES_PATH,
  FIRST_PAGE_ID,
  boardPages,
  cleanPageName,
  normalizePages,
  pageContent,
  pageOf,
  pagePath,
  pagesFromRecord,
  pagesToRecord,
  withPageContent,
} from '../src/pages.ts';
import type { Board, BoardContent, BoardElement } from '../src/schema.ts';
import { checkBoardDocuments } from '../src/check.ts';

const shape = (id: string, x = 0): BoardElement => ({ id, type: 'shape', kind: 'rect', x, y: 0, w: 100, h: 60, color: 'blue' }) as BoardElement;
const arrow = (id: string, from: string, to: string): BoardElement => ({ id, type: 'arrow', from, to }) as BoardElement;

function load(documents: Map<string, DocumentValue>): Board {
  const composed = composeBoard(documents);
  return { title: composed.title, content: parseBoardContent(composed.content) };
}

function twoPageDocuments(): Map<string, DocumentValue> {
  return new Map<string, DocumentValue>([
    ['board/meta', { v: 1, title: 'Plan', order: ['a', 'b', 'c', 'd'] }],
    [BOARD_PAGES_PATH, { pages: { p1: { name: 'Overview', at: 1 }, p2: { name: 'Details', at: 2 } } }],
    ['elements/a', { type: 'shape', kind: 'rect', x: 0, y: 0, w: 100, h: 60 }],
    ['elements/b', { type: 'shape', kind: 'rect', x: 200, y: 0, w: 100, h: 60, page: 'p2' }],
    ['elements/c', { type: 'shape', kind: 'rect', x: 400, y: 0, w: 100, h: 60, page: 'p2' }],
    ['elements/d', { type: 'arrow', from: 'b', to: 'c' }],
  ]);
}

describe('pages: the stored form', () => {
  it('reads board/pages and each element\'s page, an arrow going with its first end', () => {
    const board = load(twoPageDocuments());
    assert.deepEqual(
      board.content.pages?.map(({ id, name, at }) => ({ id, name, at })),
      [
        { id: 'p1', name: 'Overview', at: 1 },
        { id: 'p2', name: 'Details', at: 2 },
      ],
    );
    assert.equal(pageOf(board.content, 'a'), FIRST_PAGE_ID);
    assert.equal(pageOf(board.content, 'b'), 'p2');
    assert.equal(pageOf(board.content, 'd'), 'p2', 'the arrow has no page of its own written, and goes with b');
  });

  it('writes the same documents back that it read', () => {
    const documents = decomposeBoard(load(twoPageDocuments()));
    const written = decomposeBoard(load(documents), documents);
    assert.deepEqual(written, documents);
    assert.deepEqual(written.get(BOARD_PAGES_PATH), twoPageDocuments().get(BOARD_PAGES_PATH));
    assert.equal(written.get('elements/b')?.page, 'p2');
    assert.equal(written.get('elements/a')?.page, undefined, 'the first page is left out');
    assert.equal(written.get('elements/d')?.page, 'p2', 'the arrow is written with its page');
  });

  it('keeps a page when an element on it changes, and leaves the other pages\' documents as they were', () => {
    const documents = decomposeBoard(load(twoPageDocuments()));
    const board = load(documents);
    const moved: Board = {
      ...board,
      content: { ...board.content, elements: board.content.elements.map((element) => (element.id === 'b' ? { ...element, x: 260 } : element)) },
    };
    const written = decomposeBoard(moved, documents);
    assert.equal(written.get('elements/b')?.page, 'p2');
    assert.equal(written.get('elements/b')?.x, 260);
    assert.equal(written.get('elements/a'), documents.get('elements/a'), 'the untouched element keeps its stored object');
  });

  it('keeps the stored page of an element when the board says nothing of pages', () => {
    const documents = twoPageDocuments();
    const board = load(documents);
    const { paged: _paged, pages: _pages, ...rest } = board.content;
    const written = decomposeBoard({ ...board, content: rest }, documents);
    assert.equal(written.get('elements/b')?.page, 'p2');
    assert.deepEqual(written.get(BOARD_PAGES_PATH), documents.get(BOARD_PAGES_PATH));
  });

  it('reads page entries written at the top level of board/pages too', () => {
    assert.deepEqual(
      pagesFromRecord({ pages: { p1: { at: 1 } }, p2: { name: 'Loose', at: 2 } })?.map((page) => page.id),
      ['p1', 'p2'],
    );
  });

  it('writes a page without a name or a place as it found it', () => {
    const pages = normalizePages([{ id: 'p1', at: 1 }, { id: 'p2', name: 'B', loose: true }]);
    assert.deepEqual(pagesToRecord(pages), { pages: { p1: { at: 1 }, p2: { name: 'B' } } });
  });

  it('cleans page names', () => {
    assert.equal(cleanPageName('  Two\nlines\u202E '), 'Two lines');
    assert.equal(cleanPageName('\u200B'), '');
    assert.equal(cleanPageName(7), '');
  });
});

describe('pages: what people see', () => {
  it('lists the first page, names the unnamed ones, and nests subpages under their parent', () => {
    const content: BoardContent = {
      elements: [shape('a'), shape('b')],
      paged: { b: 'p9' },
      pages: normalizePages([
        { id: 'p2', name: 'Child', at: 3, parent: 'p3' },
        { id: 'p3', name: '', at: 2 },
      ]),
    };
    const listed = boardPages(content);
    assert.deepEqual(
      listed.map(({ id, name, depth }) => [id, name, depth]),
      [
        ['p1', 'Page 1', 0],
        ['p3', 'Page 2', 0],
        ['p2', 'Child', 1],
        ['p9', 'Page 4', 0],
      ],
    );
    assert.equal(pagePath(listed, 'p2'), 'Page 2 / Child');
  });

  it('leaves out a deleted page until something is on it', () => {
    const pages = normalizePages([{ id: 'p1', at: 1 }, { id: 'p2', at: 2, gone: true }]);
    assert.deepEqual(boardPages({ elements: [shape('a')], pages }).map((page) => page.id), ['p1']);
    assert.deepEqual(boardPages({ elements: [shape('a')], pages, paged: { a: 'p2' } }).map((page) => page.id), ['p1', 'p2']);
  });
});

describe('pages: one page at a time', () => {
  const whole = (): BoardContent => ({
    elements: [shape('a'), shape('b'), shape('c'), arrow('d', 'b', 'c'), shape('e')],
    paged: { b: 'p2', c: 'p2', d: 'p2' },
    pages: normalizePages([{ id: 'p1', at: 1 }, { id: 'p2', at: 2 }]),
  });

  it('shows only the open page\'s elements', () => {
    assert.deepEqual(pageContent(whole(), 'p2').elements.map((element) => element.id), ['b', 'c', 'd']);
    assert.deepEqual(pageContent(whole(), FIRST_PAGE_ID).elements.map((element) => element.id), ['a', 'e']);
    assert.equal(pageContent(whole(), 'p2').pages, undefined);
  });

  it('puts a change back, new elements on the page they were made on, others where they were', () => {
    const before = pageContent(whole(), 'p2');
    const after: BoardContent = { ...before, elements: [...before.elements.filter((element) => element.id !== 'c' && element.id !== 'd'), shape('f')] };
    const merged = withPageContent(whole(), 'p2', before, after);
    // The page's elements fill the places its elements had (b, c, d's), in their new order.
    assert.deepEqual(merged.elements.map((element) => element.id), ['a', 'b', 'f', 'e']);
    assert.equal(pageOf(merged, 'f'), 'p2');
    assert.equal(pageOf(merged, 'a'), FIRST_PAGE_ID);
    assert.deepEqual(merged.pages, whole().pages);
  });

  it('keeps the new order of a page within the places its elements had', () => {
    const before = pageContent(whole(), FIRST_PAGE_ID);
    const after: BoardContent = { ...before, elements: [...before.elements].reverse() };
    const merged = withPageContent(whole(), FIRST_PAGE_ID, before, after);
    assert.deepEqual(merged.elements.map((element) => element.id), ['e', 'b', 'c', 'd', 'a']);
  });

  it('lists a page the board lacks once something is made on it, and brings a deleted page back', () => {
    const content: BoardContent = { elements: [shape('a')] };
    const before = pageContent(content, 'p5');
    const merged = withPageContent(content, 'p5', before, { ...before, elements: [shape('n')] });
    assert.deepEqual(merged.pages?.map((page) => page.id), ['p1', 'p5']);
    const gone: BoardContent = { ...whole(), pages: normalizePages([{ id: 'p1', at: 1 }, { id: 'p2', at: 2, gone: true }]) };
    const view = pageContent(gone, 'p2');
    const back = withPageContent(gone, 'p2', view, { ...view, elements: [...view.elements, shape('g')] });
    assert.equal(back.pages?.find((page) => page.id === 'p2')?.gone, undefined);
  });

  it('shows an area claim on its page and a claim of ids where they are', () => {
    const content: BoardContent = {
      ...whole(),
      claimed: [
        { key: 'k1', x: 0, y: 0, w: 10, h: 10, page: 'p2' },
        { key: 'k2', ids: ['a'] },
        { key: 'k3', x: 0, y: 0, w: 10, h: 10 },
      ],
    };
    assert.deepEqual(pageContent(content, 'p2').claimed?.map((claim) => claim.key), ['k1']);
    assert.deepEqual(pageContent(content, FIRST_PAGE_ID).claimed?.map((claim) => claim.key), ['k2', 'k3']);
  });
});

describe('pages: check', () => {
  it('takes board/pages and an element\'s page, and says what is wrong with them', () => {
    const findings = checkBoardDocuments(twoPageDocuments());
    assert.deepEqual(findings.filter((finding) => finding.level === 'error'), []);
    const bad = twoPageDocuments();
    bad.set('elements/b', { type: 'shape', kind: 'rect', x: 0, y: 0, w: 100, h: 60, page: 'Page 2' });
    bad.set(BOARD_PAGES_PATH, { pages: { 'Page 3': { name: 'x' } } });
    const messages = checkBoardDocuments(bad).map((finding) => `${finding.path}: ${finding.message}`);
    assert.ok(messages.some((message) => message.startsWith('elements/b: ') && message.includes('"page"')), messages.join('\n'));
    assert.ok(messages.some((message) => message.startsWith(`${BOARD_PAGES_PATH}: `)), messages.join('\n'));
  });

  it('warns about an arrow between two pages', () => {
    const documents = twoPageDocuments();
    documents.set('elements/x', { type: 'arrow', from: 'a', to: 'b' });
    documents.set('board/meta', { v: 1, title: 'Plan', order: ['a', 'b', 'c', 'd', 'x'] });
    const messages = checkBoardDocuments(documents).map((finding) => `${finding.path}: ${finding.message}`);
    assert.ok(messages.some((message) => message.startsWith('elements/x: ') && message.includes('page')), messages.join('\n'));
  });
});
