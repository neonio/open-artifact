// The Shell's word on an owner session that its app's hooks alone tell the daemon of (no adapter, no nudge): a real
// daemon (`open-artifacts daemon run`, from source, a temporary OPEN_ARTIFACTS_HOME on a free port) with the built Page
// type, in the Shell, in Chrome. The session is WorkBuddy's; its hooks run through the command line
// (`open-artifacts hook --harness workbuddy`), as WorkBuddy runs them.
//
// Issue #144: with WorkBuddy, the artifact's page said "Offline" (the Ask pane: "The session is offline") all along,
// while the task worked and the comments it was sent reached it. Only an adapter's connection counted as online, and
// WorkBuddy, like every app that runs on hooks, has none.
//
//  (a) The session made the artifact, but no hook of it ran yet: Offline.
//  (b) Its `SessionStart` hook runs: Idle, "WorkBuddy is idle", with no reload.
//  (c) A turn starts (`UserPromptSubmit`) and works on the artifact: Working. It ends (`Stop`): Idle.
//  (d) Nothing is heard of it for the time a session counts as gone (`OPEN_ARTIFACTS_OWNER_GONE_MS`): Offline again,
//      with no reload.
//
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch } from './lib/browser.mjs';
import { until } from './lib/http.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir, typePath } from './lib/target.mjs';

const CLI = path.join(repoRoot, 'packages', 'daemon', 'src', 'bin', 'open-artifacts.ts');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const HARNESS = 'workbuddy';
const SESSION = 'wb-presence-1';
/** How long a session not heard of still counts as there, ms: long enough for (b) and (c), short for (d). */
const GONE_MS = 20000;

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  // A Page has no server, so nothing of it is built: its folder is enough.
  if (!fs.existsSync(path.join(typePath('page'), 'artifact-type.json'))) return `page is not in ${typePath('page')}`;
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

const PANE = `document.querySelector('aside[aria-label^="Ask "]')`;
const ASK_BUTTON = `[...document.querySelectorAll('header button')].find(b => /^Ask /.test(b.textContent.trim()))`;

/** What the Ask pane says of the owner: the badge's word beside the agent's name, and the line under it. */
const said = page =>
  page.evaluate(`(() => {
    const aside = ${PANE};
    if (!aside) return null;
    const header = aside.firstElementChild;
    return {
      badge: header?.querySelector(':scope > span:not(:first-child)')?.innerText.trim() ?? '',
      state: aside.querySelector('p.font-medium')?.innerText.trim() ?? '',
    };
  })()`);

/**
 * Clicks `element` (an expression in the Shell's page) with the real mouse, once it holds still: the Ask pane opening
 * moves what is beside the artifact's frame, and a press where it was a moment ago lands in the frame.
 */
async function click(page, element, what) {
  const centre = () => page.evaluate(`(() => { const b = (${element})?.getBoundingClientRect(); return b?.width ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null; })()`);
  let at = null;
  assert.ok(
    await until(async () => {
      const first = await centre();
      await sleep(200);
      at = await centre();
      return first && at && first.x === at.x && first.y === at.y;
    }, 15000),
    `nothing to click, or it never held still: ${what}`,
  );
  await page.click(at.x, at.y);
}

describe("the Shell's word on a session that runs on hooks", { skip: skip() }, () => {
  const ctx = {};

  /** Runs `open-artifacts hook <event> --harness workbuddy` as WorkBuddy does: its input on stdin, its variables set. */
  const hook = (event, input = {}) => {
    const run = spawnSync(process.execPath, [CLI, 'hook', event, '--harness', HARNESS], {
      env: { ...ctx.env, CODEBUDDY_SESSION_ID: SESSION, CODEBUDDY_PROJECT_DIR: ctx.workspace },
      cwd: ctx.workspace,
      input: JSON.stringify({ session_id: SESSION, cwd: ctx.workspace, hook_event_name: event, ...input }),
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.equal(run.status, 0, `hook ${event}: ${run.stderr}`);
  };

  /** An Artifact tool call as the session (`tools.call`, as the command line makes it). */
  const call = async args => {
    const daemon = JSON.parse(fs.readFileSync(path.join(ctx.home, 'daemon.json'), 'utf8'));
    const res = await fetch(`${daemon.url}/api/open-artifacts.tools.call`, {
      method: 'POST',
      headers: { authorization: `Bearer ${daemon.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Artifact', arguments: args, caller: { harness: HARNESS, session: SESSION, workspace: ctx.workspace } }),
    });
    const result = await res.json();
    assert.equal(result.error, undefined, `${args.action}: ${JSON.stringify(result.error)}`);
    return result;
  };

  /** Waits for the Ask pane to say `badge` (and `state`, when given), with no reload. */
  const shows = async (page, badge, state, ms = 15000) => {
    assert.ok(
      await until(async () => {
        const now = await said(page);
        return now?.badge === badge && (state === undefined || now.state === state);
      }, ms),
      `the Ask pane does not say ${badge}${state ? ` / ${state}` : ''}: ${JSON.stringify(await said(page))}`,
    );
  };

  before(async () => {
    const root = tmpDir('shell-hook-presence');
    ctx.home = path.join(root, 'home');
    ctx.workspace = path.join(root, 'work');
    const builtin = path.join(root, 'builtin');
    const user = path.join(root, 'user');
    for (const dir of [builtin, ctx.workspace, user]) fs.mkdirSync(dir, { recursive: true });
    fs.cpSync(typePath('page'), path.join(builtin, 'page'), { recursive: true });
    ctx.env = {
      ...process.env,
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_USER_TYPES: user,
      OPEN_ARTIFACTS_BUILTIN_TYPES: builtin,
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_IDLE_MS: '0',
      OPEN_ARTIFACTS_OWNER_GONE_MS: String(GONE_MS),
    };
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_DAEMON_BIN', 'CODEBUDDY_SESSION_ID', 'CODEBUDDY_PROJECT_DIR', 'CODEBUDDY_PLUGIN_ROOT']) delete ctx.env[name];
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
    if (ctx.daemon?.exitCode === null) {
      ctx.daemon.kill('SIGTERM');
      await Promise.race([ctx.exited, sleep(10000)]);
    }
    ctx.kill?.();
    if (ctx.kill) process.off('exit', ctx.kill);
    removeTmp();
  });

  it('(a) Offline before any hook, (b) Idle once a hook saw it, (c) Working in a turn on it, then Idle, (d) Offline when not heard of', { timeout: 120000 }, async () => {
    const made = await call({ action: 'publish', type_url: 'open-artifacts://type/page', title: 'Task page', open: 'never' });
    const page = await ctx.browser.load(made.view_url, { ready: `Boolean(${ASK_BUTTON})` });
    try {
      await click(page, ASK_BUTTON, 'the Ask button');
      assert.ok(await until(() => page.evaluate(`Boolean(${PANE})`), 15000), 'the Ask pane did not open');

      // (a) The daemon has not heard of the session from its app.
      await shows(page, 'Offline', 'The session is offline');

      // (b) WorkBuddy runs SessionStart at the start of each turn: the task is there.
      hook('SessionStart', { source: 'startup', transcript_path: '' });
      await shows(page, 'Idle', 'WorkBuddy is idle');

      // (c) A turn starts and works on the artifact, then ends.
      hook('UserPromptSubmit', { prompt: 'Give the page a title' });
      await call({ action: 'read', url: made.url });
      await shows(page, 'Working');
      hook('Stop', { stop_hook_active: false, last_assistant_message: 'Done.' });
      await shows(page, 'Idle', 'WorkBuddy is idle');

      // (d) Heard of last at Stop: once GONE_MS has passed, the daemon's sweep (every 5 s) says it changed.
      await shows(page, 'Offline', 'The session is offline', GONE_MS + 15000);
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });
});
