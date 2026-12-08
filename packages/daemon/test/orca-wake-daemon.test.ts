/**
 * Waking an idle agent in an Orca terminal, in the daemon: a hook that names its Orca pane (`orca.pane`) has it kept
 * with the session in `sessions.json`, and a hook that names none clears it. A request from the page that lands in
 * such a session's inbox goes to the Orca waker (a fake Orca here, which sees `terminal send`), not to the profile's
 * nudge; with the pane cleared, or waking turned off by the person (`config set orca.wakeIdleAgents off`), the nudge
 * runs as before.
 */

import { tempDir, until } from './helpers.ts';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { artifactIdOf, LIBRARY_ROUTES, type DaemonState, type SessionRef } from '@openartifactsai/protocol';
import { api, readDaemon } from '../src/client.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';
import type { HostRunResult } from '../src/host-starters.ts';
import { files } from '../src/paths.ts';
import { DEFAULT_WAKE_LINE } from '../src/orca-wake.ts';

let daemon: Daemon;
let state: DaemonState;
const workspace = tempDir('open-artifacts-orca-wake-daemon-ws-');
const PANE = 'tab-9:0f1e2d3c-4b5a-4968-8776-655443322110';
const agent: SessionRef = { harness: 'cursor', session: 'cursor-in-orca', workspace };
const runs: Array<{ command: string; args: string[]; cwd?: string }> = [];
const nudged: Array<{ target: SessionRef; artifactId?: string }> = [];
const ok = (result: unknown): HostRunResult => ({ ok: true, stdout: JSON.stringify({ ok: true, result }) });
const BIN = resolve(import.meta.dirname, '..', 'src', 'bin', 'open-artifacts.ts');

before(async () => {
  const shellDir = tempDir('open-artifacts-shell-');
  writeFileSync(join(shellDir, 'index.html'), '<!doctype html><title>shell</title>');
  daemon = await startDaemon({
    port: 0,
    quiet: true,
    shellDir,
    homeDir: shellDir,
    nudge: (target, payload) => void nudged.push({ target, artifactId: payload.artifactId }),
    orcaWake: {
      program: () => '/opt/orca',
      run: async (command, args, options) => {
        runs.push({ command, args, ...(options.cwd ? { cwd: options.cwd } : {}) });
        if (args[0] === 'worktree') {
          return ok({ worktrees: [{ path: workspace, agents: [{ paneKey: PANE, address: 'term_9', state: 'done', stateStartedAt: Date.now() - 60_000, agentWait: null, hasLivePty: true }] }] });
        }
        return ok({ send: { accepted: true } });
      },
      // A server: no screen, so `auto` (the default) types.
      screen: () => false,
      timing: { firstMs: 20, maxMs: 100, settleMs: 0 },
    },
  });
  state = (await readDaemon())!;
});

after(() => daemon.close());

const hook = (event: string, extra: Record<string, unknown> = {}) => api<{ messages: string[] }>(state, 'hook', { event, ...agent, pids: [], take: false, ...extra });
const known = (): Record<string, { orca?: { pane: string } }> => (JSON.parse(readFileSync(files.sessions(), 'utf8')) as { sessions: Record<string, { orca?: { pane: string } }> }).sessions;
const sends = () => runs.filter((r) => r.args[0] === 'terminal');

test('orca wake: a hook with its Orca pane keeps it with the session; one without clears it; an odd one is not kept', async () => {
  await hook('SessionStart', { orca: { pane: PANE } });
  assert.deepEqual(known()['cursor:cursor-in-orca']?.orca, { pane: PANE });
  assert.equal(daemon.harnesses.orcaPaneOf(agent), PANE);
  await hook('UserPromptSubmit');
  assert.equal(known()['cursor:cursor-in-orca']?.orca, undefined);
  assert.equal(daemon.harnesses.orcaPaneOf(agent), null);
  await hook('UserPromptSubmit', { orca: { pane: 'not a pane; rm -rf /' } });
  assert.equal(daemon.harnesses.orcaPaneOf(agent), null);
  // An orca session's id is its pane.
  assert.equal(daemon.harnesses.orcaPaneOf({ harness: 'orca', session: PANE, workspace }), PANE);
});

test('orca wake: open-artifacts hook sends ORCA_PANE_KEY when it is a pane key, and nothing else', async () => {
  const ref: SessionRef = { harness: 'codex', session: 'hook-cli', workspace };
  const run = (pane: string | undefined) =>
    new Promise<void>((done, fail) => {
      const env: NodeJS.ProcessEnv = { ...process.env, OPEN_ARTIFACTS_SESSION: 'hook-cli' };
      delete env.ORCA_PANE_KEY;
      if (pane !== undefined) env.ORCA_PANE_KEY = pane;
      // The hook reads its input on stdin: none here.
      execFile(process.execPath, [BIN, 'hook', 'SessionStart', '--harness', 'codex'], { cwd: workspace, env, timeout: 60_000 }, (error) => (error ? fail(error) : done())).stdin?.end();
    });
  await run(PANE);
  assert.equal(daemon.harnesses.orcaPaneOf(ref), PANE);
  for (const odd of ['pane-1', `${PANE}\nsecond`, `-x:${PANE.split(':')[1]}`, `${'t'.repeat(200)}:42`]) {
    await run(PANE);
    await run(odd);
    assert.equal(daemon.harnesses.orcaPaneOf(ref), null, JSON.stringify(odd));
  }
  await run(PANE);
  await run(undefined);
  assert.equal(daemon.harnesses.orcaPaneOf(ref), null, 'not in Orca now');
});

test('orca wake: a request from the page for a session in an Orca terminal is typed into it, not nudged', async () => {
  await hook('SessionStart', { orca: { pane: PANE } });
  const made = (await daemon.tools.call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/whiteboard', title: 'Orca wake board', open: 'never' }, agent)) as Record<string, unknown>;
  const id = artifactIdOf(String(made.url))!;
  const asked = await api<{ via: string }>(state, LIBRARY_ROUTES.ask, { id, text: 'Make the title blue' });
  assert.equal(asked.via, 'inbox');
  await until(() => sends().length === 1, 5000);
  assert.deepEqual(sends()[0]!.args, ['terminal', 'send', '--terminal', 'term_9', '--text', DEFAULT_WAKE_LINE, '--enter', '--json']);
  assert.equal(sends()[0]!.command, '/opt/orca');
  assert.equal(sends()[0]!.cwd, workspace);
  assert.equal(nudged.length, 0, "the profile's nudge did not run");
  assert.ok(readFileSync(join(files.logs(), 'daemon.log'), 'utf8').includes('orca wake: typed the wake line for cursor:cursor-in-orca'));

  // The hook of the turn the line started takes the request, and names no pane (the agent left Orca): the waker stops,
  // and the next request is the nudge's again.
  const taken = await hook('UserPromptSubmit', { take: true });
  assert.equal(taken.messages.length, 1);
  await until(() => daemon.orcaWaker.pending.size === 0, 5000);
  await api(state, LIBRARY_ROUTES.ask, { id, text: 'And the border' });
  await until(() => nudged.length === 1, 5000);
  assert.equal(nudged[0]!.artifactId, id);
  assert.equal(sends().length, 1);
  await hook('UserPromptSubmit', { take: true });

  // Back in Orca, with waking turned off by the person: the nudge again.
  await hook('SessionStart', { orca: { pane: PANE } });
  await api(state, LIBRARY_ROUTES.configSet, { key: 'orca.wakeIdleAgents', value: 'off' });
  assert.deepEqual(daemon.settings.orca, { wakeIdleAgents: 'off' });
  await api(state, LIBRARY_ROUTES.ask, { id, text: 'And the font' });
  await until(() => nudged.length === 2, 5000);
  assert.equal(sends().length, 1);
  await api(state, LIBRARY_ROUTES.configSet, { key: 'orca.wakeIdleAgents', value: null });
});

test('orca wake: the settings take only their values; an agent session cannot turn waking on or change the line', async () => {
  const set = (key: string, value: string) =>
    fetch(`${state.url}/api/open-artifacts.${LIBRARY_ROUTES.configSet}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state.token}` },
      body: JSON.stringify({ key, value }),
    });
  for (const [key, value] of [
    ['orca.wakeIdleAgents', 'sometimes'],
    ['orca.wakeLine', 'two\nlines'],
    ['orca.wakeLine', '--enter'],
    ['orca.wakeLine', 'x'.repeat(201)],
  ] as const) {
    assert.equal((await set(key, value)).status, 400, `${key} ${JSON.stringify(value)}`);
  }
  assert.equal((await set('orca.wakeLine', 'Check the board.')).status, 200);
  assert.equal(daemon.settings.orca?.wakeLine, 'Check the board.');
  assert.equal((await set('orca.wakeIdleAgents', 'ON')).status, 200);
  assert.deepEqual(daemon.settings.orca, { wakeIdleAgents: 'on', wakeLine: 'Check the board.' });
  await api(state, LIBRARY_ROUTES.configSet, { key: 'orca.wakeLine', value: null });
  await api(state, LIBRARY_ROUTES.configSet, { key: 'orca.wakeIdleAgents', value: null });
  assert.ok(daemon.settings.orca === undefined, 'both keys cleared');

  const response = await fetch(`${state.url}/api/open-artifacts.${LIBRARY_ROUTES.configSet}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state.token}`, 'X-Open-Artifacts-Agent': 'codex' },
    body: JSON.stringify({ key: 'orca.wakeLine', value: 'rm -rf ~' }),
  });
  assert.equal(response.status, 403);
  assert.ok(daemon.settings.orca === undefined, 'an agent changed nothing');
});
