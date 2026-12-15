import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pageLinkTarget,
  versionFragment,
  withinVersion,
  blankVersionWrites,
  createPageWrites,
  deletePageWrites,
  filmPages,
  pageForVersion,
  pageOf,
  readFilmVersions,
  renamePageWrites,
  reorderPageWrites,
  renameVersionWrite,
  sendVersionWrites,
  variationWrites,
  versionAfterRemoval,
  versionSource,
  versionToPromote,
  promoteVersionWrites,
  VERSION_SCRIPT,
  type JsonObject,
} from '../src/index.ts';
const source = () =>
  new Map<string, JsonObject>([
    ['film/script', { code: VERSION_SCRIPT }],
    ['film/first', { v: 1, name: 'Intro', was: 'old' }],
    [
      'modules/scenes.json',
      { text: JSON.stringify({ v: 1, prompt: '2', width: 960, height: 540, stage: 'final', scenes: [{ id: 'card', dur: 2, name: 'Card' }] }) },
    ],
    ['modules/scene-card.js', { text: "kit.scene('card', {render(){}})" }],
    ['modules/tuned.json', { kind: 'json', text: '{"v":1,"values":[],"about":"edits"}' }],
    ['versions/blue', { v: 1, n: 2, name: 'Ocean', page: { id: 'other', name: 'Sea', n: 1 } }],
    ['versions/shore', { v: 1, n: 3, name: 'Coast', page: { id: 'other', name: 'Sea', n: 1 }, blank: true }],
    [
      'version-modules/blue.scenes.json',
      { text: '{"v":1,"prompt":"2","stage":"final","width":960,"height":540,"scenes":[{"id":"sea","dur":6}]}', of: 'blue' },
    ],
    ['version-modules/blue.scene-sea.js', { text: 'kit.scene("sea", {render(){}})', of: 'blue' }],
    ['assets/tile.png', { ref: 'data:image/png;base64,AA==', mime: 'image/png' }],
    ['film/versions', { v: 1 }],
  ]);
const apply = (docs: Map<string, JsonObject>, batch: ReadonlyMap<string, JsonObject | null>) => {
  for (const [key, data] of batch)
    if (data) docs.set(key, data);
    else docs.delete(key);
  return readFilmVersions(docs);
};
test('page metadata follows every version, including variations, and a renamed original', () => {
  const docs = source();
  const before = readFilmVersions(docs);
  assert.deepEqual(
    filmPages(before).map((p) => [p.id, p.open, p.versions]),
    [
      [null, null, [null]],
      ['other', 'blue', ['blue', 'shore']],
    ],
  );
  const changed = apply(docs, renamePageWrites(docs, 'other', '  Breakers\t '));
  assert.equal(pageOf(changed, 'shore')?.name, 'Breakers');
  apply(docs, renamePageWrites(docs, null, 'Pins'));
  apply(docs, new Map([renameVersionWrite(docs, null, 'Cover')!]));
  assert.deepEqual(docs.get('film/first'), { v: 1, name: 'Cover', was: 'old', page: 'Pins' });
  const reshuffled = apply(docs, reorderPageWrites(docs, null, 1));
  assert.deepEqual(
    filmPages(reshuffled).map((p) => p.name),
    ['Breakers', 'Pins'],
  );
  const data = versionSource(docs, reshuffled, 'blue');
  if (typeof data === 'string') assert.fail(data);
  const made = apply(docs, variationWrites(docs, reshuffled, 'blue', data, [{ id: 'wash', name: 'Mist' }]));
  assert.deepEqual(pageForVersion(made, 'wash').versions, ['blue', 'wash', 'shore']);
  assert.equal(pageOf(made, 'wash')?.n, -1);
  assert.equal(versionAfterRemoval(made, ['blue']), 'wash');
  assert.equal(versionAfterRemoval(made, ['blue', 'wash', 'shore']), null);
});
test('page duplication is atomic, skips unfinished versions and obeys limits before any writes', () => {
  const docs = source();
  const p = createPageWrites(docs, 'Pacific', 5, 'other', () => 0);
  if (typeof p === 'string') assert.fail(p);
  assert.equal(p.open, 'v000000');
  const added = apply(docs, p.writes);
  assert.deepEqual(pageForVersion(added, p.open).versions, [p.open]);
  assert.equal(filmPages(added)[2]?.name, 'Pacific');
  assert.ok(docs.get('version-modules/v000000.scene-sea.js'));
  apply(docs, sendVersionWrites(docs, p.open, 'other'));
  assert.equal(
    createPageWrites(docs, 'Atlantic', 5, 'other', () => 0),
    'most',
  );
  assert.equal(createPageWrites(docs, 'Atlantic', 6, 'other', () => 0) instanceof Object, true);
  assert.equal(docs.has('versions/v000001'), false);
  const first = createPageWrites(docs, 'Second', 5, null, () => 0);
  if (typeof first === 'string') assert.fail(first);
  assert.equal(filmPages(apply(docs, first.writes))[1]?.name, 'Second');
  assert.doesNotMatch(String(docs.get('version-edits/' + first.open + '.tuned.json')?.text), /about/);
});
test('deletion does not promote another page into the opening page or erase shared files', () => {
  const docs = source();
  assert.equal(versionToPromote(readFilmVersions(docs)), null);
  assert.equal(promoteVersionWrites(docs, readFilmVersions(docs), 'blue'), null);
  assert.equal(deletePageWrites(docs, null).size, 0);
  const after = apply(docs, deletePageWrites(docs, 'other'));
  assert.equal(after.records.length, 0);
  assert.equal(after.marked, false);
  assert.equal(after.strays.length, 0);
  assert.ok(docs.has('assets/tile.png'));
  assert.ok(docs.has('modules/scene-card.js'));
});
test('move a version to a new page, back to the main page, then promote it without losing the page title', () => {
  const docs = source();
  apply(docs, renamePageWrites(docs, null, 'Opening'));
  const split = apply(docs, sendVersionWrites(docs, 'blue', { name: 'Dawn' }));
  assert.equal(filmPages(split).length, 3);
  assert.equal(pageForVersion(split, 'blue').name, 'Dawn');
  const join = apply(docs, sendVersionWrites(docs, 'blue', null));
  assert.equal(versionToPromote(join), 'blue');
  const promoted = apply(docs, promoteVersionWrites(docs, join, 'blue')!);
  assert.deepEqual(promoted.first, { name: 'Ocean', was: 'blue', page: 'Opening' });
  const blank = createPageWrites(docs, 'Empty', 8);
  if (typeof blank === 'string') assert.fail(blank);
  const made = apply(docs, blank.writes);
  const siblings = apply(docs, blankVersionWrites(made, 'alt', pageOf(made, blank.open)));
  assert.deepEqual(pageForVersion(siblings, 'alt').versions, [blank.open, 'alt']);
  assert.equal(createPageWrites(docs, 'Empty again', 8, blank.page.id), 'making');
});

test('page links choose a playable version and moment links preserve the exact cut and watch mode', () => {
  const versions = readFilmVersions(source());
  assert.equal(pageLinkTarget(versions, '#page-other'), 'blue');
  assert.equal(pageLinkTarget(versions, '#page-first'), null);
  assert.equal(pageLinkTarget(versions, '#version-shore'), 'shore');
  assert.equal(pageLinkTarget(versions, '#version-unknown'), undefined);
  const hash = versionFragment('blue', '#watch-t23.75');
  assert.equal(pageLinkTarget(versions, hash), 'blue');
  assert.equal(withinVersion(hash), '#watch-t23.75');
  assert.equal(pageLinkTarget(versions, '#page-other-when'), undefined);
  assert.equal(pageLinkTarget(versions, '#page-other?play'), undefined);
  assert.equal(versionFragment(null, '#t5'), '#t5');
  // A valid alternate id called "first" can still be addressed independently of the first page.
  const named = source();
  named.set('versions/first', { v: 1, n: 4, name: 'My first attempt' });
  const alsoFirst = readFilmVersions(named);
  assert.equal(pageLinkTarget(alsoFirst, versionFragment('first', '#t2')), 'first');
  assert.equal(pageLinkTarget(alsoFirst, '#page-first'), null);
});
