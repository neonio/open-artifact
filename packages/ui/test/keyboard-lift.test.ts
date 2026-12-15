import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LIFT_ROOM_MIN_PX, popupLift } from '../src/keyboard-lift.ts';

describe('a popup over an on-screen keyboard', () => {
  it('moves up to end just above the keyboard, and fits the room left there', () => {
    assert.deepEqual(popupLift({ offset: 0, visible: 400 }, 600), { lift: 208, room: 384 });
  });

  it('stays put when it already ends above the keyboard', () => {
    assert.deepEqual(popupLift({ offset: 0, visible: 400 }, 300), { lift: 0, room: 384 });
  });

  it('counts a scrolled visual viewport, and is never held very short', () => {
    assert.deepEqual(popupLift({ offset: 100, visible: 400 }, 600), { lift: 108, room: 384 });
    assert.equal(popupLift({ offset: 0, visible: 60 }, 200).room, LIFT_ROOM_MIN_PX);
  });
});
