import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BAND_AIR, BAND_DRUMS, BAND_EFFECTS, BAND_PITCHED } from '@openartifactsai/motion-core';
import type { BandTrack } from '@openartifactsai/motion-core';
import { measureIntegratedLoudness } from '../src/loudness.ts';
import { SampleCache, bandGain, bandRender, renderKey, renderSeconds, resolveBandPatch, synthesize, tapeSpeed, tapeStop } from '../src/synth/band.ts';
import type { BandPatch, BandRender } from '../src/synth/band.ts';
import type { Sound } from '../src/synth/voice.ts';

const RATE = 24000;

const sound = (fields: Partial<Sound> = {}): Sound => ({ dur: 0.6, midi: 60, vel: 100, settings: {}, ...fields });

function patchOf(track: BandTrack, name: string): BandPatch {
  const patch = resolveBandPatch(track, name, 0.5);
  assert.ok(patch !== null, name);
  return patch;
}

const renderOf = (track: BandTrack, name: string, fields: Partial<Sound> = {}): BandRender => bandRender(patchOf(track, name), sound(fields), RATE);

function check(name: string, r: BandRender): void {
  const channels = synthesize(r);
  const frames = Math.round(renderSeconds(r) * r.rate);
  assert.ok(channels.length === 1 || channels.length === 2, `${name}: channels`);
  let peak = 0;
  let energy = 0;
  for (const channel of channels) {
    assert.ok(Math.abs(channel.length - frames) <= 2, `${name}: ${channel.length} frames, expected ${frames}`);
    for (const value of channel) {
      assert.ok(Number.isFinite(value), `${name}: not a number`);
      peak = Math.max(peak, Math.abs(value));
      energy += value * value;
    }
  }
  assert.ok(peak <= 1, `${name}: peak ${peak}`);
  assert.ok(peak > 0.05, `${name}: silent (peak ${peak})`);
  assert.ok(energy > 0, `${name}: no energy`);
}

/** Pitch by counting upward zero crossings in a stretch, in Hz. */
function crossings(samples: Float32Array, from: number, to: number, rate: number): number {
  let count = 0;
  for (let i = Math.max(1, Math.round(from * rate)); i < Math.min(samples.length, Math.round(to * rate)); i++) if (samples[i - 1]! < 0 && samples[i]! >= 0) count++;
  return count / (to - from);
}

describe('the band’s sounds', () => {
  it('gives every pitched instrument a sound: finite, within full scale, as long as it says', () => {
    for (const name of BAND_PITCHED) check(name, renderOf('lead', name));
  });

  it('gives every drum a sound, each of its takes', () => {
    for (const name of BAND_DRUMS) for (const t of [0, 1 / 53, 2 / 53]) check(`${name}@${t}`, bandRender(resolveBandPatch('drums', name, t)!, sound({ midi: 0 }), RATE));
  });

  it('gives every effect a sound, short and timed ones alike', () => {
    for (const name of BAND_EFFECTS) {
      check(name, renderOf('fx', name, { midi: 0 }));
      check(`${name} long`, renderOf('fx', name, { midi: 0, dur: 2.5 }));
    }
  });

  it('keeps one set of interface sounds for a film and varies it with the music', () => {
    const signatures = new Set<string>();
    for (const name of ['typing', 'page', 'toggle', 'swipe', 'notify', 'success', 'error']) {
      const play = (deal: number) => synthesize(renderOf('fx', name, { midi: 0, settings: { deal } }))[0]!;
      const first = play(1201);
      assert.deepEqual(first, play(1201), name);
      assert.notDeepEqual(first, play(1202), name);
      signatures.add(first.subarray(0, 1200).join());
    }
    assert.equal(signatures.size, 7);
    const strikes = synthesize(renderOf('fx', 'typing', { dur: 2 }))[0]!;
    for (let i = 0; i < 2; i += 0.25)
      assert.ok(strikes.subarray(i * RATE, (i + 0.25) * RATE).some((s) => Math.abs(s) > 0.08));
    assert.ok(renderSeconds(renderOf('fx', 'typing', { dur: 30 })) < 9);
  });

  it('gives every air bed a loop', () => {
    for (const name of BAND_AIR) check(name, renderOf('air', name, { midi: 0, dur: 20 }));
  });

  it('sounds different from one instrument to the next', () => {
    const keys = new Set<string>();
    for (const name of BAND_PITCHED) {
      const [left] = synthesize(renderOf('lead', name, { dur: 0.3 }));
      keys.add(Array.from(left!.subarray(200, 260), (value) => value.toFixed(4)).join());
    }
    assert.equal(keys.size, BAND_PITCHED.length);
  });

  it('renders the same note to the same samples every time', () => {
    for (const [track, name] of [['lead', 'supersaw'], ['drums', 'snare'], ['fx', 'rain'], ['air', 'crowd'], ['keys', 'guitar']] as const) {
      const r = renderOf(track, name, { midi: track === 'lead' || track === 'keys' ? 64 : 0 });
      const first = synthesize(r);
      const second = synthesize(r);
      assert.equal(first.length, second.length);
      first.forEach((channel, index) => assert.deepEqual(channel, second[index], `${name}: channel ${index}`));
    }
  });

  it('bends a note from above its pitch down to it', () => {
    const plain = synthesize(renderOf('lead', 'sub', { midi: 57, dur: 1, settings: {} }))[0]!;
    const bent = synthesize(renderOf('lead', 'sub', { midi: 57, dur: 1, settings: { bend: 1200 } }))[0]!;
    const early = crossings(bent, 0.01, 0.05, RATE);
    const late = crossings(bent, 0.6, 0.9, RATE);
    assert.ok(Math.abs(crossings(plain, 0.6, 0.9, RATE) - 220) < 12);
    assert.ok(Math.abs(late - 220) < 12, `settles at ${late} Hz`);
    assert.ok(early > 300, `starts high: ${early} Hz`);
  });

  it('keeps the bend in the render only for instruments that glide', () => {
    assert.equal(renderOf('lead', 'brass', { settings: { bend: 300 } }).bend, 300);
    assert.equal(renderOf('lead', 'piano', { settings: { bend: 300 } }).bend, 0);
    assert.equal(renderOf('drums', 'kick', { settings: { bend: 300 } }).bend, 0);
  });

  it('plays a bell, chime or glass effect as the pitched instrument of that name', () => {
    assert.deepEqual(renderOf('fx', 'bell').instrument, { sort: 'pitched', name: 'bell' });
    assert.equal(renderOf('fx', 'bell', { midi: 0 }).midi > 0, true);
  });

  it('plays the plain kick about 3 dB under the club kick', () => {
    const lufs = (name: string): number => {
      const rate = 48000;
      const out = new Float32Array(rate * 4);
      for (let beat = 0; beat < 8; beat++) {
        const patch = resolveBandPatch('drums', name, beat / 2)!;
        const [samples] = synthesize(bandRender(patch, sound({ midi: 0 }), rate));
        const level = bandGain(patch, 100);
        for (let i = 0; i < samples!.length && beat * 24000 + i < out.length; i++) out[beat * 24000 + i]! += level * samples![i]!;
      }
      return measureIntegratedLoudness({ sampleRate: rate, length: out.length, numberOfChannels: 1, getChannelData: () => out }).lufs;
    };
    const under = lufs('punch') - lufs('kick');
    assert.ok(under > 2 && under < 4, `${under} dB`);
  });

  it('holds loudness in a few layers, so near velocities share samples', () => {
    assert.equal(renderKey(renderOf('lead', 'piano', { vel: 100 })), renderKey(renderOf('lead', 'piano', { vel: 102 })));
    assert.notEqual(renderKey(renderOf('lead', 'piano', { vel: 100 })), renderKey(renderOf('lead', 'piano', { vel: 40 })));
    assert.equal(renderKey(renderOf('drums', 'kick', { dur: 0.2 })), renderKey(renderOf('drums', 'kick', { dur: 2 })));
  });
});

describe('a tape stop', () => {
  it('slows from full speed to a halt', () => {
    assert.equal(tapeSpeed(0), 1);
    assert.equal(tapeSpeed(1), 0);
    assert.ok(tapeSpeed(0.5) < 0.5 && tapeSpeed(0.5) > 0.3);
  });

  it('keeps the sound up to the stop, then ends it, silent from the stop’s end', () => {
    const rate = 1000;
    const samples = new Float32Array(3000).map((_, i) => Math.sin(i / 3));
    const stopped = tapeStop(samples, rate, 1, 0.5);
    assert.equal(stopped.length, 1500);
    assert.deepEqual(stopped.subarray(0, 1000), samples.subarray(0, 1000));
    assert.ok(Math.abs(stopped[1499]!) < 0.01);
  });

  it('is baked into a caught note: the samples end at the stop and come back whole on the next note', () => {
    const patch = patchOf('keys', 'organ');
    const caught = synthesize(bandRender(patch, sound({ dur: 2, cut: { after: 0.5, length: 0.4 } }), RATE));
    const whole = synthesize(bandRender(patch, sound({ dur: 2 }), RATE));
    assert.equal(caught[0]!.length, Math.round(0.9 * RATE));
    assert.ok(whole[0]!.length > caught[0]!.length);
    assert.deepEqual(caught[0]!.subarray(0, Math.round(0.5 * RATE)), whole[0]!.subarray(0, Math.round(0.5 * RATE)));
  });
});

describe('the band’s cache', () => {
  const make = (length: number) => () => [new Float32Array(length)];

  it('keeps samples up to its cap, dropping the least recently used first', () => {
    const cache = new SampleCache(1000);
    cache.get('a', make(400));
    cache.get('b', make(400));
    cache.get('a', make(400));
    cache.get('c', make(400));
    assert.ok(cache.samples <= 1000);
    assert.equal(cache.has('a'), true);
    assert.equal(cache.has('b'), false);
    assert.equal(cache.has('c'), true);
  });

  it('hands back what it keeps without making it again', () => {
    const cache = new SampleCache(1000);
    let made = 0;
    const counted = () => {
      made++;
      return [new Float32Array(10)];
    };
    const first = cache.get('x', counted);
    assert.equal(cache.get('x', counted), first);
    assert.equal(made, 1);
  });

  it('does not keep what is bigger than it all', () => {
    const cache = new SampleCache(100);
    const big = cache.get('big', make(500));
    assert.equal(big[0]!.length, 500);
    assert.equal(cache.size, 0);
    assert.equal(cache.samples, 0);
  });

  it('can be emptied', () => {
    const cache = new SampleCache(1000);
    cache.get('a', make(10));
    cache.clear();
    assert.equal(cache.size, 0);
    assert.equal(cache.samples, 0);
  });
});
