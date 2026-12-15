import { tempDir } from './helpers.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { basename, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { LIBRARY_ROUTES, type DaemonState } from '@openartifactsai/protocol';
import { MAX_DOC_BYTES, decodeFilm, joinModule, splitModule, storeBytes, type FilmAsset } from '@openartifactsai/motion-core';
import { readZip } from '@openartifactsai/server-sdk/zip';
import { buildSourceZip } from '../../motion-export/src/source/zip.ts';
import { rawZip } from '../../server-sdk/test/zip-builder.ts';
import { readDaemon } from '../src/client.ts';
import { BOOT_PLACEHOLDER, startDaemon, type Daemon } from '../src/daemon.ts';
import { motionSourceArchive } from '../src/motion-source.ts';
import { files as paths } from '../src/paths.ts';

/**
 * A Motion film's source ZIP imported: from claude.ai (`film/meta.json`, `film/script.js`, `modules/`) and from the
 * Motion type's own Export (`cut.js`, `film.json`, `modules/`, `assets/`, `fonts/`, `index.html`, `score.mid`), each
 * made into the documents the type stores, byte for byte (`motion-source.ts`): the meta, the cut, the modules (a large
 * one in parts), the assets and their uploads; what a film does not keep left out, and named when it is not made again;
 * what is not a source ZIP left to the archive's import; a malformed one refused, naming the file; and the import
 * route making a `motion` artifact of one.
 */

const workspace = tempDir('open-artifacts-motion-source-ws-');

const sha32 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex').slice(0, 32);
/** A document's file as the store writes it. */
const doc = (data: unknown): string => `${JSON.stringify(data)}\n`;

/** A zip of one folder, `top`, holding `files`. */
const zipOf = (files: Record<string, string | Buffer>, top = 'hello-film'): Buffer => rawZip(Object.entries(files).map(([path, data]) => ({ name: `${top}/${path}`, data })));

/** An archive's files by their path under its one folder, as text, and that folder. */
function archiveFiles(archive: Buffer): { top: string; files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  let top = '';
  for (const [name, get] of readZip(archive, 1 << 30)) {
    const at = name.indexOf('/');
    top = name.slice(0, at);
    files.set(name.slice(at + 1), get());
  }
  return { top, files };
}

const text = (files: Map<string, Buffer>, path: string): string | undefined => files.get(path)?.toString('utf8');

const SCENES = `${JSON.stringify(
  {
    v: 1,
    stage: 'final',
    prompt: '2',
    lang: 'en',
    width: 1280,
    height: 720,
    fps: 30,
    background: '#101820',
    scenes: [
      { id: 'hello', name: 'Hello', dur: 2, desc: 'A greeting.' },
      { id: 'bye', name: 'Bye', dur: 2, desc: 'A farewell.' },
    ],
  },
  null,
  2,
)}\n`;

/** A small film as Motion on claude.ai exports it. */
const CLAUDE_FILM: Record<string, string | Buffer> = {
  'README.md': '# Hello film\n\nThe player is not in this ZIP.\n',
  'film/meta.json': '{"v":1,"title":"Hello film","updatedAt":"2026-12-02T08:40:00Z"}',
  'film/script.js': 'window.CUT = kit.scenes();\n',
  'modules/scenes.json': SCENES,
  'modules/base.css': '#stage { --ground: #101820; }\n.wrap { position: absolute; inset: 0; color: #f5efe6; }\n',
  'modules/shared.js': 'window.W ||= {};\nW.beat = 0.75;\n',
  'modules/scene-hello.js': "kit.scene('hello', {\n  init(kit) { kit.stage.append(kit.h('<div class=\"wrap\"><h1>Hello — 你好</h1></div>')); },\n  render() {},\n});\n",
  'modules/scene-bye.js': "kit.scene('bye', {\n  init(kit) { kit.stage.append(kit.h('<div class=\"wrap\"><h1>Bye</h1></div>')); },\n  render() {},\n});\n",
  'modules/score.js': "kit.score((S) => {\n  S.tempo(80);\n});\n",
};

describe('a source ZIP made into the documents of a motion artifact', () => {
  test('a film from claude.ai: the meta, the cut and every module, byte for byte as the Motion type stores them; the readme left out', async () => {
    const made = await motionSourceArchive(zipOf(CLAUDE_FILM), 'hello.zip');
    assert.ok(made, 'it is a source ZIP');
    assert.deepEqual(made.notes, [], 'the readme is left out without a word');
    const { top, files } = archiveFiles(made.archive);
    assert.equal(top, 'hello-film', "the zip's own folder");
    assert.deepEqual(
      [...files.keys()].sort(),
      ['.artifact.json', 'db/film/meta.json', 'db/film/script.json', 'db/modules/base.css.json', 'db/modules/scene-bye.js.json', 'db/modules/scene-hello.js.json', 'db/modules/scenes.json.json', 'db/modules/score.js.json', 'db/modules/shared.js.json'],
    );
    assert.deepEqual(JSON.parse(text(files, '.artifact.json')!), { type: 'motion' });
    assert.equal(text(files, 'db/film/meta.json'), '{"v":1,"title":"Hello film","updatedAt":"2026-12-02T08:40:00Z"}\n');
    assert.equal(text(files, 'db/film/script.json'), doc({ code: 'window.CUT = kit.scenes();\n' }));
    assert.equal(text(files, 'db/modules/scenes.json.json'), doc({ kind: 'json', text: SCENES }));
    assert.equal(text(files, 'db/modules/base.css.json'), doc({ kind: 'css', text: CLAUDE_FILM['modules/base.css'] }));
    for (const name of ['shared.js', 'scene-hello.js', 'scene-bye.js', 'score.js']) assert.equal(text(files, `db/modules/${name}.json`), doc({ kind: 'js', text: CLAUDE_FILM[`modules/${name}`] }), name);
  });

  test('assets: an upload under the first 32 hex digits of its sha256, the same bytes stored once, an SVG kept inside its document', async () => {
    const photo = Buffer.from('a photo, as bytes');
    const tone = Buffer.from('a tone, as bytes');
    const face = Buffer.from('a typeface, as bytes');
    const mark = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4"/></svg>');
    const made = await motionSourceArchive(zipOf({ ...CLAUDE_FILM, 'assets/photo.jpeg': photo, 'assets/photo-again.JPG': photo, 'assets/tone.mp3': tone, 'assets/display.woff2': face, 'assets/mark.svg': mark }), 'hello.zip');
    assert.ok(made);
    const { files } = archiveFiles(made.archive);
    assert.equal(text(files, 'db/assets/photo.jpeg.json'), doc({ ref: `/_blob/${sha32(photo)}`, mime: 'image/jpeg' }));
    assert.equal(text(files, 'db/assets/photo-again.JPG.json'), doc({ ref: `/_blob/${sha32(photo)}`, mime: 'image/jpeg' }));
    assert.equal(text(files, 'db/assets/tone.mp3.json'), doc({ ref: `/_blob/${sha32(tone)}`, mime: 'audio/mpeg' }));
    assert.equal(text(files, 'db/assets/display.woff2.json'), doc({ ref: `/_blob/${sha32(face)}`, mime: 'font/woff2' }));
    assert.equal(text(files, 'db/assets/mark.svg.json'), doc({ ref: `data:image/svg+xml;base64,${mark.toString('base64')}`, mime: 'image/svg+xml' }));
    const uploads = [...files.keys()].filter((path) => path.startsWith('_blobs/')).sort();
    assert.deepEqual(uploads, [`_blobs/${sha32(face)}.woff2`, `_blobs/${sha32(photo)}.jpg`, `_blobs/${sha32(tone)}.mp3`].sort(), 'one upload for the same bytes, none for the SVG');
    assert.ok(files.get(`_blobs/${sha32(photo)}.jpg`)!.equals(photo));
    assert.ok(files.get(`_blobs/${sha32(tone)}.mp3`)!.equals(tone));
  });

  test('a module over 200 KiB is stored in parts the player joins back, each under the limit', async () => {
    const line = "W.points.push([1, 2, 3, 'a line of a long module, with a few <angle> & \"quoted\" words, 长']);\n";
    const big = `window.W ||= {};\nW.points = [];\n${line.repeat(Math.ceil((MAX_DOC_BYTES * 2.5) / line.length))}`;
    const made = await motionSourceArchive(zipOf({ ...CLAUDE_FILM, 'modules/shared-1-points.js': big }), 'hello.zip');
    assert.ok(made);
    const { files } = archiveFiles(made.archive);
    const expected = splitModule('shared-1-points.js', 'js', big)!;
    assert.ok(expected.length >= 3, `${expected.length} parts`);
    const stored = [...files.keys()].filter((path) => path.startsWith('db/modules/shared-1-points.js')).sort();
    assert.deepEqual(stored, expected.map((part) => `db/modules/${part.name}.json`).sort());
    assert.ok(!files.has('db/modules/shared-1-points.js.json'), 'not whole as well');
    const parts = expected.map((part) => {
      const data = JSON.parse(text(files, `db/modules/${part.name}.json`)!) as { kind: 'js'; text: string };
      assert.deepEqual(data, part.document, part.name);
      assert.ok(storeBytes(data) <= MAX_DOC_BYTES, `${part.name} is within a document`);
      return { name: part.name, ...data };
    });
    assert.equal(joinModule('shared-1-points.js', parts)?.text, big, 'joined, it is the module');
  });

  test('source ZIP excerpts keep original file times on import and a second export', async () => {
    const times = { 'harbor.mp4': { at: 3.25, dur: 1.6 }, 'late.mp4': { at: 25, dur: 1.2 } };
    const data = Buffer.from('two views of one file');
    const bundle = zipOf({
      'cut.js': 'window.CUT = kit.scenes();',
      'modules/scenes.json': SCENES,
      'film.json': JSON.stringify({ title: 'Ferry', previews: times }),
      'assets/harbor.mp4': data,
      'assets/late.mp4': data,
      'transcript.txt': 'The last ferry',
    });
    const made = await motionSourceArchive(bundle, 'ferry.zip');
    assert.ok(made);
    const { files } = archiveFiles(made.archive);
    const film = decodeFilm([...files].flatMap(([name, bytes]) =>
      name.startsWith('db/') ? [[name.slice(3, -5), JSON.parse(bytes.toString('utf8'))] as const] : []));
    assert.equal(film.problems.length, 0);
    const zipped = await buildSourceZip({
      title: 'Ferry',
      film,
      readAsset: async () => data,
      standalone: null,
      fonts: [],
    });
    const next = archiveFiles(Buffer.from(await zipped.blob.arrayBuffer()));
    assert.deepEqual(JSON.parse(text(next.files, 'film.json')!).previews, times);
    assert.deepEqual(made.notes, []);
    assert.ok(film.assets.every(asset => !asset.local && asset.ref === '_blob/' + sha32(data)));
  });

  test("the Motion type's own export comes back as the film it was made from; the page, the score, the typefaces and the readme are made again", async () => {
    // The bakery film's documents, as its folder keeps them, with a module large enough to be stored in parts and an upload.
    const bakery = join(import.meta.dirname, '..', '..', '..', 'test-artifacts', 'motion', 'bakery', 'db');
    const stored = new Map<string, string>();
    for (const collection of ['film', 'modules']) {
      for (const file of readdirSync(join(bakery, collection))) stored.set(`${collection}/${file.slice(0, -'.json'.length)}`, readFileSync(join(bakery, collection, file), 'utf8'));
    }
    stored.delete('film/versions');
    const big = `// The flour, grain by grain.\n${'W.grain.push({ x: 12, y: 34, size: 5 });\n'.repeat(12_000)}`;
    for (const part of splitModule('shared-3-flour.js', 'js', big)!) stored.set(`modules/${part.name}`, doc(part.document));
    const logo = Buffer.from('the bakery’s logo, as bytes');
    stored.set('assets/logo.png', doc({ ref: `/_blob/${sha32(logo)}`, mime: 'image/png' }));
    const film = decodeFilm([...stored].map(([path, file]) => [path, JSON.parse(file)] as const));
    assert.deepEqual(film.problems, []);

    const exported = await buildSourceZip({
      title: 'Bakery',
      film,
      readAsset: async (asset: FilmAsset) => (asset.name === 'logo.png' ? new Uint8Array(logo) : null),
      standalone: '<!doctype html><title>Bakery</title><p>The film, built.</p>',
      fonts: [{ family: 'Inter Display', licence: 'OFL-1.1', licenceText: 'The OFL, in full.', files: [{ name: 'inter.woff2', bytes: new Uint8Array([1, 2, 3]) }] }],
      midi: new Uint8Array([0x4d, 0x54, 0x68, 0x64]),
      date: new Date(2026, 11, 1, 9),
    });
    const zip = Buffer.from(await exported.blob.arrayBuffer());
    const shipped = archiveFiles(zip);
    for (const path of ['README.txt', 'index.html', 'cut.js', 'film.json', 'score.mid', 'modules/shared-3-flour.js', 'assets/logo.png', 'fonts/Inter-Display/inter.woff2', 'fonts/Inter-Display/OFL.txt']) {
      assert.ok(shipped.files.has(path), `the export holds ${path}`);
    }

    const made = await motionSourceArchive(zip, exported.filename);
    assert.ok(made, "the export's ZIP is a source ZIP");
    assert.deepEqual(made.notes, []);
    const { top, files } = archiveFiles(made.archive);
    assert.equal(top, 'bakery');
    const created = (JSON.parse(text(shipped.files, 'film.json')!) as { created: string }).created;
    assert.equal(text(files, 'db/film/meta.json'), doc({ v: 1, title: 'Bakery', updatedAt: created }), "film.json's title, made when it was exported");
    for (const [path, file] of stored) {
      if (path === 'film/meta') continue;
      assert.equal(text(files, `db/${path}.json`), file, `${path}, byte for byte`);
    }
    assert.ok(files.get(`_blobs/${sha32(logo)}.png`)!.equals(logo), 'the upload, byte for byte');
    const own = [...files.keys()].filter((path) => path.startsWith('db/')).map((path) => path.slice(3, -'.json'.length));
    assert.deepEqual(own.sort(), [...stored.keys()].sort(), 'no other document');
    assert.deepEqual([...files.keys()].filter((path) => !path.startsWith('db/')).sort(), ['.artifact.json', `_blobs/${sha32(logo)}.png`]);
  });

  test("what a film does not keep is left out, and named in the notes unless it is made again; a computer's own files are passed over", async () => {
    const made = await motionSourceArchive(
      zipOf({
        ...CLAUDE_FILM,
        'index.html': '<!doctype html>',
        'score.mid': Buffer.from([0x4d, 0x54]),
        'fonts/Inter/inter.woff2': Buffer.from([1]),
        'fonts/Inter/OFL.txt': 'OFL',
        '.DS_Store': Buffer.from([0]),
        'modules/.DS_Store': Buffer.from([0]),
        'film/versions.json': '{"v":1}',
        'notes/ideas.txt': 'more scenes',
        'modules/drafts/old.js': '// an old scene',
      }),
      'hello.zip',
    );
    assert.ok(made);
    assert.deepEqual(made.notes, ['Left out 3 files of the source ZIP that a Motion film does not keep: film/versions.json, notes/ideas.txt, modules/drafts/old.js.']);
    const { files } = archiveFiles(made.archive);
    assert.ok(![...files.keys()].some((path) => /index\.html|score\.mid|fonts\/|DS_Store|versions|ideas|old\.js/.test(path)), [...files.keys()].join('\n'));
  });

  test('not a source ZIP: an artifact archive, a folder without modules/scenes.json or a cut, no zip at all; the archive import says what it is', async () => {
    assert.equal(await motionSourceArchive(zipOf({ ...CLAUDE_FILM, '.artifact.json': '{"type":"motion"}' }), 'a.zip'), null);
    const { 'modules/scenes.json': _scenes, ...noScenes } = CLAUDE_FILM;
    assert.equal(await motionSourceArchive(zipOf(noScenes), 'a.zip'), null);
    assert.equal(await motionSourceArchive(zipOf({ 'film.json': '{"title":"x"}', 'modules/scenes.json': SCENES }), 'a.zip'), null, 'film.json without cut.js');
    assert.equal(await motionSourceArchive(zipOf({ 'project/index.html': '<p>' }), 'a.zip'), null);
    assert.equal(await motionSourceArchive(Buffer.from('not a zip'), 'a.zip'), null);
    assert.equal(await motionSourceArchive(rawZip([{ name: 'a/film/meta.json', data: '{}' }, { name: 'b/modules/scenes.json', data: '{}' }]), 'a.zip'), null, 'two folders');
  });

  test('a malformed one is refused, naming the file', async () => {
    const refused = async (files: Record<string, string | Buffer>, code: string, pattern: RegExp): Promise<void> => {
      await assert.rejects(motionSourceArchive(zipOf(files), 'hello.zip'), (error: { code?: string; message?: string }) => {
        assert.equal(error.code, code, error.message);
        assert.match(String(error.message), /^hello\.zip: /);
        assert.match(String(error.message), pattern);
        return true;
      });
    };
    await refused({ ...CLAUDE_FILM, 'film/meta.json': '{"v":1,' }, 'invalid_argument', /film\/meta\.json is not a JSON object/);
    await refused({ ...CLAUDE_FILM, 'film/meta.json': '{"v":1,"title":"  "}' }, 'invalid_argument', /film\/meta\.json has no title/);
    await refused({ ...CLAUDE_FILM, 'film/meta.json': JSON.stringify({ v: 1, title: 'x'.repeat(121) }) }, 'invalid_argument', /film\/meta\.json: the title is over 120 characters/);
    const { 'film/script.js': _script, ...noScript } = CLAUDE_FILM;
    await refused(noScript, 'invalid_argument', /no film\/script\.js/);
    await refused({ ...CLAUDE_FILM, 'modules/notes': 'a note' }, 'invalid_argument', /modules\/notes: a module's name ends with \.js/);
    await refused({ ...CLAUDE_FILM, 'modules/my scene.js': '// a scene' }, 'invalid_argument', /modules\/my scene\.js: a module name is a letter or digit/);
    await refused({ ...CLAUDE_FILM, 'modules/scene-hello.js': Buffer.from([0x6b, 0x69, 0x74, 0xff, 0xfe]) }, 'invalid_argument', /modules\/scene-hello\.js is not UTF-8 text/);
    await refused({ ...CLAUDE_FILM, 'assets/photo.bmp': Buffer.from([1]) }, 'invalid_argument', /assets\/photo\.bmp: an asset's name ends with \.png/);
    await refused({ ...CLAUDE_FILM, 'assets/my photo.png': Buffer.from([1]) }, 'invalid_argument', /assets\/my photo\.png: an asset name is a letter or digit/);
    await refused({ ...CLAUDE_FILM, 'assets/huge.svg': `<svg>${'<g/>'.repeat(60_000)}</svg>` }, 'too_large', /assets\/huge\.svg is too large for the film: an SVG is kept inside its document/);
    // A record the page keeps whole is never split.
    await refused({ ...CLAUDE_FILM, 'modules/recut.json': JSON.stringify({ v: 1, pad: 'x'.repeat(MAX_DOC_BYTES) }) }, 'too_large', /modules\/recut\.json is too large for the film/);
  });
});

describe('the import route makes a motion artifact of a source ZIP', () => {
  let daemon: Daemon;
  let state: DaemonState;

  before(async () => {
    writeFileSync(paths.settings(), JSON.stringify({ homeWorkspace: workspace }));
    const shellDir = tempDir('open-artifacts-shell-');
    writeFileSync(join(shellDir, 'index.html'), `<!doctype html><title>shell</title><script>window.__OPEN_ARTIFACTS_BOOT__ = ${BOOT_PLACEHOLDER};</script>`);
    daemon = await startDaemon({ port: 0, quiet: true, shellDir, homeDir: join(shellDir, 'no-home') });
    state = (await readDaemon())!;
  });

  after(() => daemon.close());

  /** A POST to the import route: the zip's bytes (as the command line and Desktop send them), or JSON. */
  const post = (o: { bytes?: Buffer; json?: unknown; query?: string }): Promise<{ status: number; body: Record<string, any> }> =>
    new Promise((done, fail) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: daemon.port,
          path: `/api/open-artifacts.${LIBRARY_ROUTES.import}${o.query ? `?${o.query}` : ''}`,
          method: 'POST',
          headers: { 'Content-Type': o.bytes ? 'application/zip' : 'application/json', Host: `127.0.0.1:${daemon.port}`, Authorization: `Bearer ${state.token}` },
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => done({ status: res.statusCode ?? 0, body: JSON.parse(body || '{}') as Record<string, any> }));
        },
      );
      req.on('error', fail);
      req.end(o.bytes ?? JSON.stringify(o.json));
    });

  const listAll = (dir: string): string[] =>
    existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? [d.name, ...listAll(join(dir, d.name)).map((n) => `${d.name}/${n}`)] : [d.name])).sort() : [];
  const footprint = (): string => JSON.stringify({ folders: listAll(workspace), artifacts: daemon.store.list().map((r) => r.id).sort() });

  test('the zip: a motion artifact named from its meta, in the folder named from the zip’s, with the documents and notes', async () => {
    const zip = zipOf({ ...CLAUDE_FILM, 'assets/photo.png': Buffer.from('a photo'), 'extra.txt': 'not the film’s' });
    const r = await post({ bytes: zip, query: 'name=%2Fsomewhere%2Fhello-film.zip' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.type, 'motion');
    assert.equal(r.body.title, 'Hello film');
    assert.match(String(r.body.url), /^open-artifacts:\/\/artifact\//);
    assert.ok(String(r.body.view_url).startsWith('http://'));
    const root = String(r.body.root);
    assert.ok(root.startsWith(workspace), `${root} is in the person's Open Artifacts folder`);
    assert.equal(basename(root), 'hello-film');
    assert.equal(r.body.files, 11, 'nine documents, one upload and the marker');
    assert.deepEqual(r.body.notes, ['Left out a file of the source ZIP that a Motion film does not keep: extra.txt.']);
    assert.equal(readFileSync(join(root, 'db', 'film', 'meta.json'), 'utf8'), '{"v":1,"title":"Hello film","updatedAt":"2026-12-02T08:40:00Z"}\n');
    assert.equal(readFileSync(join(root, 'db', 'modules', 'scene-hello.js.json'), 'utf8'), doc({ kind: 'js', text: CLAUDE_FILM['modules/scene-hello.js'] }));
    assert.equal(readFileSync(join(root, '_blobs', `${sha32(Buffer.from('a photo'))}.png`), 'utf8'), 'a photo');
    const marker = JSON.parse(readFileSync(join(root, '.artifact.json'), 'utf8')) as Record<string, unknown>;
    assert.equal(marker.type, 'motion');
    assert.equal(marker.id, r.body.id);
    assert.ok(!existsSync(join(root, 'README.md')) && !existsSync(join(root, 'modules')) && !existsSync(join(root, 'film')));
    assert.ok(readFileSync(paths.daemonLog(), 'utf8').includes(`audit: imported /somewhere/hello-film.zip (a Motion film's source ZIP) as ${r.body.id} (motion)`), 'the audit line');

    // The same zip as JSON, in base64: a second artifact, in a folder of its own.
    const again = await post({ json: { name: 'hello-film.zip', data: zip.toString('base64') } });
    assert.equal(again.status, 201, JSON.stringify(again.body));
    assert.equal(again.body.type, 'motion');
    assert.notEqual(again.body.root, root);
    assert.notEqual(again.body.id, r.body.id);
  });

  test('a malformed one is refused with invalid_argument, and nothing is left behind', async () => {
    const before = footprint();
    const r = await post({ bytes: zipOf({ ...CLAUDE_FILM, 'film/meta.json': '{"v":1}' }), query: 'name=broken.zip' });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.code, 'invalid_argument');
    assert.equal(r.body.message, 'broken.zip: film/meta.json has no title: it is what people call the film.');
    assert.equal(footprint(), before);
  });
});
