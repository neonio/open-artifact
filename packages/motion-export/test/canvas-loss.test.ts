import assert from 'node:assert/strict';
import { test } from 'node:test';
import { againAfterCanvasLoss, onPhone, onWebKitPhone, stopIfLost, watchCanvasLoss } from '../src/canvas-loss.ts';
import { CanvasLostError } from '../src/errors.ts';

const shownPage = { hidden: false } as Pick<Document, 'hidden'>;
const hiddenPage = { hidden: true } as Pick<Document, 'hidden'>;

test('a canvas counts as lost after its contextlost event, or when its context says so', () => {
  const canvas = new EventTarget();
  let contextLost = false;
  const lost = watchCanvasLoss(canvas, { isContextLost: () => contextLost });
  assert.equal(lost(), false);
  contextLost = true;
  assert.equal(lost(), true);
  const other = new EventTarget();
  const otherLost = watchCanvasLoss(other, {});
  other.dispatchEvent(new Event('contextlost'));
  assert.equal(otherLost(), true);
});

test('a lost canvas stops the frames, unless the export was cancelled', () => {
  assert.throws(() => stopIfLost(() => true, undefined), CanvasLostError);
  const cancelled = new AbortController();
  cancelled.abort();
  assert.doesNotThrow(() => stopIfLost(() => true, cancelled.signal));
  assert.doesNotThrow(() => stopIfLost(() => false, undefined));
  assert.equal(new CanvasLostError().message, 'The canvas was lost');
});

test('the frames start over once after the canvas was lost', async () => {
  let tries = 0;
  let restarts = 0;
  const made = await againAfterCanvasLoss(
    async () => {
      tries++;
      if (tries === 1) throw new CanvasLostError();
      return 'video';
    },
    () => restarts++,
    { page: shownPage as Document, restoreMs: 10 },
  );
  assert.deepEqual([made, tries, restarts], ['video', 2, 1]);
  await assert.rejects(
    againAfterCanvasLoss(
      async () => {
        throw new CanvasLostError();
      },
      () => undefined,
      { page: shownPage as Document, restoreMs: 10 },
    ),
    CanvasLostError,
  );
});

test('a loss on a hidden page ends the export unless it may go on hidden', async () => {
  let tries = 0;
  const lose = async (): Promise<string> => {
    tries++;
    if (tries === 1) throw new CanvasLostError();
    return 'video';
  };
  await assert.rejects(againAfterCanvasLoss(lose, () => undefined, { page: hiddenPage as Document, restoreMs: 10 }), CanvasLostError);
  tries = 0;
  assert.equal(await againAfterCanvasLoss(lose, () => undefined, { page: hiddenPage as Document, restoreMs: 10, evenHidden: true }), 'video');
});

test('phones are told by their browser', () => {
  assert.equal(onPhone('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'), true);
  assert.equal(onPhone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'), false);
});

test('an iPhone or iPad holds frames while hidden; other phones do not', () => {
  assert.equal(onWebKitPhone('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15', 5), true);
  assert.equal(onWebKitPhone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 5), true);
  assert.equal(onWebKitPhone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 0), false);
  assert.equal(onWebKitPhone('Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile', 5), false);
});
