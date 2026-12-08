/**
 * Sessions in the terminals of an Orca server (`orca serve`, the server package's `orca-ide serve`) on a computer that
 * has a screen of its own (a remote desktop session sets `DISPLAY`): the person is at the paired desktop, so the
 * daemon asks Orca's command line which Orca it is (`orca status --json`), and for a server it shows agents' pages in
 * Orca instead of this computer's browser and types the wake line with `orca.wakeIdleAgents` `auto`. For the Orca app
 * it does neither, as before. And a pane runs one agent at a time: the session whose hook names a pane takes it from
 * the one that had it, and a line is never typed for a session whose pane another kind of agent runs in now.
 */

import { tempDir, until } from './helpers.ts';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { artifactIdOf, LIBRARY_ROUTES, type DaemonState, type SessionRef } from '@openartifactsai/protocol';
import { api, readDaemon } from '../src/client.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';
import type { HostRunResult } from '../src/host-starters.ts';
import { files } from '../src/paths.ts';

let daemon: Daemon;
let state: DaemonState;
const workspace = tempDir('open-artifacts-orca-server-ws-');
const PANE = 'tab-3:6a5b4c3d-2e1f-4a0b-9c8d-7e6f5a4b3c2d';
const runs: Array<{ args: string[] }> = [];
const browsed: string[] = [];
const shown: Array<{ workspace: string; url: string }> = [];
const nudged: Array<{ target: SessionRef; artifactId?: string }> = [];
/** What `orca status` says the Orca is, and the agent kind in the pane. */
let installMode = 'supervised-headless-serve';
let agentType = 'cursor';
/** Moves the clock past the probe's ten minutes. */
let skew = 0;
const ok = (result: unknown): HostRunResult => ({ ok: true, stdout: JSON.stringify({ ok: true, result }) });

before(async () => {
  const shellDir = tempDir('open-artifacts-shell-');
  writeFileSync(join(shellDir, 'index.html'), '<!doctype html><title>shell</title>');
  daemon = await startDaemon({
    port: 0,
    quiet: true,
    shellDir,
    homeDir: shellDir,
    launchDesktop: null,
    browse: (url) => (browsed.push(url), true),
    openInOrca: async (ws, url) => (shown.push({ workspace: ws, url }), true),
    nudge: (target, payload) => void nudged.push({ target, artifactId: payload.artifactId }),
    orcaWake: {
      program: () => '/opt/orca-ide',
      run: async (_command, args) => {
        runs.push({ args });
        if (args[0] === 'status') return ok({ app: { running: true }, runtime: { reachable: true, remoteUpdateSupport: { installMode } } });
        if (args[0] === 'worktree') {
          return ok({ worktrees: [{ path: workspace, agents: [{ paneKey: PANE, agentType, address: 'term_3', state: 'done', stateStartedAt: Date.now() - 60_000, agentWait: null, hasLivePty: true }] }] });
        }
        return ok({ send: { accepted: true } });
      },
      // This computer has a screen (a remote desktop session on the server).
      screen: () => true,
      now: () => Date.now() + skew,
      timing: { firstMs: 20, maxMs: 100, settleMs: 0 },
    },
  });
  state = (await readDaemon())!;
});

after(() => daemon.close());

beforeEach(() => {
  installMode = 'supervised-headless-serve';
  agentType = 'cursor';
  // Past the answer the probe keeps.
  skew += 11 * 60_000;
});

const hook = (ref: SessionRef, event: string, extra: Record<string, unknown> = {}) => api<{ messages: string[] }>(state, 'hook', { event, ...ref, pids: [], take: false, ...extra });
const sends = () => runs.filter((r) => r.args[0] === 'terminal');
const statuses = () => runs.filter((r) => r.args[0] === 'status');
const publish = async (title: string, caller: SessionRef) => artifactIdOf(String(((await daemon.tools.call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/whiteboard', title, open: 'never' }, caller)) as Record<string, unknown>).url))!;
const open = async (id: string, caller: SessionRef) => (await daemon.tools.call('Artifact', { action: 'open', url: `open-artifacts://artifact/${id}` }, caller)) as Record<string, unknown>;

// 2026-12-07 (issue #133): a server with a remote desktop session counted as a computer with a screen: agents' pages
// opened in its own browser, which nobody looks at, and idle agents were not woken.
test('orca server: an agent page opens in Orca, not in the browser of a computer that has a screen', async () => {
  const agent: SessionRef = { harness: 'cursor', session: 'on-server', workspace };
  await hook(agent, 'SessionStart', { orca: { pane: PANE } });
  await until(() => statuses().length > 0, 5000);
  const id = await publish('Server board', agent);
  const opened = await open(id, agent);
  assert.equal(opened.opened_in, 'orca');
  assert.deepEqual(shown.at(-1), { workspace, url: opened.view_url });
  assert.equal(browsed.length, 0, 'the browser was not tried');
  assert.ok(readFileSync(join(files.logs(), 'daemon.log'), 'utf8').includes('orca: the Orca here is a server'));

  // A session not in an Orca terminal: the browser, as before.
  const plain: SessionRef = { harness: 'cursor', session: 'not-in-orca', workspace };
  await hook(plain, 'SessionStart');
  assert.equal((await open(await publish('Plain board', plain), plain)).opened_in, 'browser');
});

test('orca server: the Orca app on this computer: the browser, as before', async () => {
  installMode = 'interactive';
  const agent: SessionRef = { harness: 'cursor', session: 'in-app', workspace };
  await hook(agent, 'SessionStart', { orca: { pane: PANE } });
  const count = shown.length;
  const opened = await open(await publish('App board', agent), agent);
  assert.equal(opened.opened_in, 'browser');
  assert.equal(shown.length, count);
});

test('orca server: wakeIdleAgents auto types the line for an idle agent on a server that has a screen; not for the app', async () => {
  const agent: SessionRef = { harness: 'cursor', session: 'idle-on-server', workspace };
  await hook(agent, 'SessionStart', { orca: { pane: PANE } });
  await until(() => daemon.orcaKind.known() === 'server', 5000);
  const id = await publish('Wake board', agent);
  const before = sends().length;
  await api(state, LIBRARY_ROUTES.ask, { id, text: 'Make it blue' });
  await until(() => sends().length === before + 1, 5000);
  assert.equal(nudged.length, 0);
  await hook(agent, 'UserPromptSubmit', { take: true, orca: { pane: PANE } });
  await until(() => daemon.orcaWaker.pending.size === 0, 5000);

  // The Orca app: the profile's nudge, as before (the person, at this screen, has the plugin for typing).
  installMode = 'interactive';
  skew += 11 * 60_000;
  await hook(agent, 'SessionStart', { orca: { pane: PANE } });
  await until(() => daemon.orcaKind.known() === 'desktop', 5000);
  const typed = sends().length;
  await api(state, LIBRARY_ROUTES.ask, { id, text: 'And the border' });
  await until(() => nudged.length === 1, 5000);
  assert.equal(sends().length, typed);
  await hook(agent, 'UserPromptSubmit', { take: true, orca: { pane: PANE } });
});

// 2026-12-07 (issue #133): after an agent ended in a terminal and another started there, the daemon still had the old
// session in that pane, and typed the wake line meant for it into the new agent, whose inbox had nothing.
test('orca server: a pane is the session whose hook named it last; the one before gets no line typed there', async () => {
  const first: SessionRef = { harness: 'cursor', session: 'first-agent', workspace };
  const second: SessionRef = { harness: 'cursor', session: 'second-agent', workspace };
  await hook(first, 'SessionStart', { orca: { pane: PANE } });
  await until(() => daemon.orcaKind.known() === 'server', 5000);
  const id = await publish('First board', first);
  // The first agent ends; another starts in the same terminal.
  await hook(second, 'SessionStart', { orca: { pane: PANE } });
  assert.equal(daemon.harnesses.orcaPaneOf(first), null);
  assert.equal(daemon.harnesses.orcaPaneOf(second), PANE);
  const known = (JSON.parse(readFileSync(files.sessions(), 'utf8')) as { sessions: Record<string, { orca?: unknown }> }).sessions;
  assert.equal(known['cursor:first-agent']?.orca, undefined);
  const before = sends().length;
  const nudges = nudged.length;
  await api(state, LIBRARY_ROUTES.ask, { id, text: 'For the first agent' });
  await until(() => nudged.length === nudges + 1, 5000);
  assert.equal(nudged.at(-1)!.target.session, 'first-agent', "the first session's own nudge, not a line in the second's terminal");
  assert.equal(sends().length, before);
});

test('orca server: another kind of agent runs in the pane now: no line, and the message stays', async () => {
  const agent: SessionRef = { harness: 'cursor', session: 'left-for-codex', workspace };
  await hook(agent, 'SessionStart', { orca: { pane: PANE } });
  await until(() => daemon.orcaKind.known() === 'server', 5000);
  const id = await publish('Swapped board', agent);
  // The cursor agent ended; a Codex without the Open Artifacts hooks started in the same terminal.
  agentType = 'codex';
  const before = sends().length;
  await api(state, LIBRARY_ROUTES.ask, { id, text: 'Still for cursor' });
  await until(() => readFileSync(join(files.logs(), 'daemon.log'), 'utf8').includes('cursor:left-for-codex is no longer the agent in the Orca pane'), 5000);
  assert.equal(sends().length, before);
  assert.equal(daemon.inbox.count('cursor:left-for-codex'), 1);
  await hook(agent, 'UserPromptSubmit', { take: true });
});
