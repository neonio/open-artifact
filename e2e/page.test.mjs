// End-to-end test of the built-in `page` type, in Chrome: a real daemon (in this process, from source, in a temporary
// home). The agent's side goes through the Artifact tool: create a page declaring `db`, which first shows its empty
// state, then write the fixture's index.html (e2e/fixtures/page/), which takes `const claude = window.claude` at the top level of a classic script, asks `claude.use("db")` for the
// database and writes a vote. The page renders inside the Shell, the vote lands on disk under the artifact's db/,
// the artifact takes the page's <title>, and a page that declares nothing gets no db.
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch } from './lib/browser.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir } from './lib/target.mjs';
import { readPng } from '../packages/server-sdk/test/png.ts';

const T = { timeout: 60000 };
const FIXTURE = path.join(repoRoot, 'e2e', 'fixtures', 'page', 'index.html');
/** In the page's own frame. */
const IN_PAGE = "location.hostname.endsWith('.frame.localhost')";

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  return fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'shell', 'index.html')) ? false : 'the Shell is not built (npm run build)';
}

/** A TCP port nobody listens on now. */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

describe('the page type', { skip: skip() }, () => {
  const ctx = {};
  const tool = async args => {
    const out = await ctx.daemon.tools.call('Artifact', args, ctx.caller);
    assert.equal(out.error, undefined, JSON.stringify(out.error));
    return out;
  };
  /** The page's own frame answers `expression`, or undefined. */
  const inPage = async expression => (await ctx.page.evaluateAll(`${IN_PAGE} ? (${expression}) : undefined`).catch(() => [])).find(v => v !== undefined);

  before(async () => {
    const tmp = tmpDir('page');
    const workspace = path.join(tmp, 'workspace');
    fs.mkdirSync(workspace, { recursive: true });
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION']) delete process.env[name];
    Object.assign(process.env, {
      OPEN_ARTIFACTS_HOME: path.join(tmp, 'home'),
      OPEN_ARTIFACTS_USER_TYPES: path.join(tmp, 'types'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmp, 'servers'),
    });
    const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
    ctx.daemon = await startDaemon({ port: await freePort(), idleMs: 0, quiet: true, browse: null });
    ctx.caller = { harness: 'dsh', session: 'e2e-page', workspace };
    const made = await tool({ action: 'publish', type_url: 'open-artifacts://type/page', title: 'Untitled page', capabilities: { db: true, network: true }, open: 'never' });
    assert.deepEqual(made.capabilities, { db: true, network: true });
    ctx.url = made.url;
    ctx.root = made.root;
    ctx.id = ctx.daemon.store.require(made.url).id;
    ctx.browser = await launch({ width: 1100, height: 760 });
  });

  after(async () => {
    await ctx.browser?.close();
    await ctx.daemon?.close();
    removeTmp();
  });

  it('shows a neutral empty state before index.html exists', T, async () => {
    assert.equal(fs.existsSync(path.join(ctx.root, 'index.html')), false);
    ctx.page = await ctx.browser.load(`${ctx.daemon.origin}/a/${ctx.id}`, { ready: `${IN_PAGE} && !!document.querySelector('[data-open-artifacts-empty]')`, ignore: [/favicon\.ico/] });
    assert.deepEqual(ctx.page.problems, []);
    assert.match(String(await inPage('document.body.innerText')), /empty for now/);
  });

  it('renders the index.html the agent writes, and its db write lands on disk', T, async () => {
    await tool({ action: 'publish', url: ctx.url, files: { 'index.html': fs.readFileSync(FIXTURE, 'utf8') } });
    assert.ok(await ctx.page.waitFor(`${IN_PAGE} && document.getElementById('status')?.textContent === 'voted'`, 20000), `the page did not vote: ${await inPage("document.getElementById('status')?.textContent")}`);
    assert.equal(await inPage("document.querySelector('h1').textContent"), 'Lunch vote');
    assert.equal(await inPage('claude === window.openArtifacts && window.claude === window.openArtifacts'), true, 'the page\'s own top-level const claude ran');
    assert.ok(await ctx.page.waitFor(`${IN_PAGE} && document.querySelector('[data-vote="first"]')?.textContent === 'noodles'`, 10000), 'the snapshot did not render the vote');
    const file = path.join(ctx.root, 'db', 'votes', 'first.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { choice: 'noodles', at: 1 });
    assert.equal(ctx.daemon.store.require(ctx.url).title, 'Lunch vote', "the page's <title> is the artifact's");
  });

  it('reads immutable snapshots and the external origins granted to this page', T, async () => {
    const result = await inPage(`(async () => {
      const db = await window.openArtifacts.use('db');
      const network = await window.openArtifacts.use('network');
      const votes = await db.collection('votes').get();
      const origins = await network.origins();
      origins.push('https://discard.example');
      return { origins: await network.origins(), frozen: Object.isFrozen(votes.docs[0].data()), changes: votes.docChanges().map(c => c.doc.id) };
    })()`);
    assert.deepEqual(result, { origins: [], frozen: true, changes: ['first'] });
  });

  it('imports a database, builds and cancels a subscription synchronously, and writes a document', T, async () => {
    assert.ok(await ctx.page.waitFor(`${IN_PAGE} && document.getElementById('modules')?.textContent === 'module_checks/first'`, 10000), 'the capability module did not finish');
    const file = path.join(ctx.root, 'db', 'module_checks', 'first.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { choice: 'rice' });
  });

  it('snapshot: a PNG in the dark scheme, by a read-only viewer the open view never sees; a built-in type keeps its own', T, async () => {
    const listed = await tool({ action: 'read', url: ctx.url });
    assert.ok(listed.actions.some(a => a.name === 'snapshot'), `snapshot is not among the actions: ${listed.actions.map(a => a.name)}`);
    await inPage('(window.__openView = 7)');
    const dbDir = path.join(ctx.root, 'db');
    const files = dir => fs.readdirSync(dir, { recursive: true }).sort().map(name => [name, fs.statSync(path.join(dir, name)).mtimeMs]);
    const before = files(dbDir);
    const titled = ctx.daemon.store.require(ctx.url).title;
    const snap = await tool({ action: 'call', url: ctx.url, name: 'snapshot', args: { width: 400, height: 900, scheme: 'dark' } });
    assert.equal(snap.scheme, 'dark');
    assert.deepEqual([snap.width, snap.height], [400, 900]);
    assert.ok(snap.image.startsWith(path.join(ctx.root, '_agent', 'snapshots') + path.sep), snap.image);
    const png = readPng(fs.readFileSync(snap.image));
    assert.deepEqual([png.width, png.height], [400, 900]);
    // The fixture writes a vote on load: the camera's view was refused it, so the store is as it was.
    assert.deepEqual(files(dbDir), before, 'the db is unchanged');
    assert.equal(ctx.daemon.store.require(ctx.url).title, titled);
    assert.equal(await inPage('window.__openView'), 7, 'the open view did not reload');
    assert.equal(await inPage("document.getElementById('status')?.textContent"), 'voted');
    // _agent/ is not part of the artifact: not in its files' version or its archive.
    const after = await tool({ action: 'call', url: ctx.url, name: 'info' });
    assert.ok(!after.info.files.some(f => f.path.startsWith('_agent')), JSON.stringify(after.info.files));
    // A built-in type's snapshot (the type server's) still draws.
    const design = await tool({ action: 'publish', type_url: 'open-artifacts://type/design', title: 'Snapshot check', open: 'never' });
    const builtIn = await tool({ action: 'call', url: design.url, name: 'snapshot', args: { width: 640, height: 480 } });
    assert.ok(fs.existsSync(builtIn.image), JSON.stringify(builtIn));
    assert.deepEqual([readPng(fs.readFileSync(builtIn.image)).width, builtIn.height], [640, 480]);
  });

  // The frame's shell opens its event stream before the page connects, and a page that reloads starts from nothing:
  // the room's state came only with the stream's hello and later changes, so a view alone said connected() false and
  // peers() [] for as long as it stayed open.
  it('room: a view is connected and sees who has the page open from the start, after a reload too', T, async () => {
    const out = await tool({ action: 'publish', url: ctx.url, capabilities: { db: true, network: true, room: true } });
    assert.deepEqual(out.capabilities, { db: true, network: true, room: true });
    const state = `window.openArtifacts.use('room').then(r => r && { connected: r.connected(), peers: r.peers().length, me: r.peers().filter(p => p.isMe).length })`;
    // The capability change reloads the open view: its shell's stream stays up, so no new hello comes.
    let seen;
    for (let i = 0; i < 100 && seen?.connected !== true; i++) {
      await sleep(100);
      seen = await inPage(state).catch(() => undefined);
    }
    assert.deepEqual(seen, { connected: true, peers: 1, me: 1 }, 'the reloaded view alone');
    const second = await ctx.browser.load(`${ctx.daemon.origin}/a/${ctx.id}`, { ready: `${IN_PAGE} && document.getElementById('status')?.textContent === 'voted'`, ignore: [/favicon\.ico/] });
    try {
      const inSecond = async expression => (await second.evaluateAll(`${IN_PAGE} ? (${expression}) : undefined`).catch(() => [])).find(v => v !== undefined);
      assert.deepEqual(await inSecond(state), { connected: true, peers: 2, me: 1 }, 'a second view, as it opens');
      assert.ok(await ctx.page.waitFor(`${IN_PAGE} && window.openArtifacts.room?.peers().length === 2`, 10000), 'the first view sees the second');
    } finally {
      await second.close();
    }
  });

  it('with the declaration cleared, the page reloads and gets no db', T, async () => {
    const out = await tool({ action: 'publish', url: ctx.url, capabilities: {} });
    assert.deepEqual(out.capabilities, {});
    let status;
    for (let i = 0; i < 100 && status !== 'no db'; i++) {
      await sleep(100);
      status = await inPage("document.getElementById('status')?.textContent");
    }
    assert.equal(status, 'no db');
    assert.ok(await ctx.page.waitFor(`${IN_PAGE} && document.getElementById('modules')?.textContent === 'not_granted'`, 10000), 'the imported capability observed the cleared grant');
  });
});

/**
 * Page comment places: every comment on a page says what it is on, in the page's own terms, for the agent (deliverable
 * A of the comment & annotate tools; a page offers no mark tools, see docs/types/page.md). Real pointer and key events
 * over CDP, through the Shell, the inner shell and the page's frame. With OA_E2E_SHOTS set to a folder, it saves
 * `page-places-*` screenshots there.
 */
describe('page comment places', { skip: skip() }, () => {
  const ctx = {};
  /** A page that scrolls, with a fixed header, an element with an id and ones without. */
  const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Spring sale</title>
<style>
  body { margin: 0; font: 16px/1.5 system-ui, sans-serif; background: #fff; color: #1f1e1d; }
  header { position: fixed; top: 0; left: 0; right: 0; height: 56px; background: #123; color: #fff; display: flex; align-items: center; gap: 16px; padding: 0 16px; z-index: 5; }
  main { padding: 80px 24px 40px; }
  .tall { height: 1400px; background: linear-gradient(#f4f1ea, #e8e2d6); }
</style></head><body>
<header><strong id="brand">Northwind</strong><span>Garden shop</span></header>
<main>
  <h1 id="hero">Spring sale</h1>
  <p>Everything in the garden shop is twenty percent off.</p>
  <div class="tall"></div>
  <section><h2>Opening hours</h2><p class="hours">Monday to Saturday, nine to six.</p></section>
</main></body></html>`;
  const call = async (tool, args) => {
    const out = await ctx.daemon.tools.call(tool, args, ctx.caller);
    assert.equal(out.error, undefined, JSON.stringify(out.error));
    return out;
  };
  const IN_SHELL = "!!document.getElementById('comments-ui')";
  /** Everything matching a selector in a document, inside open shadow roots too. */
  const deep = sel => `((sel) => { const out = []; const walk = r => { for (const el of r.querySelectorAll('*')) { if (el.matches(sel)) out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(document); return out; })(${JSON.stringify(sel)})`;
  const inFrame = async (where, expression) => (await ctx.page.evaluateAll(`(${where}) ? (${expression}) : undefined`).catch(() => [])).find(v => v !== undefined);
  const inPage = expression => inFrame(IN_PAGE, expression);
  const inShell = expression => inFrame(IN_SHELL, expression);
  const until = async (fn, ms = 10000) => {
    const end = Date.now() + ms;
    for (;;) {
      const value = await fn();
      if (value || Date.now() > end) return value;
      await sleep(100);
    }
  };
  const threads = () => {
    const file = path.join(ctx.root, 'comments.json');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).threads : [];
  };
  const threadWith = text => threads().find(t => t.messages.some(m => m.text === text));
  const shotsDir = process.env.OA_E2E_SHOTS || null;
  const shot = async name => { if (shotsDir) await ctx.page.screenshot(path.join(shotsDir, `page-places-${name}.png`)); };
  /** Where the page's frame and the inner shell's frame are on the tab. */
  const frameOffset = async () => {
    const rects = await ctx.page.evaluateAll(`(() => { const f = document.querySelector('iframe'); if (!f || ${IN_PAGE}) return undefined; const r = f.getBoundingClientRect(); return [r.x + f.clientLeft, r.y + f.clientTop]; })()`);
    const frames = rects.filter(Boolean);
    assert.equal(frames.length, 2, `the page sits in two frames: ${JSON.stringify(rects)}`);
    return frames.reduce(([x, y], f) => [x + f[0], y + f[1]], [0, 0]);
  };
  /** A point of the page's viewport on the tab. */
  const onTab = async ([x, y]) => {
    const [fx, fy] = await frameOffset();
    return [fx + x, fy + y];
  };
  /** An element's box in the page: viewport and document (`scrollY` added), and its words' box for a wordy one. */
  const boxOf = (sel, words = false) => inPage(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null;
    let r = el.getBoundingClientRect();
    if (${words}) { const range = document.createRange(); range.selectNodeContents(el); const w = range.getBoundingClientRect(); r = { left: Math.max(r.left, w.left), top: Math.max(r.top, w.top), width: Math.min(r.right, w.right) - Math.max(r.left, w.left), height: Math.min(r.bottom, w.bottom) - Math.max(r.top, w.top) }; }
    return { x: r.left, y: r.top, w: r.width, h: r.height, sx: scrollX, sy: scrollY, width: document.documentElement.clientWidth };
  })()`);
  const near = (actual, expected, slack = 1, what = '') => assert.ok(Math.abs(actual - expected) <= slack, `${what} ${actual} is not within ${slack} of ${expected}`);
  const commenting = "document.querySelector('[data-comments-button] button')?.getAttribute('aria-pressed') === 'true'";
  /** Comment mode on or off with the Shell's button, waiting on its state. */
  const setComments = async on => {
    if ((await ctx.page.evaluate(commenting)) === on) return;
    await ctx.page.evaluate("document.querySelector('[data-comments-button] button').click(); 1");
    assert.ok(await ctx.page.waitFor(on ? commenting : `!(${commenting})`, 6000), `comment mode did not turn ${on ? 'on' : 'off'}`);
    if (on) assert.ok(await until(() => inPage("getComputedStyle(document.documentElement).cursor.includes('svg')"), 6000), 'the page is not in comment mode');
  };
  const composer = `${deep('textarea')}.find(t => !t.closest('[data-comment-marks-line]'))`;
  /** Clicks an element of the page in comment mode, writes a comment and posts it; the thread as stored. */
  const comment = async (sel, text) => {
    await setComments(true);
    // In view (a frame the Shell put back keeps the scroll it had), then still.
    await inPage(`(document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({ block: 'nearest' }), 1)`);
    let box = await boxOf(sel, true);
    for (let n = 0; n < 20; n++) {
      await sleep(50);
      const now = await boxOf(sel, true);
      if (now && box && now.y === box.y && now.sy === box.sy) break;
      box = now;
    }
    assert.ok(box, `no ${sel}`);
    const at = await onTab([box.x + Math.min(20, box.w / 2), box.y + box.h / 2]);
    await ctx.page.click(...at);
    if (!await until(() => inShell(`!!${composer}`), 6000)) {
      await shot(`fail-composer-${sel.replace(/\W+/g, '')}`);
      assert.fail(`no composer on ${sel}: ${JSON.stringify({ box, frame: await frameOffset(), dpr: await inPage('devicePixelRatio'), top: await ctx.page.evaluate('[innerWidth, devicePixelRatio]') })}`);
    }
    assert.ok(await until(() => inShell(`${composer} === ${composer}?.getRootNode().activeElement`), 4000), 'the composer has no focus');
    await ctx.page.type(text);
    await ctx.page.press('Enter');
    const thread = await until(() => threadWith(text), 10000);
    assert.ok(thread, `"${text}" was not posted`);
    // The new thread's card opens once the post has come back: wait for it, so the next press does not close it.
    assert.ok(await until(() => inShell(`${deep('[data-comment-card]')}.some(c => c.textContent.includes('#${thread.n}'))`), 6000), `the card does not say #${thread.n}`);
    return { thread, box };
  };
  /** Closes the card the post opened. */
  const closeCard = async () => {
    const close = `${deep('[data-comment-card] button')}.find(b => b.getAttribute('aria-label') === 'Close')`;
    if (await inShell(`!!${close}`)) await inShell(`(${close}).click(), 1`);
    if (!await until(() => inShell(`!${close}`), 4000)) {
      await shot('fail-card');
      assert.fail(`the card stayed open: ${await inShell(`${deep('[data-comment-card]')}.map(c => c.innerText.replace(/\\s+/g, ' ')).join(' | ')`)}`);
    }
  };
  /** The target as the page sees the element: its id (or a selector finding it), its words, its box in page pixels. */
  const checkTarget = async (thread, sel, { id, kind, label, box, scrolled = 0 }) => {
    const { target, space } = thread.location;
    assert.ok(target, JSON.stringify(thread.location));
    if (id) assert.equal(target.id, id);
    else assert.equal(await inPage(`document.querySelector(${JSON.stringify(target.id)}) === document.querySelector(${JSON.stringify(sel)})`), true, `${target.id} does not find ${sel}`);
    assert.equal(target.kind, kind);
    assert.equal(target.label, label);
    near(target.bounds[0], box.x + box.sx, 1, 'x');
    near(target.bounds[1], box.y + box.sy, 1, 'y');
    near(target.bounds[2], box.w, 1, 'w');
    near(target.bounds[3], box.h, 1, 'h');
    if (scrolled) assert.ok(box.sy > 400, `the page is not scrolled: ${box.sy}`);
    else assert.equal(box.sy, 0, 'the page is scrolled');
    assert.deepEqual(space, { kind: 'page', unit: 'px', width: box.width, at: { file: 'index.html' } });
  };

  before(async () => {
    const tmp = tmpDir('page-places');
    const workspace = path.join(tmp, 'workspace');
    fs.mkdirSync(workspace, { recursive: true });
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION']) delete process.env[name];
    Object.assign(process.env, {
      OPEN_ARTIFACTS_HOME: path.join(tmp, 'home'),
      OPEN_ARTIFACTS_USER_TYPES: path.join(tmp, 'types'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmp, 'servers'),
    });
    const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
    ctx.daemon = await startDaemon({ port: await freePort(), idleMs: 0, quiet: true, browse: null });
    ctx.caller = { harness: 'dsh', session: 'e2e-page-places', workspace };
    const made = await call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/page', title: 'Untitled page', capabilities: { comments: true }, open: 'never' });
    await call('Artifact', { action: 'publish', url: made.url, files: { 'index.html': PAGE } });
    ctx.url = made.url;
    ctx.root = made.root;
    ctx.id = ctx.daemon.store.require(made.url).id;
    ctx.browser = await launch({ width: 1100, height: 760 });
    ctx.page = await ctx.browser.load(`${ctx.daemon.origin}/a/${ctx.id}`, { ready: `${IN_PAGE} && !!document.getElementById('hero')`, ignore: [/favicon\.ico/] });
    assert.ok(await ctx.page.waitFor("!!document.querySelector('[data-comments-button] button')", 10000), 'the Shell offers no comments');
  });

  after(async () => {
    await ctx.page?.close();
    await ctx.browser?.close();
    await ctx.daemon?.close();
    removeTmp();
  });

  it('names an element with an id by its id, its words and its box, and numbers the pin, the card and the list', T, async () => {
    const { thread, box } = await comment('#hero', 'Make it bigger');
    await checkTarget(thread, '#hero', { id: 'hero', kind: 'heading', label: 'Spring sale', box });
    assert.equal(thread.n, 1);
    assert.equal(thread.label, 'Spring sale');
    assert.ok(await until(() => inShell(`${deep('[data-comment-card]')}.some(c => c.textContent.includes('#1'))`), 4000), 'the card does not say #1');
    await shot('card-light');
    await closeCard();
    assert.ok(await until(() => inShell(`${deep('[data-comment-pin]')}.some(p => p.textContent.includes('1'))`), 4000), 'no numbered pin');
    await shot('pin-light');
    // All comments lists it by number.
    await ctx.page.evaluate(`document.querySelector('button[aria-label="More comment options"]').click(); 1`);
    const show = "[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Show all comments'))";
    assert.ok(await ctx.page.waitFor(show, 4000), 'no Show all comments');
    await ctx.page.evaluate(`${show}.click(); 1`);
    assert.ok(await until(() => inShell(`${deep('[data-comment-number]')}.some(el => el.tagName === 'SPAN' && el.textContent.includes('#1'))`), 6000), 'the list does not say #1');
    await shot('list-light');
    await ctx.page.evaluate(`document.querySelector('button[aria-label="More comment options"]').click(); 1`);
    const hide = "[...document.querySelectorAll('[role=menuitem]')].find(e => /Hide (all )?comments/.test(e.textContent))";
    assert.ok(await ctx.page.waitFor(hide, 4000), 'no Hide comments');
    await ctx.page.evaluate(`${hide}.click(); 1`);
    assert.ok(await until(() => inShell(`!${deep('[data-comment-number]')}.some(el => el.tagName === 'SPAN')`), 4000), 'the list stayed open');
    // The agent reads it by number, with the thing it is on.
    const read = await call('ArtifactComments', { action: 'read', url: ctx.url });
    const seen = read.threads.find(t => t.id === thread.id);
    assert.equal(seen.n, 1);
    assert.deepEqual(seen.target, thread.location.target);
    assert.deepEqual(seen.space, thread.location.space);
  });

  it('names an element without an id by a selector that finds it, measured where the scrolled page puts it', T, async () => {
    await inPage('(scrollTo(0, document.documentElement.scrollHeight), 1)');
    assert.ok(await until(async () => (await inPage('scrollY')) > 400, 4000), 'the page did not scroll');
    const { thread, box } = await comment('.hours', 'Sundays too?');
    await checkTarget(thread, '.hours', { kind: 'paragraph', label: 'Monday to Saturday, nine to six.', box, scrolled: true });
    assert.doesNotMatch(thread.location.target.id, /nth-of-type\(1\)/, 'a tag that is alone among its siblings needs no position');
    assert.equal(thread.n, 2);
    await closeCard();
  });

  it('names a fixed header element by its id, at its place in the scrolled page', T, async () => {
    const { thread, box } = await comment('#brand', 'Logo, please');
    await checkTarget(thread, '#brand', { id: 'brand', kind: 'strong', label: 'Northwind', box, scrolled: true });
    await shot('fixed-header-light');
    await closeCard();
    await inPage('(scrollTo(0, 0), 1)');
  });

  it('in a narrow window, the space is the page as wide as it is laid out then', T, async () => {
    await setComments(false);
    await ctx.page.cdp('Emulation.setDeviceMetricsOverride', { width: 420, height: 760, deviceScaleFactor: 1, mobile: false });
    try {
      assert.ok(await until(async () => (await inPage('document.documentElement.clientWidth')) < 440, 6000), 'the page did not narrow');
      const { thread, box } = await comment('main > p', 'Too long on a phone');
      await checkTarget(thread, 'main > p', { kind: 'paragraph', label: 'Everything in the garden shop is twenty percent off.', box });
      assert.ok(thread.location.space.width < 440, JSON.stringify(thread.location.space));
      await shot('narrow-light');
      await closeCard();
    } finally {
      await setComments(false).catch(() => {});
      await ctx.page.cdp('Emulation.clearDeviceMetricsOverride', {});
    }
  });

  it('at twice the pixels per point (a screen that has them), bounds stay in CSS pixels', T, async () => {
    // A browser of its own at device scale 2: emulating it on the tab leaves the page's frame, in a process of its own, at 1.
    const sharp = await launch({ width: 1100, height: 760, args: ['--force-device-scale-factor=2'] });
    const was = ctx.page;
    try {
      ctx.page = await sharp.load(`${ctx.daemon.origin}/a/${ctx.id}`, { ready: `${IN_PAGE} && !!document.getElementById('hero')`, ignore: [/favicon\.ico/] });
      assert.equal(await inPage('devicePixelRatio'), 2, 'the page is not at 2x');
      const { thread, box } = await comment('#hero', 'Sharper?');
      await checkTarget(thread, '#hero', { id: 'hero', kind: 'heading', label: 'Spring sale', box });
      await shot('dpr2-light');
      await closeCard();
      await setComments(false);
    } finally {
      await ctx.page.close().catch(() => {});
      ctx.page = was;
      await sharp.close();
    }
  });

  it('sent to the agent, the wake names the thread by number and the element by its id', T, async () => {
    await setComments(true);
    const box = await boxOf('#hero', true);
    await ctx.page.click(...await onTab([box.x + 20, box.y + box.h / 2]));
    assert.ok(await until(() => inShell(`!!${composer}`), 6000), 'no composer');
    const send = `${deep('[role=checkbox], input[type=checkbox]')}.find(el => /Send to/.test(el.parentElement?.textContent || ''))`;
    assert.ok(await until(() => inShell(`!!${send}`), 4000), 'the composer offers no Send to the agent');
    await inShell(`(${send}).click(), 1`);
    await inShell(`(${composer}).focus(), 1`);
    await ctx.page.type('Send this one');
    await ctx.page.press('Enter');
    const thread = await until(() => threadWith('Send this one'), 10000);
    assert.ok(thread, 'not posted');
    const text = await until(() => ctx.daemon.inbox.all().map(m => JSON.stringify(m)).find(s => s.includes('Send this one')), 15000);
    assert.ok(text, 'no wake in the inbox');
    const wake = JSON.parse(text);
    const body = JSON.stringify(wake);
    assert.match(body, new RegExp(`Comment: #${thread.n} \\(thread ${thread.id}\\)`));
    assert.match(body, /Where: Spring sale \(file index\.html; heading \\"Spring sale\\" \(hero\)\)/);
    assert.match(body, /Target box: x \d+(\.\d)?, y \d+(\.\d)?, w \d+(\.\d)?, h \d+(\.\d)?, in page pixels/);
    await shot('sent-light');
    await closeCard();
    await setComments(false);
  });
  it('shows numbered pins for seeded threads by several authors, the agent among them, stacked ones apart, in light and dark', T, async () => {
    const at = '2026-12-01T10:00:00.000Z';
    const thread = (n, anchor, label, author, extra = {}) => ({
      id: `c_seed${n}`, n, anchor: JSON.stringify(anchor), label, location: { custom: anchor }, status: 'open', createdAt: at, updatedAt: at,
      messages: [{ id: `m_seed${n}`, author, text: `Seeded ${n}`, at }], ...extra,
    });
    const hero = { path: '#hero', x: 0.2, y: 0.5 };
    const seeded = {
      version: 1,
      next: 1025,
      threads: [
        thread(7, hero, 'Spring sale', { kind: 'user', name: 'Ana' }),
        thread(42, { path: 'main > p:nth-of-type(1)', x: 0.6, y: 0.5 }, 'Everything in the garden shop', { kind: 'agent', name: 'agent' }),
        thread(128, hero, 'Spring sale', { kind: 'user', name: 'Bo' }),
        thread(1024, { path: '#brand', x: 0.5, y: 0.5 }, 'Northwind', { kind: 'user', name: 'Chen' }),
        thread(9, hero, 'Spring sale', { kind: 'user', name: 'Ana' }, { status: 'resolved', resolvedAt: at }),
      ],
    };
    await setComments(false);
    fs.writeFileSync(path.join(ctx.root, 'comments.json'), `${JSON.stringify(seeded, null, 2)}\n`);
    const before = await inPage('performance.timeOrigin');
    await ctx.page.cdp('Page.reload', {});
    assert.ok(await until(async () => { const now = await inPage('performance.timeOrigin'); return now && now !== before && (await inPage("!!document.getElementById('hero')")); }, 15000), 'the page did not reload');
    assert.ok(await ctx.page.waitFor("!!document.querySelector('[data-comments-button] button')", 10000));
    await setComments(true);
    // `w`: out to the number badge's right edge, which a longer number pushes further right.
    const pins = () => inShell(`${deep('[data-comment-pin]')}.map(p => { const r = p.getBoundingClientRect(); const b = p.querySelector('[data-comment-pin-badge]')?.getBoundingClientRect(); return { n: p.dataset.commentNumber, x: r.x, y: r.y, w: b ? b.right - r.x : r.width }; })`);
    assert.ok(await until(async () => (await pins())?.length >= 4, 8000), `pins: ${JSON.stringify(await pins())}`);
    const shown = await pins();
    assert.deepEqual(shown.map(p => p.n).sort((a, b) => a - b), ['7', '42', '128', '1024'], 'a resolved thread shows no pin');
    // Never cut: the badge wider for more digits.
    const width = n => shown.find(p => p.n === n).w;
    assert.ok(width('1024') > width('128') && width('128') > width('7'), JSON.stringify(shown));
    // Stacked on one element, apart.
    const [a, b] = [shown.find(p => p.n === '7'), shown.find(p => p.n === '128')];
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 8, `stacked pins overlap: ${JSON.stringify([a, b])}`);
    // What the inner shell shows is final (the reload's cover gone) before the picture.
    assert.ok(await until(() => inShell("document.documentElement.dataset.openArtifactsShell === 'revealed' && !document.querySelector('[aria-busy=true]')"), 8000), 'the inner shell did not settle');
    await sleep(400);
    await shot('seeded-pins-light');
    await ctx.page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await sleep(300);
    await shot('seeded-pins-dark');
    await ctx.page.cdp('Emulation.setEmulatedMedia', { features: [] });
    await setComments(false);
  });
});
