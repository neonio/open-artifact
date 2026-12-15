import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_ENTER_SECONDS,
  FILM_PROMPT,
  MAX_SCENES,
  MAX_SCENE_BUILDS,
  MAX_ENTER_SECONDS,
  checkFilm,
  collectionBudget,
  enterLook,
  enterProgress,
  enterSeconds,
  filmUpgradeNotes,
  isCurrentFormat,
  isPageOnlyPath,
  isReplaceOnlyPath,
  isUnsplitModule,
  parseSceneBuilds,
  parseScenesFile,
  planFilmUpgrade,
  readSceneEnter,
  videoWritesProblem,
  withFilmPrompt,
} from '../src/index.ts';

const none = (): unknown => undefined;
const module = (text: string, kind = 'js'): string => JSON.stringify({ kind, text });
const scenesDoc = (record: Record<string, unknown>): string => module(JSON.stringify(record), 'json');

function film(scenes: Record<string, unknown> | null, more: Array<[string, string]> = []): Map<string, string> {
  return new Map([
    ['film/meta', JSON.stringify({ v: 1, title: 'Fox', updatedAt: '' })],
    ['film/script', JSON.stringify({ code: 'window.CUT = kit.scenes();' })],
    ...(scenes ? ([['modules/scenes.json', scenesDoc(scenes)]] as Array<[string, string]>) : []),
    ...more,
  ]);
}

describe('scene entrances', () => {
  it('reads each kind, alone or with a length, and cuts on anything else', () => {
    assert.deepEqual(readSceneEnter('fade'), { enter: { kind: 'fade', dur: DEFAULT_ENTER_SECONDS }, odd: false });
    assert.deepEqual(readSceneEnter(' Push '), { enter: { kind: 'push', dur: DEFAULT_ENTER_SECONDS }, odd: false });
    assert.deepEqual(readSceneEnter({ kind: 'iris', dur: 1 }), { enter: { kind: 'iris', dur: 1 }, odd: false });
    assert.deepEqual(readSceneEnter({ kind: 'wipe', dur: 4 }), { enter: { kind: 'wipe', dur: MAX_ENTER_SECONDS }, odd: false });
    assert.deepEqual(readSceneEnter('cut'), { enter: null, odd: false });
    assert.deepEqual(readSceneEnter(undefined), { enter: null, odd: false });
    assert.deepEqual(readSceneEnter('dissolve'), { enter: null, odd: true });
    assert.deepEqual(readSceneEnter({ kind: 'fade', dur: 0 }), { enter: null, odd: true });
    assert.deepEqual(readSceneEnter({ kind: 'fade', dur: '1' }), { enter: null, odd: true });
    assert.deepEqual(readSceneEnter(['fade']), { enter: null, odd: true });
  });

  it('plays no longer than either scene, and cuts when that is too short to see', () => {
    assert.equal(enterSeconds({ kind: 'fade', dur: 0.6 }, 3, 3), 0.6);
    assert.equal(enterSeconds({ kind: 'fade', dur: 1.5 }, 0.8, 3), 0.8);
    assert.equal(enterSeconds({ kind: 'fade', dur: 1.5 }, 3, 0.5), 0.5);
    assert.equal(enterSeconds({ kind: 'fade', dur: 0.6 }, 0.09, 3), 0);
    assert.equal(enterSeconds({ kind: 'fade', dur: 0.1 }, 3, 3), 0.1);
    assert.equal(enterSeconds(null, 3, 3), 0);
  });

  it('eases in and out', () => {
    assert.equal(enterProgress(0), 0);
    assert.equal(enterProgress(0.5), 0.5);
    assert.equal(enterProgress(1), 1);
    assert.equal(enterProgress(0.25), 0.0625);
    assert.equal(enterProgress(-1), 0);
    assert.equal(enterProgress(2), 1);
  });

  it('draws each kind at its ends and midway', () => {
    assert.deepEqual(enterLook('fade', 0, 1920, 1080), { opacity: 1, clipPath: 'none', translate: 'none', incoming: null });
    assert.equal(enterLook('fade', 0.5, 1920, 1080).opacity, 0.5);
    assert.equal(enterLook('fade', 1, 1920, 1080).opacity, 0);
    assert.equal(enterLook('wipe', 0, 1920, 1080).clipPath, 'inset(0px 0px 0px 0px)');
    assert.equal(enterLook('wipe', 0.5, 1920, 1080).clipPath, 'inset(0px 0px 0px 960px)');
    assert.equal(enterLook('wipe', 1, 1920, 1080).clipPath, 'inset(0px 0px 0px 1920px)');
    assert.equal(enterLook('iris', 0, 100, 100).clipPath, 'none');
    const r = Math.round((Math.hypot(100, 100) / 2) * 100) / 100;
    assert.equal(enterLook('iris', 1, 100, 100).clipPath, `path(evenodd, "M0 0H100V100H0Z M${Math.round((50 - r) * 100) / 100} 50a${r} ${r} 0 1 0 ${Math.round(2 * r * 100) / 100} 0a${r} ${r} 0 1 0 ${-Math.round(2 * r * 100) / 100} 0Z")`);
    assert.deepEqual(enterLook('push', 0, 1920, 1080), { opacity: 1, clipPath: 'none', translate: '0px 0px', incoming: '1920px 0px' });
    assert.deepEqual(enterLook('push', 0.5, 1920, 1080), { opacity: 1, clipPath: 'none', translate: '-960px 0px', incoming: '960px 0px' });
    assert.deepEqual(enterLook('push', 1, 1920, 1080), { opacity: 1, clipPath: 'none', translate: '-1920px 0px', incoming: '0px 0px' });
  });
});

describe('scenes.json in the current format', () => {
  it('keeps prompt, lang and each scene’s entrance, and names the scenes whose entrance it cannot read', () => {
    const parsed = parseScenesFile({
      v: 1,
      stage: 'rough',
      prompt: '2',
      lang: 'es',
      ratios: ['9:16'],
      scenes: [
        { id: 'a', dur: 2 },
        { id: 'b', dur: 2, enter: 'fade' },
        { id: 'c', dur: 2, enter: 'spin' },
      ],
    });
    assert.ok(parsed.ok);
    assert.equal(parsed.file.prompt, FILM_PROMPT);
    assert.equal(parsed.file.lang, 'es');
    assert.ok(isCurrentFormat(parsed.file));
    assert.deepEqual(parsed.file.scenes[1]?.enter, { kind: 'fade', dur: 0.6 });
    assert.equal(parsed.file.scenes[2]?.enter, undefined);
    assert.deepEqual(parsed.file.oddEnters, [3]);
  });

  it('adds the prompt and leaves every other key as written', () => {
    const before = JSON.stringify({ v: 1, stage: 'final', look: 'Ink', ratios: 'on', scenes: [{ id: 'a', dur: 1, enter: 'iris' }] });
    const after = JSON.parse(withFilmPrompt(before) ?? 'null');
    assert.deepEqual(after, { v: 1, stage: 'final', prompt: '2', look: 'Ink', ratios: 'on', scenes: [{ id: 'a', dur: 1, enter: 'iris' }] });
    assert.deepEqual(Object.keys(after), ['v', 'stage', 'prompt', 'look', 'ratios', 'scenes']);
    assert.equal(JSON.parse(withFilmPrompt(JSON.stringify({ v: 1, prompt: '1', stage: 'rough' })) ?? 'null').prompt, '2');
    assert.equal(withFilmPrompt('[1]'), null);
  });
});

describe('page records and versions', () => {
  it('keeps titles, layers, tuning and music choices editable only on the page, whole and unsplit', () => {
    for (const name of ['hand-titles.json', 'laid.json', 'tuned.json', 'clip-music.json']) {
      assert.ok(isPageOnlyPath(`modules/${name}`));
      assert.ok(isReplaceOnlyPath(`modules/${name}`));
      assert.ok(isUnsplitModule(name));
      assert.equal(videoWritesProblem([{ op: 'set', path: `modules/${name}`, data: { kind: 'json', text: '{}' } }], none)?.code, 'READ_ONLY_PATH');
    }
  });

  it('refuses the agent a version’s by-hand records, and gives each version collection its budget', () => {
    assert.equal(videoWritesProblem([{ op: 'set', path: 'version-edits/night.retyped.json', data: { kind: 'json', text: '{}' } }], none)?.code, 'READ_ONLY_PATH');
    assert.equal(videoWritesProblem([{ op: 'set', path: 'version-modules/night.scenes.json', data: { kind: 'json', text: '{}', of: 'night' } }], none), null);
    assert.equal(collectionBudget('version-modules'), 16 * 1024 * 1024);
    assert.equal(collectionBudget('modules'), 16 * 1024 * 1024);
    assert.equal(collectionBudget('version-edits'), 8 * 1024 * 1024);
    assert.equal(collectionBudget('assets'), 2 * 1024 * 1024);
  });

  it('takes a kept video’s local: ref only with its byte count', () => {
    const asset = (data: Record<string, unknown>) => videoWritesProblem([{ op: 'set', path: 'assets/clip', data }], none)?.message ?? null;
    const ref = `local:v1-1234-${'a'.repeat(32)}`;
    assert.equal(asset({ ref, mime: 'video/mp4', local: { bytes: 1234 } }), null);
    assert.match(asset({ ref, mime: 'image/png', local: { bytes: 1234 } }) ?? '', /only a video can have a local: ref/);
    assert.match(asset({ ref, mime: 'video/mp4', local: { bytes: 12 } }) ?? '', /local\.bytes must be/);
    assert.match(asset({ ref, mime: 'video/mp4' }) ?? '', /local\.bytes must be/);
    assert.match(asset({ ref: 'local:v2-1-x', mime: 'video/mp4' }) ?? '', /kept video's local:v1/);
  });
});

describe('check of the current format', () => {
  const current = { v: 1, stage: 'rough', prompt: '2', scenes: [{ id: 'yard', name: 'Yard', dur: 3 }] };
  const yard: [string, string] = ['modules/scene-yard.js', module("kit.scene('yard', { render() {} })")];
  const messages = (files: Map<string, string>): string[] => checkFilm(files).map((finding) => `${finding.level} ${finding.file} ${finding.message}`);

  it('passes a current film', () => {
    assert.deepEqual(messages(film(current, [yard])), []);
  });

  it('says a film without the prompt is in the older format and how to upgrade it', () => {
    const found = messages(film({ ...current, prompt: undefined }, [yard]));
    assert.equal(found.length, 1);
    assert.match(found[0]!, /^warning db\/modules\/scenes\.json\.json .*older format.*open-artifacts upgrade <root>/);
  });

  it('warns of an entrance the player cuts in place of', () => {
    const scenes = { ...current, scenes: [{ id: 'yard', name: 'Yard', dur: 3 }, { id: 'gate', name: 'Gate', dur: 2, enter: 'spin' }, { id: 'end', name: 'End', dur: 2, enter: { kind: 'Fade', dur: 1 } }, { id: 'tail', name: 'Tail', dur: 2, enter: 'cut' }] };
    const found = messages(film(scenes, [yard]));
    assert.equal(found.filter((line) => line.includes('enter')).length, 1);
    assert.match(found.find((line) => line.includes('enter')) ?? '', /scenes\[1\] enter: the player cuts in here instead/);
    assert.equal(messages(film({ ...current, scenes: [{ id: 'yard', name: 'Yard', dur: 3, enter: { kind: 'fade', dur: -1 } }] }, [yard])).length, 1);
  });

  it('accepts figure calls and warns about a shared module that never runs', () => {
    const found = messages(
      film(current, [
        ['modules/scene-yard.js', module("kit.scene('yard', { init(kit) { kit.person({ pose: 'wave' }); } })")],
        ['modules/shared-1-kit.js', module('window.W ||= {}; W.dog = (kit) => kit.animal("dog");')],
        ['modules/shared-cat.js', module('window.W ||= {};')],
      ]),
    );
    assert.ok(!found.some((line) => line.includes('scene-yard.js')));
    assert.ok(!found.some((line) => line.includes('shared-1-kit.js') && /kit\.animal\(\)/.test(line)));
    assert.ok(found.some((line) => line.includes('shared-cat.js') && /never runs/.test(line)));
    assert.ok(!found.some((line) => line.includes('shared-1-kit.js') && /never runs/.test(line)));
  });

  it('reads versions, pieces and look requests as the page’s, and holds version modules to 16 MiB', () => {
    const found = messages(
      film(current, [
        yard,
        ['versions/night', JSON.stringify({ name: 'Night' })],
        ['version-modules/night.scenes.json', module('{}', 'json')],
        ['version-edits/night.retyped.json', module('{}', 'json')],
        ['pieces/one', JSON.stringify({})],
        ['look/ask', JSON.stringify({})],
        ['look/seen', JSON.stringify({})],
        ['other/x', JSON.stringify({})],
      ]),
    );
    assert.deepEqual(
      found.filter((line) => /does not read/.test(line)),
      ['warning db/other/x.json is in a collection the player does not read.'],
    );
  });
});

describe('upgrade', () => {
  it('leaves a current film alone', () => {
    assert.equal(planFilmUpgrade(film({ v: 1, stage: 'final', prompt: '2', scenes: [{ id: 'a', dur: 1 }] })).kind, 'already');
  });

  it('writes nothing to a film that sets window.CUT itself', () => {
    assert.equal(planFilmUpgrade(film(null)).kind, 'no-scenes');
  });

  it('adds the prompt to scenes.json and nothing else', () => {
    const plan = planFilmUpgrade(film({ v: 1, stage: 'final', look: 'Chalk', scenes: [{ id: 'a', dur: 1, enter: 'fade' }] }));
    assert.equal(plan.kind, 'upgrade');
    if (plan.kind !== 'upgrade') return;
    assert.equal(plan.write.path, 'modules/scenes.json');
    assert.equal(plan.write.data.kind, 'json');
    assert.deepEqual(JSON.parse(String(plan.write.data.text)), { v: 1, stage: 'final', prompt: '2', look: 'Chalk', scenes: [{ id: 'a', dur: 1, enter: 'fade' }] });
  });

  it('refuses a scenes.json it cannot read', () => {
    const files = film(null, [['modules/scenes.json', module('not json', 'json')]]);
    assert.equal(planFilmUpgrade(files).kind, 'unreadable');
    assert.equal(planFilmUpgrade(film(null, [['modules/scenes.json~1', module('{', 'json')]])).kind, 'unreadable');
  });

  it('notes what is written the older way, and what the film holds that stays', () => {
    const notes = filmUpgradeNotes(
      film({ v: 1, stage: 'final', scenes: [{ id: 'a', dur: 200 }, { id: 'b', dur: 150 }] }, [
        ['modules/shared.js', module('window.W = { ink: "#222" };')],
        ['modules/scene-a.js', module("W.card = (kit) => kit.el('div');\nkit.scene('a', { render() {} });")],
        ['modules/scene-b.js', module("kit.scene('b', { render(t) { const x = W.card; } });")],
        ['modules/score.js', module("kit.score((S, T) => { S.program('m', 'marimba'); S.note('m', 'C4', { t: 0 }); S.drums({ kick: 'x...' }); });")],
        ['modules/narration.js', module("kit.narration(() => ({ lines: [{ at: 0, dur: 2, text: 'Hi', audio: 'clip', from: 3 }] }));")],
        ['modules/recut.json', module('{}', 'json')],
      ]),
    );
    const byCode = new Map(notes.map((note) => [note.code, note.message]));
    assert.match(byCode.get('shared-whole-w') ?? '', /window\.W = \{…\}/);
    assert.match(byCode.get('scene-adds-to-w') ?? '', /^scene-a\.js adds to W/);
    assert.ok(byCode.has('no-plan'));
    assert.ok(byCode.has('no-shared-parts'));
    assert.match(byCode.get('old-score') ?? '', /S\.program, S\.note, S\.drums/);
    assert.ok(byCode.has('narration'));
    assert.ok(byCode.has('narration-from'));
    assert.match(byCode.get('long-film') ?? '', /350 s, over 300 s/);
    assert.match(byCode.get('page-records') ?? '', /recut\.json/);
    const codesOf = (kind: 'older' | 'keep'): string[] => notes.filter((note) => note.kind === kind).map((note) => note.code);
    assert.deepEqual(codesOf('older'), ['shared-whole-w', 'scene-adds-to-w', 'no-plan', 'no-shared-parts', 'old-score']);
    assert.deepEqual(codesOf('keep'), ['narration', 'narration-from', 'long-film', 'page-records']);
  });

  it('notes nothing of a film written the current way', () => {
    const notes = filmUpgradeNotes(
      film({ v: 1, stage: 'final', prompt: '2', scenes: [{ id: 'a', dur: 4 }] }, [
        ['modules/shared.js', module('window.W ||= {};\nW.plan = { scenes: {} };\nW.layer = () => null;')],
        ['modules/shared-1-kit.js', module('window.W ||= {};\nW.ink = "#111";')],
        ['modules/scene-a.js', module("kit.scene('a', { render() { const w = W.ink; } });")],
        ['modules/score.js', module("kit.score((S, T) => { S.tempo(100); S.scene(T.a, (n, at) => { n('keys', 0, 4, 60, .5, 'rhodes'); }); });")],
      ]),
    );
    assert.deepEqual(notes, []);
  });
});

describe('the stage\u2019s report of each scene', () => {
  const report = (n: number): Array<{ id: string; state: string }> => Array.from({ length: n }, (_, i) => ({ id: 's' + (i + 1), state: i % 2 ? 'final' : 'rough' }));

  it('reads past the scenes a film lists, up to the parts its scenes can be split into', () => {
    assert.equal(MAX_SCENE_BUILDS, 32);
    assert.ok(MAX_SCENE_BUILDS > MAX_SCENES);
    assert.equal(parseSceneBuilds(report(MAX_SCENES + 1))?.length, MAX_SCENES + 1);
    assert.equal(parseSceneBuilds(report(MAX_SCENE_BUILDS))?.length, MAX_SCENE_BUILDS);
  });

  it('drops a report longer than that, an empty one, and one with a bad entry', () => {
    assert.equal(parseSceneBuilds(report(MAX_SCENE_BUILDS + 1)), null);
    assert.equal(parseSceneBuilds([]), null);
    assert.equal(parseSceneBuilds([{ id: 's1', state: 'done' }]), null);
    assert.deepEqual(parseSceneBuilds([{ id: 's1', state: 'todo', more: 1 }]), [{ id: 's1', state: 'todo' }]);
  });
});
