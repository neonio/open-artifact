// An agent's page in Orca, where this computer's browser does not open it (a Remote Orca Server has no screen): a real
// daemon (`open-artifacts daemon run`, from source) with `OPEN_ARTIFACTS_BROWSER=orca`, the value that asks for this on
// a computer with a screen too, and `OPEN_ARTIFACTS_ORCA` naming a stand-in for Orca's command line. The stand-in keeps
// its arguments, its folder and the `ORCA_*` variables it was run with, and answers as Orca does (`--json`
// envelopes). The agent is the `open-artifacts` command line run in its folder as a Claude Code session would
// (`artifact '{…}' --harness claude-code`). `note` is a static user type, so nothing has to be built. Skipped on
// Windows: the stand-in is a `#!` script.
//
//  (a) `Artifact open`: Orca lists no tab of the artifact, so `tab create --url <view_url> --worktree active --json
//      --focus` opens one, run in the agent's folder, and the result says `opened_in: "orca"`. The daemon was started
//      with a stale `ORCA_WORKTREE_ID` and `ORCA_CLI_CWD` (from the terminal that started it): neither reached Orca's
//      command line; `ORCA_USER_DATA_PATH` did.
//  (b) The same artifact again: Orca lists its tab, so `tab switch --page <id> --worktree active --json --focus` brings
//      it to the front, and no second tab is opened.
//  (c) `OPEN_ARTIFACTS_BROWSER=none` (a second daemon): nothing opens by itself. The stand-in is never run, and the
//      agent gets the link.
//
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { until } from './lib/http.mjs';
import { repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 120000 };
const CLI = path.join(repoRoot, 'packages', 'daemon', 'src', 'bin', 'open-artifacts.ts');
const skip = process.platform === 'win32' ? 'the stand-in for Orca is a #! script' : false;

/** A TCP port nobody listens on now. */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

describe("an agent's page in Orca, where the browser does not open it", { skip }, () => {
  const ctx = { daemons: [] };

  /** What the stand-in was run with, in order. */
  const runs = () =>
    fs.existsSync(ctx.ran)
      ? fs.readFileSync(ctx.ran, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
      : [];

  /** A real daemon in a home of its own, with `env` over the suite's; answers the env its command line runs with. */
  async function startDaemon(label, env) {
    const root = tmpDir(`orca-${label}`);
    const home = path.join(root, 'home');
    const port = await freePort();
    const daemonEnv = { ...ctx.env, OPEN_ARTIFACTS_HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(root, 'type-servers'), ...env };
    const daemon = { log: '' };
    daemon.proc = spawn(process.execPath, [CLI, 'daemon', 'run', '--port', String(port)], { env: daemonEnv, cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    daemon.proc.stdout.on('data', chunk => (daemon.log += chunk));
    daemon.proc.stderr.on('data', chunk => (daemon.log += chunk));
    daemon.stop = () => daemon.proc.exitCode === null && daemon.proc.kill('SIGKILL');
    process.on('exit', daemon.stop);
    ctx.daemons.push(daemon);
    assert.ok(await until(() => fs.existsSync(path.join(home, 'daemon.json')), 30000), `the daemon did not start:\n${daemon.log}`);
    // The agent's command line reaches this daemon, without the daemon's stale Orca variables.
    return { ...ctx.env, OPEN_ARTIFACTS_HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(root, 'type-servers') };
  }

  /** An `Artifact` call from the Claude Code session working in the workspace. */
  const artifact = (env, args) => {
    const r = spawnSync(process.execPath, [CLI, 'artifact', JSON.stringify(args), '--session', 'orca-e2e', '--harness', 'claude-code'], { cwd: ctx.workspace, env, encoding: 'utf8', timeout: 60000 });
    try {
      return JSON.parse(r.stdout);
    } catch {
      assert.fail(`artifact ${JSON.stringify(args)}: ${r.stdout}${r.stderr}`);
    }
  };
  const make = (env, title) => {
    const made = artifact(env, { action: 'publish', type_url: 'open-artifacts://type/note', title, open: 'never' });
    assert.equal(made.error, undefined, JSON.stringify(made.error));
    return made;
  };

  before(async () => {
    const root = tmpDir('orca-open');
    const types = path.join(root, 'types');
    const note = path.join(types, 'note');
    fs.mkdirSync(note, { recursive: true });
    fs.writeFileSync(path.join(note, 'artifact-type.json'), JSON.stringify({ name: 'Note', description: 'A one-page note as a local HTML file.', when: 'The person wants a short note.' }));
    fs.writeFileSync(path.join(note, 'index.html'), '<!doctype html><meta charset="utf-8"><title>note</title><h1>A note</h1>\n');
    ctx.workspace = path.join(root, 'work');
    fs.mkdirSync(ctx.workspace);
    const userHome = path.join(root, 'user-home');
    fs.mkdirSync(userHome);

    // The stand-in for Orca's command line. Its tabs: one of another daemon's artifact, and those it opened.
    ctx.ran = path.join(root, 'orca-ran.jsonl');
    const tabs = path.join(root, 'orca-tabs.json');
    ctx.script = path.join(root, 'orca');
    fs.writeFileSync(
      ctx.script,
      `#!${process.execPath}\n` +
        `const fs = require('node:fs');\n` +
        `const args = process.argv.slice(2);\n` +
        `const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith('ORCA_')));\n` +
        `fs.appendFileSync(${JSON.stringify(ctx.ran)}, JSON.stringify({ args, cwd: process.cwd(), env }) + '\\n');\n` +
        `const tabs = fs.existsSync(${JSON.stringify(tabs)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(tabs)}, 'utf8')) : [{ url: 'http://127.0.0.1:1/a/art_elsewhere', browserPageId: 'page-elsewhere' }];\n` +
        `const value = (flag) => args[args.indexOf(flag) + 1];\n` +
        `const say = (v) => console.log(JSON.stringify(v));\n` +
        `if (args[0] === 'tab' && args[1] === 'list') say({ ok: true, result: { tabs } });\n` +
        `else if (args[0] === 'tab' && args[1] === 'create') {\n` +
        `  const tab = { url: value('--url'), browserPageId: 'page-' + tabs.length };\n` +
        `  fs.writeFileSync(${JSON.stringify(tabs)}, JSON.stringify([...tabs, tab]));\n` +
        `  say({ ok: true, result: { tab } });\n` +
        `} else if (args[0] === 'tab' && args[1] === 'switch') say({ ok: true, result: { tab: tabs.find((t) => t.browserPageId === value('--page')) } });\n` +
        `else { say({ ok: false, error: { code: 'invalid_argument', message: 'unknown command: ' + args.join(' ') } }); process.exit(1); }\n`,
      { mode: 0o755 },
    );

    ctx.env = {
      ...process.env,
      HOME: userHome,
      USERPROFILE: userHome,
      OPEN_ARTIFACTS_USER_TYPES: types,
      OPEN_ARTIFACTS_IDLE_MS: '0',
      OPEN_ARTIFACTS_ORCA: ctx.script,
      OPEN_ARTIFACTS_DESKTOP_LAUNCH: 'off',
    };
    for (const name of [
      'OPEN_ARTIFACTS_BROWSER',
      'OPEN_ARTIFACTS_WORKSPACE_FOLDERS_ONLY',
      'OPEN_ARTIFACTS_EXTRA_TYPES',
      'OPEN_ARTIFACTS_SHELL_DIR',
      'OPEN_ARTIFACTS_HOME_DIR',
      'OPEN_ARTIFACTS_REMOTE',
      'OPEN_ARTIFACTS_REMOTE_TOKEN',
      'OPEN_ARTIFACTS_HARNESS',
      'OPEN_ARTIFACTS_SESSION',
      'OPEN_ARTIFACTS_PORT',
    ])
      delete ctx.env[name];
    for (const name of Object.keys(ctx.env)) if (name.startsWith('ORCA_')) delete ctx.env[name];

    // Started from an agent's Orca terminal: that terminal's variables, which would send the tab elsewhere.
    ctx.orcaEnv = await startDaemon('daemon', {
      OPEN_ARTIFACTS_BROWSER: 'orca',
      ORCA_WORKTREE_ID: 'stale-worktree',
      ORCA_CLI_CWD: '/',
      ORCA_PANE_KEY: 'stale-pane',
      ORCA_USER_DATA_PATH: path.join(root, 'orca-data'),
    });
    ctx.orcaData = path.join(root, 'orca-data');
  });

  after(async () => {
    for (const daemon of ctx.daemons) {
      if (daemon.proc.exitCode === null) {
        const exited = new Promise(resolve => daemon.proc.once('exit', resolve));
        daemon.proc.kill('SIGTERM');
        await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 5000))]);
      }
      daemon.stop();
    }
  });

  it("(a) Artifact open: a new tab in the Orca workspace that holds the agent's folder, without the daemon's stale Orca variables", T, () => {
    const made = make(ctx.orcaEnv, 'Server notes');
    ctx.made = made;
    const opened = artifact(ctx.orcaEnv, { action: 'open', url: made.url });
    assert.equal(opened.error, undefined, JSON.stringify(opened.error));
    assert.equal(opened.opened, true, JSON.stringify(opened));
    assert.equal(opened.opened_in, 'orca');
    assert.match(opened.view_url, /^http:\/\/127\.0\.0\.1:\d+\/a\/art_/);
    const tabRuns = runs().filter(r => r.args[0] === 'tab');
    assert.deepEqual(tabRuns.map(r => r.args), [
      ['tab', 'list', '--worktree', 'active', '--json'],
      ['tab', 'create', '--url', opened.view_url, '--worktree', 'active', '--json', '--focus'],
    ]);
    for (const run of tabRuns) {
      assert.equal(run.cwd, ctx.workspace, 'run in the agent\'s folder');
      assert.deepEqual(run.env, { ORCA_USER_DATA_PATH: ctx.orcaData }, 'only which Orca reaches the command line');
    }
  });

  it('(b) the same artifact again: its tab comes to the front, and no second tab is opened', T, () => {
    const before = runs().length;
    const opened = artifact(ctx.orcaEnv, { action: 'open', url: ctx.made.url });
    assert.equal(opened.opened_in, 'orca', JSON.stringify(opened));
    assert.deepEqual(
      runs().slice(before).map(r => r.args),
      [
        ['tab', 'list', '--worktree', 'active', '--json'],
        ['tab', 'switch', '--page', 'page-1', '--worktree', 'active', '--json', '--focus'],
      ],
    );
  });

  it('(c) OPEN_ARTIFACTS_BROWSER=none: nothing opens by itself, Orca is never asked, and the agent gets the link', T, async () => {
    const env = await startDaemon('none', { OPEN_ARTIFACTS_BROWSER: 'none' });
    const made = make(env, 'Quiet notes');
    const before = runs().length;
    const opened = artifact(env, { action: 'open', url: made.url });
    assert.equal(opened.opened, false, JSON.stringify(opened));
    assert.equal(opened.opened_in, undefined);
    assert.match(String(opened.next), /Give the person this link/);
    assert.equal(runs().length, before, 'the stand-in was not run');
  });
});
