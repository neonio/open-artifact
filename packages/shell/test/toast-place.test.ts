/**
 * The Shell's toasts over a page that says where they go: in the page's column, under its notices, as wide as the
 * page's toasts, kept on screen.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { besidePanel, toastColumn } from '../src/lib/toast-place.ts';

/** A 1280 by 800 window; the frame fills it under a 48px bar. */
const view = { width: 1280, height: 800 };
const frame = { left: 0, top: 48, right: 1280, bottom: 800 };

describe('the Shell\'s toasts in the page\'s column', () => {
  it('hang from the place, measured from the frame\'s top, their end on the column\'s, 360px wide', () => {
    assert.deepEqual(toastColumn({ top: 172, end: 12 }, frame, view, false), { top: 220, end: 12, width: 360, room: 800 - 16 - 220 });
  });

  it('count the end from the frame\'s end side when the frame stops short of the window\'s', () => {
    assert.equal(toastColumn({ top: 60, end: 12 }, { ...frame, right: 900 }, view, false).end, 380 + 12);
  });

  it('count the end from the left in a right-to-left page', () => {
    assert.equal(toastColumn({ top: 60, end: 12 }, { ...frame, left: 240 }, view, true).end, 240 + 12);
  });

  it('narrow with a narrow frame, down to 160px', () => {
    assert.equal(toastColumn({ top: 60, end: 12 }, { ...frame, right: 300 }, view, false).width, 300 - 12 - 16);
    assert.equal(toastColumn({ top: 60, end: 12 }, { ...frame, right: 120 }, view, false).width, 160);
  });

  it('keep the least room above the foot, moving up from a place lower than that leaves', () => {
    const low = toastColumn({ top: 740, end: 12 }, frame, view, false);
    assert.equal(low.top, 800 - 16 - 48);
    assert.equal(low.room, 48);
    // Not above the frame's top, however short it is.
    assert.equal(toastColumn({ top: 10, end: 12 }, { ...frame, bottom: 80 }, view, false).top, 48);
  });

  it('keep within the window when the frame reaches past its foot', () => {
    assert.equal(toastColumn({ top: 60, end: 12 }, { ...frame, bottom: 1200 }, view, false).room, 800 - 16 - 108);
  });
});

describe('the Shell\'s toasts beside its Share panel', () => {
  const column = toastColumn({ top: 60, end: 12 }, frame, view, false);
  // The Share panel hangs from the bar's end, over the frame's top.
  const panel = { left: 600, top: 50, right: 1060, bottom: 400 };

  it('stay where they are when the panel does not cover them', () => {
    assert.equal(besidePanel(column, 0, { ...panel, bottom: 100 }, frame, view, false), column);
    assert.equal(besidePanel(column, 0, { ...panel, right: 900 }, frame, view, false), column);
    assert.equal(besidePanel(column, 0, { left: 0, top: 0, right: 0, bottom: 0 }, frame, view, false), column);
  });

  it('move beside it toward the start, keeping their top and room', () => {
    assert.deepEqual(besidePanel(column, 0, panel, frame, view, false), { ...column, end: 1280 - 600 + 16, width: 360 });
  });

  it('narrow to the room beside it, and go back to the corner with less than 240px there', () => {
    assert.equal(besidePanel(column, 0, { ...panel, left: 320 }, frame, view, false)?.width, 320 - 16 - 16);
    assert.equal(besidePanel(column, 0, { ...panel, left: 250 }, frame, view, false), null);
  });

  it('count a panel that reaches down over the toasts they hold', () => {
    const low = { ...panel, top: column.top + 100 };
    assert.equal(besidePanel(column, 40, low, frame, view, false), column);
    assert.notEqual(besidePanel(column, 120, low, frame, view, false), column);
  });

  it('move toward the right in a right-to-left page', () => {
    const rtl = toastColumn({ top: 60, end: 12 }, frame, view, true);
    assert.equal(besidePanel(rtl, 0, { left: 220, top: 50, right: 680, bottom: 400 }, frame, view, true)?.end, 680 + 16);
  });
});
