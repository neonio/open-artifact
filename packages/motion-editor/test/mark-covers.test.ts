import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RULER_PIN_PX, freeSpans, markCovers, meetsCovers, placeClear } from '../src/comments/mark-covers.ts';

test('marks cover a pin from their start, but not the open one nor one at the playhead', () => {
  const marks = [
    { id: 'a', from: 0.1, to: null },
    { id: 'b', from: 0.5, to: null },
    { id: 'c', from: 0.8, to: 0.9 },
    { id: 'd', from: 0.3, to: null },
  ];
  const covers = markCovers(marks, 1000, 100, { active: 'd', time: 50.2 });
  assert.deepEqual(covers, [
    [100 - RULER_PIN_PX / 2, 100 + RULER_PIN_PX / 2],
    [800 - RULER_PIN_PX / 2, 800 + RULER_PIN_PX / 2],
  ]);
  // A stretch at the playhead still counts.
  assert.equal(markCovers([{ id: 'c', from: 0.5, to: 0.6 }], 1000, 100, { active: null, time: 50 }).length, 1);
});

test('crowded pins stand a little past the one before', () => {
  const covers = markCovers(
    [
      { id: 'a', from: 0.1, to: null },
      { id: 'b', from: 0.1, to: null },
    ],
    1000,
    100,
    { active: null, time: 0 },
  );
  assert.equal(covers[1]![0], covers[0]![0] + 4);
});

test('times step aside from pins, and the flag goes to the nearest free room', () => {
  const covers: [number, number][] = [[95, 105]];
  assert.equal(meetsCovers(covers, 100, 6), true);
  assert.equal(meetsCovers(covers, 130, 6), false);
  assert.deepEqual(freeSpans(covers, 0, 200), [[0, 93], [107, 200]]);
  assert.equal(placeClear(covers, 150, 16, 0, 200), 150);
  assert.equal(placeClear(covers, 102, 16, 0, 200), 123);
  assert.equal(placeClear(covers, 98, 16, 0, 200), 77);
  assert.equal(placeClear([[0, 200]], 98, 16, 0, 200), 98);
});
