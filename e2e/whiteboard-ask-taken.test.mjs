// A request sent with Ask on a whiteboard while its owner session cannot take it at once, on a real daemon
// (`open-artifacts daemon run`, from source, a temporary OPEN_ARTIFACTS_HOME on a free port) with the built Whiteboard
// type, in the Shell, in Chrome. The session is attached with `harness-kit`; its adapter holds what it is sent (it
// starts the turn itself), so the request waits in the session's inbox.
//
// 2026-12-03 (#120): the request said "Queued" after the session took it, did the work without claiming ground on the
// board and went idle; only a reload cleared it.
//
//  (a) Sent: the board says the request is queued.
//  (b) The session's turn takes it from its inbox (its next tool call): the board says it was sent.
//  (c) The turn ends: the board says it is done.
//
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createHarness } from '@openartifactsai/harness-kit';
import { findChrome, launch } from './lib/browser.mjs';
import { until } from './lib/http.mjs';
import { browserOff, removeTmp, repoRoot, skipFor, tmpDir, typePath } from './lib/target.mjs';

const CLI = path.join(repoRoot, 'packages', 'daemon', 'src', 'bin', 'open-artifacts.ts');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const AGENT = 'Holder';
const WORDS = 'Group the notes by theme';

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  const missing = skipFor('whiteboard');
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

/** `expression` in the board's frame (the Shell's page answers nothing). */
const onBoard = async (page, expression) =>
  (await page.evaluateAll(`location.pathname.startsWith('/whiteboard/') ? (${expression}) : undefined`).catch(() => [])).find(v => v !== undefined && v !== null);

/** The status of the board's request row for {@link WORDS} (`data-status`), or undefined while there is none. */
const askStatus = page =>
  onBoard(page, `[...document.querySelectorAll('[aria-label="Requests to the agent"] li')].find(li => li.innerText.includes(${JSON.stringify(WORDS)}))?.dataset.status ?? null`);

/** Clicks `element` (an expression in the board's frame) with the real mouse, through the Shell's frame. */
async function clickOnBoard(page, element, what) {
  let at = null;
  assert.ok(await until(async () => (at = await onBoard(page, `(() => { const b = (${element})?.getBoundingClientRect(); return b?.width ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null; })()`)), 15000), `nothing to click: ${what}`);
  const frame = await page.evaluate(`(() => { const b = document.querySelector('iframe').getBoundingClientRect(); return { x: b.x, y: b.y }; })()`);
  await page.click(frame.x + at.x, frame.y + at.y);
}

describe('a whiteboard request the owner session took from its inbox', { skip: skip() }, () => {
  const ctx = {};
  const caller = () => ({ session: 'held-1', workspace: ctx.workspace });
  const call = async args => {
    const result = await ctx.host.call('Artifact', args, caller());
    assert.equal(result.error, undefined, `${args.action}: ${JSON.stringify(result.error)}`);
    return result;
  };

  before(async () => {
    const root = tmpDir('whiteboard-ask-taken');
    ctx.home = path.join(root, 'home');
    ctx.workspace = path.join(root, 'work');
    const builtin = path.join(root, 'builtin');
    const user = path.join(root, 'user');
    for (const dir of [builtin, ctx.workspace, user]) fs.mkdirSync(dir, { recursive: true });
    fs.cpSync(typePath('whiteboard'), path.join(builtin, 'whiteboard'), { recursive: true });
    const env = {
      ...process.env,
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_USER_TYPES: user,
      OPEN_ARTIFACTS_BUILTIN_TYPES: builtin,
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_IDLE_MS: '0',
    };
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_DAEMON_BIN']) delete env[name];
    const port = await freePort();
    assert.notEqual(port, 4800);
    ctx.daemonOut = '';
    ctx.daemon = spawn(process.execPath, [CLI, 'daemon', 'run', '--port', String(port)], { env, cwd: ctx.workspace, stdio: ['ignore', 'pipe', 'pipe'] });
    ctx.daemon.stdout.on('data', chunk => (ctx.daemonOut += chunk));
    ctx.daemon.stderr.on('data', chunk => (ctx.daemonOut += chunk));
    ctx.exited = new Promise(resolve => ctx.daemon.once('exit', resolve));
    ctx.kill = () => ctx.daemon.exitCode === null && ctx.daemon.kill('SIGKILL');
    process.on('exit', ctx.kill);
    assert.ok(await until(() => fs.existsSync(path.join(ctx.home, 'daemon.json')), 30000), `the daemon did not start:\n${ctx.daemonOut}`);
    // The adapter starts the session's turn itself: what it is sent stays in the session's inbox meanwhile.
    ctx.host = await createHarness({ harness: 'held-e2e', agentName: AGENT, home: ctx.home, autoStart: false, caps: { tools: 'native', library: 'own' }, wake: () => 'held' });
    await ctx.host.ready();
    await ctx.host.attach({ ...caller(), title: 'Held chat', status: 'idle' });
    ctx.browser = await launch({ width: 1280, height: 800 });
  });

  after(async () => {
    await ctx.browser?.close();
    ctx.host?.close();
    if (ctx.daemon?.exitCode === null) {
      ctx.daemon.kill('SIGTERM');
      await Promise.race([ctx.exited, sleep(10000)]);
    }
    ctx.kill?.();
    if (ctx.kill) process.off('exit', ctx.kill);
    removeTmp();
  });

  it('(a) is queued, (b) sent once the turn takes it, (c) and done when the turn ends, with no claim on the board', { timeout: 120000 }, async () => {
    const made = await call({ action: 'publish', type_url: 'open-artifacts://type/whiteboard', title: 'Held board', open: 'never' });
    const note = { type: 'note', x: 0, y: 0, text: 'Ship on Tuesday', color: 'yellow' };
    await call({ action: 'publish', url: made.url, files: { 'db/board/meta.json': JSON.stringify({ v: 1, title: 'Held board', order: ['n1'] }), 'db/elements/n1.json': JSON.stringify(note) } });
    const opened = await call({ action: 'open', url: made.url });
    const page = await ctx.browser.load(opened.view_url, { ready: "document.querySelector('iframe')" });
    try {
      assert.ok(await until(async () => (await onBoard(page, `Boolean(document.querySelector('[aria-label="Board tools"]'))`)) === true, 30000), 'the board did not open');
      await clickOnBoard(page, `[...document.querySelectorAll('button')].find(b => /^Ask /.test(b.textContent.trim()))`, 'the Ask button');
      const field = `document.querySelector('textarea[aria-label^="Request for"]')`;
      assert.ok(await until(async () => (await onBoard(page, `Boolean(${field} && !${field}.disabled)`)) === true, 15000), 'the Ask panel did not open');
      await clickOnBoard(page, field, 'the request field');
      await page.cdp('Input.insertText', { text: WORDS });
      await page.press('Enter');

      // (a) The adapter held it: it waits in the session's inbox.
      assert.ok(await until(async () => (await askStatus(page)) === 'queued', 15000), `the request is ${await askStatus(page)}, not queued`);

      // (b) The session's turn starts, and its first tool call takes what waited.
      await ctx.host.status(caller(), 'running');
      const taken = await ctx.host.call('Artifact', { action: 'list' }, caller());
      assert.equal(taken.error, undefined, JSON.stringify(taken.error));
      assert.ok(JSON.stringify(taken).includes(WORDS), 'the tool call did not hand over the request');
      assert.ok(await until(async () => (await askStatus(page)) === 'delivered', 15000), `the request is ${await askStatus(page)} after the session took it`);
      const says = line => onBoard(page, `document.querySelector('[aria-label="Requests to the agent"]')?.innerText.includes(${JSON.stringify(line)})`);
      assert.ok(await says('Sent to the agent'), 'the row does not say Sent to the agent');
      await call({ action: 'call', url: made.url, name: 'asking' });
      assert.ok(await until(() => says('The agent needs you in the chat.'), 15000), 'the row did not ask for a reply');
      const badge = () => onBoard(page, `document.querySelector('[data-wb-ask]')?.getAttribute('data-wb-ask-notice')`);
      assert.equal(await badge(), 'question');
      assert.equal(await askStatus(page), 'delivered', 'asking does not change the request status');
      await call({ action: 'call', url: made.url, name: 'asking', args: { done: true } });
      assert.ok(await until(() => says('Sent to the agent'), 15000), 'the row still asks for a reply');

      // (c) The turn ends with no claim written: the request is done.
      await ctx.host.status(caller(), 'idle');
      assert.ok(await until(async () => await badge() === 'reply', 10000), 'the Ask button announces a new reply');
      assert.equal(await onBoard(page, `document.querySelector('[data-wb-ask]')?.getAttribute('aria-label')`), 'Ask Holder, new reply');
      assert.ok(await until(async () => ['done', undefined].includes(await askStatus(page)), 15000), `the request is ${await askStatus(page)} after the turn`);
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });
});
