// An idle agent in an Orca terminal woken by the daemon itself, as on a Remote Orca Server, where no Orca plugin runs:
// a real daemon (`open-artifacts daemon run`, from source) with `OPEN_ARTIFACTS_ORCA` naming a stand-in for Orca's
// command line. The stand-in answers `worktree ps --json` with one agent row, for the pane the hook named, whose state
// it reads from a file the test writes (`working`, then `done`), and keeps every run: its arguments, its folder and the
// `ORCA_*` variables it got. The agent is a Cursor session: its hooks are `open-artifacts hook <event> --harness
// cursor` run in its folder with `ORCA_PANE_KEY` set, as in an Orca terminal, and it owns a `note` artifact (a static
// user type, so nothing has to be built). macOS and Windows always have a screen, so the person turns waking on first
// (`config set orca.wakeIdleAgents on`). Skipped on Windows: the stand-in is a `#!` script.
//
//  (a) The person turns it on with `open-artifacts config set`; `config get` reads it back.
//  (b) A request from the page lands in the session's inbox. While the agent is `working` nothing is typed; once it is
//      `done`, the fixed line is typed once into its terminal (`terminal send --terminal <its address> --text <line>
//      --enter --json`), run in the agent's folder without the daemon's stale Orca variables. Waiting longer types no
//      second line.
//  (c) The hook of the turn that line starts takes the request: the daemon stops reading Orca's agents, and nothing
//      more is typed.
//
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { api, readDaemon } from '@openartifactsai/harness-kit';
import { until } from './lib/http.mjs';
import { repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 120000 };
const CLI = path.join(repoRoot, 'packages', 'daemon', 'src', 'bin', 'open-artifacts.ts');
const skip = process.platform === 'win32' ? 'the stand-in for Orca is a #! script' : false;
const PANE = 'tab-e2e:0f1e2d3c-4b5a-4968-8776-655443322110';
const LINE = 'Open Artifacts: new messages from an artifact page are waiting. Handle them.';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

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

describe('an idle agent in an Orca terminal, woken by the daemon', { skip }, () => {
  const ctx = {};

  /** What the stand-in was run with, in order. */
  const runs = () =>
    fs.existsSync(ctx.ran)
      ? fs.readFileSync(ctx.ran, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
      : [];
  const ps = () => runs().filter(r => r.args[0] === 'worktree');
  const sends = () => runs().filter(r => r.args[0] === 'terminal');
  const daemonLog = () => fs.readFileSync(path.join(ctx.home, 'logs', 'daemon.log'), 'utf8');
  /** The agent's state as the stand-in reports it. */
  const agentIs = (state, startedAgoMs = 0) => fs.writeFileSync(ctx.state, JSON.stringify({ state, stateStartedAt: Date.now() - startedAgoMs }));

  /** The `open-artifacts` command line, as the person or the agent runs it in the agent's folder. */
  const cli = (args, { env = {}, input = '' } = {}) => {
    const r = spawnSync(process.execPath, [CLI, ...args], { cwd: ctx.workspace, env: { ...ctx.env, ...env }, input, encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    return r.stdout;
  };
  /** One of the Cursor session's hooks, in its Orca terminal. */
  const hook = event => cli(['hook', event, '--harness', 'cursor'], { env: { ORCA_PANE_KEY: PANE }, input: JSON.stringify({ conversation_id: 'cursor-e2e', workspace_roots: [ctx.workspace] }) });

  before(async () => {
    const root = tmpDir('orca-wake');
    const types = path.join(root, 'types');
    const note = path.join(types, 'note');
    fs.mkdirSync(note, { recursive: true });
    fs.writeFileSync(path.join(note, 'artifact-type.json'), JSON.stringify({ name: 'Note', description: 'A one-page note as a local HTML file.', when: 'The person wants a short note.' }));
    fs.writeFileSync(path.join(note, 'index.html'), '<!doctype html><meta charset="utf-8"><title>note</title><h1>A note</h1>\n');
    ctx.workspace = path.join(root, 'work');
    fs.mkdirSync(ctx.workspace);
    const userHome = path.join(root, 'user-home');
    fs.mkdirSync(userHome);
    ctx.home = path.join(root, 'home');
    ctx.orcaData = path.join(root, 'orca-data');

    // The stand-in for Orca's command line: one agent, in the pane the hook names.
    ctx.ran = path.join(root, 'orca-ran.jsonl');
    ctx.state = path.join(root, 'orca-agent.json');
    ctx.script = path.join(root, 'orca');
    fs.writeFileSync(
      ctx.script,
      `#!${process.execPath}\n` +
        `const fs = require('node:fs');\n` +
        `const args = process.argv.slice(2);\n` +
        `const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith('ORCA_')));\n` +
        `fs.appendFileSync(${JSON.stringify(ctx.ran)}, JSON.stringify({ args, cwd: process.cwd(), env }) + '\\n');\n` +
        `const say = (v) => console.log(JSON.stringify(v));\n` +
        `if (args[0] === 'worktree' && args[1] === 'ps') {\n` +
        `  const agent = JSON.parse(fs.readFileSync(${JSON.stringify(ctx.state)}, 'utf8'));\n` +
        `  say({ ok: true, result: { worktrees: [{ path: ${JSON.stringify(ctx.workspace)}, agents: [{ paneKey: ${JSON.stringify(PANE)}, address: 'term_e2e', agentType: 'cursor', hasLivePty: true, agentWait: null, ...agent }] }], totalCount: 1, truncated: false } });\n` +
        `} else if (args[0] === 'terminal' && args[1] === 'send') say({ ok: true, result: { send: { accepted: true } } });\n` +
        `else { say({ ok: false, error: { code: 'invalid_argument', message: 'unknown command: ' + args.join(' ') } }); process.exit(1); }\n`,
      { mode: 0o755 },
    );
    agentIs('working');

    ctx.env = {
      ...process.env,
      HOME: userHome,
      USERPROFILE: userHome,
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(root, 'type-servers'),
      OPEN_ARTIFACTS_USER_TYPES: types,
      OPEN_ARTIFACTS_IDLE_MS: '0',
      OPEN_ARTIFACTS_ORCA: ctx.script,
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_DESKTOP_LAUNCH: 'off',
      OPEN_ARTIFACTS_APP_HOME: userHome,
    };
    for (const name of [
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

    // Started from another agent's Orca terminal: that terminal's variables, which must not reach Orca's command line.
    const port = await freePort();
    ctx.log = '';
    ctx.daemon = spawn(process.execPath, [CLI, 'daemon', 'run', '--port', String(port)], {
      env: { ...ctx.env, ORCA_PANE_KEY: 'stale:1', ORCA_WORKTREE_ID: 'stale-worktree', ORCA_CLI_CWD: '/', ORCA_USER_DATA_PATH: ctx.orcaData },
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    ctx.daemon.stdout.on('data', chunk => (ctx.log += chunk));
    ctx.daemon.stderr.on('data', chunk => (ctx.log += chunk));
    process.on('exit', () => ctx.daemon.exitCode === null && ctx.daemon.kill('SIGKILL'));
    assert.ok(await until(() => fs.existsSync(path.join(ctx.home, 'daemon.json')), 30000), `the daemon did not start:\n${ctx.log}`);
    ctx.state_ = await readDaemon(ctx.home);
  });

  after(async () => {
    if (ctx.daemon?.exitCode === null) {
      const exited = new Promise(resolve => ctx.daemon.once('exit', resolve));
      ctx.daemon.kill('SIGTERM');
      await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 5000))]);
      if (ctx.daemon.exitCode === null) ctx.daemon.kill('SIGKILL');
    }
  });

  it('(a) the person turns waking on with config set, and config get reads it back', T, () => {
    assert.match(cli(['config', 'set', 'orca.wakeIdleAgents', 'on']), /orca\.wakeIdleAgents = on/);
    assert.equal(cli(['config', 'get', 'orca.wakeIdleAgents']).trim(), 'on');
    assert.equal(cli(['config', 'get', 'orca.wakeLine']).trim(), LINE);
  });

  it('(b) a request from the page: nothing while the agent works; one line once it is idle', T, async () => {
    hook('sessionStart');
    const made = JSON.parse(
      cli(['artifact', JSON.stringify({ action: 'publish', type_url: 'open-artifacts://type/note', title: 'Server notes', open: 'never' }), '--session', 'cursor-e2e', '--harness', 'cursor']),
    );
    assert.equal(made.error, undefined, JSON.stringify(made.error));
    ctx.id = made.url.replace('open-artifacts://artifact/', '');
    const asked = await api(ctx.state_, 'artifacts.ask', { id: ctx.id, text: 'Add a closing line' });
    assert.equal(asked.via, 'inbox');

    // Orca is read while the agent works, and nothing is typed.
    assert.ok(await until(() => ps().length >= 1, 30000), `Orca was not read:\n${daemonLog()}`);
    await sleep(500);
    assert.equal(sends().length, 0, 'nothing typed into a working agent');
    assert.deepEqual(ps()[0].args, ['worktree', 'ps', '--json', '--agent-wait', '--limit', '10000']);

    // Idle for a while now: the line goes in, once.
    agentIs('done', 5000);
    assert.ok(await until(() => sends().length >= 1, 30000), `nothing was typed:\n${daemonLog()}`);
    const [sent] = sends();
    assert.deepEqual(sent.args, ['terminal', 'send', '--terminal', 'term_e2e', '--text', LINE, '--enter', '--json']);
    for (const run of [...ps(), sent]) {
      assert.equal(fs.realpathSync(run.cwd), fs.realpathSync(ctx.workspace), "run in the agent's folder");
      assert.deepEqual(run.env, { ORCA_USER_DATA_PATH: ctx.orcaData }, 'only which Orca reaches the command line');
    }
    assert.match(daemonLog(), /orca wake: typed the wake line for cursor:cursor-e2e/);
    const reads = ps().length;
    await sleep(8000);
    assert.equal(sends().length, 1, 'one line for the request');
    assert.ok(ps().length > reads, 'Orca is still read while the request waits');
  });

  it('(c) the hook of the turn the line started takes the request: no more reading, nothing more typed', T, async () => {
    const answer = JSON.parse(hook('postToolUse'));
    assert.match(answer.additional_context, /Add a closing line/);
    assert.ok(await until(() => daemonLog().includes('orca wake: cursor:cursor-e2e took its messages'), 30000), daemonLog());
    const reads = ps().length;
    await sleep(8000);
    assert.equal(ps().length, reads, 'Orca is not read any more');
    assert.equal(sends().length, 1);
  });
});
