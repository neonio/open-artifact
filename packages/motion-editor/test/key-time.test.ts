import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { durationLabel, roundedValue, sliderScale } from '../src/controls/control-value.ts';
import {
  readControls,
  type SliderField,
  buildClock,
  controlBoard,
  filmSeconds as s,
  playSeconds,
  type ClockPartInput,
} from '@openartifactsai/motion-core';
import { KeyAxis, dragTime, markerX, nextMarker, snapScrub } from '../src/controls/key-time.ts';

function piece(from: number, length = 2): ClockPartInput {
  return { key: 'skate-' + from, name: 'Skating', dur: s(length), piece: { of: 'skate', from: s(from), was: s(6) } };
}
const other = { key: 'park', name: 'Park', dur: s(3) };
const series = {
  id: 'size',
  label: 'Size',
  min: 0,
  max: 10,
  value: 1,
  unit: 'px',
  keys: [
    [-1, 2],
    [0, 3],
    [1, 8],
    [2, 7],
    [3.99, 5],
    [4, 0],
    [6, 8],
  ],
};
const board = controlBoard(
  {
    scenes: [
      {
        id: 'skate',
        dur: 6,
        controls: [
          series,
          {
            ...series,
            id: 'height',
            keys: [
              [1, 3],
              [1.03, 4],
              [3, 9],
            ],
          },
        ],
      },
      {
        id: 'park',
        dur: 3,
        controls: [
          {
            ...series,
            keys: [
              [0, 1],
              [2, 4],
            ],
          },
        ],
      },
    ],
  },
  null,
);
const axisOf = (...list: ClockPartInput[]): KeyAxis => new KeyAxis(buildClock(list).parts);
describe('Keyframes in the cut', () => {
  it('lays out all visible points in play order, with one slot per animated field', () => {
    const axis = axisOf(piece(4), other, piece(0), piece(2));
    const [size, height] = axis.layout(board);
    assert.deepEqual(
      size!.map((m) => m.time),
      [0, 2, 2, 4, 5, 6, 7, 8.99],
    );
    assert.deepEqual(
      height!.map((m) => m.time),
      [6, 6.03, 8],
    );
    assert.equal(size![1]!.seek, 1.99);
    assert.equal(size![0]!.index, 5);
    assert.equal(size![2]!.scope, 'park');
    assert.equal(size![6]!.run.length, 2);
    assert.equal(markerX(size![1]!, 100), 192);
    assert.equal(markerX(size![2]!, 100), 208);
    assert.equal(markerX(size![5]!, 100), 600);
  });
  it('can cross a split in source order but stops before a reordered or separate piece', () => {
    const all = axisOf(piece(0), piece(2), piece(4), other);
    const mark = all.layout(board)[1]![2]!;
    assert.equal(all.move(mark, 5.33333), 5.333);
    assert.equal(all.move(mark, 10), 6);
    const cut = axisOf(piece(0), piece(4), other, piece(2));
    const rows = cut.layout(board);
    assert.equal(cut.move(rows[1]![1]!, 5), 1.998);
    assert.equal(cut.move(rows[1]![2]!, 0), 2);
    assert.equal(cut.current(rows[1]![1]!.run[0]!, rows[0]![1]!.keys, 1.99), -1);
    assert.equal(cut.project('skate', 2)!.time, 7);
    assert.equal(cut.project('skate', -1), null);
  });
  it('accounts for trims, rate changes, and the exact end of the last piece', () => {
    const [part] = buildClock([{ ...piece(2, 1), trimFrom: s(1), whole: s(2) }]).parts;
    const changed = { ...part!, playDur: playSeconds(4), retimed: true };
    const axis = new KeyAxis([changed]);
    assert.equal(axis.project('skate', 2.5), null);
    assert.equal(axis.second(changed, 2.5), 3.625);
    assert.equal(axis.project('skate', 3.625)!.time, 2.5);
    assert.equal(axis.project('skate', 4)!.seek, 4);
  });
  it('keeps neighbours, limits simultaneous moves and snaps the drag or rail', () => {
    const axis = axisOf(piece(0), piece(2), piece(4));
    const [a, b] = axis.layout(board);
    assert.equal(axis.move(b![0]!, 2), 1);
    assert.equal(axis.move(b![1]!, 0), 1.03);
    assert.equal(axis.move(a![1]!, 3), 1.95);
    assert.deepEqual(axis.limits([a![1]!, b![0]!]), [0.05, 1]);
    assert.equal(snapScrub([a!], 0.081, 100), 0);
    assert.equal(snapScrub([a!], 1.09, 100), 1);
    assert.equal(snapScrub([a!], 0.92, 100), 0.92);
    assert.equal(snapScrub([a!], 0.961, 100), 1);
    assert.equal(dragTime(1.105, 1.128, 100), 1.128);
    assert.equal(dragTime(1.156, 1, 100), 1.2);
  });
  it('navigates by row, time and endpoints', () => {
    const rows = axisOf(piece(0), piece(2), other).layout(board);
    const m = rows[0]![1]!;
    assert.equal(nextMarker(rows, m, 'ArrowRight'), rows[0]![2]);
    assert.equal(nextMarker(rows, m, 'ArrowDown'), rows[1]![0]);
    assert.equal(nextMarker(rows, m, 'ArrowUp'), undefined);
    assert.equal(nextMarker(rows, m, 'End'), rows[0]!.at(-1));
    assert.equal(nextMarker(rows, m, 'Home'), rows[0]![0]);
  });
});

describe('Values shown beside a control', () => {
  const duration = readControls([{ id: 'hold', label: 'Hold', min: -1, max: 3, value: 0.625, step: 1 / 60, lengthens: true }])[0] as SliderField;
  it('measures a time slider in whole frames, with a tick at the authored value', () => {
    const slider = sliderScale(duration, 0.625, 24, false);
    assert.equal(slider.step, 1);
    assert.equal(slider.value, 15);
    assert.equal(slider.min, -24);
    assert.equal(slider.max, 72);
    assert.equal(slider.convert(14, true), 0.625);
    assert.equal(slider.convert(14, false), 14 / 24);
    assert.equal(slider.convert(48, true), 2);
    assert.equal(durationLabel(1.99, 30), '2s 00f');
    assert.equal(durationLabel(-2.1, 60), '\u22122s 06f');
    assert.equal(durationLabel(-0.001, 24), '0s 00f');
  });
  it('rounds an interpolated value relative to the minimum and keeps typed values exact', () => {
    const field = { ...duration, step: 0.2, min: -0.33 };
    assert.equal(roundedValue(field, 0.68), 0.67);
    const slider = sliderScale(field, 1, 24, true);
    assert.equal(slider.convert(0.61, true), 0.61);
    assert.equal(slider.convert(-0.34, false), -0.33);
  });
});
