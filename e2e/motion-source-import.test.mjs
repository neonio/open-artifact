// Importing a Motion film's source ZIP on a real daemon (`open-artifacts daemon run`, from source, a temporary
// OPEN_ARTIFACTS_HOME and HOME on a free port) with the built Motion type.
//
// The ZIP is made here the way Motion on claude.ai exports one (its Export menu's source ZIP): one folder with a
// `README.md`, `film/meta.json`, `film/script.js` and `modules/` (`scenes.json`, `base.css`, two scenes, the score), plus
// a picture in `assets/` that the first scene shows.
//
//  (a) `open-artifacts import <film.zip>`: a motion artifact named from `film/meta.json`'s title, in the person's Open
//      Artifacts folder under the zip's folder name, with the film's documents as the Motion type stores them
//      (`db/film/meta.json`, `db/film/script.json`, `db/modules/<name>.json`, `db/assets/<name>.json`) and the picture
//      as an upload under its sha256 (`_blobs/<id>.png`); the readme left out; the daemon log has the audit line; the
//      type's own `check` finds nothing wrong with it.
//  (b) A malformed one (no title in `film/meta.json`): the command fails naming the file, and nothing is written.
//  (c) The import opens in Chrome: the Shell frames the Motion page, which shows the first scene's title and the picture
//      from the upload, and plays on to the second scene (skipped without a browser).
//  (d) The round trip: the Motion page's own Export (Code) saves the film's source ZIP (`cut.js`, `film.json`,
//      `modules/`, `assets/`, `index.html`, `score.mid`, `README.txt`) to the Downloads folder; importing that ZIP makes
//      a second motion artifact with the same documents and upload, byte for byte, which opens and shows its first
//      scene (skipped without a browser).
//
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { zipBytes, zipEntries } from '@openartifactsai/server-sdk/zip';
import { findChrome, launch } from './lib/browser.mjs';
import { enableMotionTools } from './lib/motion.mjs';
import { png, until } from './lib/http.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir, typePath } from './lib/target.mjs';

const CLI = path.join(repoRoot, 'packages', 'daemon', 'src', 'bin', 'open-artifacts.ts');
const T = { timeout: 120000 };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha32 = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 32);
const browserSkip = browserOff || !findChrome() ? 'no browser (E2E_BROWSER=0 or no Chrome)' : false;

/** The Motion type, built (its type server and its page). */
function skip() {
  const dir = typePath('motion');
  if (!fs.existsSync(path.join(dir, 'SKILL.md'))) return `motion is not in ${dir}`;
  const missing = ['scripts/cli.mjs', 'scripts/editors/motion/index.html'].filter(f => !fs.existsSync(path.join(dir, f)));
  return missing.length ? `motion is not built (npm run build): no ${missing.join(', ')}` : false;
}

// The picture the first scene shows.
const DOT = png([194, 86, 43], { width: 48, height: 32 });
const DOT_ID = sha32(DOT);

const SCENES = `${JSON.stringify(
  {
    v: 1,
    stage: 'final',
    prompt: '2',
    lang: 'en',
    width: 1280,
    height: 720,
    fps: 30,
    background: '#1f4a3a',
    scenes: [
      { id: 'hello', name: 'Hello', dur: 2, desc: 'A greeting, with a dot.' },
      { id: 'bye', name: 'Bye', dur: 2, desc: 'A farewell.' },
    ],
  },
  null,
  2,
)}\n`;

const scene = (id, title, extra = '') => `kit.scene('${id}', {
  init(kit) {
    kit.stage.append(kit.h('<div class="card"><h1>${title}</h1>${extra}</div>'));
  },
  render() {},
});
`;

/** The film's files, as Motion on claude.ai puts them in its source ZIP. */
const FILM = {
  'README.md': '# Hello film\n\nThe player is not in this ZIP: open it in a Motion player.\n',
  'film/meta.json': '{"v":1,"title":"Hello film","updatedAt":"2026-12-02T08:40:00Z"}',
  'film/script.js': 'window.CUT = kit.scenes();\n',
  'modules/scenes.json': SCENES,
  'modules/base.css': '.card { position: absolute; inset: 0; display: grid; place-content: center; gap: 24px; color: #f6f1e6; font-size: 40px; }\n.card img { width: 96px; }\n',
  'modules/scene-hello.js': scene('hello', 'Hello', `<img class="dot" alt="A dot" src="' + kit.assets.url('dot.png') + '">`),
  'modules/scene-bye.js': scene('bye', 'Bye'),
  'modules/score.js': "kit.score((S) => {\n  S.tempo(80);\n  S.program('keys', 'marimba');\n  S.note('keys', 'C5', { t: 0, dur: 0.5, vel: 60 });\n});\n",
  'assets/dot.png': DOT,
};

/** A zip of one folder, `top`, holding `files`. */
const zipOf = (files, top) => {
  const mtime = new Date();
  return zipBytes(Object.entries(files).map(([name, data]) => {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    return { name: `${top}/${name}`, file: '', data: bytes, size: bytes.byteLength, mode: 0o644, mtime };
  }));
};

/** A document's file as the store writes it. */
const doc = data => `${JSON.stringify(data)}\n`;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Every file of a folder, by its path inside it (forward slashes). */
function filesOf(root) {
  const found = new Map();
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else found.set(path.relative(root, full).split(path.sep).join('/'), fs.readFileSync(full));
    }
  };
  walk(root);
  return found;
}

/** The film's own files of an artifact folder: its documents (not people's own, `db/data/`) and its uploads. */
const filmFiles = root => new Map([...filesOf(root)].filter(([rel]) => (rel.startsWith('db/') && !rel.startsWith('db/data/')) || rel.startsWith('_blobs/')));

describe('importing a Motion film’s source ZIP', { skip: skip() }, () => {
  const ctx = {};

  before(async () => {
    const root = tmpDir('motion-source-import');
    ctx.root = root;
    ctx.home = path.join(root, 'oa-home');
    ctx.workspace = path.join(root, 'work');
    // The person's Open Artifacts folder, where an import goes when nothing names a folder: this suite's own.
    ctx.homeWorkspace = path.join(root, 'open-artifacts');
    ctx.userHome = path.join(root, 'user-home');
    ctx.downloads = path.join(ctx.userHome, 'Downloads');
    const builtin = path.join(root, 'builtin');
    const user = path.join(root, 'user');
    for (const dir of [builtin, ctx.workspace, ctx.homeWorkspace, user, ctx.userHome, ctx.downloads, ctx.home]) fs.mkdirSync(dir, { recursive: true });
    fs.cpSync(typePath('motion'), path.join(builtin, 'motion'), { recursive: true });
    ctx.motionCli = path.join(builtin, 'motion', 'scripts', 'cli.mjs');
    ctx.env = {
      ...process.env,
      HOME: ctx.userHome,
      USERPROFILE: ctx.userHome,
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_HOME_WORKSPACE: ctx.homeWorkspace,
      OPEN_ARTIFACTS_USER_TYPES: user,
      OPEN_ARTIFACTS_BUILTIN_TYPES: builtin,
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_IDLE_MS: '0',
    };
    for (const key of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_DAEMON_BIN']) delete ctx.env[key];
    const port = await freePort();
    assert.notEqual(port, 4800);
    ctx.daemonOut = '';
    ctx.daemon = spawn(process.execPath, [CLI, 'daemon', 'run', '--port', String(port)], { env: ctx.env, cwd: ctx.workspace, stdio: ['ignore', 'pipe', 'pipe'] });
    ctx.daemon.stdout.on('data', chunk => (ctx.daemonOut += chunk));
    ctx.daemon.stderr.on('data', chunk => (ctx.daemonOut += chunk));
    ctx.exited = new Promise(resolve => ctx.daemon.once('exit', resolve));
    ctx.kill = () => ctx.daemon.exitCode === null && ctx.daemon.kill('SIGKILL');
    process.on('exit', ctx.kill);
    assert.ok(await until(() => fs.existsSync(path.join(ctx.home, 'daemon.json')), 30000), `the daemon did not start:\n${ctx.daemonOut}`);
    ctx.state = JSON.parse(fs.readFileSync(path.join(ctx.home, 'daemon.json'), 'utf8'));
    ctx.zip = path.join(root, 'hello-film.zip');
    fs.writeFileSync(ctx.zip, await zipOf(FILM, 'hello-film'));
  });

  after(async () => {
    await ctx.browser?.close();
    if (ctx.daemon && ctx.daemon.exitCode === null) {
      ctx.daemon.kill('SIGTERM');
      await Promise.race([ctx.exited, sleep(10000)]);
    }
    ctx.kill?.();
    if (ctx.kill) process.off('exit', ctx.kill);
    removeTmp(ctx.root);
  });

  /** A command, as the person runs it in a terminal of their own. */
  const run = (args, script = CLI) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [script, ...args], { env: ctx.env, cwd: ctx.workspace, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', chunk => (stdout += chunk));
      child.stderr.on('data', chunk => (stderr += chunk));
      const timer = setTimeout(() => child.kill(), 60000);
      child.on('error', reject);
      child.on('close', code => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });

  /** The daemon log so far. */
  const daemonLog = () => fs.readFileSync(path.join(ctx.home, 'logs', 'daemon.log'), 'utf8');

  /** What the folders hold at their top, where an import's folder would go (the first import's folder is beside it). */
  const places = () => JSON.stringify([ctx.homeWorkspace, ctx.workspace, path.dirname(ctx.made.root)].map(dir => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : null)));

  /** The title of the scene on the stage now, in whichever frame draws it. */
  const TITLE = `[...document.querySelectorAll('.card h1')].filter((h) => h.getClientRects().length > 0 && getComputedStyle(h).visibility !== 'hidden').map((h) => h.textContent).pop()`;
  /** The Motion page's play button, once the film has loaded. */
  const PLAYER = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;

  it('(a) open-artifacts import <film.zip> makes a motion artifact of the film', T, async () => {
    const result = await run(['import', ctx.zip]);
    assert.equal(result.code, 0, result.stderr);
    const made = JSON.parse(result.stdout);
    assert.equal(made.type, 'motion');
    assert.equal(made.title, 'Hello film');
    assert.equal(made.notes, undefined, 'nothing the film keeps was left out');
    assert.equal(made.files, 10, 'eight documents, one upload and the marker');
    assert.ok(made.root.startsWith(ctx.homeWorkspace), `${made.root} is in the person's Open Artifacts folder`);
    assert.equal(path.basename(made.root), 'hello-film', 'named from the zip’s folder');

    const got = filmFiles(made.root);
    const want = new Map([
      ['db/film/meta.json', '{"v":1,"title":"Hello film","updatedAt":"2026-12-02T08:40:00Z"}\n'],
      ['db/film/script.json', doc({ code: FILM['film/script.js'] })],
      ['db/modules/scenes.json.json', doc({ kind: 'json', text: SCENES })],
      ['db/modules/base.css.json', doc({ kind: 'css', text: FILM['modules/base.css'] })],
      ...['scene-hello.js', 'scene-bye.js', 'score.js'].map(name => [`db/modules/${name}.json`, doc({ kind: 'js', text: FILM[`modules/${name}`] })]),
      ['db/assets/dot.png.json', doc({ ref: `/_blob/${DOT_ID}`, mime: 'image/png' })],
    ]);
    for (const [rel, text] of want) assert.equal(got.get(rel)?.toString('utf8'), text, `${rel}, byte for byte`);
    assert.ok(got.get(`_blobs/${DOT_ID}.png`)?.equals(DOT), 'the picture, as an upload under its sha256');
    assert.deepEqual([...got.keys()].sort(), [...want.keys(), `_blobs/${DOT_ID}.png`].sort(), 'nothing else');
    assert.equal(JSON.parse(fs.readFileSync(path.join(made.root, '.artifact.json'), 'utf8')).type, 'motion');
    assert.ok(!fs.existsSync(path.join(made.root, 'README.md')) && !fs.existsSync(path.join(made.root, 'film')) && !fs.existsSync(path.join(made.root, 'modules')));
    assert.equal((await fetch(`${ctx.state.url}/a/${made.id}`)).status, 200);
    assert.ok(daemonLog().includes(`audit: imported ${ctx.zip} (a Motion film's source ZIP) as ${made.id} (motion)`), 'the daemon log says what was imported');

    // The type's own check finds the film whole.
    const checked = await run(['check', made.root, '--json'], ctx.motionCli);
    assert.equal(checked.code, 0, checked.stdout + checked.stderr);
    assert.deepEqual(JSON.parse(checked.stdout).findings.filter(f => f.level === 'error'), []);
    ctx.made = made;
  });

  it('(b) a malformed source ZIP is refused, naming the file, and nothing is written', T, async () => {
    const broken = path.join(ctx.root, 'broken.zip');
    fs.writeFileSync(broken, await zipOf({ ...FILM, 'film/meta.json': '{"v":1}' }, 'broken'));
    const before = places();
    const result = await run(['import', broken]);
    assert.equal(result.code, 1, result.stdout);
    assert.match(result.stderr, /broken\.zip: film\/meta\.json has no title/);
    assert.equal(places(), before, 'no folder is written');
    assert.ok(!daemonLog().includes(`imported ${broken}`), 'nothing was imported');
  });

  it('(c) the import opens in the Shell: the Motion page shows the first scene with its picture, and plays on', { ...T, skip: browserSkip }, async () => {
    assert.ok(ctx.made, 'the film was imported');
    ctx.browser = await launch({ width: 1400, height: 900 });
    await ctx.browser.downloadsTo(ctx.downloads);
    const page = await ctx.browser.load(ctx.made.view_url, { ready: PLAYER, timeout: 60000, ignore: [/favicon/] });
    ctx.page = page;
    assert.ok(await page.waitFor(`${TITLE} === 'Hello'`, 30000), `the first scene is not on the stage: ${JSON.stringify(await page.evaluateAll(TITLE).catch(() => []))}`);
    // The picture comes from the film's upload, through kit.assets.url.
    const dot = `(() => { const img = document.querySelector('.card img.dot'); return img && img.complete && img.naturalWidth ? img.naturalWidth : undefined; })()`;
    assert.ok(await page.waitFor(`${dot} === 48`, 30000), `the picture does not load: ${JSON.stringify(await page.evaluateAll(dot).catch(() => []))}`);
    await page.evaluateAll(`document.querySelector('[data-video-transport] button[aria-label="Play"]')?.click()`);
    assert.ok(await page.waitFor(`${TITLE} === 'Bye'`, 20000), `it does not play on to the second scene: ${JSON.stringify(await page.evaluateAll(TITLE).catch(() => []))}`);
    await page.evaluateAll(`document.querySelector('[data-video-transport] button[aria-label="Pause"]')?.click()`);
    assert.deepEqual(page.problems, []);
  });

  it('(d) the Motion page’s own source ZIP imports back as the same film', { ...T, timeout: 240000, skip: browserSkip }, async () => {
    const page = ctx.page;
    assert.ok(page, 'the film is open');
    const flag = 'db/sources/on.json';
    assert.ok(!fs.existsSync(path.join(ctx.made.root, flag)), 'no Context record until enabled');
    const optional = { sourceExport: true, media: true, sources: true };
    await enableMotionTools(page, optional);
    assert.ok(await until(() => fs.existsSync(path.join(ctx.made.root, flag)), 10000), 'the editor now advertises Context');
    const DIALOG = '[role="dialog"]:not([data-toast])';
    const inEditor = expression => `document.querySelector('[data-video-transport]') ? (${expression}) : undefined`;
    const trigger = `document.querySelector('button[aria-label="Export"]:not(:disabled)')`;
    assert.ok(await page.waitFor(inEditor(trigger), 20000), 'the editor can export');
    await page.evaluateAll(inEditor(`${trigger}?.click()`));
    assert.ok(await page.waitFor(inEditor(`(() => { const dialog = document.querySelector('${DIALOG}'); return !!dialog && !dialog.textContent.includes('Checking this browser'); })()`), 20000), 'the Export dialog opens');
    await page.evaluateAll(inEditor(`[...document.querySelectorAll('${DIALOG} [aria-label="Format"] button')].find((b) => b.textContent.trim() === 'Code')?.click()`));
    assert.ok(await page.waitFor(inEditor(`[...document.querySelectorAll('${DIALOG} [aria-label="Format"] button')].find((b) => b.textContent.trim() === 'Code')?.getAttribute('aria-pressed') === 'true'`), 10000), 'Code is chosen');
    const exportButton = `[...document.querySelectorAll('${DIALOG} button')].find((b) => b.textContent.trim() === 'Export' && !b.disabled)`;
    assert.ok(await page.waitFor(inEditor(`!!${exportButton}`), 20000), 'the dialog offers Export');
    await page.evaluateAll(inEditor(`${exportButton}?.click()`));
    const zipIn = () => fs.readdirSync(ctx.downloads).find(f => f.endsWith('.zip'));
    assert.ok(await until(() => zipIn() && !fs.readdirSync(ctx.downloads).some(f => f.endsWith('.crdownload')), 120000, 250), `no ZIP is saved in ${ctx.downloads}: ${fs.readdirSync(ctx.downloads).join(', ')}`);
    await sleep(500);
    const exported = path.join(ctx.downloads, zipIn());
    // The Motion type's own layout: the cut, film.json, the modules and the picture, beside the page that plays it and the score.
    const names = zipEntries(fs.readFileSync(exported)).entries.map(entry => entry.name.slice(entry.name.indexOf('/') + 1)).filter(Boolean);
    for (const name of ['README.txt', 'index.html', 'cut.js', 'film.json', 'score.mid', 'modules/scenes.json', 'modules/scene-hello.js', 'assets/dot.png']) assert.ok(names.includes(name), `the export holds ${name}: ${names.join(', ')}`);

    const result = await run(['import', exported]);
    assert.equal(result.code, 0, result.stderr);
    const again = JSON.parse(result.stdout);
    assert.equal(again.type, 'motion');
    assert.equal(again.title, 'Hello film');
    assert.equal(again.notes, undefined, 'the page, the score, the readme and the typefaces are made again: nothing to tell');
    assert.notEqual(again.root, ctx.made.root);
    // The film's documents and its upload, byte for byte as the first import stored them; the meta's time is the export's.
    const first = filmFiles(ctx.made.root);
    const second = filmFiles(again.root);
    const own = files => [...files.keys()].filter(rel => rel !== 'db/film/meta.json' && !/^db\/film\/versions\.json$/.test(rel)).sort();
    // The editor's local preference must not travel in the archive.
    assert.ok(first.has(flag));
    assert.ok(!second.has(flag));
    const meta = JSON.parse(second.get('db/film/meta.json').toString('utf8'));
    assert.equal(meta.title, 'Hello film');
    assert.ok(!Number.isNaN(Date.parse(meta.updatedAt)), meta.updatedAt);
    assert.ok(daemonLog().includes(`audit: imported ${exported} (a Motion film's source ZIP) as ${again.id} (motion)`));

    const opened = await ctx.browser.load(again.view_url, { ready: PLAYER, timeout: 60000, ignore: [/favicon/] });
    try {
      assert.ok(await opened.waitFor(`${TITLE} === 'Hello'`, 30000), `the round trip's first scene is not on the stage: ${JSON.stringify(await opened.evaluateAll(TITLE).catch(() => []))}`);
      await enableMotionTools(opened, optional);
      assert.ok(await until(() => fs.existsSync(path.join(again.root, flag)), 10000), 'the new page advertises Context');
      const loaded = filmFiles(again.root);
      assert.deepEqual(own(loaded), own(first));
      for (const rel of own(first)) assert.ok(loaded.get(rel).equals(first.get(rel)), `${rel}, byte for byte`);
      assert.deepEqual(opened.problems, []);
    } finally {
      await opened.close();
    }
    assert.deepEqual(page.problems, []);
  });
});
