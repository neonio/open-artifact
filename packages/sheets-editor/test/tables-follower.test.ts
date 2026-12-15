/**
 * The tables of the sheets in view are read again as those sheets change: every sheet followed is kept up with, and a
 * sheet no longer followed is left alone.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTablesFollower } from '../src/engine/tables-follower.ts';

function followerOver(sheetIds: readonly string[]) {
  const states = new Map(sheetIds.map((sheetId) => [sheetId, {}]));
  const told: string[] = [];
  const due: { atMs: number; then: () => void }[] = [];
  let nowMs = 0;
  const follower = createTablesFollower({
    sheetAsItStands: (sheetId) => states.get(sheetId) ?? null,
    areFormulasLeft: () => false,
    read: () => [],
    tell: (sheetId) => told.push(sheetId),
    nowMs: () => nowMs,
    afterMs: (ms, then) => due.push({ atMs: nowMs + ms, then }),
  });
  return {
    follower,
    told,
    change(sheetId: string) {
      states.set(sheetId, {});
    },
    passMs(ms: number) {
      nowMs += ms;
      for (const timer of due.splice(0).filter(({ atMs }) => atMs <= nowMs)) timer.then();
    },
  };
}

test('reads every sheet followed when it is first followed', () => {
  const { follower, told } = followerOver(['a', 'b']);
  follower.follow(['a', 'b']);
  assert.deepEqual(told, ['a', 'b']);
});

test('reads again each followed sheet that changed, and none that did not', () => {
  const { follower, told, change } = followerOver(['a', 'b', 'c']);
  follower.follow(['a', 'b']);
  told.length = 0;
  change('b');
  change('c');
  follower.keepUp();
  assert.deepEqual(told, ['b']);
});

test('leaves a sheet no longer followed', () => {
  const { follower, told, change, passMs } = followerOver(['a', 'b']);
  follower.follow(['a', 'b']);
  follower.follow(['b']);
  told.length = 0;
  change('a');
  change('b');
  follower.keepUp();
  passMs(10_000);
  assert.deepEqual(told, ['b']);
});
