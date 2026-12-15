/** Tests of what each wheel event of a stream does on the board. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createWheelGestureDecision, sidewaysWheel } from '../src/services/viewport.ts';

const scrolls = (): boolean => true;
const stays = (): boolean => false;

describe('createWheelGestureDecision', () => {
  it('pans a plain wheel and zooms with ⌘/Ctrl', () => {
    const wheel = createWheelGestureDecision();
    assert.equal(wheel.decide(0, false, true, stays), 'pan');
    assert.equal(wheel.decide(10, true, true, stays), 'zoom');
  });

  it('zooms a plain wheel with "Scroll to zoom" on', () => {
    const wheel = createWheelGestureDecision();
    assert.deepEqual([0, 10, 20].map((time) => wheel.decide(time, false, true, stays, true)), ['zoom', 'zoom', 'zoom']);
  });

  it('still lets a scrollable child scroll with "Scroll to zoom" on', () => {
    const wheel = createWheelGestureDecision();
    assert.equal(wheel.decide(0, false, true, scrolls, true), 'native');
    // The stream keeps its first decision; after a pause the next one decides anew.
    assert.equal(wheel.decide(10, false, true, stays, true), 'native');
    assert.equal(wheel.decide(1000, false, true, stays, true), 'zoom');
  });
});

describe('sidewaysWheel', () => {
  it('turns ⇧ with a mostly vertical wheel into a sideways pan', () => {
    assert.equal(sidewaysWheel({ shiftKey: true, deltaX: 0, deltaY: 40 }), true);
    assert.equal(sidewaysWheel({ shiftKey: true, deltaX: 3, deltaY: -40 }), true);
  });

  it('leaves a trackpad that already scrolls sideways, and a plain wheel, as they are', () => {
    assert.equal(sidewaysWheel({ shiftKey: true, deltaX: 40, deltaY: 0 }), false);
    assert.equal(sidewaysWheel({ shiftKey: true, deltaX: 30, deltaY: 30 }), false);
    assert.equal(sidewaysWheel({ shiftKey: false, deltaX: 0, deltaY: 40 }), false);
  });
});
