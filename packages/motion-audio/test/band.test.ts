import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BAND_AIR, BAND_DRUMS, BAND_EFFECTS, BAND_PITCHED, bandInstrument, filmSeconds, isKnownBandName } from '@openartifactsai/motion-core';
import type { ScoreEvent } from '@openartifactsai/motion-core';
import { toMidi } from '../src/midi.ts';
import { resolveBandPatch, takeAt } from '../src/synth/band.ts';
import { voiceOf } from '../src/synth/voice.ts';

const event = (fields: Partial<ScoreEvent> & Pick<ScoreEvent, 'kind' | 'patch'>): ScoreEvent => ({ t: filmSeconds(0), dur: 0.5, midi: 60, vel: 100, ...fields });

describe('the band', () => {
  it('knows every instrument by its own name, each once', () => {
    const all = [...BAND_PITCHED, ...BAND_DRUMS, ...BAND_EFFECTS, ...BAND_AIR];
    assert.equal(BAND_PITCHED.length, 43);
    assert.equal(BAND_DRUMS.length, 22);
    assert.equal(BAND_EFFECTS.length, 47);
    assert.equal(BAND_AIR.length, 12);
    for (const name of BAND_PITCHED) assert.deepEqual(bandInstrument('lead', name), { sort: 'pitched', name });
    for (const name of BAND_DRUMS) assert.deepEqual(bandInstrument('drums', name), { sort: 'drum', name });
    for (const name of BAND_EFFECTS) assert.deepEqual(bandInstrument('fx', name), { sort: 'effect', name });
    for (const name of BAND_AIR) assert.deepEqual(bandInstrument('air', name), { sort: 'air', name });
    // Names shared between sorts (bell, chime, pad, room…) are found by the track's own sort first.
    assert.ok(new Set(all).size < all.length);
  });

  it('reads other names, any case, before the lists', () => {
    assert.deepEqual(bandInstrument('keys', 'EP'), { sort: 'pitched', name: 'rhodes' });
    assert.deepEqual(bandInstrument('bass', ' bass '), { sort: 'pitched', name: 'upright' });
    assert.deepEqual(bandInstrument('lead', 'keys'), { sort: 'pitched', name: 'piano' });
    assert.deepEqual(bandInstrument('drums', 'sidestick'), { sort: 'drum', name: 'rim' });
    assert.deepEqual(bandInstrument('drums', 'woodblock'), { sort: 'drum', name: 'tock' });
    assert.deepEqual(bandInstrument('fx', 'revswell'), { sort: 'effect', name: 'swell' });
    assert.deepEqual(bandInstrument('fx', 'sparkle'), { sort: 'effect', name: 'shimmer' });
  });

  it('looks a name up among the track’s own sort first, then the others', () => {
    assert.deepEqual(bandInstrument('pad', 'bell'), { sort: 'pitched', name: 'bell' });
    assert.deepEqual(bandInstrument('fx', 'bell'), { sort: 'effect', name: 'bell' });
    assert.deepEqual(bandInstrument('lead', 'kick'), { sort: 'drum', name: 'kick' });
    assert.deepEqual(bandInstrument('drums', 'whoosh'), { sort: 'effect', name: 'whoosh' });
    assert.deepEqual(bandInstrument('fx', 'marimba'), { sort: 'pitched', name: 'marimba' });
    assert.deepEqual(bandInstrument('air', 'room'), { sort: 'air', name: 'room' });
    assert.equal(bandInstrument('air', 'piano'), null);
  });

  it('plays a pitched track’s usual instrument for a name it does not know; other tracks stay quiet', () => {
    assert.deepEqual(bandInstrument('lead', 'theremin'), { sort: 'pitched', name: 'piano' });
    assert.deepEqual(bandInstrument('keys', ''), { sort: 'pitched', name: 'rhodes' });
    assert.deepEqual(bandInstrument('pad', 'nosuch'), { sort: 'pitched', name: 'strings' });
    assert.deepEqual(bandInstrument('bass', 'nosuch'), { sort: 'pitched', name: 'upright' });
    assert.equal(bandInstrument('drums', 'gong'), null);
    assert.equal(bandInstrument('fx', 'thunder-ish'), null);
    assert.equal(bandInstrument('air', 'snow'), null);
    assert.equal(isKnownBandName('lead', 'theremin'), false);
    assert.equal(isKnownBandName('lead', 'stop'), true);
  });

  it('treats stop and filter as moves, not sounds', () => {
    assert.equal(resolveBandPatch('bass', 'stop'), null);
    assert.equal(resolveBandPatch('pad', 'Filter'), null);
    assert.equal(resolveBandPatch('drums', 'stop'), null);
  });

  it('picks one of three takes of a drum by its time', () => {
    const takes = new Set([0, 0.25, 0.5, 0.75, 1, 1.5].map(takeAt));
    assert.deepEqual([...takes].sort(), [0, 1, 2]);
    assert.equal(resolveBandPatch('drums', 'snare', 1)?.variant, takeAt(1));
  });

  it('reads an event’s track before its patch, and leaves older events as they were', () => {
    assert.equal(voiceOf(event({ kind: 'note', patch: 'rhodes', track: 'keys' }))?.patch.name, 'rhodes');
    assert.equal(voiceOf(event({ kind: 'note', patch: 'rhodes' }))?.patch.name, 'ep');
    assert.equal(voiceOf(event({ kind: 'note', patch: 'vibes' }))?.patch.kind, 'note');
    assert.equal(voiceOf(event({ kind: 'drum', patch: 'punch', track: 'drums', midi: 0 }))?.patch.name, 'punch');
    assert.equal(voiceOf(event({ kind: 'fx', patch: 'rain', track: 'air', midi: 0, dur: 300 }))?.sound.dur, 300);
    assert.equal(voiceOf(event({ kind: 'fx', patch: 'gong', track: 'drums' })), null);
  });

  it('writes band instruments and drums into the MIDI file, and leaves out effects and beds', () => {
    const file = toMidi({
      events: [
        event({ kind: 'note', patch: 'rhodes', track: 'keys' }),
        event({ kind: 'drum', patch: 'punch', track: 'drums', midi: 0 }),
        event({ kind: 'fx', patch: 'riser', track: 'fx', midi: 0 }),
        event({ kind: 'fx', patch: 'rain', track: 'air', midi: 0 }),
      ],
      master: { gain: -6, fadeOut: 1, pump: 9 },
      tempo: { bpm: 100, t0: filmSeconds(0) },
    });
    const text = Buffer.from(file).toString('latin1');
    assert.ok(text.includes('keys (rhodes)'));
    assert.ok(text.includes('drums + foley'));
    assert.ok(!text.includes('riser'));
    assert.ok(!text.includes('rain'));
    // Electric piano on its channel, the kick (36) on channel 10.
    assert.ok(file.some((byte, index) => byte === 0xc0 && file[index + 1] === 4));
    assert.ok(file.some((byte, index) => byte === 0x99 && file[index + 1] === 36));
  });
});
