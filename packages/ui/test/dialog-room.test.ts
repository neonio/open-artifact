/** A dialog's room around an on-screen keyboard, and keeping the focused field in view. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DIALOG_EDGE_PX, DIALOG_ROOM_MIN_PX, dialogPlacement, fieldScrollDelta } from '../src/dialog-room.ts';

describe('dialogPlacement', () => {
  it('centres the dialog in what the keyboard leaves, clear of both safe areas', () => {
    const placed = dialogPlacement({ offset: 20, visible: 400 });
    assert.ok(placed);
    assert.match(placed.top, /^calc\(220px \+ calc\(8px \+ env\(safe-area-inset-top, 0px\)\) \/ 2 - max\(8px, env\(safe-area-inset-bottom, 0px\)\) \/ 2\)$/);
    assert.match(placed.maxHeight, /^calc\(400px - calc\(8px \+ env\(safe-area-inset-top, 0px\)\) - max\(8px, env\(safe-area-inset-bottom, 0px\)\)\)$/);
  });

  it('leaves the dialog alone without a keyboard, or with too little room', () => {
    assert.equal(dialogPlacement(null), undefined);
    assert.equal(dialogPlacement({ offset: 0, visible: DIALOG_ROOM_MIN_PX - 1 }), undefined);
  });
});

describe('fieldScrollDelta', () => {
  const scroller = { top: 100, bottom: 300 };
  const none = { top: 0, bottom: 0 };

  it('scrolls a field below the room up into view, with a margin', () => {
    assert.equal(fieldScrollDelta(scroller, { top: 290, bottom: 320 }, none), 20 + DIALOG_EDGE_PX);
  });

  it('scrolls a field above the room down into view', () => {
    assert.equal(fieldScrollDelta(scroller, { top: 80, bottom: 110 }, none), -(20 + DIALOG_EDGE_PX));
  });

  it('counts the scroller’s scroll padding as covered', () => {
    assert.equal(fieldScrollDelta(scroller, { top: 250, bottom: 280 }, { top: 0, bottom: 40 }), 20 + DIALOG_EDGE_PX);
    assert.equal(fieldScrollDelta(scroller, { top: 120, bottom: 150 }, { top: 30, bottom: 0 }), -(10 + DIALOG_EDGE_PX));
  });

  it('never pushes the field’s other edge out of view', () => {
    assert.equal(fieldScrollDelta(scroller, { top: 110, bottom: 302 }, none), 2 + DIALOG_EDGE_PX);
    assert.equal(fieldScrollDelta(scroller, { top: 104, bottom: 310 }, none), 4);
    assert.equal(fieldScrollDelta(scroller, { top: 96, bottom: 297 }, none), -3);
    assert.equal(fieldScrollDelta(scroller, { top: 90, bottom: 310 }, none), 0);
  });

  it('leaves a field that shows already', () => {
    assert.equal(fieldScrollDelta(scroller, { top: 150, bottom: 200 }, none), 0);
  });
});
