import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fitTitleTimes, withLaidCopy, parseHandTitles, parseLaidRecord, pinnedSoundsAfterTrim, titleParts, titleSpan, titleTimeSqueeze, titlesAfterTrim, titlesTrimmedOff } from '../src/index.ts';

const titles = JSON.stringify({
  v: 1,
  titles: [
    { id: 'a', scene: 'video-aaaaaa', text: 'Hello', x: 0.5, y: 0.5, size: 0.08, ink: 'main', from: 2, to: 4 },
    { id: 'b', scene: 'video-aaaaaa', text: 'Early', x: 0.5, y: 0.5, size: 0.08, ink: 'main', from: 0, to: 0.5 },
    { id: 'c', scene: 'video-aaaaaa', text: 'Whole', x: 0.5, y: 0.5, size: 0.08, ink: 'main' },
    { id: 'd', scene: 'other', text: 'Other', x: 0.5, y: 0.5, size: 0.08, ink: 'main', from: 1, to: 2 },
  ],
});

describe('a trim of a video scene’s start', () => {
  it('moves its titles with the footage, dropping one left too short', () => {
    const next = parseHandTitles(titlesAfterTrim(titles, 'video-aaaaaa', 1)!);
    assert.deepEqual(
      next.map((title) => [title.id, title.from, title.to]),
      [
        ['a', 1, 3],
        ['c', undefined, undefined],
        ['d', 1, 2],
      ],
    );
    const earlier = parseHandTitles(titlesAfterTrim(titles, 'video-aaaaaa', -1)!);
    assert.deepEqual(earlier.find((title) => title.id === 'b')?.from, 1);
    assert.equal(titlesAfterTrim(titles, 'video-aaaaaa', 0), undefined, 'the end moved: nothing to do');
    assert.equal(titlesAfterTrim(titles, 'nothing-here', 1), undefined);
  });

  it('counts the titles a later start takes away', () => {
    assert.equal(titlesTrimmedOff(titles, 'video-aaaaaa', 1), 1);
    assert.equal(titlesTrimmedOff(titles, 'video-aaaaaa', -1), 0);
    assert.equal(titlesTrimmedOff(titles, 'other', 1), 0);
  });

  it('moves the pieces of its muted sound with the footage', () => {
    const laid = JSON.stringify({
      v: 1,
      items: [
        { id: 's1', kind: 'sound', asset: 'video-aaaaaa.mp4', scene: 'video-aaaaaa', of: 'video-aaaaaa', at: 0, dur: 2, from: 1 },
        { id: 's2', kind: 'sound', asset: 'video-aaaaaa.mp4', scene: 'video-aaaaaa', of: 'video-aaaaaa', at: 3, dur: 1, from: 4 },
      ],
      mutes: [{ scene: 'video-aaaaaa', asset: 'video-aaaaaa.mp4' }],
    });
    const later = parseLaidRecord(pinnedSoundsAfterTrim(laid, 'video-aaaaaa', 'video-aaaaaa.mp4', [1, 2], 1)!).items;
    assert.deepEqual(later.map((item) => [item.id, item.at, item.dur, item.from]), [
      ['s1', 0, 1, 2],
      ['s2', 2, 1, 4],
    ]);
    const earlier = parseLaidRecord(pinnedSoundsAfterTrim(laid, 'video-aaaaaa', 'video-aaaaaa.mp4', [1, 0.5], -0.5)!).items;
    assert.deepEqual(earlier.map((item) => [item.id, item.at, item.dur, item.from]), [
      ['s1', 0, 2.5, 0.5],
      ['s2', 3.5, 1, 4],
    ]);
    const unmuted = laid.replace(/"mutes":\[[^\]]*\]/, '"mutes":[]');
    assert.equal(pinnedSoundsAfterTrim(unmuted, 'video-aaaaaa', 'video-aaaaaa.mp4', [1, 2], 1), undefined);
  });
});

describe('titles on a scene made shorter', () => {
  it('are brought in to end with it: the empty stretches go first, then the rest is scaled', () => {
    const titles = [
      { from: 0, to: 2 },
      { from: 3, to: 4 },
      { from: 8, to: 9 },
    ];
    // Nothing starts past a 10 s scene's end.
    assert.equal(titleTimeSqueeze(titles, 10), null);
    // A 6 s scene: the empty stretch from 4 to 8 is closed first (3 of its 4 s are needed).
    const squeeze = titleTimeSqueeze(titles, 6)!;
    assert.equal(squeeze(8), 5);
    assert.equal(squeeze(9), 6);
    assert.equal(squeeze(2), 2, 'what comes before stays');
    const fitted = fitTitleTimes(titles[2]!, 6, titles);
    assert.deepEqual(fitted, { from: 5, to: 6 });
    // Too little room in the gaps: the rest is scaled into the scene.
    const tight = titleTimeSqueeze([{ from: 0, to: 4 }, { from: 4, to: 8 }], 3)!;
    assert.ok(tight(8) <= 3 + 1e-9);
    assert.ok(tight(4) < 3);
  });

  it('show where the scene now ends on the timeline', () => {
    const parts = titleParts([{ key: 'one', nat: 6, p0: 0, dur: 6 }]);
    const late = { scene: 'one', from: 8, to: 9 };
    assert.equal(titleSpan(late, parts, [{ from: 0, to: 2 }, late]) !== null, true);
    assert.deepEqual(titleSpan(late, parts, [{ from: 0, to: 2 }, late]), { part: 0, at: 5, end: 6 });
  });
});

describe('a copy of a laid item', () => {
  it('starts silent, keeps nothing of its source’s own state, and gets its own row above it', () => {
    const video = { id: 'v1', kind: 'video' as const, asset: 'clip.mp4', scene: 'one', at: 0, dur: 2, level: 0.8, locked: true as const, hidden: true as const, loud: 0.5, said: [{ at: 0, dur: 1, text: 'hi' }], lang: 'en' };
    const shape = { id: 's1', kind: 'shape' as const, shape: 'rect' as const, scene: 'one', at: 0, dur: 2 };
    const record = { items: [shape, video], mutes: [], stack: [['v1'], ['s1']] };
    const next = withLaidCopy(record, { ...video, id: 'v2' }, 'v1');
    const copy = next.items.find((item) => item.id === 'v2')!;
    assert.equal(copy.level, 0);
    assert.deepEqual([copy.locked, copy.hidden, copy.loud, copy.said, copy.lang], [undefined, undefined, undefined, undefined, undefined]);
    assert.deepEqual(next.items.map((item) => item.id), ['s1', 'v2', 'v1'], 'laid just under its source');
    assert.deepEqual(next.stack, [['v2'], ['v1'], ['s1']]);
    const plain = withLaidCopy({ items: [shape], mutes: [] }, { ...shape, id: 's2' }, 's1');
    assert.equal(plain.stack, undefined);
  });
});
