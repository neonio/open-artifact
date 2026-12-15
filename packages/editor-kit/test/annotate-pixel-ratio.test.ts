/** The marks' canvas follows the screen's pixel ratio when only the ratio changes. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pixelRatioOf, watchPixelRatio, type RatioWindow } from '../src/annotate/pixel-ratio.ts';

/** A window whose ratio the test sets; its media queries fire as a browser's do: the one that stops matching. */
function fakeWindow(start: number): { win: RatioWindow & { devicePixelRatio: number }; setRatio(r: number): void; listening(): string[] } {
  const queries: { media: string; listeners: Set<() => void> }[] = [];
  const win = {
    devicePixelRatio: start,
    matchMedia(media: string) {
      const entry = { media, listeners: new Set<() => void>() };
      queries.push(entry);
      return {
        addEventListener: (_: string, fn: () => void) => void entry.listeners.add(fn),
        removeEventListener: (_: string, fn: () => void) => void entry.listeners.delete(fn),
      };
    },
  };
  return {
    win,
    setRatio(r: number) {
      const before = `(resolution: ${win.devicePixelRatio}dppx)`;
      if (r === win.devicePixelRatio) return;
      win.devicePixelRatio = r;
      for (const q of [...queries]) if (q.media === before) for (const fn of [...q.listeners]) fn();
    },
    listening: () => queries.filter((q) => q.listeners.size > 0).map((q) => q.media),
  };
}

describe('the pixel ratio a marks canvas is drawn at', () => {
  it('reads 1 when the window says nothing usable', () => {
    assert.equal(pixelRatioOf({}), 1);
    assert.equal(pixelRatioOf({ devicePixelRatio: 0 }), 1);
    assert.equal(pixelRatioOf({ devicePixelRatio: Number.NaN }), 1);
    assert.equal(pixelRatioOf({ devicePixelRatio: 2.5 }), 2.5);
  });

  it('reports each change and listens for the next ratio only', () => {
    const fake = fakeWindow(1);
    const seen: number[] = [];
    const stop = watchPixelRatio(fake.win, (r) => seen.push(r));
    assert.deepEqual(fake.listening(), ['(resolution: 1dppx)']);
    fake.setRatio(2);
    assert.deepEqual(seen, [2]);
    assert.deepEqual(fake.listening(), ['(resolution: 2dppx)'], 're-armed for the new ratio, the old query dropped');
    fake.setRatio(1.5);
    assert.deepEqual(seen, [2, 1.5]);
    stop();
    assert.deepEqual(fake.listening(), [], 'nothing left listening once stopped');
    fake.setRatio(3);
    assert.deepEqual(seen, [2, 1.5]);
  });

  it('hears a new ratio from a resize where no media query says so (a page in a frame)', () => {
    const resized = new Set<() => void>();
    const win = {
      devicePixelRatio: 1,
      addEventListener: (_: string, fn: () => void) => void resized.add(fn),
      removeEventListener: (_: string, fn: () => void) => void resized.delete(fn),
    };
    const seen: number[] = [];
    const stop = watchPixelRatio(win, (r) => seen.push(r));
    const resize = (): void => [...resized].forEach((fn) => fn());
    resize();
    assert.deepEqual(seen, [], 'a resize that keeps the ratio is not a change');
    win.devicePixelRatio = 2;
    resize();
    assert.deepEqual(seen, [2]);
    stop();
    assert.equal(resized.size, 0);
  });

  it('does nothing where the window can tell nothing', () => {
    const stop = watchPixelRatio({ devicePixelRatio: 2 }, () => assert.fail('no call'));
    stop();
  });
});
