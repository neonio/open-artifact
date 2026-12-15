import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FILM_FIRST_PATH,
  FILM_VERSIONS_PATH,
  VERSION_SCRIPT,
  blankVersionWrites,
  finishVersionRequest,
  isBlankVersion,
  moveVersionWrites,
  promoteVersionWrites,
  readFilmVersions,
  renameVersionWrite,
  variationCount,
  variationWrites,
  varyVersionRequest,
  versionFilmDocuments,
  versionOrder,
  versionPlace,
  versionSource,
  versionToPromote,
  type JsonObject,
} from '../src/index.ts';

const scenes = (ids: string[]): JsonObject => ({
  kind: 'json',
  text: JSON.stringify({ v: 1, stage: 'final', prompt: '2', width: 1920, height: 1080, scenes: ids.map((id) => ({ id, name: id, dur: 2 })) }),
});

function film(extra: Array<[string, JsonObject]> = []): Map<string, JsonObject> {
  return new Map<string, JsonObject>([
    ['film/meta', { v: 1, title: 'Bakery' }],
    ['film/script', { code: VERSION_SCRIPT }],
    ['modules/scenes.json', scenes(['one'])],
    ['modules/scene-one.js', { kind: 'js', text: 'day();' }],
    ['modules/retyped.json', { kind: 'json', text: '{"v":1,"lines":[]}' }],
    ['modules/fetched-fonts.json', { kind: 'json', text: '{"v":1}' }],
    ...extra,
  ]);
}

function applied(stored: ReadonlyMap<string, JsonObject>, writes: ReadonlyMap<string, JsonObject | null>): Map<string, JsonObject> {
  const out = new Map(stored);
  for (const [path, data] of writes) data === null ? out.delete(path) : out.set(path, data);
  return out;
}

const version = (id: string, n: number, extra: JsonObject = {}, ids = ['one']): Array<[string, JsonObject]> => [
  [`versions/${id}`, { v: 1, name: '', n, ...extra }],
  [`version-modules/${id}.scenes.json`, { ...scenes(ids), of: id }],
  ...ids.map((scene): [string, JsonObject] => [`version-modules/${id}.scene-${scene}.js`, { kind: 'js', text: `${id}();`, of: id }]),
];

describe('version order', () => {
  it('puts records below 0 before the first, and counts places from the first by n', () => {
    const versions = readFilmVersions(film([[FILM_VERSIONS_PATH, { v: 1 }], ...version('vlate', 2), ...version('vearly', -1)]));
    assert.deepEqual(versionOrder(versions), ['vearly', null, 'vlate']);
    assert.equal(versionPlace(versions, null), 1);
    assert.equal(versionPlace(versions, 'vearly'), 2);
    assert.equal(versionPlace(versions, 'vlate'), 3);
  });

  it('moves a version, the first too, renumbering n around the first', () => {
    const stored = film([[FILM_VERSIONS_PATH, { v: 1 }], ...version('va', 2), ...version('vb', 3)]);
    const versions = readFilmVersions(stored);
    const left = moveVersionWrites(stored, versions, 'vb', null);
    assert.deepEqual([...left].map(([path, data]) => [path, data.n]), [['versions/vb', -1]]);
    const after = readFilmVersions(new Map([...stored, ...left]));
    assert.deepEqual(versionOrder(after), ['vb', null, 'va']);
    const firstLast = moveVersionWrites(stored, versions, null);
    assert.deepEqual(versionOrder(readFilmVersions(new Map([...stored, ...firstLast]))), ['va', 'vb', null]);
    assert.equal(moveVersionWrites(stored, versions, 'va', 'vb').size, 0);
  });

  it('starts a blank version after the others, blank until it has scenes', () => {
    const stored = film();
    const versions = readFilmVersions(stored);
    const writes = blankVersionWrites(versions, 'vblank');
    assert.deepEqual(writes.get('versions/vblank'), { v: 1, name: '', n: 2, blank: true });
    assert.deepEqual(writes.get(FILM_VERSIONS_PATH), { v: 1 });
    const after = readFilmVersions(new Map([...stored, ...writes]));
    assert.equal(isBlankVersion(after, 'vblank'), true);
    const made = readFilmVersions(new Map([...stored, ...writes, ...version('vblank', 2, { blank: true })]));
    assert.equal(isBlankVersion(made, 'vblank'), false);
  });

  it('places copies to vary right after the version they copy, marked with it', () => {
    const stored = film([[FILM_VERSIONS_PATH, { v: 1 }], ...version('va', 2), ...version('vb', 3)]);
    const versions = readFilmVersions(stored);
    const source = versionSource(stored, versions, 'va');
    assert.notEqual(typeof source, 'string');
    if (typeof source === 'string') return;
    const writes = variationWrites(stored, versions, 'va', source, [
      { id: 'vc1', name: 'Variation 1' },
      { id: 'vc2', name: 'Variation 2' },
    ]);
    const after = readFilmVersions(new Map([...stored, ...writes]));
    assert.deepEqual(versionOrder(after), [null, 'va', 'vc1', 'vc2', 'vb']);
    assert.equal(variationCount(after, 'va'), 2);
    assert.equal(after.records.find((record) => record.id === 'vc1')?.name, 'Variation 1');
    assert.equal(versionFilmDocuments(new Map([...stored, ...writes]), 'vc2').get('modules/scene-one.js')?.text, 'va();');
    const ofFirst = variationWrites(stored, versions, null, source, [{ id: 'vd1', name: 'Variation 1' }]);
    assert.equal(ofFirst.get('versions/vd1')?.vary, 'first');
    assert.deepEqual(versionOrder(readFilmVersions(new Map([...stored, ...ofFirst]))), [null, 'vd1', 'va', 'vb']);
  });

  it('renames the first version in film/first, and a rename ends a copy’s wait to be varied', () => {
    const stored = film([[FILM_VERSIONS_PATH, { v: 1 }], ...version('va', 2, { vary: 'first' })]);
    assert.deepEqual(renameVersionWrite(stored, null, ' Day '), [FILM_FIRST_PATH, { v: 1, name: 'Day' }]);
    assert.deepEqual(renameVersionWrite(stored, 'va', 'Warm colors'), ['versions/va', { v: 1, name: 'Warm colors', n: 2 }]);
    assert.equal(renameVersionWrite(stored, null, '  '), null);
    const versions = readFilmVersions(new Map([...stored, [FILM_FIRST_PATH, { v: 1, name: 'Day', was: 'vold12' }]]));
    assert.deepEqual(versions.first, { name: 'Day', was: 'vold12' });
    assert.equal(versions.used.has('vold12'), true);
  });

  it('gives the first place to the next whole version, a made one before a copy, and Undo has what it needs', () => {
    const stored = film([
      [FILM_VERSIONS_PATH, { v: 1 }],
      ...version('vcopy', 2, { vary: 'first' }),
      ...version('vwhole', 3, { name: 'Night' }),
      ['version-edits/vwhole.recut.json', { kind: 'json', text: '{"v":1}', of: 'vwhole' }],
      ...version('vhalf', 4, {}, ['one', 'two']).filter(([path]) => !path.endsWith('scene-two.js')),
    ]);
    const versions = readFilmVersions(stored);
    assert.equal(versionToPromote(versions), 'vwhole');
    const writes = promoteVersionWrites(stored, versions, 'vwhole');
    assert.ok(writes !== null);
    const after = applied(stored, writes);
    assert.equal(after.get('modules/scene-one.js')?.text, 'vwhole();');
    assert.equal(after.get('modules/recut.json')?.of, undefined);
    assert.equal(after.has('modules/retyped.json'), false);
    assert.equal(after.has('modules/fetched-fonts.json'), true);
    assert.equal(after.has('versions/vwhole'), false);
    assert.equal(after.has('version-modules/vwhole.scenes.json'), false);
    assert.deepEqual(after.get(FILM_FIRST_PATH), { v: 1, name: 'Night', was: 'vwhole' });
    const next = readFilmVersions(after);
    assert.deepEqual(versionOrder(next), ['vcopy', null, 'vhalf']);
    assert.equal(next.records.find((record) => record.id === 'vcopy')?.vary, 'gone');
    assert.equal(versionFilmDocuments(after, null).get('film/script')?.code, VERSION_SCRIPT);
  });

  it('asks to finish or vary a version by its place, the original counted as 1', () => {
    assert.deepEqual(finishVersionRequest(3, 4), { title: 'Finish version 3', text: 'Finish version 3 of 4 of this animation, counting the original as 1.' });
    assert.deepEqual(varyVersionRequest(2, 5), { title: 'Make variations of version 2', text: 'Make variations of version 2 of 5 of this animation, counting the original as 1.' });
  });
});
