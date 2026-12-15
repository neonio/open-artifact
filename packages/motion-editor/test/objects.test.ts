import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LaidItem, LaidRecord } from '@openartifactsai/motion-core';
import { canMoveRow, laidStack, movedRows, shownRows, titleOfStackId } from '@openartifactsai/motion-core';
import { arrangeEdge, arranged, type ArrangeCommand, type RowMoves } from '../src/objects/arrange.ts';

const item = (id: string, layer?: 'front' | 'back', kind: LaidItem['kind'] = 'shape'): LaidItem => ({ id, kind, scene: 'a', at: 0, dur: 1, ...(layer ? { layer } : {}) });
const record = (items: LaidItem[], stack?: string[][]): LaidRecord => ({ items, mutes: [], ...(stack ? { stack } : {}) });

/** Rows as the timeline has them with `titles` showing at the same time as every item. */
function moves(titles: readonly string[]): RowMoves {
  const rows = (laid: LaidRecord) =>
    shownRows(laidStack(laid, titles), (key) => (titleOfStackId(key) !== null || laid.items.some((each) => each.id === key) ? { span: [0, 1], tall: false } : null), 0);
  let now: LaidRecord = record([]);
  return {
    moved: (laid, key, step, joins) => movedRows(laid, rows(laid), key, step, titles, 0, joins),
    canMove: (key, step, joins) => canMoveRow(rows(now), key, step, 0, joins),
    set current(laid: LaidRecord) {
      now = laid;
    },
  } as RowMoves & { current: LaidRecord };
}

const rowsOf = (laid: LaidRecord, titles: readonly string[] = []): string => laidStack(laid, titles).rows.map((row) => row.join('+')).join(' / ');
const layerOf = (laid: LaidRecord, id: string): string => laid.items.find((each) => each.id === id)?.layer ?? 'back';

function arrange(laid: LaidRecord, kind: 'laid' | 'title', id: string, command: ArrangeCommand, titles: readonly string[] = []): LaidRecord {
  const rows = moves(titles) as RowMoves & { current: LaidRecord };
  rows.current = laid;
  return arranged(laid, { kind, id }, command, rows, titles);
}

function edge(laid: LaidRecord, kind: 'laid' | 'title', id: string, command: ArrangeCommand, titles: readonly string[] = []): string | null {
  const rows = moves(titles) as RowMoves & { current: LaidRecord };
  rows.current = laid;
  return arrangeEdge(laid, { kind, id }, command, rows, titles);
}

test('front and back put a laid thing on the top or bottom row, over or under the titles', () => {
  const laid = record([item('c', 'front'), item('a'), item('b'), item('s', undefined, 'sound')]);
  assert.equal(rowsOf(laid, ['t']), 'c / t:t / a / b');
  const front = arrange(laid, 'laid', 'b', 'front', ['t']);
  assert.equal(layerOf(front, 'b'), 'front');
  assert.equal(rowsOf(front, ['t']), 'b / c / t:t / a');
  assert.equal(rowsOf(arrange(laid, 'laid', 'c', 'back', ['t']), ['t']), 't:t / a / b / c');
  assert.equal(edge(laid, 'laid', 'b', 'back', ['t']), 'back');
  assert.equal(edge(laid, 'laid', 'c', 'front', ['t']), 'front');
  assert.equal(arrange(laid, 'laid', 'c', 'front', ['t']), laid);
  assert.equal(front.items.at(-1)?.id, 's');
});

test('a step forward or backward passes one row, the titles\' row too', () => {
  const laid = record([item('a'), item('b')]);
  const forward = arrange(laid, 'laid', 'a', 'forward', ['t']);
  assert.equal(rowsOf(forward, ['t']), 'a / t:t / b');
  assert.equal(layerOf(forward, 'a'), 'front');
  assert.equal(rowsOf(arrange(laid, 'laid', 'b', 'forward', ['t']), ['t']), 't:t / b / a');
  assert.equal(edge(laid, 'laid', 'a', 'front', ['t']), null);
});

test('titles move through the rows too, and say when they cannot go further', () => {
  const laid = record([item('a')]);
  assert.equal(rowsOf(laid, ['t']), 't:t / a');
  const down = arrange(laid, 'title', 't', 'backward', ['t']);
  assert.equal(rowsOf(down, ['t']), 'a / t:t');
  assert.equal(layerOf(down, 'a'), 'front');
  assert.equal(edge(laid, 'title', 't', 'forward', ['t']), 'front');
  assert.equal(edge(laid, 'title', 't', 'back', ['t']), null);
});

test('up and down a row join a row the thing fits on', () => {
  const laid = record([item('a'), { ...item('b'), at: 2 }]);
  const rows = (each: LaidRecord) => shownRows(laidStack(each, []), (key) => {
    const found = each.items.find((entry) => entry.id === key);
    return found === undefined ? null : { span: [found.at, found.at + found.dur], tall: false };
  }, 0);
  const apart: RowMoves = { moved: (each, key, step, joins) => movedRows(each, rows(each), key, step, [], 0, joins), canMove: (key, step, joins) => canMoveRow(rows(laid), key, step, 0, joins) };
  assert.equal(rowsOf(arranged(laid, { kind: 'laid', id: 'b' }, 'up', apart, [])), 'b+a');
  assert.equal(rowsOf(arranged(laid, { kind: 'laid', id: 'b' }, 'forward', apart, [])), 'b / a');
  assert.equal(arrangeEdge(laid, { kind: 'laid', id: 'b' }, 'down', apart, []), 'back');
});

test('laid items and titles keep hidden, locked and how loud a muted one was', async () => {
  const { parseLaidRecord, serializeLaidRecord, parseHandTitles, serializeHandTitles } = await import('@openartifactsai/motion-core');
  const laid = parseLaidRecord(
    JSON.parse(
      JSON.stringify({
        v: 1,
        items: [
          { id: 'a', kind: 'shape', scene: 'x', at: 0, dur: 1, shape: 'rect', ink: 'main', hidden: true, locked: true },
          { id: 'b', kind: 'video', asset: 'clip.mp4', scene: 'x', at: 0, dur: 1, level: 0, loud: 0.6 },
          { id: 'c', kind: 'sound', asset: 'hum.mp3', scene: 'x', at: 0, dur: 1, hidden: true },
          { id: 'd', kind: 'video', asset: 'clip.mp4', scene: 'x', at: 0, dur: 1, level: 0.5, loud: 0.6 },
        ],
        mutes: [],
      }),
    ),
  );
  assert.deepEqual(
    laid.items.map((item) => item.id),
    ['a', 'b'],
  );
  assert.equal(laid.items[0]!.hidden, true);
  assert.equal(laid.items[0]!.locked, true);
  assert.equal(laid.items[1]!.loud, 0.6);
  assert.match(serializeLaidRecord(laid, { about: false }) ?? '', /"hidden":true,"locked":true/);
  const titles = parseHandTitles({ v: 1, titles: [{ id: 't', scene: 'x', text: 'Hi', x: 0.5, y: 0.5, size: 0.07, ink: 'main', hidden: true, locked: true }] });
  assert.equal(titles[0]!.hidden, true);
  assert.match(serializeHandTitles(titles) ?? '', /"hidden":true,"locked":true/);
});

test('a lock keeps everything but the states, and names say the states', async () => {
  const { onlyStatesChanged, nameWithStates } = await import('../src/objects/states.ts');
  const shape = item('a');
  assert.equal(onlyStatesChanged({ ...shape, locked: true }, { ...shape }), true);
  assert.equal(onlyStatesChanged({ ...shape, locked: true }, { ...shape, locked: true, hidden: true }), true);
  assert.equal(onlyStatesChanged({ ...shape, locked: true }, { ...shape, locked: true, at: 2 }), false);
  assert.equal(nameWithStates('Rectangle 1', { hidden: true, locked: true, kind: 'shape' }), 'Rectangle 1, hidden, locked');
  assert.equal(nameWithStates('Clip', { kind: 'video', level: 0 }), 'Clip, muted');
  assert.equal(nameWithStates('Hum', { kind: 'sound', level: 0 }), 'Hum');
});
