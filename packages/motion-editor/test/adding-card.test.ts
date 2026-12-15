import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addingCardSpot, cardTakesDialog } from '../src/timeline/adding-card.ts';

const spans = [
  { key: 'a', left: 0, width: 100 },
  { key: 'b', left: 100, width: 50 },
  { key: 'b', left: 150, width: 50 },
  { key: 'c', left: 200, width: 80 },
];

describe('the card of a video being added', () => {
  it('goes right after the last part of the scene it follows, as wide as its part', () => {
    assert.deepEqual(addingCardSpot(spans, 'b', 3, 10), { from: 3, left: 200, width: 30 });
  });

  it('goes at the end when it follows no scene, or one no longer there', () => {
    assert.deepEqual(addingCardSpot(spans, null, 2, 10), { from: 4, left: 280, width: 20 });
    assert.deepEqual(addingCardSpot(spans, 'gone', 2, 10), { from: 4, left: 280, width: 20 });
  });

  it('is not shown without cards or length', () => {
    assert.equal(addingCardSpot([], null, 2, 10), null);
    assert.equal(addingCardSpot(spans, 'a', 0, 10), null);
  });
});

describe('the add dialog sitting on the card', () => {
  const window = { left: 0, right: 500, width: 500 };
  it('needs the card wholly in view and wide enough', () => {
    assert.equal(cardTakesDialog({ left: 10, right: 110, width: 100 }, window, 96), true);
    assert.equal(cardTakesDialog({ left: 10, right: 90, width: 80 }, window, 96), false);
    assert.equal(cardTakesDialog({ left: 450, right: 550, width: 100 }, window, 96), false);
    assert.equal(cardTakesDialog({ left: -5, right: 95, width: 100 }, window, 96), false);
  });
});
