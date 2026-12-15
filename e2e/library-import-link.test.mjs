// Importing an artifact from its link on the daemon's home page, in Chrome, with no agent: a real daemon
// (`open-artifacts daemon run`, from source, a temporary OPEN_ARTIFACTS_HOME and HOME on a free port) against the fake
// share service (`lib/fake-share-server.mjs`) and a fake claude.ai (`lib/fake-claude-server.mjs`): nothing reaches the
// real ones.
//
// A page is shared the way a person shares it (`open-artifacts account login`, `open-artifacts share <id> --yes`).
//
//  (a) Import from link, the last item of the heading's New menu (+), after a rule (New folder comes first); the heading has no button of its
//      own for it. The dialog's input has the keyboard, Make a copy is off until the text is such a link (a hint says
//      so for other text), and Enter makes the copy: a new artifact with the page's files, byte for byte, and a marker
//      of its own, which then opens in the page's place (`/a/<id>`).
//      Closing the dialog before it finishes keeps the original destination. In a shared folder the move waits for a
//      choice, and Move only leaves the copy off the service.
//  (b) Copies turned off (`share <id> --no-copy`): the dialog says the owner does not allow copies, as an alert, and
//      gives the input back; nothing is written; Escape closes it, and the keyboard is back on the New button.
//  (c) A share page link pasted on the page (nothing focused) opens the dialog with the link in it; text that is not
//      such a link does nothing. The same link dropped on the page opens it too.
//
// With the built Design type (skipped without it), a design canvas shared on claude.ai:
//
//  (d) Its link (with the `#page-…` fragment the Share menu copies) turns Make a copy on; the copy leaves out an upload
//      the fake does not have, so the dialog stays, saying so (`role=status`: the done words and the daemon's sentence
//      naming `/_blob/<id>`), the input off and Open in Make a copy's place, with the keyboard. The list has the copy (a
//      design, owned by nobody, `copied_from` the page without its fragment), and nothing opens until Enter on Open,
//      which goes to the copy's `/a/<id>`.
//  (e) An artifact on claude.ai whose content stays there (a whiteboard: its `SKILL.md` is named `whiteboard`): the
//      dialog says which kinds are copied from there and how to bring the others over; a canvas its content origin
//      refuses (403, not shared publicly): the dialog says nothing is shared publicly at the link. Nothing is written
//      either time.
//  (f) A claude.ai link pasted on the page opens the dialog with it.
//
// With the built Slides type (skipped without it), a slide deck shared on claude.ai:
//
//  (g) Its link makes a copy that leaves nothing out: the dialog closes and the copy opens in the page's place
//      (`/a/<id>`), where the slides editor shows the deck. The list has it (a slides artifact, owned by nobody,
//      `copied_from` the page without its fragment).
//
// A page of one file shared on claude.ai (its listing refuses; `/_f/<ver>/` serves the document, claude.ai's runtime
// after its `<head>`):
//
//  (h) Its link makes a page that leaves nothing out (it asks for no capability): the dialog closes and the copy opens
//      in the page's place, showing the page. The list has it (a page named from its `<title>`, owned by nobody), and
//      its `index.html` is the document without claude.ai's runtime block.
//
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createHarness } from '@openartifactsai/harness-kit';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { startFakeClaudeServer } from './lib/fake-claude-server.mjs';
import { startFakeShareServer } from './lib/fake-share-server.mjs';
import { png, until } from './lib/http.mjs';
import { browserOff, removeTmp, repoRoot, skipFor, tmpDir } from './lib/target.mjs';

const CLI = path.join(repoRoot, 'packages', 'daemon', 'src', 'bin', 'open-artifacts.ts');
const T = { timeout: 90000 };
const shots = screenshots();
const IGNORE = [/favicon\.ico/];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const idOf = url => url.slice('open-artifacts://artifact/'.length);
/** The heading's New button (+), whose menu has Import from link. */
const NEW = '.oa-tools .oa-tool[aria-label=New]';
/** The library is on screen, its tiles drawn. */
const LIBRARY = `!!document.querySelector('.oa-tile[data-type]') && !!document.querySelector(${JSON.stringify(NEW)})`;
/** Import from link in the New menu. */
const IMPORT_ITEM = '.oa-menu [role=menuitem][data-testid=import-link]';
const DIALOG = '[data-testid=import-link-dialog]';
const INPUT = `${DIALOG} input`;
const PRIMARY = `${DIALOG} button[type=submit]`;
const q = selector => `document.querySelector(${JSON.stringify(selector)})`;
const PAGE_HTML = '<!doctype html><title>Launch notes</title><h1>Launch notes</h1><p>What ships this week.</p>\n';
/** The claude.ai cases need the built Design type (what a canvas is copied as), the deck's the built Slides type. */
const NO_DESIGN = skipFor('design');
const NO_SLIDES = skipFor('slides');
/** What the dialog says of a claude.ai artifact of a kind it does not copy. */
const UNSUPPORTED =
  "Only design canvases, slide decks, design systems and pages can be copied from claude.ai, and this is another kind of artifact. A Claude doc, sheet, whiteboard or dashboard keeps its content on claude.ai, so bring it over another way: export a doc's tabs as Word or Markdown from its Export menu and import them into a doc here; export a sheet as CSV and import it into a sheet here; download a whiteboard as a PNG and drop it on a whiteboard here; ask an agent to rebuild a dashboard here.";
/** What a copy from a link that fails is answered with; the tab reports it as a failed request. */
const IMPORT_REFUSED = /HTTP 4\d\d: .*\/api\/open-artifacts\.artifacts\.import$/;

/** A design canvas as claude.ai serves its `project/`: one artboard, which names an upload the fake does not have. */
const CANVAS = {
  'project/canvas.json': JSON.stringify({
    v: 3,
    title: 'Spring Menu Poster',
    launch: { view: 'canvas' },
    pages: [],
    boards: { 'Main.dc.html': { x: 0, y: 0, w: 640, h: 400, title: 'Poster' } },
    order: ['Main.dc.html'],
    designSystems: [],
  }),
  'project/Main.dc.html': `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Spring menu poster</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<div style="width: 640px; height: 400px; box-sizing: border-box; padding: 40px; background: #fbfbf8; font-family: Georgia, serif">
<h1 id="headline" style="margin: 0; font-size: 44px">Spring menu</h1>
<img id="gone" src="/_blob/gone_1" alt="Last year's menu" style="width: 48px; height: 48px">
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":640,"height":400}}'>
class Component extends DCLogic {}
</script>
</body>
</html>
`,
};

/**
 * A slide deck as claude.ai serves its `project/`: its index and two slides in Claude's own format (one `<section>` a
 * file, its id the slide's), the second naming an upload the fake has, under claude.ai's id.
 */
const DECK = {
  'project/deck.json': JSON.stringify(
    {
      v: 4,
      createdOnFiles: { v: 1, at: '2026-11-25T00:20:00Z' },
      title: 'Quarterly Review',
      cover: 'cover',
      order: ['cover', 'numbers'],
      sections: {},
      faces: {},
      designSystems: [],
      attachments: {},
    },
    null,
    2,
  ),
  'project/slides/cover.html': '<section id="cover" style="background:#131313; color:#f2f2f2; padding:128px">\n<h1 style="font-size:144px">Quarterly Review</h1>\n</section>\n',
  'project/slides/numbers.html':
    '<section id="numbers" style="background:#f8f8f8; padding:128px">\n<h2 style="font-size:72px">The numbers</h2>\n<img src="/_blob/upl_Chart-1" alt="Revenue by month" style="width:960px; height:540px">\n</section>\n',
};
const DECK_BLOBS = { 'upl_Chart-1': { bytes: png([40, 90, 200], { width: 64, height: 36 }), type: 'image/png' } };

/** What claude.ai injects right after a page's `<head>`: its runtime. */
const RUNTIME = '<!-- frame-runtime --><script>window.__claudeRuntimeE2E=true;</script><script src="/_runtime/frame.e2e.js"></script><!-- /frame-runtime -->';
/** A page of one file as its author wrote it, after `<head>`: a title and a heading, no capability asked for. */
const PAGE_AFTER_HEAD = '<meta charset="utf-8"><title>Reading list</title></head><body><h1 id="heading">Books for the winter</h1></body></html>\n';

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  if (!fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'home', 'library', 'index.html'))) return 'the home page is not built (npm run build)';
  return false;
}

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

describe('importing a shared artifact from its link on the home page', { skip: skip() }, () => {
  const ctx = {};

  before(async () => {
    ctx.fake = await startFakeShareServer({
      autoApprove: true,
      folders: true,
      discovery: origin => ({
        open_artifacts: 1,
        site: { name: 'Team', account_url: `${origin}/account` },
        snapshot: { protocol: 1, api: `${origin}/api/v1`, access: ['link'], roles: ['viewer'], copy: true, folders: { max: 50 } },
      }),
    });
    ctx.claude = await startFakeClaudeServer();
    const root = tmpDir('library-import-link');
    ctx.root = root;
    ctx.home = path.join(root, 'oa-home');
    ctx.workspace = path.join(root, 'work');
    const userHome = path.join(root, 'user-home');
    // The person's Open Artifacts folder, where a copy from a link goes.
    ctx.homeWorkspace = path.join(root, 'home-workspace');
    for (const dir of [ctx.workspace, userHome, ctx.home]) fs.mkdirSync(dir, { recursive: true });
    // The share service is the fake: never the official one.
    fs.writeFileSync(path.join(ctx.home, 'settings.json'), JSON.stringify({ share: { endpoint: ctx.fake.origin }, homeWorkspace: ctx.homeWorkspace }, null, 2));
    ctx.env = {
      ...process.env,
      HOME: userHome,
      USERPROFILE: userHome,
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_OFFICIAL_SITE_URL: ctx.fake.origin,
      OPEN_ARTIFACTS_USER_TYPES: path.join(root, 'types'),
      OPEN_ARTIFACTS_INSTALLED_TYPES: path.join(root, 'installed-types'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(root, 'servers'),
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_IDLE_MS: '0',
    };
    for (const key of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_DAEMON_BIN', 'OPEN_ARTIFACTS_OFFICIAL_SITE', 'OPEN_ARTIFACTS_DEFAULT_SITE']) delete ctx.env[key];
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

    // The page to share, made as an agent app makes one.
    ctx.host = await createHarness({ harness: 'import-link-e2e', agentName: 'Maker', home: ctx.home, autoStart: false, caps: { tools: 'native', library: 'own' }, wake: () => 'queued' });
    await ctx.host.ready();
    const caller = { session: 'maker-1', workspace: ctx.workspace };
    await ctx.host.attach({ ...caller, title: 'Maker chat', status: 'idle' });
    const call = async args => {
      const result = await ctx.host.call('Artifact', args, caller);
      assert.equal(result.error, undefined, `${args.action}: ${JSON.stringify(result.error)}`);
      return result;
    };
    const made = await call({ action: 'publish', type_url: 'open-artifacts://type/page', title: 'Launch notes', open: 'never' });
    await call({ action: 'publish', url: made.url, files: { 'index.html': PAGE_HTML } });
    ctx.original = { ...made, id: idOf(made.url) };
    ctx.browser = await launch({ width: 1280, height: 860 });
  });

  after(async () => {
    await ctx.browser?.close();
    ctx.host?.close();
    if (ctx.daemon && ctx.daemon.exitCode === null) {
      ctx.daemon.kill('SIGTERM');
      await Promise.race([ctx.exited, sleep(10000)]);
    }
    ctx.kill?.();
    if (ctx.kill) process.off('exit', ctx.kill);
    await ctx.fake?.close();
    await ctx.claude?.close();
    removeTmp(ctx.root);
  });

  /** The command line, as the person runs it in a terminal of their own. */
  const cli = args =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [CLI, ...args], { env: ctx.env, cwd: ctx.workspace, stdio: ['ignore', 'pipe', 'pipe'] });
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

  /** The daemon's record of an artifact, as the command line reads it (with the token). */
  const artifact = async id => {
    const response = await fetch(`${ctx.state.url}/api/open-artifacts.artifact?id=${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${ctx.state.token}` } });
    assert.equal(response.status, 200, `artifact ${id}`);
    return response.json();
  };

  /** Every artifact the daemon lists now, by id. */
  const listed = async () => {
    const response = await fetch(`${ctx.state.url}/api/open-artifacts.artifacts`, { headers: { Authorization: `Bearer ${ctx.state.token}` } });
    assert.equal(response.status, 200);
    return ((await response.json()).artifacts ?? []).map(a => a.id);
  };

  /** What the person's Open Artifacts folder holds at its top, where a copy's folder goes. */
  const places = () => JSON.stringify(fs.existsSync(ctx.homeWorkspace) ? fs.readdirSync(ctx.homeWorkspace).sort() : null);

  /** Fires a paste of `text` on the body of `page` (nothing focused), as the keyboard's paste does. */
  const pasteOn = (page, text) =>
    page.evaluate(`(() => {
      document.activeElement?.blur?.();
      const data = new DataTransfer();
      data.setData('text/plain', ${JSON.stringify(text)});
      return document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    })()`);

  /** A real click in the middle of the element `selector`. */
  const clickOn = async (page, selector) => {
    assert.ok(await page.waitFor(`!!${q(selector)}`, 10000), `nothing matches ${selector}`);
    const at = await page.evaluate(`(() => { const e = ${q(selector)}; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await page.click(...at);
  };

  /** Empties the focused field with the keyboard. */
  const clearField = async page => {
    await page.press('a', { meta: process.platform === 'darwin', ctrl: process.platform !== 'darwin', commands: ['selectAll'] });
    await page.press('Delete');
  };

  /** Opens the dialog with Import from link in the New menu and waits until its input has the keyboard. */
  const openDialog = async page => {
    await clickOn(page, NEW);
    await clickOn(page, IMPORT_ITEM);
    assert.ok(await page.waitFor(`!!${q(DIALOG)} && document.activeElement === ${q(INPUT)}`, 10000), 'the dialog is open, its input focused');
  };

  it('shares a page the way a person does', T, async () => {
    const login = await cli(['account', 'login']);
    assert.equal(login.code, 0, login.stderr);
    const shared = await cli(['share', ctx.original.id, '--yes']);
    assert.equal(shared.code, 0, shared.stderr);
    const [share] = ctx.fake.shares.values();
    assert.equal(share.status, 'live');
    ctx.shareId = share.id;
    ctx.pageLink = `${ctx.fake.meta.share_origin}/a/${share.id}`;
    ctx.copyLink = `${ctx.pageLink}/copy`;
  });

  it('(a) Import from link makes a copy from the copy link and opens it', T, async () => {
    assert.ok(ctx.copyLink, 'the page is shared');
    const page = await ctx.browser.load(`${ctx.state.url}/`, { ready: LIBRARY, ignore: IGNORE });
    try {
      // No button of its own in the heading: the New menu's last item, after a rule.
      assert.equal(await page.evaluate(`!!document.querySelector('.oa-tools [data-testid=import-link]')`), false, 'no Import from link button in the heading');
      await clickOn(page, NEW);
      assert.ok(await page.waitFor(`!!${q(IMPORT_ITEM)}`, 10000), 'the New menu has Import from link');
      const lines = await page.evaluate(
        "[...document.querySelector('.oa-menu').children].map(el => el.getAttribute('role') === 'separator' ? '-' : el.dataset.type ? 'type' : el.dataset.testid ?? el.textContent.trim())",
      );
      assert.deepEqual(lines.slice(-2), ['-', 'import-link'], JSON.stringify(lines));
      // New folder first, after it a rule, then the types.
      assert.deepEqual(lines.slice(0, 2), ['new-folder', '-'], JSON.stringify(lines));
      assert.ok(lines.slice(2, -2).every(line => line === 'type'), JSON.stringify(lines));
      assert.equal(await page.evaluate(`${q(IMPORT_ITEM)}.textContent.trim()`), 'Import from link…');
      await page.press('Escape');
      assert.ok(await page.waitFor(`!document.querySelector('.oa-menu')`, 5000), 'Escape closes the menu');
      await openDialog(page);
      assert.equal(await page.evaluate(`${q(PRIMARY)}.disabled`), true, 'Make a copy is off with no link');
      assert.equal(await page.evaluate(`${q(PRIMARY)}.textContent`), 'Make a copy');

      // Text that is not such a link: a hint, and still off.
      await page.type('hello');
      assert.ok(await page.waitFor(`${q('#oa-import-hint')}?.textContent === 'This is not the link of an artifact shared to the web, or of a design canvas, slide deck, design system or page on claude.ai.'`, 5000), 'the hint shows');
      assert.equal(await page.evaluate(`${q(INPUT)}.getAttribute('aria-invalid')`), 'true');
      assert.equal(await page.evaluate(`${q(PRIMARY)}.disabled`), true);

      await clearField(page);
      await page.type(ctx.copyLink);
      assert.ok(await page.waitFor(`!${q(PRIMARY)}.disabled && !${q('#oa-import-hint')}`, 5000), 'Make a copy is on, no hint');
      const before = await listed();
      await page.press('Enter');

      // The copy opens in the page's place.
      let at = '';
      const moved = await until(async () => {
        at = await page.evaluate('location.pathname').catch(() => '');
        return /^\/a\/[^/]+\/?$/.test(at) && !at.includes(ctx.original.id);
      }, 30000);
      assert.ok(moved, `the copy did not open: at ${at}\n${ctx.daemonOut.slice(-2000)}`);
      const id = decodeURIComponent(at.split('/')[2]);
      assert.ok(!before.includes(id), 'a new artifact');
      const copy = await artifact(id);
      assert.equal(copy.type, 'page');
      assert.equal(copy.title, 'Launch notes');
      const got = filesOf(copy.root);
      assert.equal(got.get('index.html')?.toString('utf8'), PAGE_HTML, "the page's file, byte for byte");
      const marker = JSON.parse(got.get('.artifact.json').toString('utf8'));
      assert.equal(marker.id, id);
      assert.notEqual(marker.id, ctx.original.id);
      assert.notEqual(fs.realpathSync(copy.root), fs.realpathSync(ctx.original.root));
      const log = fs.readFileSync(path.join(ctx.home, 'logs', 'daemon.log'), 'utf8');
      assert.ok(log.includes(`audit: imported ${ctx.copyLink} (a copy of ${ctx.pageLink}) as ${id}`), 'the daemon log says what was copied');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('closing a pending import leaves the copy in the original folder and offers Open without leaving the new one', T, async () => {
    assert.ok(ctx.copyLink, 'the page is shared');
    const folder = async name => {
      const response = await fetch(`${ctx.state.url}/api/open-artifacts.folders.create`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ctx.state.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name, parentId: null }),
      });
      assert.ok(response.ok, await response.clone().text());
      return (await response.json()).folder.id;
    };
    const original = await folder('Launch');
    const other = await folder('Plans');
    const title = q('[data-testid=folder-title]');
    const before = await listed();
    const page = await ctx.browser.load(`${ctx.state.url}/#folder/${original}`, { ready: `${title}?.textContent === 'Launch'`, ignore: IGNORE });
    try {
      // Hold the request until the user has had time to close the dialog and go elsewhere.
      await page.evaluate(`(() => {
        const fetch = window.fetch.bind(window);
        window.fetch = async (input, options) => {
          if (String(input.url ?? input).endsWith('/api/open-artifacts.artifacts.import')) {
            await new Promise(resolve => { window.releaseImport = resolve; });
          }
          return fetch(input, options);
        };
      })()`);
      await openDialog(page);
      await page.type(ctx.copyLink);
      await page.press('Enter');
      assert.ok(await page.waitFor(`!!window.releaseImport && ${q(PRIMARY)}?.disabled`, 5000));
      await page.press('Escape');
      assert.ok(await page.waitFor(`!${q(DIALOG)}`, 5000), 'the copy can continue in the background');
      await page.evaluate(`location.hash = 'folder/${other}'`);
      assert.ok(await page.waitFor(`${title}?.textContent === 'Plans'`, 5000));
      await page.evaluate('window.releaseImport()');
      const open = '[data-testid=open-import]';
      assert.ok(await page.waitFor(`!!${q(open)}`, 15000), 'the notice offers Open');
      assert.equal(await page.evaluate('location.hash'), `#folder/${other}`);
      const copies = (await listed()).filter(id => !before.includes(id));
      assert.equal(copies.length, 1);
      assert.equal((await artifact(copies[0])).folderId, original);
      await shots(page, 'library-import-background.png');
      await clickOn(page, open);
      assert.ok(await until(async () => (await page.evaluate('location.pathname').catch(() => '')) === `/a/${copies[0]}`, 10000));
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('a copy into a shared folder waits for the decision and Move only keeps the copy private', T, async () => {
    assert.ok(ctx.copyLink, 'the page is shared');
    const made = await cli(['folder', 'create', 'Team notes', ctx.original.id, '--json']);
    assert.equal(made.code, 0, made.stderr);
    const { folder } = JSON.parse(made.stdout);
    const shared = await cli(['folder', 'share', folder.id, '--yes']);
    assert.equal(shared.code, 0, shared.stderr);
    const before = await listed();
    const snapshot = () => [...ctx.fake.folders.values()].find(f => f.title === 'Team notes').items.map(i => i.share);
    const members = snapshot();
    assert.equal(members.length, 1);
    const page = await ctx.browser.load(`${ctx.state.url}/#folder/${folder.id}`, {
      ready: `${q('[data-testid=folder-title]')}?.textContent === 'Team notes'`,
      ignore: [...IGNORE, /status of 409/, /HTTP 409: \S+folders\.move/],
    });
    try {
      await openDialog(page);
      await page.type(ctx.copyLink);
      await page.press('Enter');
      assert.ok(await page.waitFor(`!!${q('[data-testid=move-only]')} && !!${q('[data-testid=move-confirm]')} && !${q(DIALOG)}`, 10000));
      const copies = (await listed()).filter(id => !before.includes(id));
      assert.equal(copies.length, 1);
      assert.equal((await artifact(copies[0])).folderId ?? null, null);
      assert.deepEqual(snapshot(), members, 'nothing shared before the decision');
      await shots(page, 'library-import-confirm.png');
      await clickOn(page, '[data-testid=move-only]');
      assert.ok(await until(async () => (await page.evaluate('location.pathname').catch(() => '')) === `/a/${copies[0]}`, 15000));
      assert.equal((await artifact(copies[0])).folderId, folder.id);
      assert.deepEqual(snapshot(), members, 'Move only leaves the service unchanged');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(b) copies turned off: the dialog says so and nothing is written', T, async () => {
    assert.ok(ctx.copyLink, 'the page is shared');
    assert.equal((await cli(['share', ctx.original.id, '--no-copy'])).code, 0);
    // The refusal is the route's answer (403), which the tab reports as a failed request.
    const page = await ctx.browser.load(`${ctx.state.url}/`, { ready: LIBRARY, ignore: [...IGNORE, /HTTP 403: .*\/api\/open-artifacts\.artifacts\.import$/] });
    try {
      const before = await listed();
      const count = ctx.fake.contentRequests.length;
      await openDialog(page);
      await page.type(ctx.copyLink);
      assert.ok(await page.waitFor(`!${q(PRIMARY)}.disabled`, 5000), 'Make a copy is on');
      await clickOn(page, PRIMARY);
      assert.ok(await page.waitFor(`${q(`${DIALOG} [role=alert]`)}?.textContent === 'Its owner does not allow copies of it.'`, 30000), `the dialog says why: ${await page.evaluate(`${q(DIALOG)}?.innerText`)}`);
      // The input is given back, with the link still in it.
      assert.ok(await page.waitFor(`!${q(INPUT)}.disabled && document.activeElement === ${q(INPUT)}`, 5000), 'the input has the keyboard again');
      assert.equal(await page.evaluate(`${q(INPUT)}.value`), ctx.copyLink);
      assert.equal(await page.evaluate(`${q(PRIMARY)}.textContent`), 'Make a copy');
      assert.equal(ctx.fake.contentRequests.length, count, 'no file was read');
      assert.deepEqual((await listed()).sort(), before.sort(), 'nothing was added');
      assert.equal(await page.evaluate('location.pathname'), '/');
      await page.press('Escape');
      assert.ok(await page.waitFor(`!${q(DIALOG)}`, 5000), 'Escape closes the dialog');
      // The menu's item is gone with the menu: the keyboard goes back to the button that opened it.
      assert.ok(await page.waitFor(`document.activeElement === ${q(NEW)}`, 5000), 'the New button has the keyboard again');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(c) a share page link pasted or dropped on the page opens the dialog with it', T, async () => {
    assert.ok(ctx.pageLink, 'the page is shared');
    const page = await ctx.browser.load(`${ctx.state.url}/`, { ready: LIBRARY, ignore: IGNORE });
    try {
      const paste = text => pasteOn(page, text);
      assert.equal(await paste('just some words'), true, 'other text is left alone');
      await sleep(300);
      assert.equal(await page.evaluate(`!!${q(DIALOG)}`), false, 'no dialog for other text');

      assert.equal(await paste(` ${ctx.pageLink} `), false, 'the page takes the paste');
      assert.ok(await page.waitFor(`${q(INPUT)}?.value === ${JSON.stringify(ctx.pageLink)}`, 5000), 'the dialog opens with the link');
      assert.ok(await page.waitFor(`document.activeElement === ${q(INPUT)} && !${q(PRIMARY)}.disabled`, 5000), 'its input has the keyboard, Make a copy is on');
      // A click on the scrim closes it.
      await page.click(8, 8);
      assert.ok(await page.waitFor(`!${q(DIALOG)}`, 5000), 'a click outside closes the dialog');

      // Dropped as text on the page.
      const dropped = await page.evaluate(`(() => {
        const data = new DataTransfer();
        data.setData('text/uri-list', ${JSON.stringify(`# from the address bar\r\n${ctx.copyLink}`)});
        const target = document.querySelector('[data-testid=open-artifacts-page] .oa-content') ?? document.querySelector('[data-testid=open-artifacts-page]');
        const over = new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true });
        target.dispatchEvent(over);
        const drop = new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true });
        target.dispatchEvent(drop);
        return { over: over.defaultPrevented, drop: drop.defaultPrevented };
      })()`);
      assert.deepEqual(dropped, { over: true, drop: true }, 'the page takes the drag and the drop');
      assert.ok(await page.waitFor(`${q(INPUT)}?.value === ${JSON.stringify(ctx.copyLink)}`, 5000), 'the dialog opens with the dropped link');
      await clickOn(page, `${DIALOG} button[type=button]`);
      assert.ok(await page.waitFor(`!${q(DIALOG)}`, 5000), 'Cancel closes the dialog');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(d) a claude.ai canvas that leaves an upload out: the dialog says so, and Open opens the copy', { ...T, skip: NO_DESIGN }, async () => {
    const canvas = await ctx.claude.add({ files: CANVAS });
    // The missing upload's 404, in the copy's page once it opens, is expected.
    const page = await ctx.browser.load(`${ctx.state.url}/`, { ready: LIBRARY, ignore: [...IGNORE, /\/_blob\/gone_1/] });
    try {
      // The import's answer, as the page gets it: what the copy is of, and its notes.
      await page.evaluate(`(() => {
        window.__imports = [];
        const fetched = window.fetch;
        window.fetch = async (...args) => {
          const response = await fetched(...args);
          if (String(args[0]).includes('artifacts.import')) window.__imports.push(await response.clone().json());
          return response;
        };
      })()`);
      const before = await listed();
      await openDialog(page);
      await page.type(canvas.link);
      assert.ok(await page.waitFor(`!${q(PRIMARY)}.disabled && !${q('#oa-import-hint')}`, 5000), 'Make a copy is on, no hint');
      await page.press('Enter');

      const NOTES = `${DIALOG} [role=status][data-kind=notes]`;
      assert.ok(await page.waitFor(`!!${q(NOTES)}`, 30000), `the dialog says what was left out: ${await page.evaluate(`${q(DIALOG)}?.innerText`)}\n${ctx.daemonOut.slice(-2000)}`);
      const said = await page.evaluate(`${q(NOTES)}.textContent`);
      assert.ok(said.startsWith('Made a copy of “Spring Menu Poster”, but not everything came over:'), said);
      assert.match(said, /no longer on claude\.ai/);
      assert.match(said, /\/_blob\/gone_1/);
      assert.equal(await page.evaluate(`${q(PRIMARY)}.textContent`), 'Open');
      assert.equal(await page.evaluate(`${q(PRIMARY)}.disabled`), false);
      assert.equal(await page.evaluate(`${q(`${DIALOG} button[type=button]`)}.textContent`), 'Close');
      assert.ok(await page.waitFor(`document.activeElement === ${q(PRIMARY)}`, 5000), 'Open has the keyboard');
      assert.equal(await page.evaluate(`${q(INPUT)}.disabled`), true, 'the input is off');
      assert.equal(await page.evaluate(`${q(INPUT)}.value`), canvas.link, 'with the link in it');
      assert.equal(await page.evaluate('location.pathname'), '/', 'nothing opened yet');

      // The copy is in the library: a design owned by nobody, a copy of the page without its fragment.
      const [answer] = await page.evaluate('window.__imports');
      assert.equal(answer.copied_from, canvas.pageUrl);
      assert.ok(answer.notes?.some(note => note.includes('/_blob/gone_1')), JSON.stringify(answer.notes));
      const added = (await listed()).filter(id => !before.includes(id));
      assert.deepEqual(added, [answer.id], 'one new artifact');
      const copy = await artifact(answer.id);
      assert.equal(copy.type, 'design');
      assert.equal(copy.title, 'Spring Menu Poster');
      assert.equal(copy.owner ?? null, null, 'owned by nobody');
      assert.ok(copy.root.startsWith(ctx.homeWorkspace), `${copy.root} is in the person's Open Artifacts folder`);
      assert.ok(fs.existsSync(path.join(copy.root, 'project', 'canvas.json')), "the canvas's files");
      assert.ok(
        await page.waitFor(`[...document.querySelectorAll('.oa-card[data-type=design] .oa-name')].some(e => e.textContent === 'Spring Menu Poster')`, 10000),
        'the list on the page shows it',
      );
      assert.ok(fs.readFileSync(path.join(ctx.home, 'logs', 'daemon.log'), 'utf8').includes(`audit: imported ${canvas.pageUrl} (version ${canvas.version}) as ${answer.id} (design)`), 'the daemon log says what was copied');

      // Enter on Open opens the copy in the page's place.
      await page.press('Enter');
      let at = '';
      const moved = await until(async () => {
        at = await page.evaluate('location.pathname').catch(() => '');
        return at.replace(/\/$/, '') === `/a/${answer.id}`;
      }, 30000);
      assert.ok(moved, `the copy did not open: at ${at}`);
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(e) a whiteboard on claude.ai, and a canvas not shared publicly: the dialog says why, and nothing is written', { ...T, skip: NO_DESIGN }, async () => {
    // What claude.ai shares of a whiteboard: its editor, whose SKILL.md names it.
    const board = await ctx.claude.add({
      editor: false,
      files: {
        'SKILL.md': '---\nname: whiteboard\n---\n\n# Whiteboard\n',
        'index.html': '<!doctype html><html lang="en"><head><title>Claude</title></head><body></body></html>\n',
        'artifact-type/app.js': 'document.body.textContent = "editor";\n',
      },
    });
    const hidden = await ctx.claude.add({ files: CANVAS, current: 403 });
    const page = await ctx.browser.load(`${ctx.state.url}/`, { ready: LIBRARY, ignore: [...IGNORE, IMPORT_REFUSED] });
    try {
      const before = await listed();
      const folders = places();
      const ALERT = `${DIALOG} [role=alert]`;
      await openDialog(page);
      await page.type(board.link);
      assert.ok(await page.waitFor(`!${q(PRIMARY)}.disabled`, 5000), 'Make a copy is on');
      await clickOn(page, PRIMARY);
      assert.ok(await page.waitFor(`${q(ALERT)}?.textContent === ${JSON.stringify(UNSUPPORTED)}`, 30000), `the dialog says why: ${await page.evaluate(`${q(DIALOG)}?.innerText`)}`);
      assert.ok(await page.waitFor(`!${q(INPUT)}.disabled && document.activeElement === ${q(INPUT)}`, 5000), 'the input has the keyboard again');
      assert.equal(await page.evaluate(`${q(PRIMARY)}.textContent`), 'Make a copy');

      await clearField(page);
      await page.type(hidden.link);
      assert.ok(await page.waitFor(`!${q(ALERT)} && !${q(PRIMARY)}.disabled`, 5000), 'a new link puts the failure away');
      await clickOn(page, PRIMARY);
      assert.ok(
        await page.waitFor(
          `${q(ALERT)}?.textContent === 'Nothing is shared publicly at this claude.ai link: its owner shares it only with people they chose, it is gone, or the link is wrong.'`,
          30000,
        ),
        `the dialog says why: ${await page.evaluate(`${q(DIALOG)}?.innerText`)}`,
      );
      assert.deepEqual((await listed()).sort(), before.sort(), 'nothing was added');
      assert.equal(places(), folders, 'no folder was written');
      assert.equal(await page.evaluate('location.pathname'), '/');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(f) a claude.ai link pasted on the page opens the dialog with it', { ...T, skip: NO_DESIGN }, async () => {
    const canvas = await ctx.claude.add({ files: CANVAS });
    const page = await ctx.browser.load(`${ctx.state.url}/`, { ready: LIBRARY, ignore: IGNORE });
    try {
      assert.equal(await pasteOn(page, canvas.link), false, 'the page takes the paste');
      assert.ok(await page.waitFor(`${q(INPUT)}?.value === ${JSON.stringify(canvas.link)}`, 5000), 'the dialog opens with the link');
      assert.ok(await page.waitFor(`document.activeElement === ${q(INPUT)} && !${q(PRIMARY)}.disabled`, 5000), 'its input has the keyboard, Make a copy is on');
      await page.press('Escape');
      assert.ok(await page.waitFor(`!${q(DIALOG)}`, 5000), 'Escape closes it, nothing copied');
      assert.deepEqual(ctx.claude.requests.filter(r => r.artifact === canvas.id), [], 'nothing was read from claude.ai');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(g) a claude.ai slide deck: the copy is a slides artifact, and it opens in the page’s place', { ...T, skip: NO_SLIDES }, async () => {
    const deck = await ctx.claude.add({ files: DECK, blobs: DECK_BLOBS });
    const page = await ctx.browser.load(`${ctx.state.url}/`, { ready: LIBRARY, ignore: IGNORE });
    try {
      // The import's answer, as the page gets it, kept where the page the copy opens in can read it.
      await page.evaluate(`(() => {
        const fetched = window.fetch;
        window.fetch = async (...args) => {
          const response = await fetched(...args);
          if (String(args[0]).includes('artifacts.import')) sessionStorage.setItem('e2e-import', JSON.stringify(await response.clone().json()));
          return response;
        };
      })()`);
      const before = await listed();
      await openDialog(page);
      await page.type(deck.link);
      assert.ok(await page.waitFor(`!${q(PRIMARY)}.disabled && !${q('#oa-import-hint')}`, 5000), 'Make a copy is on, no hint');
      await page.press('Enter');

      // Nothing was left out: no notes to read first, so the copy opens in the page's place.
      let at = '';
      const moved = await until(async () => {
        at = await page.evaluate('location.pathname').catch(() => '');
        return /^\/a\/[^/]+\/?$/.test(at);
      }, 30000);
      assert.ok(moved, `the copy did not open: at ${at}\n${ctx.daemonOut.slice(-2000)}`);
      const id = decodeURIComponent(at.split('/')[2]);
      const answer = JSON.parse(await page.evaluate("sessionStorage.getItem('e2e-import')"));
      assert.equal(answer.id, id, 'the copy it made opened');
      assert.equal(answer.copied_from, deck.pageUrl, 'a copy of the page, without its fragment');
      assert.equal(answer.notes, undefined, 'nothing was left out');

      // The copy is in the library: a slides artifact owned by nobody, with the deck's files and its upload.
      const added = (await listed()).filter(each => !before.includes(each));
      assert.deepEqual(added, [id], 'one new artifact');
      const copy = await artifact(id);
      assert.equal(copy.type, 'slides');
      assert.equal(copy.title, 'Quarterly Review');
      assert.equal(copy.owner ?? null, null, 'owned by nobody');
      assert.ok(copy.root.startsWith(ctx.homeWorkspace), `${copy.root} is in the person's Open Artifacts folder`);
      const got = filesOf(copy.root);
      assert.equal(got.get('project/deck.json')?.toString('utf8'), DECK['project/deck.json'], 'deck.json, byte for byte');
      assert.ok(got.has('project/slides/cover.html') && got.has('project/slides/numbers.html'), "the deck's slides");
      assert.equal(JSON.parse(got.get('.artifact.json').toString('utf8')).type, 'slides');
      assert.ok(fs.readFileSync(path.join(ctx.home, 'logs', 'daemon.log'), 'utf8').includes(`audit: imported ${deck.pageUrl} (version ${deck.version}) as ${id} (slides)`), 'the daemon log says what was copied');

      // The slides editor shows the deck: its two slides in the rail, the cover on the stage.
      assert.ok(await page.waitFor(`document.querySelectorAll('[data-open-artifacts-thumbs] [data-slide-index]').length === 2`, 30000), 'the rail does not show the deck\'s two slides');
      assert.ok(await page.waitFor(`document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="cover"] h1')?.textContent === 'Quarterly Review'`, 30000), 'the stage does not show the cover');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });
  it('(h) a claude.ai page of one file: the copy is a page without claude.ai\'s runtime, and it opens in the page\'s place', T, async () => {
    const shared = await ctx.claude.add({ document: `<!doctype html><html lang="en"><head>${RUNTIME}${PAGE_AFTER_HEAD}` });
    const page = await ctx.browser.load(`${ctx.state.url}/`, { ready: LIBRARY, ignore: IGNORE });
    try {
      const before = await listed();
      await openDialog(page);
      await page.type(shared.link);
      assert.ok(await page.waitFor(`!${q(PRIMARY)}.disabled && !${q('#oa-import-hint')}`, 5000), 'Make a copy is on, no hint');
      await page.press('Enter');

      // Nothing was left out: the copy opens in the page's place.
      let at = '';
      const moved = await until(async () => {
        at = await page.evaluate('location.pathname').catch(() => '');
        return /^\/a\/[^/]+\/?$/.test(at);
      }, 30000);
      assert.ok(moved, `the copy did not open: at ${at}\n${ctx.daemonOut.slice(-2000)}`);
      const id = decodeURIComponent(at.split('/')[2]);
      assert.deepEqual((await listed()).filter(each => !before.includes(each)), [id], 'one new artifact');
      const copy = await artifact(id);
      assert.equal(copy.type, 'page');
      assert.equal(copy.title, 'Reading list');
      assert.equal(copy.owner ?? null, null, 'owned by nobody');
      assert.ok(copy.root.startsWith(ctx.homeWorkspace), `${copy.root} is in the person's Open Artifacts folder`);
      assert.equal(fs.readFileSync(path.join(copy.root, 'index.html'), 'utf8'), `<!doctype html><html lang="en"><head>${PAGE_AFTER_HEAD}`, 'the document without claude.ai\'s runtime');
      assert.ok(fs.readFileSync(path.join(ctx.home, 'logs', 'daemon.log'), 'utf8').includes(`audit: imported ${shared.pageUrl} (version ${shared.version}) as ${id} (page)`), 'the daemon log says what was copied');

      // The page shows, with nothing of claude.ai's runtime.
      assert.ok(await page.waitFor(`document.getElementById('heading')?.textContent === 'Books for the winter'`, 30000), 'the page shows');
      assert.deepEqual((await page.evaluateAll(`document.getElementById('heading') ? typeof window.__claudeRuntimeE2E : undefined`)).filter(Boolean), ['undefined']);
      assert.ok(![...page.urls].some(u => u.includes('/_runtime/frame.e2e.js')), 'nothing asks for claude.ai\'s runtime');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });
});
