import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CARD_HEADER, cardBesideMarks, clearHeader, headerClear, leastCovering, overlapArea } from '../src/collab/card-place.ts';

const card = { width: 300, height: 200 };
const base = { card, gap: 12, edge: 8, viewport: { width: 1200, height: 800 } };

describe('a card beside its marks', () => {
  it('goes right of the marks, level with the pin, when it fits there', () => {
    const marks = { left: 100, top: 100, width: 400, height: 150 };
    assert.deepEqual(cardBesideMarks({ ...base, marks, pin: { left: 100, top: 100 } }), { left: 512, top: 100 });
  });

  it('goes left of the marks when the right has no room', () => {
    const marks = { left: 700, top: 100, width: 400, height: 150 };
    assert.deepEqual(cardBesideMarks({ ...base, marks, pin: { left: 700, top: 100 } }), { left: 388, top: 100 });
  });

  it('goes below, keeping its left level with the pin, when only below fits', () => {
    const marks = { left: 100, top: 100, width: 1000, height: 300 };
    assert.deepEqual(cardBesideMarks({ ...base, marks, pin: { left: 100, top: 100 } }), { left: 100, top: 412 });
  });

  it('goes above when below would cover a toolbar', () => {
    const marks = { left: 100, top: 300, width: 1000, height: 250 };
    const toolbar = { left: 300, top: 740, width: 400, height: 44 };
    assert.deepEqual(cardBesideMarks({ ...base, marks, pin: { left: 100, top: 300 }, avoid: [toolbar] }), { left: 100, top: 88 });
    assert.deepEqual(cardBesideMarks({ ...base, marks, pin: { left: 100, top: 300 } }), { left: 100, top: 562 }, 'without the toolbar, below fits');
  });

  it('finds no place when the marks fill the view, and then the card covers the least of them', () => {
    const marks = { left: 50, top: 50, width: 1100, height: 700 };
    assert.equal(cardBesideMarks({ ...base, marks, pin: { left: 50, top: 50 } }), null);
    const right = { left: 100, top: 50 };
    const left = { left: 850, top: 50 };
    const partly = { left: 50, top: 50, width: 800, height: 700 };
    assert.deepEqual(leastCovering([right, left], card, partly), left);
    assert.deepEqual(leastCovering([right, left], card, marks), right, 'a tie keeps the usual place');
  });

  it('measures shared area', () => {
    assert.equal(overlapArea({ left: 0, top: 0, width: 10, height: 10 }, { left: 5, top: 5, width: 10, height: 10 }), 25);
    assert.equal(overlapArea({ left: 0, top: 0, width: 10, height: 10 }, { left: 10, top: 0, width: 10, height: 10 }), 0);
  });

  it('stays below a bar across the top, as a zoomed-in canvas puts the marks under it', () => {
    // The marks fill the left of the view; right of them the card would sit level with a pin near the top.
    const marks = { left: 40, top: 150, width: 800, height: 300 };
    const bands = { top: 48, bottom: 64 };
    const at = cardBesideMarks({ ...base, marks, pin: { left: 40, top: 10 }, bands });
    assert.deepEqual(at, { left: 852, top: 56 });
    assert.deepEqual(cardBesideMarks({ ...base, marks, pin: { left: 40, top: 10 } }), { left: 852, top: 10 }, 'without the band it goes to the top');
  });

  it('keeps off a bar box, such as a zoom bar in the corner', () => {
    const marks = { left: 40, top: 150, width: 800, height: 300 };
    const zoom = { left: 1000, top: 8, width: 190, height: 40 };
    const at = cardBesideMarks({ ...base, marks, pin: { left: 40, top: 10 }, avoid: [zoom] })!;
    assert.equal(overlapArea({ ...at, ...card }, zoom), 0);
  });

  it('moves a fallback place down until its header shows', () => {
    const viewport = { width: 1200, height: 800 };
    const zoom = { left: 900, top: 10, width: 290, height: 40 };
    const at = clearHeader({ left: 880, top: 8 }, card, { viewport, avoid: [zoom], bands: { top: 0 }, edge: 8 });
    assert.deepEqual(at, { left: 880, top: 58 });
    assert.ok(headerClear(at, card, { viewport, avoid: [zoom] }));
    assert.ok(!headerClear({ left: 880, top: 8 }, card, { viewport, avoid: [zoom] }));
  });

  it('never leaves the header under a bar, even when the marks fill the view', () => {
    const marks = { left: 50, top: 50, width: 1100, height: 700 };
    const bars = { viewport: base.viewport, bands: { top: 48, bottom: 64 }, avoid: [], edge: 8 };
    const at = leastCovering([{ left: 100, top: 8 }, { left: 850, top: 8 }], card, marks, bars);
    assert.ok(at.top >= 56, `top ${at.top}`);
    assert.ok(headerClear(at, card, bars));
  });

  it('keeps the header on screen when the card is taller than the room', () => {
    const tall = { width: 300, height: 900 };
    const at = clearHeader({ left: 100, top: 300 }, tall, { viewport: base.viewport, bands: { top: 48 }, edge: 8 });
    assert.equal(at.top, 56);
    assert.ok(at.top + CARD_HEADER <= base.viewport.height);
  });
});
