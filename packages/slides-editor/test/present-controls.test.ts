import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CONTROLS_IDLE_MS,
  CONTROLS_LINGER_MS,
  EXIT_LABEL,
  FOCUS_PRESS_MS,
  controlsHideAt,
  fullscreenLabel,
  isFocusingPress,
  notesAtStart,
  notesBlocked,
  notesToggle,
  notesToggleLabel,
  resetClock,
  speakerRows,
  toggleClock,
  type NotesState,
} from '../src/lib/present-controls.ts';

describe('show controls timing', () => {
  it('hides 1800 ms after the last move', () => {
    assert.equal(CONTROLS_IDLE_MS, 1800);
    assert.equal(controlsHideAt(0, 1000, CONTROLS_IDLE_MS), 2800);
    assert.equal(controlsHideAt(2800, 2000, CONTROLS_IDLE_MS), 3800);
  });

  it('keeps a 6000 ms linger as a floor that moves cannot cut short', () => {
    assert.equal(CONTROLS_LINGER_MS, 6000);
    const linger = controlsHideAt(0, 1000, CONTROLS_LINGER_MS);
    assert.equal(linger, 7000);
    assert.equal(controlsHideAt(linger, 1500, CONTROLS_IDLE_MS), 7000);
    assert.equal(controlsHideAt(linger, 6500, CONTROLS_IDLE_MS), 8300);
  });
});

describe('focusing press', () => {
  const press = { pointerType: 'mouse', fullscreen: false, hasFocus: true, sinceFocus: 5000 };

  it('only focuses while the window is unfocused or just focused', () => {
    assert.equal(isFocusingPress(press), false);
    assert.equal(isFocusingPress({ ...press, hasFocus: false }), true);
    assert.equal(isFocusingPress({ ...press, sinceFocus: FOCUS_PRESS_MS - 1 }), true);
    assert.equal(isFocusingPress({ ...press, sinceFocus: FOCUS_PRESS_MS }), false);
  });

  it('never applies in full screen or to touch and pen', () => {
    assert.equal(isFocusingPress({ ...press, hasFocus: false, fullscreen: true }), false);
    assert.equal(isFocusingPress({ ...press, hasFocus: false, pointerType: 'touch' }), false);
    assert.equal(isFocusingPress({ ...press, sinceFocus: 10, pointerType: 'pen' }), false);
  });
});

describe('speaker-notes toggle', () => {
  const base: NotesState = { notes: 'off', screenStarted: true, fullscreen: true, enteringFullscreen: false, coarse: false };

  it('closes what is open', () => {
    assert.equal(notesToggle({ ...base, notes: 'window' }), 'close-window');
    assert.equal(notesToggle({ ...base, notes: 'panel' }), 'hide-panel');
  });

  it('opens the pop-up from full screen and from a window', () => {
    assert.equal(notesToggle(base), 'open-window');
    assert.equal(notesToggle({ ...base, screenStarted: false, fullscreen: false }), 'open-window');
  });

  it('docks on touch or while full screen is coming, in a full-screen show only', () => {
    assert.equal(notesToggle({ ...base, coarse: true }), 'show-panel');
    assert.equal(notesToggle({ ...base, fullscreen: false, enteringFullscreen: true }), 'show-panel');
    assert.equal(notesToggle({ ...base, screenStarted: false, coarse: true }), 'none');
    assert.equal(notesToggle({ ...base, screenStarted: false, fullscreen: false, enteringFullscreen: true }), 'none');
  });

  it('starts with a pop-up except on touch screens', () => {
    assert.equal(notesAtStart(true, false), 'open-window');
    assert.equal(notesAtStart(false, false), 'open-window');
    assert.equal(notesAtStart(true, true), 'show-panel');
    assert.equal(notesAtStart(false, true), 'none');
  });

  it('docks a blocked pop-up only in a full-screen show', () => {
    assert.deepEqual(notesBlocked(true, true), {
      notes: 'panel',
      toast: 'Couldn’t open a notes window here (no pop-ups, or one was blocked), so the notes are below the slide.',
    });
    assert.deepEqual(notesBlocked(true, false), { notes: 'panel', toast: null });
    const windowed = { notes: 'off', toast: 'Couldn’t open speaker notes. Pop-ups are blocked or not supported here.' };
    assert.deepEqual(notesBlocked(false, true), windowed);
    assert.deepEqual(notesBlocked(false, false), windowed);
  });

  it('labels the toggle', () => {
    const state = { notes: 'off' as const, fullscreen: true, coarse: false, blockedBefore: false };
    assert.equal(notesToggleLabel(state), 'Show speaker notes (if full screen ends, click the slide to return)');
    assert.equal(notesToggleLabel({ ...state, fullscreen: false }), 'Show speaker notes');
    assert.equal(notesToggleLabel({ ...state, coarse: true }), 'Show speaker notes');
    assert.equal(notesToggleLabel({ ...state, blockedBefore: true }), 'Show speaker notes');
    assert.equal(notesToggleLabel({ ...state, notes: 'window' }), 'Close speaker notes window');
    assert.equal(notesToggleLabel({ ...state, notes: 'panel' }), 'Hide speaker notes');
  });
});

describe('pager pill labels', () => {
  it('labels full screen and exit', () => {
    assert.equal(fullscreenLabel({ fullscreen: true, denied: false }), 'Exit full screen (F)');
    assert.equal(fullscreenLabel({ fullscreen: false, denied: false }), 'Full screen (F)');
    assert.equal(fullscreenLabel({ fullscreen: false, denied: true }), 'Full screen isn’t available here');
    assert.equal(EXIT_LABEL, 'Exit (Esc)');
  });
});

describe('in-page speaker view rows', () => {
  it('drops thumbnails under 440 px and the neighbour row under 200 px', () => {
    assert.deepEqual(speakerRows(600), { thumbs: true, nav: true });
    assert.deepEqual(speakerRows(440), { thumbs: true, nav: true });
    assert.deepEqual(speakerRows(439), { thumbs: false, nav: true });
    assert.deepEqual(speakerRows(200), { thumbs: false, nav: true });
    assert.deepEqual(speakerRows(199), { thumbs: false, nav: false });
  });
});

describe('show clock', () => {
  it('pauses, then runs on from where it stopped', () => {
    const paused = toggleClock({ startedAt: 1000, pausedAt: null }, 5000);
    assert.deepEqual(paused, { startedAt: 1000, pausedAt: 5000 });
    // Paused for 3 s: the start moves on by as much, so the elapsed time is still 4 s.
    assert.deepEqual(toggleClock(paused, 8000), { startedAt: 4000, pausedAt: null });
  });

  it('resets to zero and keeps a paused clock paused', () => {
    assert.deepEqual(resetClock({ startedAt: 1000, pausedAt: null }, 9000), { startedAt: 9000, pausedAt: null });
    assert.deepEqual(resetClock({ startedAt: 1000, pausedAt: 4000 }, 9000), { startedAt: 9000, pausedAt: 9000 });
  });
});
