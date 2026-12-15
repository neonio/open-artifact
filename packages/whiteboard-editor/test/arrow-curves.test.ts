/** Tests of how new arrows take the arrow tray's shape, follow a drawn curve, and curve with Alt and Up or Down. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { curvedBowMessage, keptBow, keyedBow, newArrowLabel, trailBow } from '../src/lib/arrow-bow.ts';
import { draftArrowLook } from '../src/lib/arrow-draft.ts';
import { itemHintTexts } from '../src/lib/item-hints.ts';

const across = { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } };
const upright = { a: { x: 0, y: 0 }, b: { x: 0, y: 100 } };

describe('new arrows from the arrow tray', () => {
  it('keeps a bow straight, at least 0.05 when curved, to two decimals', () => {
    assert.equal(keptBow(0), 0);
    assert.equal(keptBow(0.03), 0.05);
    assert.equal(keptBow(-0.01), -0.05);
    assert.equal(keptBow(0.234), 0.23);
    assert.equal(keptBow(-0.226), -0.23);
  });

  it('names the undo step after the shape unless the arrow is routed', () => {
    assert.equal(newArrowLabel(true, 'elbow'), 'Connect');
    assert.equal(newArrowLabel(false, 'elbow'), 'Draw arrow');
    assert.equal(newArrowLabel(false, 'straight'), 'Draw arrow straight');
    assert.equal(newArrowLabel(true, 'curved'), 'Connect curved');
  });
});

describe('a curve following the drag', () => {
  it('draws the plain curve for a straight drag, and its other side for a faint lean the other way', () => {
    assert.equal(trailBow([0, 0, 50, 0, 100, 0], -0.22), -0.22);
    assert.equal(trailBow([0, 0, 50, 2, 100, 0], 0.22), 0.22);
  });

  it('moves a quarter of the way to three times the lean, at most 0.7', () => {
    assert.ok(Math.abs(trailBow([0, 0, 50, 20, 100, 0], -0.22) - (-0.22 + (0.6 + 0.22) * 0.25)) < 1e-9);
    assert.equal(trailBow([0, 0, 50, 50, 100, 0], 0.7), 0.7);
    assert.equal(trailBow([0, 0, 50, -50, 100, 0], -0.7), -0.7);
  });

  it('counts only the points over the middle of the chord', () => {
    assert.equal(trailBow([0, 0, 2, 40, 98, 40, 100, 0], -0.22), -0.22);
  });
});

describe('Alt with Up or Down', () => {
  it('curves an arrow running across up with Up, down with Down', () => {
    assert.equal(keyedBow(0, true, false, across.a, across.b), -0.1);
    assert.equal(keyedBow(0, false, true, across.a, across.b), 0.02);
    assert.equal(curvedBowMessage(-0.1, across.a, across.b), 'Curved up 10%');
    assert.equal(curvedBowMessage(0.22, across.a, across.b), 'Curved down 22%');
  });

  it('curves an arrow running up and down to the left with Up', () => {
    assert.equal(keyedBow(0, true, false, upright.a, upright.b), 0.1);
    assert.equal(curvedBowMessage(0.3, upright.a, upright.b), 'Curved left 30%');
    assert.equal(curvedBowMessage(-0.3, upright.a, upright.b), 'Curved right 30%');
  });

  it('stops at straight when it crosses over, and at the most', () => {
    assert.equal(keyedBow(-0.1, false, false, across.a, across.b), 0);
    assert.equal(keyedBow(0.05, true, false, across.a, across.b), 0);
    assert.equal(keyedBow(-1.45, true, false, across.a, across.b), -1.5);
    assert.equal(curvedBowMessage(-1.5, across.a, across.b), 'Curved up 150%, the most');
  });

  it('hints at the keys on a straight or curved arrow', () => {
    assert.equal(itemHintTexts().bend, 'Press Alt or Option with Up or Down to curve it.');
  });
});

describe('the arrow being drawn', () => {
  it('is straight without a bow, curved with one, at its weight', () => {
    const straight = draftArrowLook({ x: 0, y: 0 }, { x: 100, y: 0 }, 0, undefined);
    assert.equal(straight.line, 'M 0 0 L 100 0');
    assert.equal(straight.width, 3);
    assert.ok(straight.head !== undefined);
    const curved = draftArrowLook({ x: 0, y: 0 }, { x: 100, y: 0 }, -0.22, 6);
    assert.match(curved.line, / Q /);
    assert.equal(curved.width, 6);
  });

  it('has no head until it is longer than one', () => {
    assert.equal(draftArrowLook({ x: 0, y: 0 }, { x: 5, y: 0 }, undefined, undefined).head, undefined);
  });
});
