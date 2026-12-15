import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_FX_EDITS,
  assignEffects,
  mergeLaid,
  parseLaidRecord,
  readSoundEdits,
  serializeLaidRecord,
  setSoundEdit,
  soundCueId,
  withLaidBand,
  type LaidRecord,
  type SoundCue,
} from '../src/index.ts';
const record: LaidRecord = { items: [], mutes: [] };
const cue = (t: number): SoundCue => ({ scene: 'chorus', t, sound: 'pop' });
describe('Score adjustments', () => {
  it('accepts only valid edits and keeps one per gesture', () => {
    const x = { ...cue(3), level: 0.95, by: 0.1, pitch: -2, as: '@soft-bell' };
    const bad = [{ note: 0 }, { t: Infinity }, { level: -1 }, { pitch: 13 }, { pitch: 0.1 }, { as: '/audio' }, { off: false }, { by: NaN }];
    assert.deepEqual(readSoundEdits([...bad.map((p) => ({ ...x, ...p })), x, { ...x, by: 0.4 }]), [x]);
    assert.deepEqual(readSoundEdits([cue(0)]), []);
  });
  it('undoes one change independently, preserving newer changes to another sound', () => {
    const one = setSoundEdit(record, cue(1), { level: 0.43 })!;
    const two = setSoundEdit(one, cue(2), { pitch: 4, as: 'chime' })!;
    const reply = setSoundEdit(two, cue(1), { level: 0.3 })!;
    const back = mergeLaid(two, one, reply);
    assert.deepEqual(back.fx, [{ ...cue(1), level: 0.3 }]);
    assert.deepEqual(setSoundEdit(back, cue(1), { level: 1 }), record);
  });
  it('resets and replaces at capacity, without silently dropping edits', () => {
    const full = { ...record, fx: Array.from({ length: MAX_FX_EDITS }, (_, n) => ({ ...cue(n), by: 0.1 })) };
    assert.equal(setSoundEdit(full, cue(100), { off: true }), null);
    assert.equal(setSoundEdit(full, cue(5), null)?.fx?.length, MAX_FX_EDITS - 1);
    assert.equal(setSoundEdit(full, cue(4), { pitch: 23 })?.fx?.[4]?.pitch, 12);
  });
  it('aligns repeated hits when independently taking the nearest one would lose a match', () => {
    const first = { ...cue(1.35), pitch: 1 },
      second = { ...cue(1.7), pitch: 2 };
    const matched = assignEffects([cue(1.5), cue(1), cue(1.5), cue(4)], [second, first]);
    assert.equal(matched.get(soundCueId(cue(1))), first);
    assert.equal(matched.get(soundCueId(cue(1.5))), second);
    assert.equal(matched.size, 2);
    assert.equal(assignEffects([{ ...cue(1), note: 60 }, cue(2.21)], [first, second]).size, 0);
  });
  it('keeps movement and trims with the mix through a saved edit, clearing defaults', () => {
    const music = withLaidBand(record, 'music', { level: 0.4, from: 0.25, to: 4, at: -0.1 });
    const fx = setSoundEdit(music, cue(2), { by: 0.035, pitch: -4, off: true })!;
    const text = serializeLaidRecord(fx, { about: false });
    assert.ok(text);
    assert.deepEqual(parseLaidRecord(JSON.parse(text)), fx);
    assert.equal(fx.fx![0]!.by, 0.04);
    assert.equal(withLaidBand(music, 'music', { to: 0.27 }), music);
    assert.deepEqual(withLaidBand(music, 'music', { level: 1, at: null, to: null, from: null }), record);
  });
});
