import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  cutTakesFrom,
  faceOfSpot,
  faceSpotOf,
  hasRoomForTake,
  heardTakes,
  isLaidTake,
  laidTakeFace,
  laidVoiceOn,
  laidWithTake,
  mutedTakeAssets,
  newTakeAssetName,
  owedTakeSpans,
  parseLaidRecord,
  planWithTakes,
  serializeLaidRecord,
  setLaidVoice,
  takeAt,
  withOwed,
  type LaidPart,
  type LaidRecord,
  isLaidTakeAsset,
} from '../src/index.ts';

const parts: LaidPart[] = [
  { key: 's1', start: 0, dur: 4, label: 'Opening' },
  { key: 's2', start: 4, dur: 6, label: 'Middle' },
];
const empty: LaidRecord = { items: [], mutes: [] };
const seq = (): (() => number) => {
  let n = 0;
  return () => ((n += 1) * 0.137) % 1;
};

describe('a voiceover take', () => {
  test('is a sound of a voice file, and gets a fresh name', () => {
    assert.equal(isLaidTake({ kind: 'sound', asset: 'voice-ab12cd.mp4' }), true);
    assert.equal(isLaidTake({ kind: 'sound', asset: 'voice-ab12cd.mp4', of: 's1' }), false);
    assert.equal(isLaidTake({ kind: 'video', asset: 'voice-ab12cd.mp4' }), false);
    const fresh = newTakeAssetName(['voice-000000.mp4']);
    assert.ok(isLaidTakeAsset(fresh), fresh);
    assert.notEqual(fresh, 'voice-000000.mp4');
  });

  test('is laid as a piece per scene it crosses, named after the scene', () => {
    const laid = laidWithTake(empty, parts, 'voice-aaaaaa.mp4', { from: 2, to: 7 }, laidTakeFace(empty));
    assert.ok(laid);
    const [first, second] = laid.items;
    assert.equal(laid.items.length, 2);
    assert.deepEqual([first!.scene, first!.at, first!.dur, first!.from, first!.name], ['s1', 2, 2, undefined, 'Opening']);
    assert.deepEqual([second!.scene, second!.at, second!.dur, second!.from, second!.name], ['s2', 0, 3, 2, 'Middle']);
    assert.deepEqual(first!.face, { x: 0.965, y: 0.93, size: 0.26 });
  });

  test('cuts the take under it into what sticks out before and after', () => {
    const one = laidWithTake(empty, parts, 'voice-aaaaaa.mp4', { from: 4, to: 10 })!;
    const two = laidWithTake(one, parts, 'voice-bbbbbb.mp4', { from: 6, to: 7 })!;
    const takes = two.items.filter((item) => item.asset === 'voice-aaaaaa.mp4').sort((a, b) => a.at - b.at);
    assert.deepEqual(
      takes.map((item) => [item.at, item.dur, item.from ?? 0]),
      [
        [0, 2, 0],
        [3, 3, 3],
      ],
    );
    assert.equal(two.items.filter((item) => item.asset === 'voice-bbbbbb.mp4').length, 1);
  });

  test('is too short under a quarter second', () => {
    assert.equal(laidWithTake(empty, parts, 'voice-aaaaaa.mp4', { from: 1, to: 1.2 }), null);
    assert.equal(hasRoomForTake(empty, parts, 1), true);
  });

  test('is heard up to where the next take starts', () => {
    const one = laidWithTake(empty, parts, 'voice-aaaaaa.mp4', { from: 4, to: 10 })!;
    const two = { ...one, items: [...one.items, { id: 'late01', kind: 'sound' as const, asset: 'voice-bbbbbb.mp4', scene: 's2', at: 4, dur: 1 }] };
    const heard = heardTakes(two, parts);
    assert.deepEqual(
      heard.map((take) => [take.item.asset, take.start, take.end]),
      [
        ['voice-aaaaaa.mp4', 4, 8],
        ['voice-bbbbbb.mp4', 8, 9],
      ],
    );
    assert.equal(takeAt(two, parts, 8.5)?.asset, 'voice-bbbbbb.mp4');
    assert.deepEqual(heardTakes(setLaidVoice(two, 'own', false), parts), []);
    assert.deepEqual([...mutedTakeAssets(setLaidVoice(two, 'own', false))].sort(), ['voice-aaaaaa.mp4', 'voice-bbbbbb.mp4']);
  });

  test('a take laid later at the same moment plays instead; takes that follow on in one file are one sound', () => {
    const one = laidWithTake(empty, parts, 'voice-aaaaaa.mp4', { from: 4, to: 10 })!;
    const same = { ...one, items: [...one.items, { id: 'same01', kind: 'sound' as const, asset: 'voice-bbbbbb.mp4', scene: 's2', at: 0, dur: 2 }] };
    assert.deepEqual(
      heardTakes(same, parts).map((take) => take.item.asset),
      ['voice-bbbbbb.mp4'],
    );
    const halves = {
      items: [
        { id: 'half01', kind: 'sound' as const, asset: 'voice-aaaaaa.mp4', scene: 's2', at: 0, dur: 2 },
        { id: 'half02', kind: 'sound' as const, asset: 'voice-aaaaaa.mp4', scene: 's2', at: 2, dur: 2, from: 2 },
      ],
      mutes: [],
    };
    const sounds = planWithTakes({ sounds: [], shown: [], leftOut: [], end: 10 }, halves, parts).sounds;
    assert.deepEqual(
      sounds.map((use) => [use.at, use.dur, use.second, use.take]),
      [[4, 4, 0, true]],
    );
  });

  test('cut out of the middle owes the stretch no longer heard', () => {
    const one = laidWithTake(empty, parts, 'voice-aaaaaa.mp4', { from: 4, to: 10 })!;
    const cut = { ...one, items: cutTakesFrom(one, parts, { from: 6, to: 7 }).ends };
    const owed = owedTakeSpans(new Map(), one, cut);
    assert.deepEqual(owed.get('voice-aaaaaa.mp4'), [[2, 3]]);
    const written = withOwed(cut, owed);
    assert.deepEqual(parseLaidRecord(JSON.parse(serializeLaidRecord(written)!)).owed, { 'voice-aaaaaa.mp4': [[2, 3]] });
  });
});

describe('voices', () => {
  test('are on until turned off, and a record with one off is kept', () => {
    const off = setLaidVoice(empty, 'agent', false);
    assert.equal(laidVoiceOn(off, 'agent'), false);
    assert.equal(laidVoiceOn(off, 'own'), true);
    const text = serializeLaidRecord(off, { about: false });
    assert.equal(text, '{"v":1,"items":[],"mutes":[],"voices":{"agent":"off"}}');
    assert.deepEqual(parseLaidRecord(JSON.parse(text!)).voices, { agent: 'off' });
    assert.equal(serializeLaidRecord(setLaidVoice(off, 'agent', true)), null);
  });
});

describe('a take with a face and words', () => {
  test('reads back; on another item they spoil the entry', () => {
    const take = { id: 'a1', kind: 'sound', asset: 'voice-aaaaaa.mp4', scene: 's1', at: 0, dur: 2, face: { x: 0.5, y: 1, size: 0.3 }, words: [{ at: 0, dur: 0.4, text: 'Hello' }] };
    const read = parseLaidRecord({ v: 1, items: [take, { ...take, id: 'a2', asset: 'clip.mp4' }], mutes: [] });
    assert.deepEqual(read.items.map((item) => item.id), ['a1']);
    assert.deepEqual(read.items[0]!.words, [{ at: 0, dur: 0.4, text: 'Hello' }]);
  });

  test('turns between its stored corner and the spot on the picture', () => {
    const frame = { width: 1920, height: 1080 };
    const spot = faceSpotOf({ x: 0.965, y: 0.93, size: 0.26 }, frame);
    assert.ok(spot.x > 0.8 && spot.y > 0.7 && spot.w > 0.14 && spot.w < 0.15);
    assert.deepEqual(faceOfSpot(spot, frame), { x: 0.965, y: 0.93, size: 0.26 });
  });
});
