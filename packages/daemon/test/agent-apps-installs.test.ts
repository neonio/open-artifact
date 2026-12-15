/**
 * What the engine runs for the apps that can also be set up by hand: Hermes, Devin, Pi, OMP, OpenCode, DeepSeek Harness and Orca.
 * Each app's command line is the fake in `e2e/lib/fake-agent-apps.mjs` (run in process), so an action's result is
 * read back from the files the fake writes, as the engine reads the real app's.
 */

import { canSymlink, world, writeJsonAt } from './agent-apps-helpers.ts';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { test } from 'node:test';
import { agentsCommand } from '../src/agent-apps/cli.ts';
import { agentText } from '../src/agent-apps/contract.ts';
import type { AgentsContext, ExecResult } from '../src/agent-apps/context.ts';
import { inspect, runAgentAction, updateAllAgents } from '../src/agent-apps/engine.ts';
import { readLedger } from '../src/agent-apps/ledger.ts';
import { orcaReachable } from '../src/agent-apps/drivers/orca.ts';
import { driverOf } from '../src/agent-apps/registry.ts';
import type { Call, World } from './agent-apps-helpers.ts';

const readdirOf = (dir: string): Promise<string[]> => readdir(dir);
const argv = (calls: Call[]): string[] => calls.map((call) => `${call.app} ${call.args.join(' ')}`);
const labels = (result: { steps: Array<{ label: string }> }): string[] => result.steps.map((step) => step.label);
const statusOf = async (ctx: AgentsContext, id: string) => (await inspect(ctx, driverOf(id)!)).status;

/** A context whose command line `file` answers `answer` for the calls `when` picks (the rest go to the fakes). */
const failing = (ctx: AgentsContext, when: (args: readonly string[]) => boolean, answer: ExecResult): AgentsContext => ({
  ...ctx,
  exec: async (file, args, options) => (when(args) ? answer : ctx.exec(file, args, options)),
});

// ---- Hermes

const hermesHome = (w: World): string => join(w.userHome, '.hermes');
const hermesLink = (w: World, name = 'open-artifacts'): string => join(hermesHome(w), 'plugins', name);
const hermesSkill = (w: World, name = 'open-artifacts'): string => join(hermesHome(w), 'skills', name, 'SKILL.md');

test('hermes install: links the managed folder, renders the skill, turns the plugin on; uninstall takes all of it back', async () => {
  const w = world({ programs: ['hermes', 'node'] });
  const result = await runAgentAction(w.ctx, 'hermes', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(labels(result), ['step-assemble', 'step-link-plugin', 'step-write-skill', 'step-plugin-enable', 'step-plugin-config']);
  const launcher = join(hermesLink(w), 'skills', 'open-artifacts', 'scripts', 'open-artifacts.mjs');
  assert.deepEqual(argv(w.calls), [
    `node ${launcher} skill install --command open-artifacts --dir ${join(hermesHome(w), 'skills')} --harness hermes`,
    'hermes plugins enable open-artifacts',
    'hermes config set plugins.entries.open-artifacts.allow_gateway_injection true',
  ]);
  assert.ok(lstatSync(hermesLink(w)).isSymbolicLink(), 'a link (a junction on Windows), not a copy');
  assert.match(readFileSync(hermesSkill(w), 'utf8'), /^generated-by: open-artifacts 0\.25\.0$/m, 'rendered by the runtime the plugin carries');
  assert.match(readFileSync(join(hermesHome(w), 'config.yaml'), 'utf8'), /enabled:\n {4}- open-artifacts/);
  assert.deepEqual(result.app?.plugin, { state: 'current', version: '0.25.0', path: join(w.market, 'hermes'), source: 'managed', legacy: null });
  assert.deepEqual(result.app?.actions, ['uninstall', 'repair', 'guide']);
  assert.deepEqual(result.next, [{ code: 'hermes-restart' }, { code: 'hermes-grant-model' }]);
  assert.equal(agentText(result.next[1]!), 'To let pages ask for a model by name, run hermes plugins enable open-artifacts in a terminal and grant llm.model_override.');
  assert.equal(readLedger(w.ctx).apps.hermes?.method, 'cli');

  w.calls.length = 0;
  const removed = await runAgentAction(w.ctx, 'hermes', 'uninstall');
  assert.equal(removed.ok, true, JSON.stringify(removed.error));
  assert.deepEqual(labels(removed), ['step-plugin-disable', 'step-unlink-plugin', 'step-remove-skill']);
  assert.deepEqual(argv(w.calls), ['hermes plugins disable open-artifacts']);
  assert.equal(existsSync(hermesLink(w)), false);
  assert.equal(existsSync(dirname(hermesSkill(w))), false);
  assert.equal(existsSync(join(w.market, 'hermes')), false, 'the managed folder goes with it');
  assert.equal(removed.app?.plugin.state, 'absent');
  assert.deepEqual(removed.next, [{ code: 'hermes-restart' }]);
  assert.equal(readLedger(w.ctx).apps.hermes, undefined);
});

test('hermes install: a step that fails puts back the link, the skill and the folder; no node is cli_not_found', async () => {
  const w = world({ programs: ['hermes', 'node'] });
  const refused = failing(w.ctx, (args) => args[0] === 'plugins' && args[1] === 'enable', { code: 1, stdout: '', stderr: 'boom' });
  const result = await runAgentAction(refused, 'hermes', 'install');
  assert.equal(result.ok, false);
  assert.equal(result.error?.code, 'step_failed');
  assert.equal(existsSync(hermesLink(w)), false, 'the link is taken back');
  assert.equal(existsSync(dirname(hermesSkill(w))), false, 'the skill folder it made is taken back');
  assert.equal(existsSync(join(w.market, 'hermes')), false, 'the managed folder is taken back');
  assert.equal(readLedger(w.ctx).apps.hermes, undefined);

  const bare = world({ programs: ['hermes'] });
  const missing = await runAgentAction(bare.ctx, 'hermes', 'install');
  assert.equal(missing.error?.code, 'cli_not_found');
  assert.match(missing.error!.message, /node/);
  assert.equal(existsSync(hermesLink(bare)), false);
  assert.deepEqual(bare.calls, []);
});

test('hermes: a folder copied there by hand needs --replace; the old name goes on a migration (turned off, link and skill)', async () => {
  const w = world({ programs: ['hermes', 'node'] });
  mkdirSync(hermesLink(w), { recursive: true });
  writeFileSync(join(hermesLink(w), 'plugin.yaml'), 'name: open-artifacts\nversion: 0.24.0\n');
  const refused = await runAgentAction(w.ctx, 'hermes', 'update');
  assert.equal(refused.error?.code, 'needs_replace');
  assert.deepEqual(w.calls, []);
  const replaced = await runAgentAction(w.ctx, 'hermes', 'update', { replace: true });
  assert.equal(replaced.ok, true, JSON.stringify(replaced.error));
  assert.deepEqual(labels(replaced), ['step-assemble', 'step-link-plugin', 'step-write-skill']);
  assert.equal(replaced.app?.plugin.source, 'managed');
  assert.ok(lstatSync(hermesLink(w)).isSymbolicLink());

  const old = world({ programs: ['hermes', 'node'] });
  mkdirSync(hermesLink(old, 'open-artifact'), { recursive: true });
  writeFileSync(join(hermesLink(old, 'open-artifact'), 'plugin.yaml'), 'name: open-artifact\nversion: 0.21.0\n');
  mkdirSync(dirname(hermesSkill(old, 'open-artifact')), { recursive: true });
  writeFileSync(hermesSkill(old, 'open-artifact'), '---\nname: open-artifact\ngenerated-by: open-artifacts 0.21.0\n---\n');
  const mine = join(hermesHome(old), 'skills', 'mine', 'SKILL.md');
  mkdirSync(dirname(mine), { recursive: true });
  writeFileSync(mine, '---\nname: mine\n---\n');
  const migrated = await runAgentAction(old.ctx, 'hermes', 'migrate');
  assert.equal(migrated.ok, true, JSON.stringify(migrated.error));
  assert.deepEqual(labels(migrated).slice(-3), ['step-legacy-disable', 'step-remove-legacy-folder', 'step-remove-legacy-skill']);
  assert.ok(argv(old.calls).includes('hermes plugins disable open-artifact'));
  assert.equal(existsSync(hermesLink(old, 'open-artifact')), false);
  assert.equal(existsSync(dirname(hermesSkill(old, 'open-artifact'))), false);
  assert.ok(existsSync(mine), 'a skill Open Artifacts did not render stays');
  assert.equal(migrated.app?.plugin.state, 'current');
  assert.equal(migrated.app?.plugin.legacy, null);
});

test('hermes: a link to a checkout is dev: nothing runs and the link stays', { skip: !canSymlink && 'symbolic links need privileges here' }, async () => {
  const w = world({ programs: ['hermes', 'node'] });
  const checkout = join(w.other, 'hermes');
  mkdirSync(checkout, { recursive: true });
  writeFileSync(join(checkout, 'plugin.yaml'), 'name: open-artifacts\nversion: 0.24.0\n');
  mkdirSync(dirname(hermesLink(w)), { recursive: true });
  symlinkSync(checkout, hermesLink(w), 'dir');
  for (const action of ['install', 'update', 'uninstall'] as const) {
    const result = await runAgentAction(w.ctx, 'hermes', action);
    assert.equal(result.error?.code, 'dev_install', action);
  }
  assert.deepEqual(w.calls, []);
  assert.ok(lstatSync(hermesLink(w)).isSymbolicLink());
  assert.equal(existsSync(join(w.market, 'hermes')), false);
});

// ---- Devin

const signIn = (w: World): void => {
  mkdirSync(join(w.userHome, '.config', 'devin'), { recursive: true });
  writeFileSync(join(w.userHome, '.config', 'devin', 'fake-signed-in'), '');
};

test('devin: signed out, the install stops with sign_in_first and leaves nothing; signed in, it installs the folder', async () => {
  const w = world({ programs: ['devin'] });
  const out = await runAgentAction(w.ctx, 'devin', 'install');
  assert.equal(out.ok, false);
  assert.equal(out.error?.code, 'sign_in_first');
  assert.equal(out.error?.message, 'Sign in to Devin first (devin auth login), then run again.');
  assert.equal(existsSync(join(w.market, 'devin')), false, 'the folder assembled for it is taken back');
  assert.equal(readLedger(w.ctx).apps.devin, undefined);
  assert.equal(out.app?.plugin.state, 'absent');

  signIn(w);
  w.calls.length = 0;
  const done = await runAgentAction(w.ctx, 'devin', 'install');
  assert.equal(done.ok, true, JSON.stringify(done.error));
  assert.deepEqual(labels(done), ['step-assemble', 'step-plugin-install']);
  assert.deepEqual(argv(w.calls), [`devin plugins install --local -y ${join(w.market, 'devin')}`]);
  assert.deepEqual(done.app?.plugin, { state: 'current', version: '0.25.0', path: join(w.market, 'devin'), source: 'managed', legacy: null });
  assert.ok(done.app?.notes.some((note) => note.code === 'detection-recorded'));
  assert.equal(agentText(done.app!.notes.find((note) => note.code === 'detection-recorded')!), 'Shown as Open Artifacts installed it: whether Devin still has the plugin cannot be read from its files.');
  assert.deepEqual(done.next, [{ code: 'devin-new-session' }]);
  assert.equal(readLedger(w.ctx).apps.devin?.method, 'cli');
  assert.deepEqual(done.app?.actions, ['uninstall', 'repair', 'guide'], 'no folder is prepared beside an install');

  // An update replaces the folder Devin reads; nothing runs.
  w.calls.length = 0;
  const later = w.withVersion('0.25.1');
  assert.equal((await statusOf(later, 'devin')).plugin.state, 'outdated');
  const updated = await runAgentAction(later, 'devin', 'update');
  assert.equal(updated.ok, true, JSON.stringify(updated.error));
  assert.deepEqual(labels(updated), ['step-assemble']);
  assert.deepEqual(w.calls, []);
  assert.equal(updated.app?.plugin.version, '0.25.1');
  assert.equal(readLedger(w.ctx).apps.devin?.version, '0.25.1');

  const removed = await runAgentAction(later, 'devin', 'uninstall');
  assert.equal(removed.ok, true, JSON.stringify(removed.error));
  assert.deepEqual(argv(w.calls), ['devin plugins remove open-artifacts --local -y']);
  assert.equal(removed.app?.plugin.state, 'absent');
  assert.equal(existsSync(join(w.market, 'devin')), false);
  assert.equal(readLedger(w.ctx).apps.devin, undefined);
});

test('devin: installed again and removed when Devin no longer has it are fine; a signed-out uninstall keeps the record', async () => {
  const w = world({ programs: ['devin'] });
  signIn(w);
  assert.equal((await runAgentAction(w.ctx, 'devin', 'install')).ok, true);
  writeJsonAt(join(w.userHome, '.config', 'devin', 'fake-plugins.json'), {});
  const removed = await runAgentAction(w.ctx, 'devin', 'uninstall');
  assert.equal(removed.ok, true, JSON.stringify(removed.error));

  const again = world({ programs: ['devin'] });
  signIn(again);
  assert.equal((await runAgentAction(again.ctx, 'devin', 'install')).ok, true);
  const said = failing(again.ctx, (args) => args[1] === 'install', { code: 1, stdout: '', stderr: 'Plugin open-artifacts is already installed' });
  const repaired = await runAgentAction(said, 'devin', 'repair');
  assert.equal(repaired.ok, true, JSON.stringify(repaired.error));
  const odd = failing(again.ctx, (args) => args[1] === 'install', { code: 1, stdout: '', stderr: 'disk full' });
  assert.equal((await runAgentAction(odd, 'devin', 'repair')).error?.code, 'step_failed');

  const out = failing(again.ctx, () => true, { code: 1, stdout: '', stderr: 'Error: You must be logged in to manage plugins. Run `devin auth login` first.' });
  const refused = await runAgentAction(out, 'devin', 'uninstall');
  assert.equal(refused.error?.code, 'sign_in_first');
  assert.equal(readLedger(again.ctx).apps.devin?.method, 'cli', 'still shown as installed');
  assert.ok(existsSync(join(again.market, 'devin')));
});

// ---- Pi and OMP

test('pi: install, update and uninstall run Pi pinned to this version; the old name goes after the new one is in', async () => {
  const w = world({ programs: ['pi'] });
  const result = await runAgentAction(w.ctx, 'pi', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(argv(w.calls), ['pi install npm:pi-open-artifacts@0.25.0']);
  assert.deepEqual(labels(result), ['step-plugin-install'], 'nothing is assembled: Pi fetches it from npm');
  assert.equal(existsSync(join(w.market, 'pi')), false);
  assert.deepEqual(result.app?.plugin, { state: 'current', version: '0.25.0', path: join(w.userHome, '.pi', 'agent', 'npm', 'node_modules', 'pi-open-artifacts'), source: 'npm', legacy: null });
  assert.deepEqual(result.next, [{ code: 'pi-reload' }]);

  w.calls.length = 0;
  const updated = await runAgentAction(w.withVersion('0.25.1'), 'pi', 'update');
  assert.equal(updated.ok, true, JSON.stringify(updated.error));
  assert.deepEqual(argv(w.calls), ['pi install npm:pi-open-artifacts@0.25.1']);
  assert.equal(updated.app?.plugin.version, '0.25.1');

  w.calls.length = 0;
  const removed = await runAgentAction(w.ctx, 'pi', 'uninstall');
  assert.equal(removed.ok, true, JSON.stringify(removed.error));
  assert.deepEqual(argv(w.calls), ['pi remove npm:pi-open-artifacts']);
  assert.equal(removed.app?.plugin.state, 'absent');

  const legacy = world({ programs: ['pi'] });
  legacy.plant('pi/legacy');
  const migrated = await runAgentAction(legacy.ctx, 'pi', 'migrate');
  assert.equal(migrated.ok, true, JSON.stringify(migrated.error));
  assert.deepEqual(argv(legacy.calls), ['pi install npm:pi-open-artifacts@0.25.0', 'pi remove npm:pi-open-artifact']);
  assert.equal(migrated.app?.plugin.state, 'current');
  assert.deepEqual(JSON.parse(readFileSync(join(legacy.userHome, '.pi', 'agent', 'settings.json'), 'utf8')).packages, ['npm:another-package', 'npm:pi-open-artifacts@0.25.0']);

  // A failed install keeps the old name.
  const kept = world({ programs: ['pi'] });
  kept.plant('pi/legacy');
  const offline = failing(kept.ctx, (args) => args[0] === 'install', { code: 1, stdout: '', stderr: 'npm error network' });
  assert.equal((await runAgentAction(offline, 'pi', 'migrate')).error?.code, 'step_failed');
  assert.equal((await statusOf(kept.ctx, 'pi')).plugin.state, 'legacy');
});

test('pi: a local path is dev and never changed', async () => {
  const w = world({ programs: ['pi'] });
  const checkout = join(w.other, 'pi');
  writeJsonAt(join(checkout, 'package.json'), { name: 'pi-open-artifacts', version: '0.24.0' });
  writeJsonAt(join(w.userHome, '.pi', 'agent', 'settings.json'), { packages: [checkout] });
  assert.deepEqual((await statusOf(w.ctx, 'pi')).actions, ['guide']);
  assert.equal((await runAgentAction(w.ctx, 'pi', 'update')).error?.code, 'dev_install');
  assert.deepEqual(w.calls, []);
});

/** The calls of `opencode` that changed something (not `--version`, which every look at the app runs). */
const opencodeArgv = (calls: Call[]): string[] => argv(calls).filter((line) => line.startsWith('opencode ') && !line.endsWith(' --version'));
const opencodeConfig = (w: World): { plugins: unknown[] } => JSON.parse(readFileSync(join(w.userHome, '.config', 'opencode', 'opencode.json'), 'utf8'));

test('opencode: install adds the package pinned to this version; an update takes the old entry out first; uninstall takes every entry out', async () => {
  const w = world({ programs: ['opencode'] });
  const result = await runAgentAction(w.ctx, 'opencode', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(opencodeArgv(w.calls), ['opencode plugin add opencode-open-artifacts@0.25.0']);
  assert.deepEqual(labels(result), ['step-plugin-install'], 'nothing is assembled: OpenCode fetches it from npm');
  assert.equal(existsSync(join(w.market, 'opencode')), false);
  assert.deepEqual(opencodeConfig(w).plugins, ['opencode-open-artifacts@0.25.0']);
  assert.deepEqual(result.app?.plugin, {
    state: 'current',
    version: '0.25.0',
    path: join(w.userHome, '.cache', 'opencode', 'npm', 'opencode-open-artifacts@0.25.0', (await readdirOf(join(w.userHome, '.cache', 'opencode', 'npm', 'opencode-open-artifacts@0.25.0')))[0]!, 'node_modules', 'opencode-open-artifacts'),
    source: 'npm',
    legacy: null,
  });
  assert.deepEqual(result.next, [{ code: 'opencode-reload' }]);
  assert.equal(agentText(result.next[0]!), 'OpenCode picks up the change to its configuration by itself within a moment: start a new session, or run opencode reload if it does not.');
  assert.equal(readLedger(w.ctx).apps.opencode?.method, 'cli');

  // Another version is a second entry for OpenCode's `plugin add`: the old one goes first, whatever else the config holds.
  writeFileSync(join(w.userHome, '.config', 'opencode', 'opencode.json'), JSON.stringify({ plugins: ['./mine.ts', 'opencode-open-artifacts@0.25.0', { package: 'other@1.0.0' }] }));
  w.calls.length = 0;
  const updated = await runAgentAction(w.withVersion('0.25.1'), 'opencode', 'update');
  assert.equal(updated.ok, true, JSON.stringify(updated.error));
  assert.deepEqual(opencodeArgv(w.calls), ['opencode plugin remove opencode-open-artifacts@0.25.0', 'opencode plugin add opencode-open-artifacts@0.25.1']);
  assert.deepEqual(opencodeConfig(w).plugins, ['./mine.ts', { package: 'other@1.0.0' }, 'opencode-open-artifacts@0.25.1']);
  assert.equal(updated.app?.plugin.version, '0.25.1');

  w.calls.length = 0;
  const removed = await runAgentAction(w.withVersion('0.25.1'), 'opencode', 'uninstall');
  assert.equal(removed.ok, true, JSON.stringify(removed.error));
  assert.deepEqual(opencodeArgv(w.calls), ['opencode plugin remove opencode-open-artifacts@0.25.1']);
  assert.deepEqual(opencodeConfig(w).plugins, ['./mine.ts', { package: 'other@1.0.0' }]);
  assert.equal(removed.app?.plugin.state, 'absent');
  assert.deepEqual(removed.next, [{ code: 'opencode-reload' }]);
  assert.equal(readLedger(w.ctx).apps.opencode, undefined);
});

test('opencode: a repair takes the entries out and adds the package again; two entries of it are both removed; a failed add is step_failed', async () => {
  const w = world({ programs: ['opencode'] });
  w.plant('opencode/installed');
  writeJsonAt(join(w.userHome, '.config', 'opencode', 'opencode.json'), { plugins: ['opencode-open-artifacts'] });
  assert.equal((await statusOf(w.ctx, 'opencode')).plugin.state, 'broken');
  const repaired = await runAgentAction(w.ctx, 'opencode', 'repair');
  assert.equal(repaired.ok, true, JSON.stringify(repaired.error));
  assert.deepEqual(opencodeArgv(w.calls), ['opencode plugin remove opencode-open-artifacts', 'opencode plugin add opencode-open-artifacts@0.25.0']);
  assert.equal(repaired.app?.plugin.state, 'current');

  const twice = world({ programs: ['opencode'] });
  writeJsonAt(join(twice.userHome, '.config', 'opencode', 'opencode.json'), { plugins: ['opencode-open-artifacts@0.24.0', 'opencode-open-artifacts@0.25.0'] });
  const gone = await runAgentAction(twice.ctx, 'opencode', 'uninstall');
  assert.equal(gone.ok, true, JSON.stringify(gone.error));
  assert.deepEqual(opencodeArgv(twice.calls), ['opencode plugin remove opencode-open-artifacts@0.24.0', 'opencode plugin remove opencode-open-artifacts@0.25.0']);
  assert.equal(gone.app?.plugin.state, 'absent');

  const offline = world({ programs: ['opencode'] });
  const failed = await runAgentAction(failing(offline.ctx, (args) => args[1] === 'add', { code: 1, stdout: '', stderr: 'npm error network' }), 'opencode', 'install');
  assert.equal(failed.error?.code, 'step_failed');
  assert.equal(readLedger(offline.ctx).apps.opencode, undefined);
});

test('opencode: a local folder is dev and never changed; OpenCode 1 is refused before anything runs', async () => {
  const w = world({ programs: ['opencode'] });
  w.plant('opencode/dev');
  for (const action of ['install', 'update', 'uninstall'] as const) assert.equal((await runAgentAction(w.ctx, 'opencode', action)).error?.code, 'dev_install', action);
  assert.deepEqual(opencodeArgv(w.calls), []);

  const old = world({ programs: ['opencode'] });
  const one: AgentsContext = { ...old.ctx, env: { ...old.ctx.env, FAKE_OPENCODE_VERSION: '1.14.2' } };
  assert.equal((await runAgentAction(one, 'opencode', 'install')).error?.code, 'not_available');
  assert.deepEqual(opencodeArgv(old.calls), []);
  assert.equal(existsSync(join(old.userHome, '.config', 'opencode')), false);
});

test('opencode: on macOS the newest OpenCode Desktop command line is the one, before one on PATH; OPEN_ARTIFACTS_OPENCODE_BIN names one', async () => {
  const w = world();
  const desktop = (version: string): string => {
    const file = join(w.userHome, 'Library', 'Application Support', 'ai.opencode.desktop', 'cli', `${version}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`, 'opencode-cli');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '');
    return file;
  };
  desktop('2.4.0');
  const newest = desktop('2.10.1');
  const mac: AgentsContext = { ...w.ctx, platform: 'darwin' };
  // Off macOS: this computer's own system (its PATH and file names, `opencode.exe` on Windows), Linux on a Mac.
  const other: AgentsContext = { ...w.ctx, platform: w.ctx.platform === 'darwin' ? 'linux' : w.ctx.platform };
  assert.equal((await inspect(mac, driverOf('opencode')!)).cli, newest, '2.10 is newer than 2.4');
  assert.equal((await inspect(other, driverOf('opencode')!)).cli, null, 'not looked for off macOS');
  const onPath = w.install('opencode');
  assert.equal((await inspect(mac, driverOf('opencode')!)).cli, newest, 'Desktop\'s own is OpenCode 2; one on PATH may be OpenCode 1');
  assert.equal((await inspect(other, driverOf('opencode')!)).cli, onPath);
  const named = join(w.other, 'my-opencode');
  mkdirSync(w.other, { recursive: true });
  writeFileSync(named, '');
  // Named, it comes first: before Desktop's on macOS, before PATH on Windows (a Windows path is not absolute to macOS).
  const own = w.ctx.platform === 'win32' ? other : mac;
  assert.equal((await inspect({ ...own, env: { ...own.env, OPEN_ARTIFACTS_OPENCODE_BIN: named } }, driverOf('opencode')!)).cli, named);
});

test('omp: install and update pinned, uninstall, the old name after the new one; a file: link is dev', async () => {
  const w = world({ programs: ['omp'] });
  const result = await runAgentAction(w.ctx, 'omp', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(argv(w.calls), ['omp plugin install omp-open-artifacts@0.25.0']);
  assert.equal(result.app?.plugin.source, 'npm');
  assert.deepEqual(result.next, [{ code: 'omp-new-session' }]);
  w.calls.length = 0;
  assert.equal((await runAgentAction(w.withVersion('0.25.1'), 'omp', 'update')).app?.plugin.version, '0.25.1');
  assert.deepEqual(argv(w.calls), ['omp plugin install omp-open-artifacts@0.25.1']);
  w.calls.length = 0;
  assert.equal((await runAgentAction(w.ctx, 'omp', 'uninstall')).app?.plugin.state, 'absent');
  assert.deepEqual(argv(w.calls), ['omp plugin uninstall omp-open-artifacts']);

  const old = world({ programs: ['omp'] });
  writeJsonAt(join(old.userHome, '.omp', 'plugins', 'package.json'), { dependencies: { 'omp-open-artifact': '^0.21.0' } });
  writeJsonAt(join(old.userHome, '.omp', 'plugins', 'node_modules', 'omp-open-artifact', 'package.json'), { name: 'omp-open-artifact', version: '0.21.0' });
  const migrated = await runAgentAction(old.ctx, 'omp', 'migrate');
  assert.equal(migrated.ok, true, JSON.stringify(migrated.error));
  assert.deepEqual(argv(old.calls), ['omp plugin install omp-open-artifacts@0.25.0', 'omp plugin uninstall omp-open-artifact']);
  assert.equal(migrated.app?.plugin.legacy, null);

  const linked = world({ programs: ['omp'] });
  writeJsonAt(join(linked.other, 'omp', 'package.json'), { name: 'omp-open-artifacts', version: '0.24.0' });
  writeJsonAt(join(linked.userHome, '.omp', 'plugins', 'package.json'), { dependencies: { 'omp-open-artifacts': `file:${join(linked.other, 'omp')}` } });
  assert.equal((await runAgentAction(linked.ctx, 'omp', 'update')).error?.code, 'dev_install');
  assert.deepEqual(linked.calls, []);
});

// ---- the macOS apps: DeepSeek Harness and Orca

/** A context on macOS whose Applications folder holds `bundle` with its command line at `cli` inside. */
function onMac(w: World, bundle: string, cli: string[], ctx: AgentsContext = w.ctx): AgentsContext {
  const apps = join(w.userHome, '..', 'Applications');
  const file = join(apps, bundle, ...cli);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '');
  return { ...ctx, platform: 'darwin', appDirs: [apps] };
}
const DSH_CLI = ['Contents', 'Resources', 'runtime', 'cli', 'bin', 'dsh'];
const ORCA_CLI = ['Contents', 'Resources', 'bin', 'orca'];

const dshProfile = (w: World): string => join(w.userHome, '.dsh', 'profiles', 'desktop');

test('dsh: the app’s own command line adds and removes the package in the desktop profile, the app open or not', async () => {
  const w = world();
  writeJsonAt(join(dshProfile(w), 'package.json'), { name: 'dsh-profile-desktop', private: true });
  const ctx = onMac(w, 'DeepSeek Harness.app', DSH_CLI);
  const before = await statusOf(ctx, 'dsh');
  assert.equal(before.app.by, 'cli');
  assert.deepEqual(before.actions, ['install', 'guide']);

  // The app running (its executable alone) stops nothing: its command line shares the profile's lock with it.
  const bundle = posix.join(ctx.appDirs[0]!, 'DeepSeek Harness.app');
  writeFileSync(join(w.userHome, '.fake-ps'), `${bundle}/Contents/MacOS/DeepSeek Harness\n`);
  const result = await runAgentAction(ctx, 'dsh', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(argv(w.calls), ['dsh plugin --profile desktop add dsh-open-artifacts@0.25.0'], 'no process list is read');
  assert.deepEqual(result.app?.plugin, { state: 'current', version: '0.25.0', path: join(dshProfile(w), 'node_modules', 'dsh-open-artifacts'), source: 'npm', legacy: null });
  assert.deepEqual(result.next, [{ code: 'dsh-restart' }]);

  w.calls.length = 0;
  const later = onMac(w, 'DeepSeek Harness.app', DSH_CLI, w.withVersion('0.25.1'));
  assert.equal((await runAgentAction(later, 'dsh', 'update')).app?.plugin.version, '0.25.1');
  assert.deepEqual(argv(w.calls), ['dsh plugin --profile desktop add dsh-open-artifacts@0.25.1']);

  w.calls.length = 0;
  const removed = await runAgentAction(ctx, 'dsh', 'uninstall');
  assert.equal(removed.ok, true, JSON.stringify(removed.error));
  assert.deepEqual(argv(w.calls), ['dsh plugin --profile desktop remove dsh-open-artifacts']);
  assert.equal(removed.app?.plugin.state, 'absent');
});

test('dsh: the old name goes after the new one, in its own profile; a link: dependency is never changed; no dsh on PATH', async () => {
  const w = world();
  writeJsonAt(join(dshProfile(w), 'package.json'), { name: 'dsh-profile-desktop', private: true });
  const work = join(w.userHome, '.dsh', 'profiles', 'work');
  writeJsonAt(join(work, 'package.json'), { dependencies: { 'dsh-open-artifact': '^0.21.0' } });
  writeJsonAt(join(work, 'node_modules', 'dsh-open-artifact', 'package.json'), { name: 'dsh-open-artifact', version: '0.21.0' });
  const ctx = onMac(w, 'DeepSeek Harness.app', DSH_CLI);
  const migrated = await runAgentAction(ctx, 'dsh', 'migrate');
  assert.equal(migrated.ok, true, JSON.stringify(migrated.error));
  assert.deepEqual(argv(w.calls), ['dsh plugin --profile desktop add dsh-open-artifacts@0.25.0', 'dsh plugin --profile work remove dsh-open-artifact']);
  assert.equal(migrated.app?.plugin.legacy, null);

  const dev = world();
  dev.plant('dsh/link');
  writeJsonAt(join(dev.other, 'dsh', 'package.json'), { name: 'dsh-open-artifacts', version: '0.24.0' });
  const devCtx = onMac(dev, 'DeepSeek Harness.app', DSH_CLI);
  assert.deepEqual((await statusOf(devCtx, 'dsh')).actions, ['guide']);
  assert.equal((await runAgentAction(devCtx, 'dsh', 'update')).error?.code, 'dev_install');
  assert.deepEqual(dev.calls, []);

  // npm's dsh on PATH is used without the app; with it, the app's own comes first.
  const path = world({ programs: ['dsh'] });
  assert.equal((await statusOf(path.ctx, 'dsh')).app.cli, path.install('dsh'), 'npm’s dsh, without the app');
  const both = onMac(path, 'DeepSeek Harness.app', DSH_CLI);
  assert.equal((await statusOf(both, 'dsh')).app.cli, posix.join(both.appDirs[0]!, 'DeepSeek Harness.app', ...DSH_CLI), 'the app’s own first');
});

const webProfile = (w: World): string => join(w.userHome, '.dsh', 'profiles', 'web');

test('dsh: npm’s dsh on PATH adds to the web profile (made on its first add), needs pnpm, and never changes the desktop profile', async () => {
  const w = world({ programs: ['dsh'] });
  assert.deepEqual((await statusOf(w.ctx, 'dsh')).actions, ['install', 'guide']);

  // Without pnpm on PATH, npm's dsh says so: the pnpm the app carries is not its.
  const noPnpm = await runAgentAction(w.ctx, 'dsh', 'install');
  assert.equal(noPnpm.error?.code, 'cli_not_found');
  assert.equal(noPnpm.error?.message, 'The command line pnpm was not found.');
  assert.equal(existsSync(webProfile(w)), false);

  w.install('pnpm');
  w.calls.length = 0;
  const installed = await runAgentAction(w.ctx, 'dsh', 'install');
  assert.equal(installed.ok, true, JSON.stringify(installed.error));
  assert.deepEqual(argv(w.calls), ['dsh-cli plugin --profile web add dsh-open-artifacts@0.25.0']);
  assert.deepEqual(installed.app?.plugin, { state: 'current', version: '0.25.0', path: join(webProfile(w), 'node_modules', 'dsh-open-artifacts'), source: 'npm', legacy: null });
  assert.deepEqual(installed.next, [{ code: 'dsh-profile-restart', args: { profile: 'web' } }]);
  assert.equal(agentText(installed.next[0]!), 'If dsh web is running, stop it and start it again.');

  w.calls.length = 0;
  assert.equal((await runAgentAction(w.withVersion('0.25.1'), 'dsh', 'update')).app?.plugin.version, '0.25.1');
  assert.deepEqual(argv(w.calls), ['dsh-cli plugin --profile web add dsh-open-artifacts@0.25.1']);
  w.calls.length = 0;
  assert.equal((await runAgentAction(w.ctx, 'dsh', 'uninstall')).app?.plugin.state, 'absent');
  assert.deepEqual(argv(w.calls), ['dsh-cli plugin --profile web remove dsh-open-artifacts']);

  // The package in the desktop profile: only the app's own command line changes it, and it is not here.
  const desktop = world({ programs: ['dsh', 'pnpm'] });
  writeJsonAt(join(dshProfile(desktop), 'package.json'), { dependencies: { 'dsh-open-artifacts': '^0.24.0' } });
  writeJsonAt(join(dshProfile(desktop), 'node_modules', 'dsh-open-artifacts', 'package.json'), { name: 'dsh-open-artifacts', version: '0.24.0' });
  const refused = await runAgentAction(desktop.ctx, 'dsh', 'update');
  assert.equal(refused.error?.code, 'dsh_desktop_profile');
  assert.equal(refused.error?.message, 'Only DeepSeek Harness’s own command line changes its desktop profile, and it was not found.');
  assert.deepEqual(desktop.calls, []);
});

test('dsh: a dsh on PATH that links to the app’s own (as /usr/local/bin/dsh does) changes the desktop profile', { skip: !canSymlink && 'no symlinks here' }, async () => {
  const w = world();
  writeJsonAt(join(dshProfile(w), 'package.json'), { name: 'dsh-profile-desktop', private: true });
  const own = join(w.userHome, '..', 'Applications', 'DeepSeek Harness.app', ...DSH_CLI);
  mkdirSync(dirname(own), { recursive: true });
  writeFileSync(own, '');
  const onPath = w.install('dsh');
  rmSync(onPath);
  symlinkSync(own, onPath);
  const result = await runAgentAction(w.ctx, 'dsh', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(argv(w.calls), ['dsh plugin --profile desktop add dsh-open-artifacts@0.25.0']);
  assert.deepEqual(result.next, [{ code: 'dsh-restart' }]);
});

const orcaDir = (w: World): string => join(w.userHome, 'Library', 'Application Support', 'orca');
const orcaRunning = (w: World): void => writeJsonAt(join(orcaDir(w), 'orca-runtime.json'), { pid: 1 });

test('orca: not running, it is opened in the background first; the first install asks for approval; --approve installs it; an update keeps it', async () => {
  const w = world();
  const ctx = onMac(w, 'Orca.app', ORCA_CLI);
  assert.deepEqual((await statusOf(ctx, 'orca')).actions, ['install', 'guide']);
  const asked = await runAgentAction(ctx, 'orca', 'install');
  assert.equal(asked.ok, false);
  assert.equal(asked.error?.code, 'needs_approval');
  const fingerprint = /--approve (\S+?)\.$/.exec(asked.error!.message)?.[1];
  assert.ok(fingerprint, asked.error!.message);
  assert.equal(asked.error?.message, `Orca asks you to approve what the plugin may do (trusted-worker: agent:read, workspace:read): run again with --approve ${fingerprint}.`);
  // Asking whether Orca runs is not a step; opening it is.
  assert.deepEqual(argv(w.calls), ['orca status --json', 'orca open --json', 'orca plugin install openartifactsai/open-artifacts-orca@v0.25.0 --json']);
  assert.deepEqual(labels(asked), ['step-app-open', 'step-plugin-install']);
  assert.deepEqual(asked.steps.map((step) => step.code), [0, 3]);
  assert.equal(asked.app?.plugin.state, 'absent');

  // Running now: nothing opens it again.
  w.calls.length = 0;
  const approved = await runAgentAction(ctx, 'orca', 'install', { approve: fingerprint });
  assert.equal(approved.ok, true, JSON.stringify(approved.error));
  assert.deepEqual(argv(w.calls), ['orca status --json', `orca plugin install openartifactsai/open-artifacts-orca@v0.25.0 --json --approve ${fingerprint}`]);
  assert.deepEqual(labels(approved), ['step-plugin-install']);
  assert.equal(approved.app?.plugin.state, 'current');
  assert.equal(approved.app?.plugin.source, 'git');
  assert.deepEqual(approved.next, []);

  w.calls.length = 0;
  const later = onMac(w, 'Orca.app', ORCA_CLI, w.withVersion('0.26.0'));
  const updated = await runAgentAction(later, 'orca', 'update');
  assert.equal(updated.ok, true, JSON.stringify(updated.error));
  assert.deepEqual(argv(w.calls), ['orca status --json', 'orca plugin install openartifactsai/open-artifacts-orca@v0.26.0 --json']);
  assert.equal(updated.app?.plugin.version, '0.26.0');

  // Closed again: an update opens it too, and so does an uninstall.
  rmSync(join(orcaDir(w), 'orca-runtime.json'));
  w.calls.length = 0;
  const reopened = await runAgentAction(onMac(w, 'Orca.app', ORCA_CLI, w.withVersion('0.27.0')), 'orca', 'update');
  assert.equal(reopened.ok, true, JSON.stringify(reopened.error));
  assert.deepEqual(argv(w.calls), ['orca status --json', 'orca open --json', 'orca plugin install openartifactsai/open-artifacts-orca@v0.27.0 --json']);
  assert.deepEqual(labels(reopened), ['step-app-open', 'step-plugin-update']);

  rmSync(join(orcaDir(w), 'orca-runtime.json'));
  w.calls.length = 0;
  const removed = await runAgentAction(later, 'orca', 'uninstall');
  assert.equal(removed.ok, true, JSON.stringify(removed.error));
  assert.deepEqual(argv(w.calls), ['orca status --json', 'orca open --json', 'orca plugin uninstall openartifactsai.open-artifacts --json']);
  assert.equal(removed.app?.plugin.state, 'absent');
});

test('orca: when it cannot be opened, or its status cannot be read, the install says it is not running', async () => {
  const w = world();
  const ctx = onMac(w, 'Orca.app', ORCA_CLI);
  mkdirSync(orcaDir(w), { recursive: true });
  writeFileSync(join(orcaDir(w), 'fake-open-fails'), '');
  const closed = await runAgentAction(ctx, 'orca', 'install');
  assert.equal(closed.ok, false);
  assert.equal(closed.error?.code, 'app_not_running');
  assert.equal(closed.error?.message, 'Orca is not running: open it, then run again.');
  assert.deepEqual(argv(w.calls), ['orca status --json', 'orca open --json', 'orca plugin install openartifactsai/open-artifacts-orca@v0.25.0 --json']);
  // The step that failed first, which the page shows, is the open.
  assert.deepEqual(labels(closed), ['step-app-open', 'step-plugin-install']);
  assert.deepEqual(closed.steps.map((step) => step.code), [1, 1]);
  assert.match(closed.steps[0]!.tail, /runtime_open_timeout/);

  // An Orca whose status says nothing to read (too old, or failing): nothing is opened, as before.
  const old = world();
  const quiet = failing(onMac(old, 'Orca.app', ORCA_CLI), (args) => args[0] === 'status', { code: 1, stdout: '', stderr: 'unknown command status' });
  const unknown = await runAgentAction(quiet, 'orca', 'install');
  assert.equal(unknown.error?.code, 'app_not_running');
  assert.deepEqual(labels(unknown), ['step-plugin-install']);
});

test('orca: what its status command says, read as Orca prints it', () => {
  const said = (stdout: string, code = 0): boolean | null => orcaReachable({ code, stdout, stderr: '' });
  // As Orca 1.4 printed it while it was closed.
  const closed = { id: 'local-status', ok: true, result: { target: { kind: 'local' }, app: { running: false, pid: null }, runtime: { state: 'not_running', reachable: false, runtimeId: null }, graph: { state: 'not_running' } }, _meta: { runtimeId: 'none' } };
  assert.equal(said(JSON.stringify(closed, null, 2)), false);
  assert.equal(said(JSON.stringify({ ...closed, result: { ...closed.result, runtime: { state: 'ready', reachable: true, runtimeId: 'r1' } } })), true);
  assert.equal(said(`warning: something first\n${JSON.stringify(closed)}`), false);
  assert.equal(said(JSON.stringify(closed), 1), null);
  assert.equal(said(JSON.stringify({ ok: false, error: { code: 'runtime_unavailable' } })), null);
  assert.equal(said(JSON.stringify({ ok: true, result: {} })), null);
  assert.equal(said('not json {'), null);
  assert.equal(said(''), null);
});

test('orca: another repository’s plugin needs --replace and goes only once ours is in; the old name after the new one', async () => {
  const w = world();
  writeJsonAt(join(orcaDir(w), 'plugins', 'plugins.lock.json'), {
    version: 1,
    plugins: { 'fork.open-artifacts': { pluginKey: 'fork.open-artifacts', version: '0.24.0', source: { kind: 'git', url: 'https://github.com/fork/open-artifacts-orca' } } },
  });
  orcaRunning(w);
  const ctx = onMac(w, 'Orca.app', ORCA_CLI);
  const status = await statusOf(ctx, 'orca');
  assert.ok(status.notes.some((note) => note.code === 'replaces-other-source'));
  assert.equal((await runAgentAction(ctx, 'orca', 'repair')).error?.code, 'needs_replace');
  assert.deepEqual(w.calls, []);

  // Approval still to give: the fork stays.
  const asked = await runAgentAction(ctx, 'orca', 'repair', { replace: true });
  assert.equal(asked.error?.code, 'needs_approval');
  assert.deepEqual(argv(w.calls), ['orca status --json', 'orca plugin install openartifactsai/open-artifacts-orca@v0.25.0 --json']);
  const fingerprint = /--approve (\S+?)\.$/.exec(asked.error!.message)![1]!;
  w.calls.length = 0;
  const replaced = await runAgentAction(ctx, 'orca', 'repair', { replace: true, approve: fingerprint });
  assert.equal(replaced.ok, true, JSON.stringify(replaced.error));
  assert.deepEqual(argv(w.calls), ['orca status --json', `orca plugin install openartifactsai/open-artifacts-orca@v0.25.0 --json --approve ${fingerprint}`, 'orca plugin uninstall fork.open-artifacts --json']);

  const legacy = world();
  legacy.plant('orca/legacy');
  orcaRunning(legacy);
  const old = onMac(legacy, 'Orca.app', ORCA_CLI);
  const first = await runAgentAction(old, 'orca', 'migrate');
  assert.equal(first.error?.code, 'needs_approval');
  assert.equal((await statusOf(old, 'orca')).plugin.state, 'legacy', 'the old one stays until the new one is in');
  const print = /--approve (\S+?)\.$/.exec(first.error!.message)![1]!;
  legacy.calls.length = 0;
  const migrated = await runAgentAction(old, 'orca', 'migrate', { approve: print });
  assert.equal(migrated.ok, true, JSON.stringify(migrated.error));
  // Asked once for the whole migration.
  assert.deepEqual(argv(legacy.calls), ['orca status --json', `orca plugin install openartifactsai/open-artifacts-orca@v0.25.0 --json --approve ${print}`, 'orca plugin uninstall someone.open-artifact --json']);
  assert.equal(migrated.app?.plugin.legacy, null);
});

// ---- the command line and update --all

test('--approve is the person’s: it is in the command an agent session is refused; update --all takes the converted apps', async () => {
  const w = world();
  const ctx = onMac(w, 'Orca.app', ORCA_CLI);
  const asked: string[] = [];
  await assert.rejects(
    agentsCommand('install', {
      args: ['orca', '--approve', 'ap1-123', '--json'],
      out: () => undefined,
      personOnly: (_act, command) => {
        asked.push(command);
        throw new Error('refused');
      },
      context: () => ctx,
    }),
    /refused/,
  );
  assert.deepEqual(asked, ['open-artifacts agents install orca --approve ap1-123']);
  await assert.rejects(agentsCommand('install', { args: ['orca', '--approve'], out: () => undefined, personOnly: () => undefined, context: () => ctx }), /--approve needs a value/);

  const all = world({ programs: ['pi', 'omp', 'opencode'] });
  assert.equal((await runAgentAction(all.ctx, 'pi', 'install')).ok, true);
  assert.equal((await runAgentAction(all.ctx, 'omp', 'install')).ok, true);
  assert.equal((await runAgentAction(all.ctx, 'opencode', 'install')).ok, true);
  all.calls.length = 0;
  const batch = await updateAllAgents(all.withVersion('0.25.1'));
  assert.deepEqual(batch.results.map((result) => [result.app?.id, result.ok]), [
    ['pi', true],
    ['omp', true],
    ['opencode', true],
  ]);
  assert.deepEqual(argv(all.calls).filter((line) => !line.endsWith(' --version')), [
    'pi install npm:pi-open-artifacts@0.25.1',
    'omp plugin install omp-open-artifacts@0.25.1',
    'opencode plugin remove opencode-open-artifacts@0.25.0',
    'opencode plugin add opencode-open-artifacts@0.25.1',
  ]);
});
