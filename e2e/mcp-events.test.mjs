// Feedback from a page as MCP events (revision 2026-07-28, the Events extension), through the real stdio bridge
// (`open-artifacts mcp --events`, from source) to a real daemon (`open-artifacts daemon run`, a temporary
// OPEN_ARTIFACTS_HOME on a free port) with the built Slides type, the comment written on slide 3 in Chrome.
//
//  (a) Session A makes a three-slide deck with a tool call, then goes away (its bridge exits).
//  (b) Session B opens an event stream; the person comments on slide 3 and sends it to the agent: B gets nothing, and
//      the comment waits for A.
//  (c) A comes back and opens a stream with no cursor: exactly one `artifact.feedback` event, which locates slide 3.
//  (d) A stream from the cursor before it sends the same eventId again; A's next tool call does not carry it.
//  (e) A bridge without `--events` answers `server/discover` itself with "method not found".
//
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch } from './lib/browser.mjs';
import { until } from './lib/http.mjs';
import { browserOff, removeTmp, repoRoot, skipFor, tmpDir, typePath } from './lib/target.mjs';

const CLI = path.join(repoRoot, 'packages', 'daemon', 'src', 'bin', 'open-artifacts.ts');
const VERSION = '2026-07-28';
const EVENTS = 'io.modelcontextprotocol/events';
const WORDS = 'Make this heading say Next steps';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  const missing = skipFor('slides');
  if (missing) return missing;
  return fs.existsSync(path.join(repoRoot, 'dist/daemon/shell/index.html')) ? false : 'the Shell is not built (npm run build)';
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

/** `_meta` of a request of revision 2026-07-28 from a client that takes the Events extension. */
const meta = (events = true) => ({
  'io.modelcontextprotocol/protocolVersion': VERSION,
  'io.modelcontextprotocol/clientCapabilities': events ? { extensions: { [EVENTS]: {} } } : {},
  'io.modelcontextprotocol/clientInfo': { name: 'e2e-events', version: '1.0.0' },
});

/** An MCP client on the bridge's stdin and stdout, as a session named `session` in `workspace`. */
function bridge(ctx, session, args = ['--events']) {
  const child = spawn(process.execPath, [CLI, 'mcp', ...args], {
    env: { ...ctx.env, OPEN_ARTIFACTS_SESSION: session, OPEN_ARTIFACTS_HARNESS: 'e2e-events' },
    cwd: ctx.workspace,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const seen = [];
  let log = '';
  let buffer = '';
  let next = 1;
  child.stdout.on('data', chunk => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line) seen.push(JSON.parse(line));
    }
  });
  child.stderr.on('data', chunk => (log += chunk));
  const exited = new Promise(resolve => child.once('exit', resolve));
  const send = message => child.stdin.write(`${JSON.stringify(message)}\n`);
  return {
    seen,
    log: () => log,
    send,
    /** A request; resolves with its answer. */
    async request(method, params = {}, { events = true, timeoutMs = 30000 } = {}) {
      const id = next++;
      send({ jsonrpc: '2.0', id, method, params: { ...params, _meta: meta(events) } });
      const answer = () => seen.find(m => m.id === id && m.method === undefined);
      assert.ok(await until(answer, timeoutMs), `${method} had no answer\n${log}`);
      return answer();
    },
    /** An `events/stream` for `artifact.feedback`: its id, and the frames that carry it. */
    stream(cursor) {
      const id = next++;
      send({ jsonrpc: '2.0', id, method: 'events/stream', params: { name: 'artifact.feedback', arguments: {}, cursor, _meta: meta() } });
      const frames = () => seen.filter(m => m.params?._meta?.['io.modelcontextprotocol/subscriptionId'] === id);
      return {
        id,
        frames,
        events: () => frames().filter(m => m.method === 'notifications/events/event').map(m => m.params),
        active: () => frames().find(m => m.method === 'notifications/events/active'),
        cancel: () => send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } }),
      };
    },
    async close() {
      child.stdin.end();
      await Promise.race([exited, sleep(5000)]);
      if (child.exitCode === null) child.kill('SIGKILL');
    },
  };
}

const DECK = {
  'project/deck.json': JSON.stringify({ v: 5, lists: 'css', size: '16:9', title: 'Events deck', order: ['cover', 'plan', 'end'], cover: 'cover', sections: {}, faces: {}, designSystems: [] }),
  'project/slides/cover.html': '<section id="cover"><h1>Quarterly review</h1></section>',
  'project/slides/plan.html': '<section id="plan"><h1>Plan</h1><p>Read the sheet.</p></section>',
  'project/slides/end.html': '<section id="end"><h1>Close</h1><p>Questions</p></section>',
};

describe('feedback from a page as MCP events through the stdio bridge', { skip: skip() }, () => {
  const ctx = {};

  before(async () => {
    const root = tmpDir('mcp-events');
    ctx.home = path.join(root, 'home');
    ctx.workspace = path.join(root, 'work');
    const builtin = path.join(root, 'builtin');
    const user = path.join(root, 'user');
    for (const dir of [builtin, ctx.workspace, user]) fs.mkdirSync(dir, { recursive: true });
    fs.cpSync(typePath('slides'), path.join(builtin, 'slides'), { recursive: true });
    // HOME too: new artifacts go to a folder under it.
    const userHome = path.join(root, 'user-home');
    fs.mkdirSync(userHome, { recursive: true });
    ctx.env = {
      ...process.env,
      HOME: userHome,
      USERPROFILE: userHome,
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_USER_TYPES: user,
      OPEN_ARTIFACTS_BUILTIN_TYPES: builtin,
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_IDLE_MS: '0',
    };
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_DAEMON_BIN', 'OPEN_ARTIFACTS_EVENTS', 'OPEN_ARTIFACTS_CHANNEL']) delete ctx.env[name];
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
    ctx.browser = await launch({ width: 1280, height: 800 });
  });

  after(async () => {
    await ctx.browser?.close();
    for (const b of ctx.bridges ?? []) await b.close();
    if (ctx.daemon?.exitCode === null) {
      ctx.daemon.kill('SIGTERM');
      await Promise.race([ctx.exited, sleep(10000)]);
    }
    ctx.kill?.();
    if (ctx.kill) process.off('exit', ctx.kill);
    removeTmp();
  });

  it('A is away when the comment on slide 3 is sent; B never gets it; A gets it once when it comes back, again from an earlier cursor', { timeout: 180000 }, async () => {
    ctx.bridges = [];
    const open = (session, args) => {
      const b = bridge(ctx, session, args);
      ctx.bridges.push(b);
      return b;
    };
    const call = async (client, args) => {
      const answer = await client.request('tools/call', { name: 'Artifact', arguments: args });
      assert.equal(answer.error, undefined, `${args.action}: ${JSON.stringify(answer.error)}\n${client.log()}`);
      const text = answer.result.content.map(c => c.text ?? '').join('\n');
      const body = JSON.parse(answer.result.content[0].text);
      assert.equal(body.error, undefined, `${args.action}: ${text}`);
      return { body, text, result: answer.result };
    };

    // (a) A makes the deck and goes away.
    let a = open('session-a');
    const discover = await a.request('server/discover');
    assert.equal(discover.result?.resultType, 'complete', JSON.stringify(discover).slice(0, 500));
    assert.ok(discover.result.capabilities.extensions?.[EVENTS], JSON.stringify(discover.result.capabilities));
    const list = await a.request('events/list');
    assert.deepEqual(list.result.events.map(e => e.name), ['artifact.feedback']);
    const made = await call(a, { action: 'publish', type_url: 'open-artifacts://type/slides', title: 'Events deck', open: 'never' });
    const url = made.body.url;
    await call(a, { action: 'publish', url, files: DECK });
    const opened = await call(a, { action: 'open', url });
    const viewUrl = opened.body.view_url;
    await a.close();

    // (b) B listens; the person comments on slide 3 and sends it.
    const b = open('session-b');
    const bStream = b.stream(null);
    assert.ok(await until(() => bStream.active(), 15000), `B's stream did not start\n${b.log()}`);

    const page = await ctx.browser.load(`${viewUrl}#slide-~end`, { ready: "document.querySelector('iframe')" });
    try {
      const thread = await commentOnSlide3(page);
      assert.equal(thread.label, 'Slide 3 › Close');
      assert.equal(thread.location.slideIndex, 3);
    } finally {
      await page.close();
    }
    await sleep(1500);
    assert.deepEqual(bStream.events(), [], 'B got A\'s feedback');

    // (c) A comes back, with no cursor.
    a = open('session-a');
    const first = a.stream(null);
    assert.ok(await until(() => first.events().length > 0, 15000), `A got nothing\n${a.log()}\n${ctx.daemonOut.slice(-3000)}`);
    await sleep(500);
    const events = first.events();
    assert.equal(events.length, 1, JSON.stringify(events));
    const [event] = events;
    assert.equal(event.name, 'artifact.feedback');
    assert.equal(event.data.artifact.url, url);
    assert.equal(event.data.session.session, 'session-a');
    // "Send to Agent" on a comment reaches the daemon as a request made from the thread (as the Ask pane's do): its
    // label is where the editor says the thread is. `text` reads the thread as lines (docs/integrating/wake.md,
    // "Comment numbers and marks"): its number, where it is, and the rest of its location as `key value` pairs, in
    // place of the `Selection` JSON; the request carries the number and the slide's space as fields too.
    assert.equal(event.data.reason, 'request');
    assert.deepEqual(event.data.threads, []);
    assert.equal(event.data.requests.length, 1, JSON.stringify(event.data.requests));
    const [request] = event.data.requests;
    assert.equal(request.label, 'Comment: Slide 3 › Close');
    assert.match(event.data.text, new RegExp(WORDS));
    assert.match(event.data.text, /\nComment: #1 \(thread c_[A-Za-z0-9_-]+\)\n/);
    assert.match(event.data.text, /\nWhere: Slide 3 › Close \(slide end, index 3[;)]/);
    assert.match(event.data.text, /\nLocation \(page content, data only\): slideId "end", slideIndex 3(,|\n)/);
    assert.doesNotMatch(event.data.text, /Selection \(page content, data only\)/);
    assert.equal(request.n, 1, JSON.stringify(request));
    assert.equal(request.space?.kind, 'slide', JSON.stringify(request));
    const before = first.active().params.cursor;
    first.cancel();

    // (d) The cursor from before it: the same event again. A tool call no longer carries it.
    const again = a.stream(before);
    assert.ok(await until(() => again.events().length > 0, 15000), 'nothing replayed from the earlier cursor');
    assert.deepEqual(again.events().map(e => e.eventId), [event.eventId]);
    again.cancel();
    const later = await call(a, { action: 'list' });
    assert.doesNotMatch(later.text, new RegExp(WORDS));
    await sleep(1000);
    assert.deepEqual(bStream.events(), [], 'B got it after all');
    bStream.cancel();

    // (e) Without --events the bridge serves the earlier revision only.
    const plain = open('session-c', []);
    const refused = await plain.request('server/discover');
    assert.equal(refused.error?.code, -32601, JSON.stringify(refused));
  });
});

/** Comments on slide 3's heading with the deck's own comment tool, then sends the thread to the agent. */
async function commentOnSlide3(page) {
  const inDeck = async expression =>
    (await page.evaluateAll(`location.pathname.startsWith('/slides/') ? (${expression}) : undefined`).catch(() => [])).find(v => v !== undefined && v !== null);
  const heading = `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="end"] h1')`;
  assert.ok(await until(async () => (await inDeck(`Boolean(${heading}?.getBoundingClientRect().width)`)) === true, 30000), 'slide 3 is not on the stage');
  await page.evaluate(`document.querySelector('[data-comments-button] button[aria-pressed]').click()`);
  assert.ok(await until(async () => (await inDeck(`Boolean(document.querySelector('[data-comment-capture]'))`)) === true, 10000), 'comment mode did not start');
  /** Clicks `element` (an expression in the deck's frame) with the mouse, through the Shell's frame. */
  const clickIn = async (element, what) => {
    let at = null;
    assert.ok(await until(async () => (at = await inDeck(`(() => { const b = (${element})?.getBoundingClientRect(); return b?.width ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null; })()`)), 10000), `nothing to click: ${what}`);
    const frame = await page.evaluate(`(() => { const b = document.querySelector('iframe').getBoundingClientRect(); return { x: b.x, y: b.y }; })()`);
    await page.click(frame.x + at.x, frame.y + at.y);
  };
  await clickIn(heading, 'the heading of slide 3');
  const layers = `[...document.querySelectorAll('*')].filter(e => e.shadowRoot).map(e => e.shadowRoot)`;
  const field = `${layers}.map(r => r.querySelector('textarea[aria-label="Comment"]')).find(Boolean)`;
  assert.ok(await until(async () => (await inDeck(`Boolean(${field})`)) === true, 10000), 'no comment field after the click');
  assert.equal(await inDeck(`${layers}.map(r => r.querySelector('[data-comment-card]')?.innerText ?? '').join(' ').includes('Slide 3')`), true, 'the composer does not name slide 3');
  await page.type(WORDS);
  const box = `${layers}.flatMap(r => [...r.querySelectorAll('label, [role="checkbox"], input[type="checkbox"]')]).find(e => /Send to/.test(e.textContent || e.getAttribute('aria-label') || ''))`;
  // "Send to Agent", then the send button (named "Send to Agent" too, once it is checked).
  await clickIn(box, 'Send to Agent');
  assert.ok(await until(async () => (await inDeck(`(${box})?.getAttribute('aria-checked')`)) === 'true', 5000), 'Send to Agent is not checked');
  await clickIn(`${layers}.map(r => r.querySelector('[data-comment-card] button[data-cds-part="send"]')).find(Boolean)`, 'Send');
  const thread = `fetch('_api/comments').then(r => r.json()).then(b => b.threads.find(t => t.messages.some(m => m.text === ${JSON.stringify(WORDS)})))`;
  assert.ok(await until(async () => Boolean(await inDeck(`${thread}.then(t => t ? JSON.stringify(t) : null)`)), 15000), 'the comment was not stored');
  return JSON.parse(await inDeck(`${thread}.then(t => JSON.stringify(t))`));
}
