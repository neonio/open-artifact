import assert from 'node:assert/strict';
import { it } from 'node:test';
import { ArtboardBootScheduler } from '../src/lib/boot-scheduler.ts';
import { chooseMountedPreviews, nextPreviewExpiry, previewChoiceTimer, previewLimits, previewMountPriority, recordVisiblePreviewTimes } from '../src/lib/preview-mounting.ts';

const overview = { x: 0, y: 0, w: 9000, h: 5000 };
const artboards = Array.from({ length: 45 }, (_, i) => ({
  file: String(i), x: (i % 9) * 1000 + 100, y: Math.floor(i / 9) * 1000 + 200, w: 800, h: 600,
}));

it('uses smaller frame limits on touch devices, iOS and locked frames', () => {
  const desktop = { coarsePointer: false, shortSide: 900, ios: false, locked: false };
  assert.deepEqual(previewLimits(desktop), { cap: 10, ceiling: 40 });
  assert.deepEqual(previewLimits({ ...desktop, locked: true }), { cap: 10, ceiling: 10 });
  assert.deepEqual(previewLimits({ ...desktop, ios: true }), { cap: 10, ceiling: 10 });
  assert.deepEqual(previewLimits({ ...desktop, coarsePointer: true, shortSide: 768 }), { cap: 6, ceiling: 6 });
  assert.deepEqual(previewLimits({ ...desktop, coarsePointer: true, shortSide: 767 }), { cap: 3, ceiling: 3 });
});

it('expands from 10 to 40 previews for a 45-board overview, with required and recent boards first', () => {
  const request = { artboards, viewport: overview, cap: 10, ceiling: 40 };
  const initial = chooseMountedPreviews(request);
  assert.equal(initial.size, 40);
  assert.equal([...initial][0], '22');
  assert.ok(!initial.has('0'));
  const chosen = chooseMountedPreviews({ ...request, required: ['missing', '0'], recent: ['44', '0'], current: initial });
  assert.equal(chosen.size, 40);
  assert.deepEqual([...chosen].slice(0, 2), ['0', '44']);
  assert.ok(chosen.has('22'));
  assert.equal(previewMountPriority(artboards[22]!, overview), 0);
  assert.ok(previewMountPriority(artboards[0]!, artboards[22]!) > 1e9);
});

it('reuses frames that left the viewport and lets them go after three minutes', () => {
  const viewport = artboards[0]!;
  const current = chooseMountedPreviews({ artboards, viewport: overview, cap: 10, ceiling: 40 });
  const lastOnScreen = new Map<string, number>();
  recordVisiblePreviewTimes(lastOnScreen, artboards, viewport, overview, 200);
  const request = { artboards, viewport, cap: 10, ceiling: 40, current, lastOnScreen };
  const kept = chooseMountedPreviews({ ...request, now: 180_199 });
  assert.ok(kept.has('0'));
  assert.equal(kept.size, 40);
  assert.equal(nextPreviewExpiry(kept, artboards, viewport, lastOnScreen, 180_199), 180_200);
  assert.equal(chooseMountedPreviews({ ...request, now: 180_200 }).size, 10);
  assert.equal(nextPreviewExpiry(kept, artboards, viewport, lastOnScreen, 180_200), null);
});

it('counts the area of required frames against a limited device budget', () => {
  const picked = chooseMountedPreviews({ artboards, viewport: overview, cap: 3, required: ['0'], areaBudget: 2 * 800 * 600 });
  assert.deepEqual([...picked], ['0', '22']);
});

it('boots one background frame at a time, reranks queued work, and expedites a click immediately', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let focus = '';
  const queue = new ArtboardBootScheduler({ busySince: () => null, rank: file => file === focus ? -1 : 10 });
  const started: string[] = [];
  const add = (file: string) => queue.request(file, () => started.push(file));
  add('a');
  add('b');
  add('c');
  const cancel = add('gone');
  add('d');
  cancel();
  assert.deepEqual(started, ['a']);
  queue.expedite('c');
  assert.deepEqual(started, ['a', 'c']);
  assert.equal(queue.inFlight, 2);
  queue.done('a');
  assert.equal(queue.inFlight, 1);
  focus = 'd';
  queue.done('c');
  assert.deepEqual(started, ['a', 'c', 'd']);
  t.mock.timers.tick(2499);
  assert.equal(started.length, 3);
  t.mock.timers.tick(1);
  assert.deepEqual(started, ['a', 'c', 'd', 'b']);
  queue.stop();
  assert.equal(queue.inFlight, 0);
});

it('lets the first and focused frames start during a gesture, deferring the rest for at most two seconds', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let since = performance.now();
  const queue = new ArtboardBootScheduler({ busySince: () => since, rank: file => file === 'focus' ? -1 : 10 });
  const started: string[] = [];
  for (const file of ['first', 'next', 'focus']) queue.request(file, () => started.push(file));
  queue.done('first');
  queue.done('focus');
  t.mock.timers.tick(120);
  assert.deepEqual(started, ['first', 'focus']);
  since -= 2000;
  t.mock.timers.tick(120);
  assert.deepEqual(started, ['first', 'focus', 'next']);
  queue.stop();
  since = performance.now();
  queue.request('restarted', () => started.push('restarted'));
  assert.equal(started.at(-1), 'restarted');
  queue.stop();
});

it('batches viewport changes, bounds repeated deferral, and cancels a pending choice on teardown', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  let calls = 0;
  let busy = false;
  const choices = previewChoiceTimer(() => busy ? 1 : null, () => ++calls);
  for (let i = 0; i < 6; i++) {
    choices.chooseSoon();
    t.mock.timers.tick(100);
  }
  assert.equal(calls, 1);
  busy = true;
  choices.chooseSoon();
  t.mock.timers.tick(200);
  assert.equal(calls, 1);
  for (let i = 0; i < 17; i++) t.mock.timers.tick(120);
  assert.equal(calls, 2);
  busy = false;
  choices.chooseSoon();
  choices.cancel();
  t.mock.timers.tick(1000);
  assert.equal(calls, 2);
});
