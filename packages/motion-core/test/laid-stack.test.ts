import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  canMoveRow,
  rowDropSpot,
  type ShownRow,
  type RowBand,
  laidAtEdge,
  laidPictureOrder,
  laidStack,
  movedRows,
  parseLaidRecord,
  parseLaidStack,
  rowPlace,
  rowSpots,
  serializeLaidRecord,
  setLaidLayer,
  shownRows,
  titleStackId,
  type LaidItem,
  type LaidRecord,
} from '../src/index.ts';

const shape = (id: string, layer?: 'front'): LaidItem => ({ id, kind: 'shape', scene: 'a', at: 0, dur: 1, shape: 'rect', ink: 'main', ...(layer ? { layer } : {}) });
const photo = (id: string, layer?: 'front'): LaidItem => ({ id, kind: 'photo', asset: 'p.png', scene: 'a', at: 0, dur: 1, ...(layer ? { layer } : {}) });
const record = (items: LaidItem[], stack?: string[][]): LaidRecord => ({ items, mutes: [], ...(stack ? { stack } : {}) });

test('a saved stack keeps each key once, in rows that are not empty', () => {
  assert.deepEqual(parseLaidStack([['a', 'a', 't:x'], [], ['B'], ['c']]), [['a', 't:x'], ['c']]);
  assert.equal(parseLaidStack('a'), undefined);
  const read = parseLaidRecord({ v: 1, items: [shape('a')], mutes: [], stack: [['a']] });
  assert.deepEqual(read.stack, [['a']]);
  assert.match(serializeLaidRecord(read, { about: false }) ?? '', /"mutes":\[\],"stack":\[\["a"\]\]/);
});

test('without a stack the rows follow the layers: front ones, the titles, then the rest', () => {
  const laid = record([shape('f', 'front'), shape('b'), photo('p')]);
  assert.deepEqual(laidStack(laid, ['t1', 't2']), { rows: [['f'], ['t:t2'], ['t:t1'], ['b'], ['p']], front: 1 });
  assert.deepEqual(laidPictureOrder(laid.items), ['f', 'b', 'p']);
});

test('a picture missing from a saved stack goes where its layer puts it; a photo stays under the titles', () => {
  const laid = record([shape('n', 'front'), photo('p'), shape('s'), shape('a')], [['a'], ['t:x']]);
  const rows = laidStack(laid, ['x']).rows;
  assert.ok(rows.findIndex((row) => row.includes('p')) > rows.findIndex((row) => row.includes('t:x')));
  assert.ok(rows.findIndex((row) => row.includes('n')) < rows.findIndex((row) => row.includes('t:x')));
});

test('rows split where things meet in time, and a tall block does not share with a shape', () => {
  const items = [shape('a'), { ...shape('b'), at: 0.5 }, { ...photo('c'), at: 3 }];
  const laid = record(items, [['a', 'b', 'c']]);
  const rows = shownRows(laidStack(laid), (key) => {
    const item = items.find((each) => each.id === key)!;
    return { span: [item.at, item.at + item.dur], tall: item.kind !== 'shape' };
  }, 0);
  assert.deepEqual(rows.map((row) => row.keys), [['a'], ['b'], ['c']]);
});

const place = (items: LaidItem[]) => (key: string) => {
  const item = items.find((each) => each.id === key);
  return item === undefined ? null : { span: [item.at, item.at + item.dur] as const, tall: item.kind !== 'shape' };
};

test('moving up and down a row joins a row it fits on, else makes one', () => {
  const items = [shape('a'), { ...shape('b'), at: 2 }, shape('c')];
  const laid = record(items);
  const rows = shownRows(laidStack(laid, []), place(items), 0);
  assert.deepEqual(rows.map((row) => row.keys), [['a'], ['b'], ['c']]);
  assert.deepEqual(rowSpots(rows, 'b', 0), { spots: [{ gap: 0 }, { join: 0 }, null, { join: 2 }, { gap: 3 }], now: 2 });
  const up = movedRows(laid, rows, 'b', -1, [], 0);
  assert.deepEqual(up.stack, [['b', 'a'], ['c']]);
  assert.equal(rowPlace(shownRows(laidStack(up, []), place(items), 0), 'b')[0], 1);
  assert.equal(canMoveRow(rows, 'a', -1, 0), false);
  assert.equal(canMoveRow(rows, 'c', 1, 0), false);
});

test('a row move past the titles changes the layer, and a plain order writes no stack', () => {
  const items = [shape('f', 'front'), shape('b')];
  const laid = record(items);
  const rows = shownRows(laidStack(laid, ['t']), (key) => (key === titleStackId('t') ? { span: [0, 1], tall: false } : place(items)(key)), 0);
  const down = movedRows(laid, rows, 'f', Infinity, ['t'], 0, false);
  assert.equal(down.items.find((item) => item.id === 'f')?.layer, undefined);
  assert.deepEqual(laidStack(down, ['t']).rows, [['t:t'], ['b'], ['f']]);
  const swapped = movedRows(laid, rows, 'b', 1, ['t'], 0, false);
  assert.equal(swapped, laid);
});

test('front and back take the top or bottom row, kept in the stack', () => {
  const laid = record([shape('a'), shape('b')], [['a'], ['b']]);
  assert.deepEqual(setLaidLayer(laid, 'b', 'front').stack, [['b'], ['a']]);
  assert.equal(laidAtEdge(laid, 'b', 'back'), true);
  assert.equal(laidAtEdge(laid, 'a', 'front'), false);
  assert.equal(laidAtEdge(setLaidLayer(laid, 'a', 'front'), 'a', 'front'), true);
});

describe('dropping a dragged block on another row', () => {
  const row = (keys: string[], spans: [number, number][], tall = true): ShownRow => ({ keys, shown: keys.map((key, i) => ({ key, span: spans[i]!, tall })), front: false });
  const rows = [row(['a'], [[0, 2]]), row(['b'], [[3, 5]]), row(['c', 'd'], [[0, 1], [4, 6]])];
  const bands: RowBand[] = rows.map((_, index) => ({ index, top: index * 18, height: 18 }));
  test('joins a row it fits on over its middle, opens a gap near an edge', () => {
    assert.deepEqual(rowDropSpot(rows, bands, 'a', [0, 2], true, 18 + 9, 0), { join: 1 });
    assert.deepEqual(rowDropSpot(rows, bands, 'a', [0, 2], true, 18 + 2, 0), null, 'next to its own row, alone: stays');
    assert.deepEqual(rowDropSpot(rows, bands, 'a', [0, 2], true, 36 + 17, 0), { gap: 3 });
  });
  test('stays on its own row, or takes one of its own when it no longer fits there', () => {
    assert.equal(rowDropSpot(rows, bands, 'c', [0, 1], true, 36 + 9, 0), null);
    assert.deepEqual(rowDropSpot(rows, bands, 'c', [4, 5], true, 36 + 9, 0), { gap: 2 });
  });
  test('opens a gap over a row it does not fit on', () => {
    assert.deepEqual(rowDropSpot(rows, bands, 'd', [0, 2], true, 9, 0), { gap: 0 });
    assert.deepEqual(rowDropSpot(rows, bands, 'd', [0, 2], true, 15, 0), { gap: 1 });
  });
});
