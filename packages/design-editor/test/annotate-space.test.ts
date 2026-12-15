import assert from 'node:assert/strict';
import { it } from 'node:test';
import { artboardAt, placeOfSpace, sameDesignSpace, spaceOfPlace } from '../src/lib/annotate-space.ts';

const main = { x: 0, y: 0, w: 880.4, h: 560 };

it('keeps marks in an artboard\'s pixels by its file, or in the canvas of a page', () => {
  const board = spaceOfPlace({ kind: 'artboard', board: 'Main.dc.html' }, 'shop', main);
  assert.deepEqual(board, { kind: 'artboard', unit: 'px', width: 880, height: 560, at: { artboard: 'Main.dc.html', page: 'shop' } });
  assert.deepEqual(spaceOfPlace({ kind: 'artboard', board: 'Main.dc.html' }, null, main).at, { artboard: 'Main.dc.html' });
  assert.deepEqual(spaceOfPlace({ kind: 'canvas' }, 'shop', undefined), { kind: 'canvas', unit: 'px', at: { page: 'shop' } });
  assert.deepEqual(spaceOfPlace({ kind: 'canvas' }, null, undefined), { kind: 'canvas', unit: 'px' });
  assert.deepEqual(placeOfSpace(board), { kind: 'artboard', board: 'Main.dc.html' });
  assert.deepEqual(placeOfSpace({ kind: 'canvas', unit: 'px' }), { kind: 'canvas' });
  // A slide's or a film's space is not Design's.
  assert.equal(placeOfSpace({ kind: 'slide', unit: 'px', at: { slide: 'cover' } }), null);
});

it('takes one artboard resized, or one page\'s canvas, as the same space', () => {
  const a = spaceOfPlace({ kind: 'artboard', board: 'Main.dc.html' }, null, main);
  const resized = spaceOfPlace({ kind: 'artboard', board: 'Main.dc.html' }, null, { ...main, w: 1200 });
  assert.ok(sameDesignSpace(a, resized));
  assert.equal(sameDesignSpace(a, spaceOfPlace({ kind: 'artboard', board: 'Card.dc.html' }, null, main)), false);
  assert.equal(sameDesignSpace(a, spaceOfPlace({ kind: 'canvas' }, null, undefined)), false);
  assert.ok(sameDesignSpace(spaceOfPlace({ kind: 'canvas' }, 'p1', undefined), spaceOfPlace({ kind: 'canvas' }, 'p1', undefined)));
  assert.equal(sameDesignSpace(spaceOfPlace({ kind: 'canvas' }, 'p1', undefined), spaceOfPlace({ kind: 'canvas' }, 'p2', undefined)), false);
});

it('picks the topmost shown artboard under a press, and the canvas between them', () => {
  const boards = { 'Main.dc.html': main, 'Over.dc.html': { x: 800, y: 100, w: 300, h: 200 }, 'Hidden.dc.html': { x: 0, y: 0, w: 2000, h: 2000 } };
  const shown = ['Main.dc.html', 'Over.dc.html'];
  assert.equal(artboardAt(boards, shown, { x: 100, y: 100 }), 'Main.dc.html');
  assert.equal(artboardAt(boards, shown, { x: 850, y: 150 }), 'Over.dc.html');
  assert.equal(artboardAt(boards, shown, { x: 1500, y: 150 }), null);
});
