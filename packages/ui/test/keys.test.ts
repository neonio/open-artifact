import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { scrollStanding, scrollsOverflow } from '../src/focusables.ts';
import {
  blocksEarlyPress,
  EARLY_PRESS_MAX_MS,
  EARLY_PRESS_SETTLE_MS,
  earlyPressEnds,
  guardComposingKeys,
  guardHeldActivation,
  HELD_KEY_GUARD_MAX_MS,
  HELD_KEY_SETTLE_MS,
  isComposingKey,
  altEnterBreaksLine,
  isRepeatedActivation,
  preventRepeatedActivation,
  shortcutLetter,
  withRepeatGuard,
  type ComposingGuardEvent,
  type ComposingGuardWindow,
  type KeyGuardEvent,
  type KeyGuardWindow,
} from '../src/keys.ts';

/** A keydown-like event that records what was prevented. */
function keyEvent(key: string, init: { repeat?: boolean; type?: string; target?: unknown; currentTarget?: unknown } = {}) {
  const event = {
    key,
    repeat: init.repeat ?? false,
    type: init.type ?? 'keydown',
    target: init.target ?? 'row',
    currentTarget: init.currentTarget ?? init.target ?? 'row',
    defaultPrevented: false,
    stopped: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
    stopImmediatePropagation() {
      event.stopped = true;
    },
  };
  return event;
}

/** A window stand-in with real listeners and Node's (mocked) timers. */
function fakeWindow() {
  const listeners = new Set<{ type: string; listener: (event: KeyGuardEvent) => void }>();
  const win: KeyGuardWindow & { dispatch(event: KeyGuardEvent): void; count(): number } = {
    addEventListener(type, listener) {
      listeners.add({ type, listener });
    },
    removeEventListener(type, listener) {
      for (const entry of listeners) if (entry.type === type && entry.listener === listener) listeners.delete(entry);
    },
    setTimeout: (callback, ms) => setTimeout(callback, ms) as unknown as number,
    clearTimeout: (id) => clearTimeout(id),
    dispatch(event) {
      for (const entry of [...listeners]) if (entry.type === event.type) entry.listener(event);
    },
    count: () => listeners.size,
  };
  return win;
}

describe('repeat guard', () => {
  it('knows a held Enter or Space', () => {
    assert.equal(isRepeatedActivation({ key: 'Enter', repeat: true }), true);
    assert.equal(isRepeatedActivation({ key: ' ', repeat: true }), true);
    assert.equal(isRepeatedActivation({ key: 'Enter', repeat: false }), false);
    assert.equal(isRepeatedActivation({ key: 'ArrowDown', repeat: true }), false);
  });

  it('prevents only repeats on the control itself', () => {
    const first = keyEvent('Enter');
    preventRepeatedActivation(first);
    assert.equal(first.defaultPrevented, false);
    const repeat = keyEvent('Enter', { repeat: true });
    preventRepeatedActivation(repeat);
    assert.equal(repeat.defaultPrevented, true);
    const fromChild = keyEvent('Enter', { repeat: true, target: 'field', currentTarget: 'row' });
    preventRepeatedActivation(fromChild);
    assert.equal(fromChild.defaultPrevented, false);
  });

  it('still runs the wrapped handler', () => {
    const seen: boolean[] = [];
    const handler = withRepeatGuard((event: ReturnType<typeof keyEvent>) => seen.push(event.defaultPrevented));
    handler(keyEvent('Enter'));
    handler(keyEvent('Enter', { repeat: true }));
    assert.deepEqual(seen, [false, true]);
  });
});

describe('guardHeldActivation', () => {
  const inside = (target: unknown) => target === 'toast';

  it('swallows Enter outside until the key is released and settles', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const win = fakeWindow();
      guardHeldActivation(win, 'Enter', inside);
      const repeat = keyEvent('Enter', { repeat: true, target: 'delete-button' });
      win.dispatch(repeat);
      assert.equal(repeat.defaultPrevented, true);
      assert.equal(repeat.stopped, true);
      const letter = keyEvent('a', { target: 'delete-button' });
      win.dispatch(letter);
      assert.equal(letter.defaultPrevented, false);
      const inToast = keyEvent('Enter', { repeat: true, target: 'toast' });
      win.dispatch(inToast);
      assert.equal(inToast.defaultPrevented, false);
      win.dispatch(keyEvent('Enter', { type: 'keyup', target: 'delete-button' }));
      assert.equal(win.count(), 2);
      mock.timers.tick(HELD_KEY_SETTLE_MS);
      assert.equal(win.count(), 0);
      const later = keyEvent('Enter', { target: 'delete-button' });
      win.dispatch(later);
      assert.equal(later.defaultPrevented, false);
    } finally {
      mock.timers.reset();
    }
  });

  it('cancels a Space keyup outside, which would press a native button', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const win = fakeWindow();
      guardHeldActivation(win, ' ', inside);
      const up = keyEvent(' ', { type: 'keyup', target: 'delete-button' });
      win.dispatch(up);
      assert.equal(up.defaultPrevented, true);
    } finally {
      mock.timers.reset();
    }
  });

  it('ends on its own after the limit, or when asked', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const win = fakeWindow();
      guardHeldActivation(win, 'Enter', inside);
      mock.timers.tick(HELD_KEY_GUARD_MAX_MS);
      assert.equal(win.count(), 0);
      const end = guardHeldActivation(win, 'Enter', inside);
      assert.equal(win.count(), 2);
      end();
      assert.equal(win.count(), 0);
    } finally {
      mock.timers.reset();
    }
  });
});

describe('scrollsOverflow', () => {
  const box = { scrollWidth: 100, clientWidth: 100, scrollHeight: 400, clientHeight: 200, overflowX: 'auto', overflowY: 'auto' };

  it('is true when content overflows a scrolling axis', () => {
    assert.equal(scrollsOverflow(box), true);
    assert.equal(scrollsOverflow({ ...box, overflowY: 'scroll' }), true);
  });

  it('is false for hidden, clipped or visible overflow, and for a pixel of rounding', () => {
    assert.equal(scrollsOverflow({ ...box, overflowY: 'hidden' }), false);
    assert.equal(scrollsOverflow({ ...box, overflowY: 'clip' }), false);
    assert.equal(scrollsOverflow({ ...box, overflowY: 'visible' }), false);
    assert.equal(scrollsOverflow({ ...box, scrollHeight: 201 }), false);
  });
});

describe('scrollStanding', () => {
  const box = { scrollWidth: 100, clientWidth: 100, scrollHeight: 400, clientHeight: 200, overflowX: 'hidden', overflowY: 'auto', scrollTop: 0 };

  it('tells a box that fits from one with more below and one scrolled to its end', () => {
    assert.equal(scrollStanding({ ...box, scrollHeight: 200 }), 'none');
    assert.equal(scrollStanding(box), 'more');
    assert.equal(scrollStanding({ ...box, scrollTop: 199.5 }), 'end');
    assert.equal(scrollStanding({ ...box, overflowY: 'hidden' }), 'none');
  });
});

describe('isComposingKey', () => {
  it('is true while an input method composes, including the 229 key code Safari sends at its end', () => {
    assert.equal(isComposingKey({ isComposing: true, keyCode: 13 }), true);
    assert.equal(isComposingKey({ isComposing: false, keyCode: 229 }), true);
    assert.equal(isComposingKey({ isComposing: false, keyCode: 13 }), false);
    assert.equal(isComposingKey({}), false);
  });

  it('trusts isComposing on Android Chrome only for an Enter after Hangul', () => {
    const android = { navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile', platform: 'Linux armv81' } };
    const field = (value: string): EventTarget => Object.assign(new EventTarget(), { ownerDocument: { defaultView: android }, value, selectionStart: value.length });
    assert.equal(isComposingKey({ isComposing: true, keyCode: 13, key: 'Enter', target: field('abc')}), false);
    assert.equal(isComposingKey({ isComposing: true, keyCode: 13, key: 'Enter', target: field('안녕')}), true);
    assert.equal(isComposingKey({ isComposing: true, keyCode: 27, key: 'Escape', target: field('안녕')}), false);
    assert.equal(isComposingKey({ isComposing: false, keyCode: 229, key: 'Enter', target: field('abc')}), true);
  });

  it("takes the browser's event, not React's, which has no isComposing", () => {
    const reactEvent = { keyCode: 13, nativeEvent: { isComposing: true, keyCode: 13 } };
    // @ts-expect-error React's event would lose isComposing: a handler passes event.nativeEvent.
    assert.equal(isComposingKey(reactEvent), false);
    assert.equal(isComposingKey(reactEvent.nativeEvent), true);
  });
});

describe('altEnterBreaksLine', () => {
  const enter = { key: 'Enter', altKey: true, shiftKey: false, metaKey: false, ctrlKey: false };
  it('breaks the line on Alt+Enter only', () => {
    assert.equal(altEnterBreaksLine(enter), true);
    assert.equal(altEnterBreaksLine({ ...enter, metaKey: true }), false, '⌘⌥↩ does nothing');
    assert.equal(altEnterBreaksLine({ ...enter, ctrlKey: true }), false);
    assert.equal(altEnterBreaksLine({ ...enter, altKey: false }), false);
    assert.equal(altEnterBreaksLine({ ...enter, isComposing: true }), false);
  });
});

describe('shortcutLetter', () => {
  it('takes a Latin letter as typed, whatever key makes it', () => {
    assert.equal(shortcutLetter({ key: 'S', code: 'KeyS' }), 's');
    assert.equal(shortcutLetter({ key: 'o', code: 'KeyS' }), 'o', 'Dvorak keeps its own letters');
  });

  it('falls back to the physical key for other characters', () => {
    assert.equal(shortcutLetter({ key: 'ы', code: 'KeyS' }), 's');
    assert.equal(shortcutLetter({ key: 'ß', code: 'KeyS' }), 's', 'an Option-made symbol');
    assert.equal(shortcutLetter({ key: 'я' }), 'я', 'no code to go by');
  });

  it('lower-cases named keys', () => {
    assert.equal(shortcutLetter({ key: 'Escape', code: 'Escape' }), 'escape');
    assert.equal(shortcutLetter({ key: 'Enter', code: 'KeyE' }), 'enter');
  });
});

describe('early press guard', () => {
  const enter = { key: 'Enter', repeat: false, isTrusted: true };
  const space = { key: ' ', repeat: false, isTrusted: true };

  it('blocks Enter and Space until the dialog has been fully shown for a moment', () => {
    const times = { opened: 1000, shown: null };
    assert.equal(blocksEarlyPress(times, 1000, enter), true);
    assert.equal(blocksEarlyPress(times, 2500, space), true, 'still appearing');
    const shown = { opened: 1000, shown: 1150 };
    assert.equal(earlyPressEnds(shown), 1150 + EARLY_PRESS_SETTLE_MS);
    assert.equal(blocksEarlyPress(shown, 1150 + EARLY_PRESS_SETTLE_MS - 1, enter), true);
    assert.equal(blocksEarlyPress(shown, 1150 + EARLY_PRESS_SETTLE_MS, enter), false);
  });

  it('counts from opening when there is no transition, and never runs past the limit', () => {
    assert.equal(earlyPressEnds({ opened: 500, shown: 500 }), 500 + EARLY_PRESS_SETTLE_MS);
    assert.equal(earlyPressEnds({ opened: 500, shown: null }), 500 + EARLY_PRESS_MAX_MS);
    assert.equal(earlyPressEnds({ opened: 500, shown: 500 + EARLY_PRESS_MAX_MS }), 500 + EARLY_PRESS_MAX_MS);
  });

  it('lets other keys and synthetic presses through, and always stops repeats', () => {
    const times = { opened: 0, shown: 0 };
    assert.equal(blocksEarlyPress(times, 10, { key: 'Escape', repeat: false, isTrusted: true }), false);
    assert.equal(blocksEarlyPress(times, 10, { key: 'Tab', repeat: false, isTrusted: true }), false);
    assert.equal(blocksEarlyPress(times, 10, { ...enter, isTrusted: false }), false);
    assert.equal(blocksEarlyPress(times, 10_000, { ...enter, repeat: true }), true);
    assert.equal(blocksEarlyPress(times, 10_000, enter), false);
  });
});

describe('composing key guard', () => {
  function fakeWindow() {
    const listeners: Array<(event: ComposingGuardEvent) => void> = [];
    const win: ComposingGuardWindow = {
      addEventListener: (_type, listener, capture) => {
        assert.equal(capture, true);
        listeners.push(listener);
      },
      removeEventListener: (_type, listener) => {
        listeners.splice(listeners.indexOf(listener), 1);
      },
    };
    const press = (key: string, init: { isComposing?: boolean; keyCode?: number; target?: unknown } = {}) => {
      let stopped = false;
      for (const listener of [...listeners]) listener({ key, isComposing: init.isComposing, keyCode: init.keyCode, target: init.target ?? null, stopImmediatePropagation: () => (stopped = true) });
      return stopped;
    };
    return { win, press, listeners };
  }
  const inside = (match: boolean) => ({ closest: (selector: string) => (match && selector === '.ProseMirror' ? {} : null) });

  it('stops Enter, Escape and Tab while an input method composes', () => {
    const { win, press } = fakeWindow();
    guardComposingKeys(win);
    assert.equal(press('Enter', { isComposing: true }), true);
    assert.equal(press('Escape', { keyCode: 229 }), true, 'Safari ends a composition with key code 229');
    assert.equal(press('Tab', { isComposing: true }), true);
  });

  it('leaves other keys, keys outside a composition and rich text alone', () => {
    const { win, press } = fakeWindow();
    guardComposingKeys(win);
    assert.equal(press('a', { isComposing: true }), false);
    assert.equal(press('Enter'), false);
    assert.equal(press('Enter', { isComposing: true, target: inside(true) }), false);
    assert.equal(press('Enter', { isComposing: true, target: inside(false) }), true);
  });

  it('comes off again', () => {
    const { win, press, listeners } = fakeWindow();
    const stop = guardComposingKeys(win);
    stop();
    assert.equal(listeners.length, 0);
    assert.equal(press('Enter', { isComposing: true }), false);
  });
});

describe('isSelectAllLetter', () => {
  it('takes an ASCII a as typed, and another character or an unnamed key on the A key', async () => {
    const { isSelectAllLetter } = await import('../src/keys.ts');
    assert.equal(isSelectAllLetter({ key: 'a', code: 'KeyA' }), true);
    assert.equal(isSelectAllLetter({ key: 'A', code: 'KeyA' }), true);
    // AZERTY: the A is on the Q key.
    assert.equal(isSelectAllLetter({ key: 'a', code: 'KeyQ' }), true);
    assert.equal(isSelectAllLetter({ key: 'q', code: 'KeyA' }), false);
    assert.equal(isSelectAllLetter({ key: 'ф', code: 'KeyA' }), true);
    assert.equal(isSelectAllLetter({ key: 'ф', code: 'KeyF' }), false);
    assert.equal(isSelectAllLetter({ key: 'Dead', code: 'KeyA' }), true);
    assert.equal(isSelectAllLetter({ key: 'Unidentified', code: 'KeyA' }), true);
    assert.equal(isSelectAllLetter({ key: 'Enter', code: 'KeyA' }), false);
  });
});
