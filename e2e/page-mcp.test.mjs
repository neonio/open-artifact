// End-to-end test of a page's `mcp` capability, in Chrome: a real daemon (in this process, from source, in a temporary
// home) whose connectors.json names a stdio MCP server (e2e/fixtures/page-mcp/notes-mcp.mjs), and a page artifact made
// the way an agent makes one (Artifact publish declaring capabilities.mcp, then e2e/fixtures/page-mcp/index.html).
//
// The whole path runs: the page's `openArtifacts.use("mcp")`, the inner shell's `/api/frame/mcp/*` routes, frame-host,
// the daemon's Type API, its connectors, the fake server. The person answers the Shell's connector questions with the
// real mouse. A `host:` server is lent by an agent app connected through the harness kit (`createHarness({ mcp })`).
//
// OA_E2E_SHOTS=<folder> saves screenshots of what a person sees (01-page.png … 10-asked-again.png).
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { byText, clickOn } from './lib/host-page.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 120000 };
const FIXTURES = path.join(repoRoot, 'e2e', 'fixtures', 'page-mcp');
/** In the page's own frame. */
const IN_PAGE = "location.hostname.endsWith('.frame.localhost') && !!window.calls";
const DECLARED = {
  mcp: {
    servers: [
      { server: 'notes', tools: ['list_notes', 'add_note', 'broken', 'tick'] },
      { server: 'host:notes', tools: ['list_notes', 'add_note'] },
    ],
  },
};
const shots = screenshots();

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  return fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'shell', 'index.html')) ? false : 'the Shell is not built (npm run build)';
}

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
async function until(fn, ms = 15000, what = 'a condition') {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

describe('a page uses connectors (mcp)', { skip: skip() }, () => {
  const ctx = { asks: [], used: [] };
  const call = async (tool, args) => {
    const out = await ctx.daemon.tools.call(tool, args, ctx.caller);
    assert.equal(out.error, undefined, JSON.stringify(out.error));
    return out;
  };
  /** The page's own frame answers `expression` (awaited), or undefined. */
  const inPage = async (page, expression) => (await page.evaluateAll(`(${IN_PAGE}) ? (${expression}) : undefined`).catch(() => [])).find(v => v !== undefined);
  /** Starts `start` (the source of a function using `mcp`) in the page; resolves its number. */
  const go = (page, label, start) => inPage(page, `window.go(${JSON.stringify(label)}, ${start})`);
  /** Waits for call number `n` to end, and returns it. */
  const ended = (page, n, ms = 20000) => until(async () => {
    const c = await inPage(page, `JSON.parse(JSON.stringify(window.calls[${n - 1}] ?? null))`);
    return c?.ended ? c : null;
  }, ms, `call ${n} to end`);
  const run = async (page, label, start, ms) => ended(page, await go(page, label, start), ms);
  const watchEvents = (page, name) => inPage(page, `JSON.parse(JSON.stringify(window.watches[${JSON.stringify(name)}]?.events ?? []))`);
  /** No animation runs in the Shell (a click lands where the element stays). */
  const STILL = "!document.querySelector('[data-starting-style], [data-ending-style]') && document.getAnimations().every(a => a.playState !== 'running')";
  async function tap(page, selector, what) {
    await page.waitFor(`window === window.top && ${STILL}`, 5000);
    await clickOn(page, selector, what);
  }
  const q = selector => `document.querySelector(${JSON.stringify(selector)})`;
  /** A question of `kind` is open in the Shell (`ask`: that one, not one still drawn before it). */
  const askShown = (page, kind, ask) => page.waitFor(`window === window.top && document.querySelector('[data-mcp-ask${ask ? `="${ask}"` : ''}][data-mcp-kind=${kind}]') && ${STILL}`, 15000);
  const noDialog = page => page.waitFor("window === window.top && !document.querySelector('[role=dialog]')", 10000);
  const dialogText = page => page.evaluate("document.querySelector('[role=dialog]')?.textContent ?? ''");

  async function makeArtifact(title) {
    const made = await call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/page', title, capabilities: DECLARED, open: 'never' });
    await call('Artifact', { action: 'publish', url: made.url, files: { 'index.html': fs.readFileSync(path.join(FIXTURES, 'index.html'), 'utf8') } });
    const id = ctx.daemon.store.require(made.url).id;
    return { ...made, id, view: `${ctx.daemon.origin}/a/${id}` };
  }
  async function openShell(artifact) {
    const page = await ctx.browser.load(artifact.view, { ready: `(${IN_PAGE}) && document.getElementById('status')?.dataset.ready === '1'`, ignore: [/favicon\.ico/] });
    await page.colorScheme('light');
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    return page;
  }
  /** The centre of a page element on the tab, through the Shell's frame and the inner shell's. */
  async function pointOf(page, selector) {
    const rects = await page.evaluateAll(`(() => {
      if (${IN_PAGE}) { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r && { page: [r.x + r.width / 2, r.y + r.height / 2] }; }
      const f = document.querySelector('iframe'); if (!f) return undefined;
      const r = f.getBoundingClientRect(); return { frame: [r.x + f.clientLeft, r.y + f.clientTop] };
    })()`);
    const inner = rects.find(r => r?.page)?.page;
    assert.ok(inner, `no ${selector} in the page`);
    return rects.filter(r => r?.frame).reduce(([x, y], f) => [x + f.frame[0], y + f.frame[1]], inner);
  }
  const clickPage = async (page, selector) => page.click(...(await pointOf(page, selector)));

  before(async () => {
    const tmp = tmpDir('page-mcp');
    const workspace = path.join(tmp, 'workspace');
    fs.mkdirSync(workspace, { recursive: true });
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_CONNECTORS']) delete process.env[name];
    Object.assign(process.env, {
      OPEN_ARTIFACTS_HOME: path.join(tmp, 'home'),
      OPEN_ARTIFACTS_USER_TYPES: path.join(tmp, 'types'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmp, 'servers'),
    });
    ctx.home = process.env.OPEN_ARTIFACTS_HOME;
    fs.mkdirSync(ctx.home, { recursive: true });
    fs.writeFileSync(path.join(ctx.home, 'connectors.json'), JSON.stringify({ mcpServers: { notes: { command: process.execPath, args: [path.join(FIXTURES, 'notes-mcp.mjs')] } } }));
    const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
    // "Don't allow" holds a tool for 2.5 s here (30 s otherwise), so the test can see it lift.
    ctx.daemon = await startDaemon({ port: await freePort(), idleMs: 0, quiet: true, browse: null, harnessCli: async () => [], sampleConsentCooldownMs: 2500 });
    const libraryEvent = ctx.daemon.libraryEvent.bind(ctx.daemon);
    ctx.daemon.libraryEvent = event => {
      if (event.type === 'mcp/ask') ctx.asks.push(event);
      if (event.type === 'mcp/used') ctx.used.push(event);
      return libraryEvent(event);
    };
    ctx.caller = { harness: 'dsh', session: 'e2e-page-mcp', workspace };
    ctx.browser = await launch({ width: 1280, height: 800 });
    ctx.a = await makeArtifact('Notes');
  });

  after(async () => {
    ctx.lender?.close();
    await ctx.browser?.close();
    await ctx.daemon?.close();
    removeTmp();
  });

  it('publish checks the declaration and names connectors that are not set up', T, async () => {
    const bad = await ctx.daemon.tools.call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/page', title: 'Bad', capabilities: { mcp: { servers: [{ server: 'notes', tools: [] }] } }, open: 'never' }, ctx.caller);
    assert.equal(bad.error?.code, 'invalid_argument', JSON.stringify(bad));
    assert.match(bad.error.message, /capabilities\.mcp/);
    const missing = await call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/page', title: 'Missing', capabilities: { mcp: { servers: [{ server: 'Notes', tools: ['list_notes'] }] } }, open: 'never' });
    assert.match(JSON.stringify(missing), /Notes is not set up on this computer/);
  });

  it('before consent: names only; an undeclared tool is not_in_manifest; a watch fails consent_required without asking', T, async () => {
    const page = (ctx.page = await openShell(ctx.a));
    await shots(page, '01-page.png');
    const listed = await run(page, 'list', '() => window.mcp.listTools()');
    assert.equal(listed.error, undefined, JSON.stringify(listed.error));
    const notes = listed.result.servers.find(s => s.server === 'notes');
    assert.deepEqual(notes, { server: 'notes', kind: 'connector', authStatus: 'unknown', tools: [{ name: 'list_notes' }, { name: 'add_note' }, { name: 'broken' }, { name: 'tick' }] });
    const secret = await run(page, 'secret', "() => window.mcp.callTool('notes', 'secret', {})");
    assert.equal(secret.error?.code, 'not_in_manifest');
    assert.equal(secret.error?.name, 'McpError');
    const other = await run(page, 'other', "() => window.mcp.callTool('sales', 'run_sql', {})");
    assert.equal(other.error?.code, 'not_in_manifest');
    await inPage(page, "window.watch('early', 'notes', 'tick', {})");
    const early = await until(async () => (await watchEvents(page, 'early'))?.[0], 15000, 'the first watch event');
    assert.equal(early.type, 'error');
    assert.equal(early.error.code, 'consent_required');
    await inPage(page, "(window.watches.early.stop(), true)");
    assert.equal(ctx.asks.length, 0, 'nothing was asked');
    assert.equal(await page.evaluate("!!document.querySelector('[role=dialog]')"), false);
  });

  it('a declared read-only call asks for the connector once, then runs', T, async () => {
    const page = ctx.page;
    await page.cdp('Page.bringToFront', {});
    await clickPage(page, '#load');
    assert.ok(await askShown(page, 'connect'), 'the connector question opens');
    const ask = ctx.asks.at(-1);
    assert.equal(ask.server, 'notes');
    assert.equal(ask.confirm, undefined);
    const text = await dialogText(page);
    assert.match(text, /Notes wants to use the connector notes/);
    for (const tool of ['list_notes', 'add_note', 'broken', 'tick']) assert.match(text, new RegExp(tool), `the dialog names ${tool}`);
    // The dialog takes the focus a frame after it shows.
    assert.ok(await page.waitFor("window === window.top && document.activeElement?.hasAttribute('data-mcp-deny')", 5000), "Don't allow has the focus: a stray Enter allows nothing");
    await shots(page, '02-connect-dialog.png');
    await tap(page, q('[data-mcp-allow]'), 'Allow');
    assert.ok(await noDialog(page), 'the dialog closes');
    const loaded = await ended(page, await inPage(page, 'window.calls.length'));
    assert.equal(loaded.error, undefined, JSON.stringify(loaded.error));
    assert.deepEqual(loaded.result, { notes: ['Buy milk'] }, 'server(name).tool() resolves the payload');
    assert.ok(await page.waitFor(`(${IN_PAGE}) ? document.getElementById('notes').children.length === 1 : false`, 5000).catch(() => true));
    await shots(page, '03-loaded.png');
    const again = await run(page, 'again', "() => window.mcp.callTool('notes', 'list_notes', {})");
    assert.deepEqual(again.result.structuredContent, { notes: ['Buy milk'] });
    assert.deepEqual(again.result.payload, { notes: ['Buy milk'] });
    assert.equal(ctx.asks.length, 1, 'asked once');
    const listed = await run(page, 'list2', "() => window.mcp.listTools('notes')");
    assert.equal(listed.result.servers[0].authStatus, 'connected');
    assert.equal(listed.result.servers[0].tools.find(t => t.name === 'list_notes').annotations.readOnlyHint, true);
    assert.equal((await inPage(page, "window.openArtifacts.use('permissions').then(p => p.state('mcp:notes'))")), 'granted');
  });

  it('a write is confirmed with its arguments and three choices; denial refuses only that call; a watch of it is approval_required', T, async () => {
    const page = ctx.page;
    await page.cdp('Page.bringToFront', {});
    await clickPage(page, '#add');
    assert.ok(await askShown(page, 'confirm'), 'the confirmation opens');
    const ask = ctx.asks.at(-1);
    assert.deepEqual(ask.confirm, { tool: 'add_note', input: { text: 'Call the plumber' } });
    assert.match(await dialogText(page), /Notes wants to run add_note/);
    assert.match(await page.evaluate("document.querySelector('[data-mcp-arguments]').textContent"), /"text": "Call the plumber"/);
    assert.ok(await page.waitFor("window === window.top && document.activeElement?.hasAttribute('data-mcp-deny')", 5000), "Don't allow has the focus in a confirmation too");
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('[role=dialog] button[data-mcp-remember], [role=dialog] button[data-mcp-deny]')].map(b => b.textContent.trim())"), ['Don’t allow', 'Allow all declared tools', 'Always allow this tool', 'Allow once']);
    await shots(page, '04-confirm-write.png');
    await tap(page, q('[data-mcp-remember=once]'), 'Allow once');
    assert.ok(await noDialog(page));
    const added = await ended(page, await inPage(page, 'window.calls.length'));
    assert.equal(added.error, undefined, JSON.stringify(added.error));

    // Allowed once: the next write asks again; "Don't allow" refuses that call only.
    const n = await go(page, 'add2', "() => window.mcp.callTool('notes', 'add_note', { text: 'Second' })");
    assert.ok(await askShown(page, 'confirm'), 'asked again');
    await tap(page, q('[data-mcp-deny]'), 'Don’t allow');
    const deniedAt = Date.now();
    assert.ok(await noDialog(page));
    assert.equal((await ended(page, n)).error?.code, 'not_granted');
    await shots(page, '05-write-denied.png');
    // For a while after "Don't allow", that tool is refused again without asking: a page cannot pester.
    const asksBefore = ctx.asks.length;
    const pestering = await run(page, 'pester', "() => window.mcp.callTool('notes', 'add_note', { text: 'Again, right away' })");
    assert.equal(pestering.error?.code, 'not_granted', JSON.stringify(pestering.error));
    assert.equal(ctx.asks.length, asksBefore, 'refused without a question');
    // Arguments too large to show whole are refused before any dialog.
    const big = await run(page, 'big', "() => window.mcp.callTool('notes', 'add_note', { text: 'x'.repeat(70 * 1024) })");
    assert.equal(big.error?.code, 'bad_request', JSON.stringify(big.error));
    assert.match(big.error.message, /shows the whole arguments/);
    assert.equal(ctx.asks.length, asksBefore, 'no question for arguments too large to confirm');
    assert.equal(await page.evaluate("!!document.querySelector('[role=dialog]')"), false);
    const still = await run(page, 'still', "() => window.mcp.callTool('notes', 'list_notes', {})");
    assert.deepEqual(still.result.payload, { notes: ['Buy milk', 'Call the plumber'] }, 'the connector is still allowed');

    await inPage(page, "window.watch('write', 'notes', 'add_note', { text: 'never' })");
    const ev = await until(async () => (await watchEvents(page, 'write'))?.[0], 15000, 'the write watch to answer');
    assert.equal(ev.type, 'error');
    assert.equal(ev.error.code, 'approval_required');
    await inPage(page, "(window.watches.write.stop(), true)");
    assert.equal(await page.evaluate("!!document.querySelector('[role=dialog]')"), false, 'a watch never asks');

    // "Always allow this tool": later writes of it run (once the refusal above has lifted).
    await sleep(Math.max(0, deniedAt + 2700 - Date.now()));
    const m = await go(page, 'add3', "() => window.mcp.callTool('notes', 'add_note', { text: 'Third' })");
    assert.ok(await askShown(page, 'confirm'));
    await tap(page, q('[data-mcp-remember=tool]'), 'Always allow this tool');
    assert.ok(await noDialog(page));
    assert.equal((await ended(page, m)).error, undefined);
    const asked = ctx.asks.length;
    const fourth = await run(page, 'add4', "() => window.mcp.callTool('notes', 'add_note', { text: 'Fourth' })");
    assert.deepEqual(fourth.result.payload, { added: 'Fourth', count: 4 });
    assert.equal(ctx.asks.length, asked, 'remembered: no question');
  });

  it('a tool that fails rejects tool_error with the whole result', T, async () => {
    const page = ctx.page;
    const broken = await run(page, 'broken', "() => window.mcp.callTool('notes', 'broken', {})");
    assert.equal(broken.error?.code, 'tool_error');
    assert.match(broken.error.message, /The notebook is locked/);
    assert.equal(broken.error.result.isError, true);
    assert.deepEqual(broken.error.result.content, [{ type: 'text', text: 'The notebook is locked.' }]);
    await shots(page, '06-tool-error.png');
  });

  it('cache: read-only answers are kept for staleTime, invalidate drops them; identical calls under way are one', T, async () => {
    const page = ctx.page;
    const tick = opts => run(page, 'tick', `() => window.mcp.callTool('notes', 'tick', {}${opts ? `, ${opts}` : ''})`);
    const a = await tick();
    const b = await tick();
    assert.equal(b.result.payload.n, a.result.payload.n + 1, 'staleTime 0 by default: each call runs');
    assert.equal(b.result.cache, undefined);
    const c = await tick('{ cache: { staleTime: 60000 } }');
    const d = await tick('{ cache: { staleTime: 60000 } }');
    assert.equal(d.result.payload.n, c.result.payload.n, 'within staleTime: the kept answer');
    assert.equal(typeof d.result.cache?.storedAt, 'number');
    assert.equal(d.result.cache.revalidating, false);
    const off = await tick('{ cache: false }');
    assert.equal(off.result.payload.n, c.result.payload.n + 1, 'cache: false always runs');
    await inPage(page, "(window.mcp.invalidate('notes', 'tick'), true)");
    const e = await tick('{ cache: { staleTime: 60000 } }');
    assert.equal(e.result.payload.n, off.result.payload.n + 1, 'after invalidate: a fresh call');
    const [x, y] = await Promise.all([
      go(page, 'twin1', "() => window.mcp.callTool('notes', 'tick', {})"),
      go(page, 'twin2', "() => window.mcp.callTool('notes', 'tick', {})"),
    ]);
    const [rx, ry] = [await ended(page, x), await ended(page, y)];
    assert.equal(rx.result.payload.n, ry.result.payload.n, 'two identical calls at once ran once');
    // Writes are never kept: the same note twice is two calls.
    const w1 = await run(page, 'w1', "() => window.mcp.callTool('notes', 'add_note', { text: 'Same' }, { cache: { staleTime: 60000 } })");
    const w2 = await run(page, 'w2', "() => window.mcp.callTool('notes', 'add_note', { text: 'Same' }, { cache: { staleTime: 60000 } })");
    assert.equal(w2.result.payload.count, w1.result.payload.count + 1);
  });

  it('watchTool: data now, on invalidate, and again after its interval', T, async () => {
    const page = ctx.page;
    // Nothing kept from the calls before: the first event is a fresh call, not a kept answer being revalidated.
    await inPage(page, "(window.mcp.invalidate('notes', 'tick'), true)");
    await inPage(page, "window.watch('ticks', 'notes', 'tick', {}, { refetchInterval: 30000 })");
    const first = await until(async () => (await watchEvents(page, 'ticks'))?.[0], 15000, 'the first poll');
    assert.equal(first.type, 'data', JSON.stringify(first));
    const n0 = first.result.payload.n;
    await inPage(page, "(window.mcp.invalidate('notes', 'tick'), true)");
    const second = await until(async () => (await watchEvents(page, 'ticks'))?.[1], 15000, 'a poll on invalidate');
    assert.equal(second.result.payload.n, n0 + 1);
    await shots(page, '07-watching.png');
    const third = await until(async () => (await watchEvents(page, 'ticks'))?.[2], 45000, 'the poll after 30 s');
    assert.equal(third.result.payload.n, n0 + 2);
    await inPage(page, "(window.watches.ticks.stop(), true)");
  });

  it('host: servers go to the agent app that lends them; none is server_not_connected', T, async () => {
    const page = ctx.page;
    const before = ctx.asks.length;
    const none = await run(page, 'host-none', "() => window.mcp.callTool('host:notes', 'list_notes', {})");
    assert.equal(none.error?.code, 'server_not_connected', JSON.stringify(none.error));
    assert.equal(ctx.asks.length, before, 'nothing asked for a server no app lends');

    const { createHarness } = await import('../packages/harness-kit/src/index.ts');
    const { notesServer } = await import('../examples/harness-node/mcp.mjs');
    const lent = notesServer();
    ctx.lent = [];
    ctx.lender = await createHarness({
      harness: 'e2e-lender',
      home: ctx.home,
      autoStart: false,
      mcp: { listTools: lent.listTools, callTool: (params, c) => (ctx.lent.push(params), lent.callTool(params, c)) },
    });
    await until(() => ctx.lender.connected, 10000, 'the lender to connect');
    const n = await go(page, 'host', "() => window.mcp.callTool('host:notes', 'add_note', { text: 'From the app' })");
    assert.ok(await askShown(page, 'connect'), 'the connector question opens');
    // The question names the app that lends it, and says another app lending the same name is asked about again.
    const lender = await page.evaluate("document.querySelector('[data-mcp-lender]')?.dataset.mcpLender ?? ''");
    assert.ok(lender, 'the lender is named');
    assert.match(await dialogText(page), new RegExp(`${lender} lends this connector to Open Artifacts`));
    await shots(page, '08-host-connect.png');
    await tap(page, q('[data-mcp-allow]'), 'Allow');
    assert.ok(await askShown(page, 'confirm'), 'then the write is confirmed');
    await tap(page, q('[data-mcp-remember=once]'), 'Allow once');
    const done = await ended(page, n);
    assert.equal(done.error, undefined, JSON.stringify(done.error));
    assert.deepEqual(done.result.payload, { added: 'From the app', count: 1 });
    assert.equal(ctx.lent.length, 1);
    assert.deepEqual({ server: ctx.lent[0].server, tool: ctx.lent[0].tool, arguments: ctx.lent[0].arguments, artifactId: ctx.lent[0].artifactId }, { server: 'notes', tool: 'add_note', arguments: { text: 'From the app' }, artifactId: ctx.a.id });
    const grants = JSON.parse(fs.readFileSync(path.join(ctx.home, 'grants.json'), 'utf8'));
    assert.equal(grants.artifacts[ctx.a.id].mcp['host:notes'].lender, 'e2e-lender', 'the permission records the lender');
  });

  it('a confirmation shows the whole arguments, escaped, with their size; one is open at a time', T, async () => {
    const page = ctx.page;
    await page.cdp('Page.bringToFront', {});
    const before = ctx.asks.length;
    // A bell and a right-to-left override in the text: shown as \u escapes, never acted on.
    const first = await go(page, 'escaped', "() => window.mcp.callTool('host:notes', 'add_note', { text: 'Ring\u0007 then \u202Eevil' })");
    const second = await go(page, 'queued', "() => window.mcp.callTool('host:notes', 'add_note', { text: 'Second in line' })");
    assert.ok(await askShown(page, 'confirm'), 'the first confirmation opens');
    await sleep(500);
    assert.equal(ctx.asks.length, before + 1, 'the second waits behind the first');
    const shown = await page.evaluate("document.querySelector('[data-mcp-arguments]').textContent");
    assert.ok(shown.includes('\\u0007') && shown.includes('\\u202e'), `escaped: ${shown}`);
    assert.ok(!/[\u0007\u202e]/.test(shown), 'the characters themselves are not drawn');
    assert.match(await page.evaluate("document.querySelector('[data-mcp-arguments-size]').textContent"), /^\d+ B · 1 top-level key$/);
    await shots(page, '08b-confirm-escaped.png');
    await tap(page, q('[data-mcp-remember=once]'), 'Allow once');
    assert.equal((await ended(page, first)).error, undefined);
    assert.equal(ctx.lent.at(-1).arguments.text, 'Ring\u0007 then \u202Eevil', 'the tool got the arguments as the page sent them');
    await until(() => ctx.asks.length === before + 2, 10000, 'the second confirmation');
    // The page runs in a process of its own: its call can end before the Shell has drawn the next question.
    assert.ok(await askShown(page, 'confirm', ctx.asks.at(-1).ask));
    assert.match(await page.evaluate("document.querySelector('[data-mcp-arguments]').textContent"), /Second in line/);
    await tap(page, q('[data-mcp-remember=once]'), 'Allow once');
    assert.equal((await ended(page, second)).error, undefined);
    assert.ok(await noDialog(page));
  });

  it('calls waiting behind a confirmation all run once it is answered "Always allow this tool"', T, async () => {
    const page = ctx.page;
    await page.cdp('Page.bringToFront', {});
    const before = ctx.asks.length;
    const lent = ctx.lent.length;
    const calls = [];
    for (const n of [1, 2, 3]) calls.push(await go(page, `burst${n}`, `() => window.mcp.callTool('host:notes', 'add_note', { text: 'Burst ${n}' })`));
    assert.ok(await askShown(page, 'confirm'), 'the first confirmation opens');
    await sleep(500);
    assert.equal(ctx.asks.length, before + 1, 'the others wait behind it');
    await tap(page, q('[data-mcp-remember=tool]'), 'Always allow this tool');
    // Each one waiting is settled by that answer: none asks, and every one after it still goes (not 15 minutes later).
    for (const n of calls) assert.equal((await ended(page, n, 10000)).error, undefined, `call ${n}`);
    assert.equal(ctx.asks.length, before + 1, 'no other confirmation');
    assert.deepEqual(ctx.lent.slice(lent).map(l => l.arguments.text).sort(), ['Burst 1', 'Burst 2', 'Burst 3']);
    assert.ok(await noDialog(page));
  });

  it('the Connectors section counts calls; Stop allowing makes the page ask again', T, async () => {
    const page = ctx.page;
    await page.cdp('Page.bringToFront', {});
    await tap(page, `[...document.querySelectorAll('button[aria-label="Artifact options"]')].find(e => e.getClientRects().length)`, 'the title menu');
    // The menu's items slide in: a click while they move can miss.
    await sleep(300);
    assert.equal(await page.evaluate(`${byText('AI models')}?.textContent.trim()`), 'AI models and connectors…', 'the menu entry names connectors once the page has them');
    await tap(page, byText('AI models and connectors'), 'AI models and connectors');
    assert.ok(await page.waitFor(`window === window.top && document.querySelector('[data-shell-connectors] [data-connector="notes"]') && ${STILL}`, 10000), 'the Connectors section shows');
    assert.match(await page.evaluate("document.querySelector('[role=dialog]:has([data-shell-usage-panel])')?.textContent ?? ''"), /^AI models and connectors/, 'and so does the panel');
    const counted = ctx.used.filter(u => u.server === 'notes').length;
    assert.equal(Number(await page.evaluate("document.querySelector('[data-connector=\"notes\"] [data-connector-calls]').dataset.connectorCalls")), counted, 'one count per call');
    assert.ok(Number(await page.evaluate("document.querySelector('[data-connector=\"notes\"] [data-connector-errors]')?.dataset.connectorErrors ?? 0")) >= 1, 'the tool error is counted');
    assert.ok(await page.evaluate("!!document.querySelector('[data-connector=\"host:notes\"][data-connector-allowed]')"));
    await page.evaluate("document.querySelector('[data-shell-connectors]').scrollIntoView({ block: 'center' })");
    await shots(page, '09-connectors-panel.png');
    await tap(page, q('[data-connector-revoke="notes"]'), 'Stop allowing');
    assert.ok(await page.waitFor("!document.querySelector('[data-connector=\"notes\"][data-connector-allowed]')", 5000), 'no longer allowed');
    await page.press('Escape');
    assert.ok(await noDialog(page));
    assert.equal(await inPage(page, "window.openArtifacts.use('permissions').then(p => p.state('mcp:notes'))"), 'prompt');
    const n = await go(page, 'after-revoke', "() => window.mcp.callTool('notes', 'list_notes', {})");
    assert.ok(await askShown(page, 'connect'), 'asked again');
    await shots(page, '10-asked-again.png');
    await tap(page, q('[data-mcp-allow]'), 'Allow');
    assert.equal((await ended(page, n)).error, undefined);
  });
});
