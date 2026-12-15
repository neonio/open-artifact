import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { emptyCanvas, type BoardEntry, type Canvas, type CanvasNote } from '@openartifactsai/design-core';
import { applyArrangement, canTidy, moveToPage, pageMoveShift, pagesOfMove, tidyBoards } from '../src/lib/board-arrange.ts';
import { noteBounds } from '../src/lib/notes.ts';

function canvasWith(boards: Record<string, BoardEntry>, notes: Record<string, CanvasNote> = {}, pages: Canvas['pages'] = []): Canvas {
  return { ...emptyCanvas(), boards, notes, order: Object.keys(boards), pages };
}

const at = (x: number, y: number, w = 400, h = 300): BoardEntry => ({ x, y, w, h });

describe('tidy up', () => {
  it('needs two framed, unlocked artboards on one page', () => {
    const canvas = canvasWith({ a: at(0, 0), b: at(500, 0), c: { ...at(900, 0), locked: true }, d: { ...at(1300, 0), frameless: true } });
    assert.equal(canTidy(canvas, ['a']), false);
    assert.equal(canTidy(canvas, ['a', 'c', 'd']), false);
    assert.equal(canTidy(canvas, ['a', 'b']), true);
  });

  it('lines a row up with even gaps from the leftmost artboard', () => {
    const canvas = canvasWith({ a: at(0, 10), b: at(700, 0), c: at(1300, 40) });
    const result = tidyBoards(canvas, ['a', 'b', 'c'], noteBounds);
    assert.ok(result && result !== 'blocked');
    const next = applyArrangement(canvas, result);
    assert.deepEqual(
      ['a', 'b', 'c'].map((path) => [next.boards[path]!.x, next.boards[path]!.y]),
      [
        [0, 0],
        [480, 0],
        [960, 0],
      ],
    );
  });

  it('stacks artboards that sit one above another as rows', () => {
    const canvas = canvasWith({ a: at(0, 0), b: at(20, 500), c: at(500, 0) });
    const result = tidyBoards(canvas, ['a', 'b', 'c'], noteBounds);
    assert.ok(result && result !== 'blocked');
    const next = applyArrangement(canvas, result);
    assert.deepEqual([next.boards.a!.x, next.boards.a!.y], [0, 0]);
    assert.deepEqual([next.boards.c!.x, next.boards.c!.y], [480, 0]);
    assert.deepEqual([next.boards.b!.x, next.boards.b!.y], [0, 420]);
  });

  it('says so when the artboards are already tidy', () => {
    const canvas = canvasWith({ a: at(0, 0), b: at(480, 0) });
    assert.equal(tidyBoards(canvas, ['a', 'b'], noteBounds), null);
  });

  it('is blocked when an artboard would land on one that is not selected', () => {
    const canvas = canvasWith({ a: at(0, 0), b: at(1200, 0), other: at(450, 0, 200, 200) });
    assert.equal(tidyBoards(canvas, ['a', 'b'], noteBounds), 'blocked');
  });

  it('moves a note that sits by an artboard along with it, and gives room for its text', () => {
    const canvas = canvasWith({ a: at(0, 0), b: at(1000, 0) }, { n: { x: 1000, y: 320, text: 'by b' }, far: { x: 3000, y: 3000, text: 'away' } });
    const result = tidyBoards(canvas, ['a', 'b'], noteBounds);
    assert.ok(result && result !== 'blocked');
    assert.deepEqual(result.boards.b, { x: 480, y: 0 });
    assert.deepEqual(result.notes.n, { x: 480, y: 320 });
    assert.equal(result.notes.far, undefined);
  });

  it('keeps the room of a line drawn between two artboards', () => {
    const canvas = canvasWith({ a: at(0, 0), b: at(800, 0) }, { link: { x: 400, y: 150, kind: 'arrow', points: [[0, 0], [400, 0]] } });
    assert.equal(tidyBoards(canvas, ['a', 'b'], noteBounds), null);
  });
});

describe('move to a page', () => {
  const pages = [
    { id: 'p1', name: 'Page 1' },
    { id: 'p2', name: 'Page 2' },
  ];

  it('lands where it was on an empty page', () => {
    const canvas = canvasWith({ a: at(100, 100) }, {}, pages);
    assert.equal(pageMoveShift(canvas, ['a'], [], 'p2', noteBounds), 0);
    const next = moveToPage(canvas, ['a'], [], 'p2', noteBounds);
    assert.deepEqual(next.boards.a, { ...at(100, 100), page: 'p2' });
  });

  it('shifts right past what already sits in its band there', () => {
    const canvas = canvasWith({ a: at(100, 100), there: { ...at(0, 0, 600, 300), page: 'p2' }, below: { ...at(0, 2000, 3000, 300), page: 'p2' } }, {}, pages);
    assert.equal(pageMoveShift(canvas, ['a'], [], 'p2', noteBounds), 660);
    const next = moveToPage(canvas, ['a'], [], 'p2', noteBounds);
    assert.equal(next.boards.a!.x, 760);
  });

  it('takes moved notes out of groups shared with notes that stay', () => {
    const canvas = canvasWith({ a: at(0, 0) }, { m: { x: 0, y: 400, text: 'm', groups: ['g', 'h'] }, s: { x: 300, y: 400, text: 's', groups: ['g'] } }, pages);
    const next = moveToPage(canvas, ['a'], ['m'], 'p2', noteBounds);
    assert.deepEqual(next.notes.m!.groups, ['h']);
    assert.equal(next.notes.m!.page, 'p2');
    assert.deepEqual(next.notes.s!.groups, ['g']);
  });

  it('knows which page undo and redo of a move show, also for a page the move made', () => {
    const canvas = canvasWith({ a: at(0, 0), b: { ...at(0, 0), page: 'p2' } }, {}, pages);
    const added = { ...canvas, pages: [...pages, { id: 'p3', name: 'Page 3' }] };
    assert.deepEqual(pagesOfMove(canvas, moveToPage(added, ['a'], [], 'p3', noteBounds)), { undo: 'p1', redo: 'p3' });
    assert.deepEqual(pagesOfMove(canvas, moveToPage(canvas, [], ['n'], 'p2', noteBounds)), null);
    const noted = canvasWith({}, { n: { x: 0, y: 0, text: 'n', page: 'p2' } }, pages);
    assert.deepEqual(pagesOfMove(noted, moveToPage(noted, [], ['n'], 'p1', noteBounds)), { undo: 'p2', redo: 'p1' });
    assert.equal(pagesOfMove(canvas, { ...canvas, boards: { ...canvas.boards, a: at(50, 0) } }), null);
    const single = canvasWith({ a: at(0, 0) }, {}, []);
    assert.deepEqual(pagesOfMove(single, moveToPage({ ...single, pages }, ['a'], [], 'p2', noteBounds)), { undo: 'p1', redo: 'p2' });
  });
});
