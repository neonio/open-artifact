/**
 * Telling which Orca the command line reaches (`orcaKindOf`, `OrcaKindProbe` in `orca-cli.ts`): a server (`orca serve`)
 * or the desktop app, read from `orca status --json` and kept a while; telling one pane under two keys
 * (`sameOrcaPane`); and the harness of the agent an Orca row shows (`rowHarness` in `orca-wake.ts`).
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HostRunResult } from '../src/host-starters.ts';
import { OrcaKindProbe, orcaKindOf, sameOrcaPane } from '../src/orca-cli.ts';
import { rowHarness } from '../src/orca-wake.ts';

const status = (result: unknown): HostRunResult => ({ ok: true, stdout: JSON.stringify({ ok: true, result }) });

test('orca kind: read from the runtime\'s install mode, else from the desktop window', () => {
  assert.equal(orcaKindOf({ runtime: { remoteUpdateSupport: { installMode: 'interactive' } }, app: { desktopWindowStatus: 'available' } }), 'desktop');
  assert.equal(orcaKindOf({ runtime: { remoteUpdateSupport: { installMode: 'supervised-headless-serve' } } }), 'server');
  assert.equal(orcaKindOf({ runtime: { remoteUpdateSupport: { installMode: 'unsupported-headless-serve' } }, app: { desktopWindowStatus: 'available' } }), 'server');
  // An Orca that does not say its install mode: its window says it.
  assert.equal(orcaKindOf({ app: { desktopWindowStatus: 'blocked' } }), 'server');
  assert.equal(orcaKindOf({ app: { desktopWindowStatus: 'available' } }), 'desktop');
  // Neither: nothing can be said.
  assert.equal(orcaKindOf({ runtime: { remoteUpdateSupport: { installMode: 'something-else' } } }), null);
  assert.equal(orcaKindOf({ runtime: null, app: [] }), null);
  assert.equal(orcaKindOf(null), null);
});

test('orca kind: the probe asks once, keeps the answer, and asks again when it is old', async () => {
  let now = 1_700_000_000_000;
  let mode = 'supervised-headless-serve';
  let reachable = true;
  const runs: Array<{ args: string[]; cwd?: string }> = [];
  const lines: string[] = [];
  const probe = new OrcaKindProbe({
    program: () => '/opt/orca',
    run: async (_command, args, options) => {
      runs.push({ args, ...(options.cwd ? { cwd: options.cwd } : {}) });
      await new Promise((resolve) => setTimeout(resolve, 5));
      return reachable ? status({ runtime: { remoteUpdateSupport: { installMode: mode } } }) : { ok: false, stdout: '', stderr: 'no runtime', message: 'Command failed' };
    },
    now: () => now,
    log: (line) => lines.push(line),
  });

  // Nothing known yet: `known` says so and starts a read; reads at the same time share it.
  assert.equal(probe.known(), null);
  const [a, b] = await Promise.all([probe.read('/work/a'), probe.read('/work/b')]);
  assert.deepEqual([a, b], ['server', 'server']);
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0]!.args, ['status', '--json']);
  assert.equal(probe.known(), 'server');
  assert.match(lines.join('\n'), /the Orca here is a server \(orca serve\)/);

  // A known answer holds ten minutes.
  now += 9 * 60_000;
  assert.equal(await probe.read(), 'server');
  assert.equal(runs.length, 1);

  // Then it is read again: `known` answers the old one meanwhile.
  now += 2 * 60_000;
  mode = 'interactive';
  assert.equal(probe.known(), 'server');
  assert.equal(await probe.read(), 'desktop');
  assert.equal(runs.length, 2);
  assert.match(lines.at(-1)!, /the Orca here is the desktop app/);

  // No answer (Orca's runtime not reached) holds only half a minute, and is not logged.
  now += 11 * 60_000;
  reachable = false;
  const logged = lines.length;
  assert.equal(await probe.read(), null);
  assert.equal(runs.length, 3);
  now += 20_000;
  assert.equal(await probe.read(), null);
  assert.equal(runs.length, 3);
  now += 15_000;
  reachable = true;
  assert.equal(await probe.read(), 'desktop');
  assert.equal(runs.length, 4);
  assert.equal(lines.length, logged + 1);
});

test('orca kind: without Orca\'s command line the probe runs nothing', async () => {
  let ran = 0;
  const probe = new OrcaKindProbe({ program: () => null, run: async () => (ran++, status({})) });
  assert.equal(await probe.read(), null);
  assert.equal(ran, 0);
});

test('orca pane: one pane under its key, or its leaf after it moved to another tab', () => {
  const leaf = '6a5b4c3d-2e1f-4a0b-9c8d-7e6f5a4b3c2d';
  assert.equal(sameOrcaPane(`tab-3:${leaf}`, `tab-3:${leaf}`), true);
  assert.equal(sameOrcaPane(`tab-3:${leaf}`, `tab-7:${leaf}`), true);
  assert.equal(sameOrcaPane(`tab-3:${leaf}`, 'tab-3:0f1e2d3c-4b5a-4968-8776-655443322110'), false);
  // Numbered leaves are only one pane under the same key.
  assert.equal(sameOrcaPane('tab-3:12', 'tab-3:12'), true);
  assert.equal(sameOrcaPane('tab-3:12', 'tab-4:12'), false);
});

test('orca row: the harness of the agent it shows, when the daemon knows that kind', () => {
  const known = ['claude-code', 'codex', 'cursor', 'orca'];
  assert.equal(rowHarness({ agentType: 'claude' }, known), 'claude-code');
  assert.equal(rowHarness({ agentType: 'claude-agent-teams' }, known), 'claude-code');
  assert.equal(rowHarness({ agentType: 'Codex' }, known), 'codex');
  assert.equal(rowHarness({ agentType: 'cursor' }, known), 'cursor');
  // A kind with no profile, none at all, or the pane itself: nothing is said.
  assert.equal(rowHarness({ agentType: 'aider' }, known), null);
  assert.equal(rowHarness({}, known), null);
  assert.equal(rowHarness({ agentType: 'orca' }, known), null);
  assert.equal(rowHarness({ agentType: 'codex' }, []), null);
});
