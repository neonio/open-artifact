import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { playSeconds } from '@openartifactsai/motion-core';
import { HeldStore, heldKey } from '../src/runtime/held-store.ts';
import { readScenes, sharedParts } from '../src/runtime/scenes/read.ts';
import { recordScore } from '../src/runtime/score.ts';
import type { BandAt, BandNote, ScoreBuilder } from '../src/runtime/score.ts';

const scenes = (list: unknown[], more: Record<string, unknown> = {}): string => JSON.stringify({ v: 1, stage: 'final', prompt: '2', ...more, scenes: list });

describe('scenes.json on the stage', () => {
  it('reads each scene’s entrance and names those it cannot read', () => {
    const record = readScenes(
      scenes(
        [
          { id: 'a', dur: 2 },
          { id: 'b', dur: 2, enter: 'push' },
          { id: 'c', dur: 2, enter: { kind: 'iris', dur: 9 } },
          { id: 'd', dur: 2, enter: 'cut' },
          { id: 'e', dur: 2, enter: 'melt' },
        ],
        { lang: 'fr' },
      ),
    );
    assert.deepEqual(
      record.scenes.map((scene) => scene.enter ?? null),
      [null, { kind: 'push', dur: 0.6 }, { kind: 'iris', dur: 1.5 }, null, null],
    );
    assert.deepEqual(record.odd, ['scene 5']);
    assert.equal(record.lang, 'fr');
  });

  it('runs shared-<n>-<thing>.js in number order and never the others', () => {
    const names = ['scene-a.js', 'shared-10-sea.js', 'shared.js', 'shared-2-boat.js', 'shared-1-kit.js', 'shared-kit.js', 'shared-3.js', 'scores.js'];
    assert.deepEqual(sharedParts(names), { run: ['shared-1-kit.js', 'shared-2-boat.js', 'shared-10-sea.js'], skipped: ['shared-kit.js', 'shared-3.js'] });
  });
});

describe('the score', () => {
  it('still plays the first form', () => {
    const score = recordScore((S: ScoreBuilder) => {
      S.tempo(120);
      S.program('m', 'marimba');
      S.note('m', 'C4', { beat: 2 });
      S.drums({ kick: 'x.x.' });
      S.fx('whoosh', 1.25);
      S.master({ gain: -8 });
    });
    assert.deepEqual(
      score.events.map((event) => [event.kind, event.patch, event.t]),
      [
        ['drum', 'kick', 0],
        ['note', 'marimba', 1],
        ['drum', 'kick', 0.5],
        ['fx', 'whoosh', 1.25],
      ].sort((a, b) => Number(a[2]) - Number(b[2])),
    );
    assert.equal(score.master.pump, undefined);
    assert.ok(score.events.every((event) => event.track === undefined));
  });

  it('plays each scene’s notes from the beat nearest its start, on the band’s tracks', () => {
    let seen: number | null = null;
    const score = recordScore((S: ScoreBuilder) => {
      S.tempo(120, { t0: 0 });
      // 2.1 s is beat 4.2: beats count from beat 4 (2 s), and at(0) is 0.2 of a beat on.
      S.scene(2.1, (n: BandNote, at: BandAt) => {
        seen = at(0);
        n('keys', 0, 2, [60, 64], 0.5, 'rhodes', { bend: -200 });
        n('drums', 1, 0.25, null, 1, 'punch');
        n('bass', 0, 4, null, 1, 'stop');
        n('pad', 0, 1, 50, 0, 'strings');
        n('pad', 0, 1, null, 0, 'filter');
      });
      S.master({ fadeOut: 1.5, pump: 9 });
    });
    assert.ok(seen !== null && Math.abs(seen - 0.2) < 1e-9);
    assert.deepEqual(
      score.events.map((event) => [event.track, event.kind, event.patch, event.midi, event.t, event.vel]),
      [
        ['keys', 'note', 'rhodes', 60, 2, 64],
        ['keys', 'note', 'rhodes', 64, 2, 64],
        ['bass', 'note', 'stop', 0, 2, 127],
        ['pad', 'note', 'filter', 0, 2, 1],
        ['drums', 'drum', 'punch', 0, 2.5, 127],
      ],
    );
    assert.deepEqual(score.events[0]?.params, { bend: -200 });
    assert.equal(score.events[0]?.dur, 1);
    assert.equal(score.master.pump, 9);
    assert.equal(score.master.fadeOut, 1.5);
  });

  it('keeps the notes a scene wrote before it threw, and the other scenes whole', () => {
    const errors: string[] = [];
    const before = console.error;
    console.error = (message: unknown) => errors.push(String(message));
    try {
      const score = recordScore((S: ScoreBuilder) => {
        S.scene(0, (n: BandNote) => {
          n('lead', 0, 1, 72, 0.5, 'flute');
          n('vocals', 1, 1, 72, 0.5, 'ooh');
          n('lead', 2, 1, 74, 0.5, 'flute');
        });
        S.scene(4, (n: BandNote) => n('fx', 0, 1, null, 0.4, 'portal'));
        S.master({ pump: 99 });
      });
      assert.deepEqual(
        score.events.map((event) => [event.track, event.patch, event.t]),
        [
          ['lead', 'flute', 0],
          ['fx', 'portal', 4],
        ],
      );
      assert.equal(score.master.pump, 30);
      assert.equal(errors.length, 1);
      assert.match(errors[0] ?? '', /S\.scene\(0\) stopped.*"vocals" is not a track \(use lead, keys, pad, bass, drums, fx or air\)/);
    } finally {
      console.error = before;
    }
  });
});

describe('the score as stills count it', () => {
  it('counts a band note unknown only when it has no voice and is not quiet by design', async () => {
    const { scoreReport } = await import('../src/tools/score.ts');
    const score = recordScore((S: ScoreBuilder) => {
      S.scene(0, (n: BandNote) => {
        n('keys', 0, 1, 60, 0.5, 'rhodes');
        n('lead', 0, 1, 60, 0.5, 'theremin');
        n('drums', 0, 1, null, 0.5, 'punch');
        n('drums', 1, 1, null, 0.5, 'gong');
        n('bass', 0, 1, null, 1, 'stop');
        n('air', 0, 4, null, 0.3, 'rain');
      });
      S.program('m', 'nosuch');
      S.note('m', 'C4');
    });
    const played = { ...score, events: score.events.map((event) => ({ ...event, t: playSeconds(event.t) })) };
    assert.deepEqual(scoreReport(played, null).unknown.sort(), ['drum:gong', 'note:nosuch']);
  });
});

describe('the pictures scenes come on over', () => {
  it('keys a picture by the way the frame is taken', () => {
    assert.equal(heldKey({}), '');
    assert.equal(heldKey({ smallMedia: true, smooth: true, readFx: true }), 'msr');
    assert.equal(heldKey({ readFx: true }), 'r');
  });

  it('makes a picture again for a frame larger than the one kept', () => {
    const store = new HeldStore<string>();
    store.put('dawn', '', 1, 'dawn@1');
    assert.equal(store.due('dawn', '', 1), false);
    assert.equal(store.due('dawn', '', 0.5), false);
    assert.equal(store.due('dawn', '', 2), true);
    store.put('dawn', '', 2, 'dawn@2');
    assert.equal(store.due('dawn', '', 2), false);
    // A smaller picture never replaces a larger one.
    store.put('dawn', '', 1, 'dawn@1 again');
    assert.equal(store.pick('dawn'), 'dawn@2');
  });

  it('does not try again a picture that failed at that scale', () => {
    const store = new HeldStore<string>();
    store.fail('noon', 'r', 2);
    assert.equal(store.due('noon', 'r', 2), false);
    assert.equal(store.due('noon', 'r', 1), true);
    assert.equal(store.due('noon', '', 2), true);
  });

  it('lays only pictures taken the frame’s own way while it is taken', () => {
    const store = new HeldStore<string>();
    store.put('dusk', '', 1, 'play');
    store.put('dusk', 'm', 2, 'small');
    store.pull('m');
    assert.equal(store.pick('dusk'), 'small');
    store.pull('r');
    assert.equal(store.pick('dusk'), null);
    store.pull(null);
    assert.equal(store.pick('dusk'), 'play');
  });

  it('plays over the largest full picture when the load made none', () => {
    const store = new HeldStore<string>();
    store.put('night', 'm', 4, 'small clips');
    store.put('night', 's', 4, 'smoothed');
    assert.equal(store.pick('night'), null);
    store.put('night', 'r', 1, 'read at 1');
    store.put('night', 'r', 2, 'read at 2');
    assert.equal(store.pick('night'), 'read at 2');
    store.put('night', '', 0.5, 'loaded');
    assert.equal(store.pick('night'), 'loaded');
  });
});

describe('cues on the scene clock', () => {
  it('omits lost times instead of piling their sounds on the opening beat', () => {
    const notices: string[] = [];
    const previous = console.warn;
    console.warn = (message: string) => notices.push(message);
    try {
      const score = recordScore((S) => {
        const missing = new Map<string, number>().get('removed');
        S.scene(missing, (n: BandNote) => n('fx', 0, 1, null, 1, 'typing'));
        S.scene(Object(4), (n: BandNote) => n('fx', 0, 1, null, 1, 'toggle'));
        S.scene(0, (n: BandNote, at: BandAt) => {
          n('fx', at(NaN), 1, null, .6, 'error');
          n('keys', Infinity, 1, 60);
          n('fx', at(1), 1, null, .6, 'success');
        });
        S.note('bass', 42, { t: missing });
        S.chord('keys', [64, 67], { beat: NaN });
        S.pattern('keys', 'xx', { from: Object(0) });
        S.run('keys', [72, 60], { t: NaN });
        S.drum('kick', { t: Infinity });
        S.drums({ hat: 'X' }, { from: NaN });
        S.fx('thud', missing);
        S.ticks([NaN, 4]);
        S.note('piano', 60, { t: missing, beat: 4 });
        S.fx('pop');
      });
      assert.deepEqual(score.events.map((e) => [e.patch, e.t]), [['pop', 0], ['success', 1], ['piano', 2], ['tick', 4]]);
      assert.equal(notices.length, 1);
      assert.match(notices[0]!, /12/);
    } finally {
      console.warn = previous;
    }
  });

  it('selects the same sound family across scenes, independent of effect edits', () => {
    const family = (pitch: number, effect: string) => recordScore((S) => {
      S.note('bass', pitch, { t: 0 });
      S.scene(0, (n: BandNote) => n('fx', 0, 1, null, .5, effect));
      S.scene(2, (n: BandNote) => n('keys', 1, 1, 60, .5, 'Page'));
    }).events.map((e) => e.params?.deal);
    const [bass, toggle, page] = family(42, 'toggle');
    assert.equal(bass, undefined);
    assert.ok(toggle && toggle <= 9999);
    assert.equal(toggle, page);
    assert.equal(toggle, family(42, 'swipe')[1]);
    assert.notEqual(toggle, family(41, 'toggle')[1]);
  });
});
