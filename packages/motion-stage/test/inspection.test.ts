import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BAND_TRACKS, filmSeconds, playSeconds } from '@openartifactsai/motion-core';
import { toolsFilm } from '../src/tools/film.ts';
import { mostlyStill, narrationHolds } from '../src/tools/holds.ts';
import { mixFindings, scoreFindings } from '../src/tools/listen.ts';
import type { PlayedScore, StageMeta } from '../src/protocol.ts';

const play = playSeconds;
const length = play(6);
const scene = (id: string, start: number) => ({ key: id, label: id, own: id, nat: 3, dur: 3, p0: play(start), a0: filmSeconds(start) });
const meta: StageMeta = {
  width: 640,
  height: 360,
  fps: 24,
  duration: length,
  filmDuration: filmSeconds(6),
  background: ['white', 'none'],
  chapters: [],
  scenes: null,
  parts: [scene('a', 0), scene('b', 3)],
};

test('a narration hold excludes credits, a disabled take and caption-only changes', async () => {
  const dark = new Uint8ClampedArray(96 * 54 * 4);
  const light = dark.slice();
  light.fill(255, light.length * 0.8);
  assert.equal(mostlyStill(dark, light, 96, true), true);
  assert.equal(mostlyStill(dark, light, 96, false), false);
  const talk = { lines: [{ at: play(0.1), dur: 5.9, audio: 'a.mp3', text: 'Hello' }], duck: null };
  const check = () => false;
  const notes = await narrationHolds(meta, talk, async () => dark, check);
  assert.equal(notes.length, 1);
  assert.match(notes[0]!, /^a holds/);
  assert.deepEqual(await narrationHolds(meta, { ...talk, hush: 'all' }, async () => dark, check), []);
  assert.deepEqual(await narrationHolds(meta, talk, async (t) => (t > 1 ? light : dark), check), []);
});
test('measure gaps, a hard ending, excess presence and notes sounding against each other', () => {
  const base = { kind: 'note', vel: 84, dur: 1, t: play(0) } as const;
  const score: PlayedScore = {
    master: { gain: 1, fadeOut: 0 },
    events: [
      { ...base, patch: 'piano', track: 'keys', midi: 60 },
      { ...base, patch: 'guitar', track: 'lead', midi: 61 },
      { ...base, t: play(5.8), patch: 'piano', track: 'keys', midi: 60 },
    ],
  };
  assert.match(scoreFindings(meta, score).join(' '), /sustained interval.*final chord/);
  const row = BAND_TRACKS.map(() => new Float64Array(60));
  const highs = BAND_TRACKS.map(() => new Float64Array(60));
  row[0]!.fill(1);
  row[0]!.fill(0, 15, 40);
  highs[0]!.fill(0.2, 0, 15);
  const notes = mixFindings(score, row, highs).join(' ');
  assert.match(notes, /ends abruptly/);
  assert.match(notes, /1.5s and 4.0s/);
  assert.match(notes, /kHz/);
  assert.doesNotMatch(mixFindings(score, row, highs, [{ at: 1, dur: 4 }]).join(' '), /drops below/);
  assert.deepEqual(mixFindings({ ...score, mix: { music: 0, effects: 1 } }, row, highs), []);
});

test('still tools open only a permitted local video copy and carry the source offset', () => {
  const hash = '36'.repeat(16);
  const media = (copies: boolean) =>
    toolsFilm({
      documents: {
        'film/meta': { v: 1, title: 'DJ', updatedAt: '' },
        'film/script': { code: 'window.CUT={};' },
        'assets/video.mp4': {
          mime: 'video/mp4',
          ref: 'local:v1-777-' + hash,
          local: { bytes: 777, copies, preview: { ref: '/_blob/' + hash, at: 1.1, dur: 2 } },
        },
      },
      blobs: { [hash]: 'AAAA' },
    }).film!;
  const film = media(true);
  assert.deepEqual(film.assets[0]?.preview, { at: 1.1, dur: 2 });
  assert.match(film.assets[0]?.url ?? '', /^data:video/);
  assert.equal(media(false).assets.length, 0);
  assert.deepEqual(media(false).unlinked, ['video.mp4']);
});
