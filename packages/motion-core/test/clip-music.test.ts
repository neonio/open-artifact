import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  readFilmVersions,
  routeVersionWrites,
  versionFilmDocuments,
  versionSource,
  promoteVersionWrites,
  checkedMusic,
  musicKey,
  musicProject,
  musicReport,
  musicText,
  reviewFor,
  moveMusicKey,
  mutedMedia,
  type JsonObject,
} from '../src/index.ts';

const file = '_blob/' + 'abadcafe'.repeat(4);
const silent = { music: true, span: [0.25, 8.5], choice: 'muted', share: 0.963745 };
const moduleName = 'modules/clip-music.json';
const text = JSON.stringify({ v: 1, clips: { [file]: silent, malformed: { music: 'yes' } } });

test('decisions are by reference and disclosure of rights applies only to that film', () => {
  const records = musicReport(text);
  const key = musicKey(file);
  assert.equal(key, musicKey('/' + file));
  assert.equal(key.length, 16);
  assert.equal(records.size, 1);
  const item = records.get(key)!;
  assert.equal(reviewFor(item, 'b'), 'muted');
  assert.equal(checkedMusic(item, 0, 60), true);
  assert.equal(checkedMusic({ ...item, music: false }, 0, 8.8), true);
  assert.equal(checkedMusic({ ...item, music: false }, 0, 12), false);
  const stamp = musicProject('one');
  const ok = { ...item, choice: 'rights' as const, film: stamp };
  assert.equal(reviewFor(ok, stamp), 'rights');
  assert.equal(reviewFor(ok, musicProject('another')), undefined);
  assert.equal(musicText(records).includes(file), false);
  records.set(musicKey('next'), ok);
  moveMusicKey(records, file, 'next');
  assert.equal(records.size, 1);
  assert.equal(records.get(musicKey('next'))?.choice, 'muted');
  assert.equal(musicReport(musicText(records)).get(musicKey('next'))?.share, 0.964);
  assert.equal(musicReport('{').size, 0);
});

test('only complete digests round-trip as media and film ids', () => {
  const key = musicKey('take');
  const film = musicProject('film');
  const record = { ...silent, choice: 'rights', film };
  const raw = key.slice(0, 15) + 'z';
  const other = key + '0';
  const clips = { [key]: record, [raw]: { ...record, film: film + '0' }, [other]: { ...record, film: 'zzzzzzzz' } };
  const read = musicReport(JSON.stringify({ v: 1, clips }));
  assert.deepEqual([...read.keys()], [key, musicKey(raw), musicKey(other)]);
  assert.deepEqual([...read.values()].map((e) => e.film), [film, undefined, undefined]);
});

test('the mute applies to all uses, and survives a switch of the first version', () => {
  const report = { kind: 'json', text };
  const documents = new Map<string, JsonObject>([
    [moduleName, report],
    ['versions/vb', { v: 1, name: 'B', n: 2 }],
    ['modules/scenes.json', { kind: 'json', text: '{}' }],
    ['version-modules/vb.scenes.json', { kind: 'json', text: '{}', of: 'vb' }],
  ]);
  const versions = readFilmVersions(documents);
  assert.deepEqual(versionFilmDocuments(documents, 'vb').get(moduleName), report);
  const source = versionSource(documents, versions, null);
  assert.ok(typeof source !== 'string' && !source.edits.has('clip-music.json'));
  assert.equal(routeVersionWrites('vb', new Map([[moduleName, report]])).has(moduleName), true);
  const promoted = promoteVersionWrites(documents, versions, 'vb');
  assert.ok(promoted && !promoted.has(moduleName));
  const muted = mutedMedia({
    modules: [{ kind: 'json', text, name: 'clip-music.json' }],
    assets: [
      { name: 'first', mime: 'video/mp4', ref: file },
      { name: 'other', mime: 'video/mp4', ref: '_blob/' + '0'.repeat(32) },
      { name: 'second', mime: 'video/mp4', ref: file },
    ],
  });
  assert.deepEqual([...muted], ['first', 'second']);
});
