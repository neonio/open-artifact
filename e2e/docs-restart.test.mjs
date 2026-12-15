// A doc left open in the Shell while the daemon restarts, on a real daemon (`open-artifacts daemon run`, from source, a
// temporary OPEN_ARTIFACTS_HOME on a free port) with the built Docs type, in Chrome.
//
// The restarted daemon starts the Docs server again on its old port, but that server does not have the old page open:
// it answers the page's calls with `not_found`. Before, the page took that for a server it could not reach and kept
// sending, saying "Some edits aren't saved. They're only on this page, so keep it open." although they would never be
// saved there. Now the page says it is out of date and offers a reload; the reload opens the doc again (the Shell asks
// for its new address), and the edits typed after the restart, kept in the browser, are saved.
//
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createHarness, readDaemon } from '@openartifactsai/harness-kit';
import { findChrome, launch } from './lib/browser.mjs';
import { until } from './lib/http.mjs';
import { browserOff, removeTmp, repoRoot, skipFor, tmpDir, typePath } from './lib/target.mjs';

const T = { timeout: 120000 };
const CLI = path.join(repoRoot, 'packages', 'daemon', 'src', 'bin', 'open-artifacts.ts');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  const missing = skipFor('docs');
  if (missing) return missing;
  return fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'shell', 'index.html')) ? false : 'the Shell is not built (npm run build)';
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

/** `expression` in the framed doc page (the frame where it is not undefined). */
const framed = async (page, expression) => (await page.evaluateAll(expression).catch(() => [])).find(v => v !== undefined && v !== null);

/** Where the Shell draws its frame. */
const frameOrigin = page => page.evaluate("(() => { const r = document.querySelector('iframe').getBoundingClientRect(); return [r.x, r.y]; })()");

/** Clicks the middle of `element` in the framed doc page. */
async function clickFramed(page, element) {
  let point;
  assert.ok(await until(async () => (point = await framed(page, `(() => { const r = (${element})?.getBoundingClientRect(); return r?.width ? [r.x + r.width / 2, r.y + r.height / 2] : undefined; })()`)), 10000), 'Missing: ' + element);
  const [fx, fy] = await frameOrigin(page);
  await page.click(fx + point[0], fy + point[1]);
}

const BANNER = "document.querySelector('[data-testid=\"save-banner\"]')";

describe('a doc open in the Shell while the daemon restarts', { skip: skip() }, () => {
  const ctx = {};
  const caller = () => ({ session: 'restart-1', workspace: ctx.workspace });
  const call = async args => {
    const result = await ctx.host.call('Artifact', args, caller());
    assert.equal(result.error, undefined, `${args.action} ${args.name ?? ''}: ${JSON.stringify(result.error)}`);
    return result;
  };
  /** The Docs server's address as the type list shows it. */
  const docsServer = async () => {
    const state = await readDaemon(ctx.home);
    const listed = await (await fetch(`${state.url}/api/open-artifacts.types`, { headers: { authorization: `Bearer ${state.token}` } })).json();
    return listed.types.find(t => t.id === 'docs')?.server?.url ?? null;
  };
  /** The doc's first tab as markdown, as its server reads it. */
  const docText = async url => {
    const [file] = (await call({ action: 'call', url, name: 'read', args: { call: {} } })).files;
    return JSON.stringify(await call({ action: 'call', url, name: 'read', args: { call: { ref: { object: 'node', id: file.id }, payload: { kind: 'markdown' } } } }));
  };

  async function startDaemon() {
    ctx.daemonOut = '';
    ctx.daemon = spawn(process.execPath, [CLI, 'daemon', 'run', '--port', String(ctx.port)], { env: ctx.env, cwd: ctx.workspace, stdio: ['ignore', 'pipe', 'pipe'] });
    ctx.daemon.stdout.on('data', chunk => (ctx.daemonOut += chunk));
    ctx.daemon.stderr.on('data', chunk => (ctx.daemonOut += chunk));
    ctx.exited = new Promise(resolve => ctx.daemon.once('exit', resolve));
    assert.ok(await until(() => fs.existsSync(path.join(ctx.home, 'daemon.json')), 30000), `the daemon did not start:\n${ctx.daemonOut}`);
    ctx.host = await createHarness({ harness: 'restart-e2e', agentName: 'Restarter', home: ctx.home, autoStart: false, caps: { tools: 'native', library: 'own' }, wake: () => 'queued' });
    await ctx.host.ready();
    await ctx.host.attach({ ...caller(), title: 'Restart chat', status: 'idle' });
  }

  async function stopDaemon() {
    ctx.host?.close();
    if (ctx.daemon?.exitCode === null) {
      ctx.daemon.kill('SIGTERM');
      await Promise.race([ctx.exited, sleep(10000)]);
    }
    if (ctx.daemon?.exitCode === null) ctx.daemon.kill('SIGKILL');
  }

  before(async () => {
    const root = tmpDir('docs-restart');
    ctx.home = path.join(root, 'home');
    ctx.workspace = path.join(root, 'work');
    const builtin = path.join(root, 'builtin');
    const user = path.join(root, 'user');
    for (const dir of [builtin, ctx.workspace, user]) fs.mkdirSync(dir, { recursive: true });
    fs.cpSync(typePath('docs'), path.join(builtin, 'docs'), { recursive: true });
    ctx.env = {
      ...process.env,
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_USER_TYPES: user,
      OPEN_ARTIFACTS_BUILTIN_TYPES: builtin,
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_IDLE_MS: '0',
    };
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_DAEMON_BIN']) delete ctx.env[name];
    ctx.port = await freePort();
    ctx.kill = () => ctx.daemon?.exitCode === null && ctx.daemon.kill('SIGKILL');
    process.on('exit', ctx.kill);
    await startDaemon();
    ctx.browser = await launch({ width: 1280, height: 800 });
  });

  after(async () => {
    await ctx.browser?.close();
    await stopDaemon();
    if (ctx.kill) process.off('exit', ctx.kill);
    removeTmp();
  });

  /**
   * Opens a new doc in the Shell, restarts the daemon under it, and types into the old page: after the restart, or
   * (`whileDown`) while the daemon is down, so the page is still waiting out its retries when the server comes back.
   * The page says it is out of date, and its Reload saves what was typed, once.
   */
  async function restartUnder(title, typed, whileDown) {
    const made = await call({ action: 'publish', type_url: 'open-artifacts://type/docs', title, open: 'never' });
    const created = await call({ action: 'call', url: made.url, name: 'create', args: { call: { name: title, doc: { markdown: `# ${title}\n\nWritten before the restart.` } } } });
    assert.equal(created.ok, true, JSON.stringify(created).slice(0, 500));
    const opened = await call({ action: 'open', url: made.url });
    const before = await docsServer();
    assert.ok(before, 'the Docs server is up');
    // The old page's calls fail while the daemon is down, and are refused after: those requests fail, as they should.
    const page = await ctx.browser.load(opened.view_url, { ready: "document.querySelector('iframe')", ignore: [/Failed to fetch|net::ERR_|ERR_CONNECTION_REFUSED|\/_api\/|status of 404|\/favicon\.ico$/] });
    const type = async () => {
      await clickFramed(page, "[...document.querySelectorAll('.doc-text p')].at(-1)");
      await page.press('End');
      // After a restart the server can reject the first keystroke and lock the page before the next one.
      // Commit the whole phrase as one browser edit. While offline we can exercise a queue of individual keys.
      if (whileDown) await page.type(` ${typed}`);
      else await page.cdp('Input.insertText', { text: ` ${typed}` });
    };
    try {
      assert.ok(await until(() => framed(page, "document.querySelector('.doc-text')?.innerText.includes('Written before the restart.') || undefined"), 20000), 'the doc did not show');

      await stopDaemon();
      if (whileDown) {
        await type();
        assert.ok(await until(() => framed(page, `${BANNER}?.dataset.kind === 'unsaved' || undefined`), 10000), 'the page did not say its edits wait');
        // Long enough for its retries to wait several seconds each.
        await sleep(6000);
      }
      await startDaemon();
      // A call on the doc starts its server again, on the port it had.
      assert.match(await docText(made.url), /Written before the restart\./);
      assert.equal(await docsServer(), before, 'the Docs server came back on its old port');
      if (!whileDown) await type();

      const shows = () => framed(page, `document.querySelector('.doc-text') ? (${BANNER}?.dataset.kind ?? 'no banner') : undefined`);
      assert.ok(await until(() => framed(page, `${BANNER}?.dataset.kind === 'outdated' || undefined`), 5000), `the page did not say it is out of date (it shows ${await shows()})`);
      const words = await framed(page, `${BANNER}?.innerText`);
      assert.match(words, /This page is out of date, so it can’t save/);
      assert.doesNotMatch(words, /keep it open/);
      assert.equal(await framed(page, "document.querySelector('.doc-text')?.isContentEditable ? 'editable' : 'not editable'"), 'not editable', 'nothing more is typed into a page that can’t save');
      const draft = await framed(page, "document.querySelector('.doc-text')?.innerText");
      assert.ok(draft?.includes(typed), `the old page stopped editing before accepting the full draft: ${draft}`);
      await page.type('x');
      assert.equal(await framed(page, "document.querySelector('.doc-text')?.innerText"), draft, 'the locked page refused a further keystroke');
      assert.ok(!(await docText(made.url)).includes(typed), 'nothing was saved yet');

      await clickFramed(page, `[...${BANNER}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Reload')`);
      assert.ok(await until(async () => (await docText(made.url)).includes(typed), 20000), 'the reloaded page did not save what was typed');
      assert.ok(await until(() => framed(page, `!${BANNER} && document.querySelector('.doc-text')?.innerText.includes(${JSON.stringify(typed)}) || undefined`), 20000), 'the reloaded page does not show it, or still has a banner');
      assert.equal((await docText(made.url)).split(typed).length, 2, 'saved once');
    } finally {
      await page.close();
    }
  }

  it('typed after the restart: the page says it is out of date instead of "keep it open", and its Reload saves it', T, async () => {
    await restartUnder('Restart notes', 'Typed after the restart.', false);
  });

  it('typed while the daemon was down: the page says it is out of date soon after the daemon is back, and its Reload saves it', T, async () => {
    await restartUnder('Outage notes', 'Typed while it was down.', true);
  });
});
