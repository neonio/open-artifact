import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  filmSeconds,
  freeScoreTakes,
  isExtraScoreTakeModule,
  isLaidBandMuted,
  isScoreTakeModule,
  laidBandLevel,
  laidScoreMix,
  mergeLaid,
  musicVariationsRequest,
  musicVariationsSay,
  nextScoreTakes,
  parseLaidRecord,
  pickedScoreTake,
  scoreTakesPresent,
  serializeLaidRecord,
  takesCanBeAsked,
  withLaidBand,
  withMusicTake,
  type LaidRecord,
  type ScoreData,
  type ScoreEvent,
} from '../src/index.ts';

const EMPTY: LaidRecord = { items: [], mutes: [] };
const event = (t: number, kind: ScoreEvent['kind'], patch = 'kick'): ScoreEvent => ({ t: filmSeconds(t), dur: 0.2, kind, patch, midi: 60, vel: 100 });

describe('music and effects bands in laid.json', () => {
  test('a record with only a band keeps its file, and reads back', () => {
    const record = withLaidBand(EMPTY, 'music', { level: 0.456 });
    assert.deepEqual(record.music, { level: 0.46 });
    const text = serializeLaidRecord(record);
    assert.notEqual(text, null);
    assert.deepEqual(parseLaidRecord(text!)?.music, { level: 0.46 });
  });

  test('a band at its defaults is dropped', () => {
    const off = withLaidBand(EMPTY, 'effects', { off: true });
    assert.deepEqual(off.effects, { off: true });
    const back = withLaidBand(off, 'effects', { off: false });
    assert.equal(back.effects, undefined);
    assert.equal(serializeLaidRecord(back), null);
  });

  test('only the music keeps a variation, and only above 1', () => {
    assert.deepEqual(withLaidBand(EMPTY, 'music', { take: 3 }).music, { take: 3 });
    assert.equal(withLaidBand(EMPTY, 'effects', { take: 3 }).effects, undefined);
    assert.equal(withLaidBand(withLaidBand(EMPTY, 'music', { take: 3 }), 'music', { take: 1 }).music, undefined);
  });

  test('muting keeps how loud it was, and unmuting brings it back', () => {
    const muted = withLaidBand(withLaidBand(EMPTY, 'music', { level: 0.5 }), 'music', { muted: true });
    assert.deepEqual(muted.music, { level: 0, loud: 0.5 });
    assert.equal(isLaidBandMuted(muted.music), true);
    assert.deepEqual(withLaidBand(muted, 'music', { muted: false }).music, { level: 0.5 });
  });

  test('a removed band plays at 0; the mix is left out at full levels', () => {
    const record = withLaidBand(withLaidBand(EMPTY, 'music', { off: true }), 'effects', { level: 0.3 });
    assert.equal(laidBandLevel(record, 'music'), 0);
    assert.deepEqual(laidScoreMix(record), { music: 0, effects: 0.3 });
    assert.equal(laidScoreMix(EMPTY), undefined);
  });

  test('values out of bounds drop the band, not the record', () => {
    const text = JSON.stringify({ items: [], mutes: [], music: { take: 12 }, effects: { level: 0.5, take: 2 } });
    const record = parseLaidRecord(text);
    assert.notEqual(record, null);
    assert.equal(record!.music, undefined);
    assert.equal(record!.effects, undefined);
  });

  test('undoing a band change keeps what someone else changed since', () => {
    const base = EMPTY;
    const mine = withLaidBand(base, 'music', { level: 0.4 });
    const theirs = withLaidBand(base, 'effects', { off: true });
    const merged = mergeLaid(base, mine, theirs);
    assert.deepEqual(merged.music, { level: 0.4 });
    assert.deepEqual(merged.effects, { off: true });
  });
});

describe('music variations', () => {
  const names = ['scenes.json', 'score.js', 'score-2.js', 'score-4.js~1', 'score-4.js~2'];

  test('takes are counted from their modules, split ones too, in a film of scenes', () => {
    assert.deepEqual(scoreTakesPresent(names), [1, 2, 4]);
    assert.deepEqual(scoreTakesPresent(['score.js', 'score-2.js']), [1]);
    assert.equal(isScoreTakeModule('score-4.js~2', 4), true);
    assert.equal(isExtraScoreTakeModule('score-9.js'), true);
    assert.equal(isExtraScoreTakeModule('score-1.js'), false);
    assert.equal(takesCanBeAsked(names), true);
  });

  test('the take that plays is the record\'s while the film has it', () => {
    const record = withLaidBand(EMPTY, 'music', { take: 4 });
    assert.equal(pickedScoreTake(record, [1, 2, 4]), 4);
    assert.equal(pickedScoreTake(record, [1, 2]), 1);
  });

  test('the next two free numbers, past the one the record names', () => {
    assert.deepEqual(freeScoreTakes(names), [3, 5, 6, 7, 8, 9]);
    assert.deepEqual(nextScoreTakes(names, withLaidBand(EMPTY, 'music', { take: 3 })), [5, 6]);
    assert.deepEqual(nextScoreTakes(['scenes.json', ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `score-${n}.js`)], EMPTY), []);
  });

  test('the request names the numbers and the section to follow', () => {
    assert.equal(musicVariationsSay([2, 3]), 'Make music variations 2 and 3');
    assert.equal(musicVariationsSay([5]), 'Make music variation 5');
    assert.match(musicVariationsRequest([2, 3]).text, /reference\/sound\.md, "Variations of the music"/);
  });

  test('a variation brings its notes and drums and its pump; the effects and master stay', () => {
    const main: ScoreData = { events: [event(0, 'drum'), event(1, 'fx', 'whoosh')], master: { gain: -6, fadeOut: 1, loudness: -16, pump: 6 } };
    const other: ScoreData = { events: [event(0.5, 'note', 'piano'), event(2, 'fx', 'pop')], master: { gain: 0, fadeOut: 2, pump: 9 }, tempo: { bpm: 100, t0: filmSeconds(0) } };
    const taken = withMusicTake(main, other, 2);
    assert.equal(taken.droppedEffects, true);
    assert.deepEqual(
      taken.score?.events.map((each) => [each.t, each.kind]),
      [
        [0.5, 'note'],
        [1, 'fx'],
      ],
    );
    assert.deepEqual(taken.score?.master, { gain: -6, fadeOut: 1, loudness: -16, pump: 9 });
    assert.equal(taken.score?.take, 2);
    assert.equal(taken.score?.tempo?.bpm, 100);
  });

  test('a variation with no music gives nothing to play', () => {
    const main: ScoreData = { events: [event(0, 'drum')], master: { gain: -6, fadeOut: 1 } };
    assert.equal(withMusicTake(main, { events: [event(1, 'fx')], master: { gain: -6, fadeOut: 1 } }, 3).score, null);
  });
});
