import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FILM_VERSIONS_PATH,
  VERSION_SCRIPT,
  addRatiosRequest,
  addVersionWrites,
  buildVideoViewContext,
  checkFilm,
  cleanVersionName,
  deleteVersionWrites,
  documentsInViewRatio,
  customRatiosLeft,
  filmExtraRatios,
  filmViewTiles,
  filmViewTitle,
  keepViewRatio,
  mostVersions,
  newVersionId,
  planFilmUpgrade,
  ratiosToAdd,
  readFilmVersions,
  renameVersionWrite,
  routeVersionWrites,
  validateVideoViewContext,
  versionCreateBlock,
  versionFilmDocuments,
  versionSource,
  type JsonObject,
} from '../src/index.ts';

const scenesDoc = (extra: JsonObject = {}): JsonObject => ({
  kind: 'json',
  text: JSON.stringify({ v: 1, stage: 'final', prompt: '2', width: 1920, height: 1080, scenes: [{ id: 'one', name: 'One', dur: 2 }], ...extra }),
});

function film(extra: Array<[string, JsonObject]> = []): Map<string, JsonObject> {
  return new Map<string, JsonObject>([
    ['film/meta', { v: 1, title: 'Bakery', updatedAt: '2026-12-02' }],
    ['film/script', { code: VERSION_SCRIPT }],
    ['modules/scenes.json', scenesDoc()],
    ['modules/scene-one.js', { kind: 'js', text: 'kit.scene("one", () => {});' }],
    ['modules/retyped.json', { kind: 'json', text: '{"v":1,"lines":[]}' }],
    ['modules/fetched-fonts.json', { kind: 'json', text: '{"v":1}' }],
    ['assets/loaf', { mime: 'image/png', ref: '_blob/0123456789abcdef0123456789abcdef' }],
    ...extra,
  ]);
}

const night: Array<[string, JsonObject]> = [
  [FILM_VERSIONS_PATH, { v: 1 }],
  ['versions/vnight1', { v: 1, name: '  Slow,\u0007 at   night ', n: 2 }],
  ['version-modules/vnight1.scenes.json', { ...scenesDoc(), of: 'vnight1' }],
  ['version-modules/vnight1.scene-one.js', { kind: 'js', text: 'kit.scene("one", () => { night(); });', of: 'vnight1' }],
  ['version-edits/vnight1.recut.json', { kind: 'json', text: '{"v":1,"about":"for the agent","scenes":{}}', of: 'vnight1' }],
];

describe('versions', () => {
  it('reads records in strip order with clean names', () => {
    const documents = film([...night, ['versions/vdog', { v: 1, name: 'Told by the dog', n: 3 }], ['versions/vbad!', { v: 1, name: 'x', n: 4 }]]);
    const versions = readFilmVersions(documents);
    assert.deepEqual(
      versions.records.map((record) => [record.id, record.name, record.n]),
      [
        ['vnight1', 'Slow, at night', 2],
        ['vdog', 'Told by the dog', 3],
      ],
    );
    assert.equal(versions.marked, true);
    assert.equal(versions.cut, false);
    assert.deepEqual([...(versions.edits.get('vnight1')?.keys() ?? [])], ['recut.json']);
  });

  it('cleans and limits names', () => {
    assert.equal(cleanVersionName('a\n\tb'), 'a b');
    assert.equal(Array.from(cleanVersionName('x'.repeat(80))).length, 48);
    assert.equal(cleanVersionName(4), '');
  });

  it('plays a version as a film of its own over the common title and uploads', () => {
    const documents = film(night);
    const played = versionFilmDocuments(documents, 'vnight1');
    assert.deepEqual(played.get('film/script'), { code: VERSION_SCRIPT });
    assert.equal(played.get('modules/scene-one.js')?.text, 'kit.scene("one", () => { night(); });');
    assert.equal(played.get('modules/scene-one.js')?.of, undefined);
    assert.equal(played.has('assets/loaf'), true);
    assert.equal(played.has('modules/retyped.json'), false);
    assert.deepEqual(played.get('modules/fetched-fonts.json'), documents.get('modules/fetched-fonts.json'));
    assert.equal(JSON.parse(String(played.get('modules/recut.json')?.text)).about, undefined);
    assert.equal(versionFilmDocuments(documents, null).has('versions/vnight1'), false);
    assert.equal(versionFilmDocuments(documents, 'vmissing').get('modules/scene-one.js')?.text, 'kit.scene("one", () => {});');
  });

  it('routes a version’s writes to its own documents', () => {
    const routed = routeVersionWrites(
      'vnight1',
      new Map<string, JsonObject | null>([
        ['modules/retyped.json', { kind: 'json', text: '{}' }],
        ['modules/scene-one.js', null],
        ['film/script', { code: 'x' }],
        ['assets/loaf', { mime: 'image/png', ref: 'data:' }],
      ]),
    );
    assert.deepEqual(
      [...routed],
      [
        ['version-edits/vnight1.retyped.json', { kind: 'json', text: '{}', of: 'vnight1' }],
        ['version-modules/vnight1.scene-one.js', null],
        ['assets/loaf', { mime: 'image/png', ref: 'data:' }],
      ],
    );
  });

  it('duplicates the first version, its records of hand edits included', () => {
    const documents = film();
    const versions = readFilmVersions(documents);
    const source = versionSource(documents, versions, null);
    assert.notEqual(typeof source, 'string');
    if (typeof source === 'string') return;
    const writes = addVersionWrites(versions, 'vcopy01', 'Copy of Original', source);
    assert.deepEqual(writes.get(FILM_VERSIONS_PATH), { v: 1 });
    assert.deepEqual(writes.get('versions/vcopy01'), { v: 1, name: 'Copy of Original', n: 2 });
    assert.equal(writes.get('version-modules/vcopy01.scene-one.js')?.of, 'vcopy01');
    assert.equal(writes.has('version-edits/vcopy01.retyped.json'), true);
    assert.equal(writes.has('version-modules/vcopy01.retyped.json'), false);
  });

  it('refuses to copy a film with its own script, or one still being made', () => {
    const own = film([['film/script', { code: 'window.CUT = custom();' }]]);
    assert.equal(versionSource(own, readFilmVersions(own), null), 'older');
    const making = film([...night, ['versions/vnew', { v: 1, name: 'New', n: 3 }]]);
    assert.equal(versionSource(making, readFilmVersions(making), 'vnew'), 'making');
  });

  it('deletes a version whole, and the mark with the last one', () => {
    const documents = film(night);
    const writes = deleteVersionWrites(documents, readFilmVersions(documents), 'vnight1');
    assert.deepEqual([...writes.keys()].sort(), [
      FILM_VERSIONS_PATH,
      'version-edits/vnight1.recut.json',
      'version-modules/vnight1.scene-one.js',
      'version-modules/vnight1.scenes.json',
      'versions/vnight1',
    ]);
  });

  it('renames by the record', () => {
    const documents = film(night);
    assert.deepEqual(renameVersionWrite(documents, 'vnight1', ' Dusk '), ['versions/vnight1', { v: 1, name: 'Dusk', n: 2 }]);
    assert.equal(renameVersionWrite(documents, 'vnight1', '  '), null);
  });

  it('never gives an id twice', () => {
    const documents = film([...night, ['version-edits/v000000.retyped.json', { kind: 'json', text: '{}' }]]);
    const versions = readFilmVersions(documents);
    let calls = 0;
    const id = newVersionId(versions, () => (calls++ === 0 ? 0 : 0.5));
    assert.notEqual(id, 'v000000');
    assert.match(id, /^v[0-9a-z]{6}$/);
    assert.deepEqual(versions.strays, ['v000000']);
  });

  it('blocks a version past the most', () => {
    const documents = film(night);
    assert.equal(versionCreateBlock(documents, readFilmVersions(documents), 2), 'most');
    assert.equal(versionCreateBlock(documents, readFilmVersions(documents), 8), null);
    assert.equal(mostVersions(100), 32);
    assert.equal(mostVersions(undefined), 8);
  });

  it('reads the first thousand of a collection and says it was cut short', () => {
    const many: Array<[string, JsonObject]> = Array.from({ length: 1000 }, (_, index) => [`version-modules/vz${index}.x.js`, { kind: 'js', text: '' }]);
    const versions = readFilmVersions(film(many));
    assert.equal(versions.cut, true);
    assert.deepEqual(versions.strays, []);
  });

  it('checks each version by the film’s rules', () => {
    const files = new Map([...film(night)].map(([path, data]) => [path, JSON.stringify(data)]));
    files.set('version-modules/vnight1.scene-two.js', JSON.stringify({ kind: 'js', text: '', of: 'vnight1' }));
    files.set('version-modules/vgone.scenes.json', JSON.stringify(scenesDoc()));
    const findings = checkFilm(files);
    assert.equal(
      findings.some((finding) => finding.file === 'db/version-modules/vnight1.scene-two.js.json' && /not one/.test(finding.message)),
      true,
    );
    assert.equal(
      findings.some((finding) => /belongs to no version/.test(finding.message)),
      true,
    );
    assert.equal(
      findings.some((finding) => /does not read/.test(finding.message)),
      false,
    );
  });

  it('marks only the first version on upgrade', () => {
    const files = new Map([...film(night)].map(([path, data]) => [path, JSON.stringify(data)]));
    const plan = planFilmUpgrade(files);
    assert.equal(plan.kind, 'already');
    assert.equal(
      plan.notes.some((note) => note.code === 'versions'),
      true,
    );
  });

  it('tells the agent about versions and the ratio on show', () => {
    const context = buildVideoViewContext({
      mode: 'player',
      dirty: false,
      selected: [],
      handEditRecords: ['version-edits/vnight1.recut.json', 'version-edits/vnight1.other.json'],
      versions: { most: 8, list: ['vnight1'], version: 'vnight1' },
      ratios: true,
      ratio: '9:16',
    });
    assert.deepEqual(context, {
      mode: 'player',
      dirty: false,
      selected: [],
      handEditRecords: ['version-edits/vnight1.recut.json'],
      ratios: 'on',
      ratio: '9:16',
      versions: 'on',
      versionsMost: 8,
      versionCount: 1,
      versionList: ['vnight1'],
      version: 'vnight1',
    });
    assert.deepEqual(validateVideoViewContext(context), context);
  });
});

describe('aspect ratios', () => {
  const tall = film([['modules/scenes.json', scenesDoc({ ratios: ['9:16', '16:9', '1:1', '3:2', '9:16'] })]]);

  it('lists the shapes besides the own one, each once', () => {
    assert.deepEqual(
      filmExtraRatios(tall).map((shape) => shape.ratio),
      ['9:16', '1:1', '3:2'],
    );
    assert.deepEqual(
      ratiosToAdd(tall).map((shape) => shape.ratio),
      ['4:5'],
    );
    assert.deepEqual(
      filmViewTiles(tall, 'vnight1').map((tile) => [tile.view.ratio, tile.size.width, tile.size.height]),
      [
        [null, 1920, 1080],
        ['9:16', 1080, 1920],
        ['1:1', 1080, 1080],
        ['3:2', 1620, 1080],
      ],
    );
  });

  it('takes any ratio from 1:3 to 3:1, six beyond the four at most', () => {
    const many = film([
      ['modules/scenes.json', scenesDoc({ ratios: ['21:9', '42:18', '2.39:1', '4:3', '3:4', '2:1', '1:2', '5:4', '3.5:1', '1:3', 'wide', '9:16'] })],
    ]);
    assert.deepEqual(
      filmExtraRatios(many).map((shape) => `${shape.ratio} ${shape.width}x${shape.height}`),
      ['21:9 1920x822', '2.39:1 1920x804', '4:3 1440x1080', '3:4 1080x1440', '2:1 1920x960', '1:2 960x1920', '9:16 1080x1920'],
    );
    assert.equal(customRatiosLeft(many), 0);
    assert.equal(customRatiosLeft(tall), 5);
    const shown = documentsInViewRatio(many, { version: null, ratio: '2.39:1' });
    assert.equal(JSON.parse(String(shown.get('modules/scenes.json')?.text)).height, 804);
  });

  it('plays the film at a listed ratio only', () => {
    const shown = documentsInViewRatio(tall, { version: null, ratio: '9:16' });
    const text = JSON.parse(String(shown.get('modules/scenes.json')?.text));
    assert.equal(text.width, 1080);
    assert.equal(text.height, 1920);
    assert.equal(documentsInViewRatio(tall, { version: null, ratio: '4:5' }), tall);
    assert.deepEqual(keepViewRatio(tall, { version: null, ratio: '4:5' }), { version: null, ratio: null });
  });

  it('names the view in titles', () => {
    assert.equal(filmViewTitle('Bakery', { version: 'vnight1', ratio: '9:16' }, 'Dusk'), 'Bakery Dusk 9x16');
    assert.equal(filmViewTitle('Bakery', { version: null, ratio: null }), 'Bakery');
  });

  it('asks for more ratios in the agent’s words', () => {
    assert.equal(
      addRatiosRequest([{ ratio: '9:16', width: 1080, height: 1920 }]).text,
      'Add another aspect ratio to this animation: 9:16, 1080 by 1920 pixels. Read it as it is now first, and keep what was changed by hand.',
    );
    const three = addRatiosRequest([
      { ratio: '9:16', width: 1080, height: 1920 },
      { ratio: '1:1', width: 1080, height: 1080 },
      { ratio: '4:5', width: 1080, height: 1350 },
    ]);
    assert.equal(three.title, 'Add the 9:16, 1:1, and 4:5 aspect ratios to this');
    assert.match(three.text, /^Add other aspect ratios to this animation: 9:16 \(1080 by 1920 pixels\), 1:1 \(1080 by 1080 pixels\), and 4:5/);
  });
});
