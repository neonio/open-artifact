/** Tests of Safari's pinch on the board: the zoom follows the pinch's scale from where it began. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSafariPinch } from '../src/services/viewport.ts';

describe('createSafariPinch', () => {
  it('follows the scale from the zoom the pinch began at', () => {
    const pinch = createSafariPinch();
    pinch.start(0, 0.5);
    assert.equal(pinch.change(10, 1.5, 0.5, false), 0.75);
    // The scale is from the start, so the zoom it is at now does not compound it.
    assert.equal(pinch.change(20, 2, 0.75, false), 1);
    assert.equal(pinch.change(30, 2, 1, false), null, 'no change, no zoom');
  });

  it('zooms nothing while fingers are down, and carries on from there once they lift', () => {
    const pinch = createSafariPinch();
    pinch.start(0, 1);
    assert.equal(pinch.change(10, 2, 1.8, true), null);
    const zoom = pinch.change(20, 2.2, 1.8, false);
    assert.ok(zoom !== null && Math.abs(zoom - 1.98) < 1e-12, `zoom ${zoom}`);
  });

  it('ignores a change before the start, after the end, or with no usable scale', () => {
    const pinch = createSafariPinch();
    assert.equal(pinch.change(0, 2, 1, false), null);
    pinch.start(10, 1);
    assert.equal(pinch.change(20, Number.NaN, 1, false), null);
    assert.equal(pinch.change(30, 0, 1, false), null);
    pinch.end();
    assert.equal(pinch.change(40, 2, 1, false), null);
  });

  it('holds the wheel during the pinch, up to a second after its last event', () => {
    const pinch = createSafariPinch();
    assert.equal(pinch.holdsWheel(0), false);
    pinch.start(100, 1);
    assert.equal(pinch.holdsWheel(150), true);
    pinch.change(600, 1.2, 1, false);
    assert.equal(pinch.holdsWheel(1600), true);
    assert.equal(pinch.holdsWheel(1601), false, 'a pinch whose end never came lets the wheel go');
    pinch.end();
    assert.equal(pinch.holdsWheel(700), false);
  });
});
