import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { foldLength, spreadFoldTabs, stackFolds, trimFolds } from '../src/recut/folds.ts';

const clip = (scene: string, index: number, from: number, to: number, at: number) => ({
  scene,
  index,
  video: 'v1',
  from,
  to,
  length: 20,
  startMin: 0,
  endMax: 20,
  at,
  end: at + (to - from),
});

describe('folds on the strip', () => {
  it('marks footage left out at a clip’s ends, not what another scene of the video plays', () => {
    const folds = trimFolds([clip('a', 0, 2, 6, 0), clip('b', 1, 6, 9, 4)]);
    assert.deepEqual(
      folds.map((fold) => [fold.id, fold.secs, fold.back]),
      [
        ['a:start', 2, [0, 6]],
        ['b:end', 11, [6, 20]],
      ],
    );
  });

  it('cannot put back what the film’s length limit leaves no room for', () => {
    const [fold] = trimFolds([{ ...clip('a', 0, 2, 6, 0), startMin: 2, length: 6 }]);
    assert.equal(fold?.back, null);
  });

  it('skips a cut under a tenth of a second, and an end while the video’s length is unknown', () => {
    assert.deepEqual(trimFolds([{ ...clip('a', 0, 0.05, 6, 0), length: null }]), []);
  });

  it('stacks an end before a start at one place, and spreads tabs to fit', () => {
    const stacked = stackFolds(trimFolds([clip('a', 0, 2, 6, 0), { ...clip('b', 1, 8, 9, 4), video: 'v2' }]));
    assert.deepEqual(
      stacked.map((item) => [item.fold.id, item.n, item.of]),
      [
        ['a:start', 0, 1],
        ['a:end', 0, 2],
        ['b:start', 1, 2],
        ['b:end', 0, 1],
      ],
    );
    assert.deepEqual(
      spreadFoldTabs(
        [
          { x: 0, w: 10 },
          { x: 5, w: 10 },
          { x: 95, w: 10 },
        ],
        100,
        2,
      ),
      [0, 12, 90],
    );
  });

  it('writes a length as a tab shows it', () => {
    assert.equal(foldLength(65), '1:05');
    assert.match(foldLength(2.44), /^2\.4\s?s$/);
    assert.match(foldLength(12.6), /^13\s?s$/);
  });
});

import { hiddenFolds } from '../src/recut/folds.ts';
import { canPlaceWithVoice } from '../src/timeline/move-voice.ts';
it('keeps hidden scenes on the correct edge of even one remaining card', () => {
  const parts = [{ key: 'book', playStart: 0, playDur: 5 }];
  const folds = hiddenFolds(parts, [
    { id: 'leaf', name: 'Leaf', before: 'book' },
    { id: 'end', name: 'End', before: null },
    { id: 'book', name: 'Still here', before: null },
  ]);
  assert.deepEqual(
    folds.map((f) => [f.scene, f.at, f.name]),
    [
      ['leaf', 0, 'Leaf'],
      ['end', 5, 'End'],
    ],
  );
});
it('a spoken phrase may move together with all the frames it covers, never across a new cut', () => {
  const scenes = ['a', 'b', 'c'].map((id) => ({ id, dur: 3 }));
  const parts = scenes.map(({ id }, i) => ({ key: id, filmStart: i * 3, filmDur: 3, playStart: i * 3, playDur: 3 }));
  const lines = [{ at: 'T.a + 2', audio: 'a.mp3', dur: 2 }];
  assert.equal(canPlaceWithVoice(parts, ['c', 'a', 'b'], scenes, lines, true), null);
  assert.equal(canPlaceWithVoice(parts, ['a', 'c', 'b'], scenes, lines, true), 'voice');
  assert.equal(canPlaceWithVoice(parts, ['a', 'c', 'b'], scenes, null, true), 'unread');
});
