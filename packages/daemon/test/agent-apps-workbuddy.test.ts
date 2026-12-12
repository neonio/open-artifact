/**
 * WorkBuddy: where its command line is (only inside its `.app`, or named by `OPEN_ARTIFACTS_WORKBUDDY_BIN`), which folder
 * its files are in (its `product.json`'s `dataFolderName`), what the engine finds there (the fixtures, in the shapes
 * WorkBuddy's command line wrote), what it runs and with which variables (the fake in `e2e/lib/fake-agent-apps.mjs`,
 * run in process), a signed-out app and a printed failure, the steps by hand, and its plugin's skill at the plugin's
 * root (no `skills/` folder, whose type skills WorkBuddy would load too).
 */

import { world, writeJsonAt } from './agent-apps-helpers.ts';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { test } from 'node:test';
import { shellWord } from '../src/paths.ts';
import { agentText, type AgentAppStatus, type AgentGuide } from '../src/agent-apps/contract.ts';
import type { AgentsContext, ExecResult } from '../src/agent-apps/context.ts';
import { guideFor, inspect, runAgentAction } from '../src/agent-apps/engine.ts';
import { readLedger } from '../src/agent-apps/ledger.ts';
import { driverOf } from '../src/agent-apps/registry.ts';
import type { Call, World } from './agent-apps-helpers.ts';

const CLI = ['Contents', 'Resources', 'app.asar.unpacked', 'cli', 'bin', 'codebuddy'];
const argv = (calls: Call[]): string[] => calls.map((call) => `${call.app} ${call.args.join(' ')}`);
const labels = (result: { steps: Array<{ label: string }> }): string[] => result.steps.map((step) => step.label);
const codes = (status: AgentAppStatus): string[] => status.notes.map((note) => note.code);
const stepCodes = (guide: AgentGuide): string[] => guide.steps.map((step) => step.code);
const statusOf = async (ctx: AgentsContext): Promise<AgentAppStatus> => (await inspect(ctx, driverOf('workbuddy')!)).status;
const configOf = (w: World, folder = '.workbuddy-ai'): string => join(w.userHome, folder);

/**
 * A context on macOS whose Applications folder holds `bundle` (`WorkBuddy AI.app`), with its command line inside unless
 * `cli` is false, and a `product.json` beside it naming `dataFolder` when given.
 */
function onMac(w: World, options: { bundle?: string; cli?: boolean; dataFolder?: string; ctx?: AgentsContext } = {}): AgentsContext {
  const apps = join(w.userHome, '..', 'Applications');
  const bundle = join(apps, options.bundle ?? 'WorkBuddy AI.app');
  mkdirSync(bundle, { recursive: true });
  const file = join(bundle, ...CLI);
  if (options.cli !== false) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '');
  }
  if (options.dataFolder) writeJsonAt(join(dirname(dirname(file)), 'product.json'), { productName: 'WorkBuddy AI', dataFolderName: options.dataFolder });
  return { ...(options.ctx ?? w.ctx), platform: 'darwin', appDirs: [apps] };
}
/** The command line inside the `.app` of `onMac`, as the engine finds it. */
const cliIn = (ctx: AgentsContext, bundle = 'WorkBuddy AI.app'): string => posix.join(ctx.appDirs[0]!, bundle, ...CLI);
/** A context whose command line answers `answer` for the calls `when` picks (the rest go to the fake). */
const answering = (ctx: AgentsContext, when: (args: readonly string[]) => boolean, answer: ExecResult): AgentsContext => ({
  ...ctx,
  exec: async (file, args, options) => (when(args) ? answer : ctx.exec(file, args, options)),
});

// ---- where it is

test('workbuddy: its command line is only the one inside its .app (or the one OPEN_ARTIFACTS_WORKBUDDY_BIN names)', async () => {
  // A codebuddy on PATH is CodeBuddy Code: never WorkBuddy's.
  const none = world({ programs: ['codebuddy', 'workbuddy'] });
  const missing = await statusOf(none.ctx);
  assert.equal(missing.app.found, false);
  assert.equal(missing.app.cli, null);
  assert.deepEqual(missing.actions, ['guide'], 'only the steps by hand');
  assert.deepEqual(none.calls, []);

  const w = world();
  const ctx = onMac(w);
  const found = await statusOf(ctx);
  assert.deepEqual(found.app, { found: true, by: 'cli', cli: cliIn(ctx), bundle: posix.join(ctx.appDirs[0]!, 'WorkBuddy AI.app') });
  assert.equal(found.title, 'WorkBuddy');
  assert.equal(found.plugin.state, 'absent');
  assert.deepEqual(found.actions, ['install', 'guide', 'prepare']);

  // The mainland build's name, when WorkBuddy AI is not there.
  const mainland = world();
  const other = onMac(mainland, { bundle: 'WorkBuddy.app' });
  assert.equal((await statusOf(other)).app.cli, cliIn(other, 'WorkBuddy.app'));

  // Named by its variable.
  const named = world();
  const file = named.install('workbuddy');
  assert.equal((await statusOf({ ...named.ctx, env: { ...named.ctx.env, OPEN_ARTIFACTS_WORKBUDDY_BIN: file } })).app.cli, file);

  // The .app without its command line, and the folder alone: found, nothing to run.
  const bare = world();
  const bundleOnly = await statusOf(onMac(bare, { cli: false }));
  assert.equal(bundleOnly.app.by, 'bundle');
  assert.ok(codes(bundleOnly).includes('cli-not-found'));
  assert.deepEqual(bundleOnly.actions, ['guide', 'prepare']);
  const refused = await runAgentAction(onMac(bare, { cli: false }), 'workbuddy', 'install');
  assert.equal(refused.error?.code, 'cli_not_found');
  assert.match(refused.error!.message, /OPEN_ARTIFACTS_WORKBUDDY_BIN/);

  // Elsewhere than on macOS the .app is not looked in; its folder still says it is used here.
  const linux = world();
  const elsewhere = { ...onMac(linux), platform: 'linux' as const };
  assert.equal((await statusOf(elsewhere)).app.found, false);
  mkdirSync(configOf(linux));
  const byFolder = await statusOf(elsewhere);
  assert.equal(byFolder.app.by, 'config');
  assert.deepEqual(byFolder.actions, ['guide', 'prepare']);
});

test('workbuddy: its files are in the folder product.json names (else ~/.workbuddy-ai, or $WORKBUDDY_CONFIG_DIR); ~/.workbuddy says nothing', async () => {
  const logs = world();
  mkdirSync(join(logs.userHome, '.workbuddy', 'logs'), { recursive: true });
  assert.equal((await statusOf(logs.ctx)).app.found, false, 'a folder of logs is not the app');

  const w = world();
  w.plant('workbuddy/installed');
  const ctx = onMac(w);
  assert.equal((await statusOf(ctx)).plugin.state, 'current');
  // Another build's folder, as its product.json names it.
  renameSync(configOf(w), configOf(w, '.workbuddy'));
  assert.equal((await statusOf(ctx)).plugin.state, 'absent');
  const named = onMac(w, { dataFolder: '.workbuddy' });
  const status = await statusOf(named);
  assert.equal(status.plugin.state, 'broken', 'found there; the install path still names ~/.workbuddy-ai');
  // A product.json that names no plain folder is not followed.
  writeJsonAt(join(dirname(dirname(cliIn(named))), 'product.json'), { dataFolderName: '../elsewhere' });
  assert.equal((await statusOf(named)).plugin.state, 'absent');

  const moved = world();
  moved.plant('workbuddy/installed');
  const elsewhere = join(moved.userHome, 'elsewhere');
  renameSync(configOf(moved), elsewhere);
  const env = { ...moved.ctx.env, WORKBUDDY_CONFIG_DIR: elsewhere };
  assert.equal((await statusOf({ ...moved.ctx, env })).app.by, 'config');
  assert.equal((await statusOf({ ...onMac(moved), env })).plugin.state, 'broken', 'read from there; the install path still names ~/.workbuddy-ai');
});

// ---- what is installed

test('workbuddy: installed from the managed marketplace is current, outdated, turned off, broken; another folder is another source', async () => {
  const w = world();
  w.plant('workbuddy/installed');
  const ctx = onMac(w);
  const status = await statusOf(ctx);
  assert.deepEqual(status.plugin, { state: 'current', version: '0.25.0', path: join(configOf(w), 'plugins', 'cache', 'open-artifacts', 'open-artifacts', '0.25.0'), source: 'managed', legacy: null });
  assert.deepEqual(status.actions, ['uninstall', 'repair', 'guide']);
  assert.deepEqual(codes(status), []);
  const detection = driverOf('workbuddy')!.detect(ctx);
  assert.deepEqual(detection.folders, [join(w.market, 'workbuddy')], 'the marketplace folder’s plugin is read live');
  assert.equal(detection.legacy, null);
  const later = await statusOf(onMac(w, { ctx: w.withVersion('0.25.1') }));
  assert.equal(later.plugin.state, 'outdated');
  assert.deepEqual(later.actions, ['update', 'uninstall', 'repair', 'guide']);

  const off = world();
  off.plant('workbuddy/disabled');
  assert.ok(codes(await statusOf(onMac(off))).includes('disabled'));

  const gone = world();
  gone.plant('workbuddy/installed');
  rmSync(join(configOf(gone), 'plugins', 'cache'), { recursive: true });
  const broken = await statusOf(onMac(gone));
  assert.equal(broken.plugin.state, 'broken');
  assert.deepEqual(codes(broken), ['broken-folder-missing']);

  const other = world();
  other.plant('workbuddy/other-folder');
  const elsewhere = await statusOf(onMac(other));
  assert.deepEqual([elsewhere.plugin.state, elsewhere.plugin.version, elsewhere.plugin.source], ['outdated', '0.24.0', 'directory']);
  assert.deepEqual(codes(elsewhere), ['replaces-other-source']);

  // A marketplace of the name from GitHub, with nothing installed from it: an install replaces it.
  const github = world();
  writeJsonAt(join(configOf(github), 'plugins', 'known_marketplaces.json'), { 'open-artifacts': { manifestName: 'open-artifacts', type: 'github', source: { source: 'github', repo: 'someone/open-artifacts' }, installLocation: join(configOf(github), 'plugins', 'marketplaces', 'open-artifacts') } });
  const fromGit = await statusOf(onMac(github));
  assert.equal(fromGit.plugin.state, 'absent');
  assert.deepEqual(fromGit.notes, [{ code: 'replaces-other-source', args: { path: 'someone/open-artifacts', source: 'git' } }]);
});

test('workbuddy: its plugin carries the skill at its root, whose vendor/runtime.json is the one read; a skills/ folder is not', async () => {
  const w = world();
  w.plant('workbuddy/installed');
  const ctx = onMac(w);
  const installed = join(configOf(w), 'plugins', 'cache', 'open-artifacts', 'open-artifacts', '0.25.0');
  writeJsonAt(join(installed, 'skills', 'open-artifacts', 'vendor', 'runtime.json'), { version: '0.24.0' });
  assert.equal((await statusOf(ctx)).plugin.state, 'current', 'a skills/ folder is not where it carries the skill');
  writeJsonAt(join(installed, 'vendor', 'runtime.json'), { version: '0.24.0' });
  const status = await statusOf(ctx);
  assert.equal(status.plugin.state, 'broken');
  assert.deepEqual(status.notes, [{ code: 'broken-version-mismatch', args: { manifest: '0.25.0', runtime: '0.24.0' } }]);
  writeJsonAt(join(installed, 'vendor', 'runtime.json'), { version: '0.25.0' });
  assert.equal((await statusOf(ctx)).plugin.state, 'current');
});

// ---- what the engine runs

test('workbuddy install, update, uninstall: its commands, run with the two variables it needs; detection says each worked', async () => {
  const w = world();
  const ctx = onMac(w);
  const cli = cliIn(ctx);
  const result = await runAgentAction(ctx, 'workbuddy', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(argv(w.calls), [`workbuddy plugin marketplace add ${w.market}`, 'workbuddy plugin install open-artifacts@open-artifacts --scope user']);
  for (const call of w.calls) {
    assert.equal(call.env.CODEBUDDY_FORCE_LITE_WB_BUNDLE, '1');
    assert.equal(call.env.CODEBUDDY_CONFIG_DIR, configOf(w));
    assert.ok(call.env.PATH, 'the merged PATH, so its #!/usr/bin/env node finds node');
  }
  assert.deepEqual(labels(result), ['step-assemble', 'step-marketplace-file', 'step-marketplace-add', 'step-plugin-install']);
  // The command a step shows is one to copy: the variables come first.
  const prefix = `CODEBUDDY_FORCE_LITE_WB_BUNDLE=1 CODEBUDDY_CONFIG_DIR=${shellWord(configOf(w), 'darwin')} ${shellWord(cli, 'darwin')}`;
  assert.equal(result.steps[2]!.command, `${prefix} plugin marketplace add ${shellWord(w.market, 'darwin')}`);
  assert.deepEqual(result.app?.plugin, { state: 'current', version: '0.25.0', path: join(configOf(w), 'plugins', 'cache', 'open-artifacts', 'open-artifacts', '0.25.0'), source: 'managed', legacy: null });
  assert.deepEqual(result.next, [{ code: 'workbuddy-new-task' }]);
  assert.equal(agentText(result.next[0]!), 'Start a new task in WorkBuddy to load the plugin.');
  assert.deepEqual(JSON.parse(readFileSync(join(w.market, '.codebuddy-plugin', 'marketplace.json'), 'utf8')).plugins, [{ name: 'open-artifacts', source: './workbuddy' }]);
  // The plugin it assembled carries the skill at its root.
  for (const entry of ['SKILL.md', join('scripts', 'open-artifacts.mjs'), join('vendor', 'runtime.json'), join('.codebuddy-plugin', 'plugin.json')]) assert.ok(existsSync(join(w.market, 'workbuddy', entry)), entry);
  assert.equal(existsSync(join(w.market, 'workbuddy', 'skills')), false);
  assert.equal(JSON.parse(readFileSync(join(configOf(w), 'settings.json'), 'utf8')).enabledPlugins['open-artifacts@open-artifacts'], true);
  assert.equal(readLedger(w.ctx).apps.workbuddy?.method, 'cli');

  // The marketplace already points at the managed folder: an update only updates.
  w.calls.length = 0;
  const later = onMac(w, { ctx: w.withVersion('0.25.1') });
  const updated = await runAgentAction(later, 'workbuddy', 'update');
  assert.equal(updated.ok, true, JSON.stringify(updated.error));
  assert.deepEqual(argv(w.calls), ['workbuddy plugin update open-artifacts@open-artifacts']);
  assert.equal(updated.app?.plugin.version, '0.25.1');
  assert.deepEqual(updated.next, [{ code: 'workbuddy-new-task' }]);

  w.calls.length = 0;
  const removed = await runAgentAction(later, 'workbuddy', 'uninstall');
  assert.equal(removed.ok, true, JSON.stringify(removed.error));
  assert.deepEqual(argv(w.calls), ['workbuddy plugin uninstall open-artifacts@open-artifacts', 'workbuddy plugin marketplace remove open-artifacts']);
  assert.ok(w.calls.every((call) => call.env.CODEBUDDY_CONFIG_DIR === configOf(w)));
  assert.equal(removed.app?.plugin.state, 'absent');
  assert.deepEqual(JSON.parse(readFileSync(join(configOf(w), 'plugins', 'known_marketplaces.json'), 'utf8')), {});
  assert.equal(existsSync(join(w.market, 'workbuddy')), false, 'the managed folder goes with it');
  assert.equal(existsSync(join(w.market, '.codebuddy-plugin', 'marketplace.json')), false);
  assert.deepEqual(removed.next, [{ code: 'workbuddy-new-task' }]);
  assert.equal(readLedger(w.ctx).apps.workbuddy, undefined);
});

test('workbuddy: the folder product.json names is the one the command line is pointed at', async () => {
  const w = world();
  const ctx = onMac(w, { dataFolder: '.workbuddy' });
  const result = await runAgentAction(ctx, 'workbuddy', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.ok(w.calls.every((call) => call.env.CODEBUDDY_CONFIG_DIR === configOf(w, '.workbuddy')));
  assert.ok(existsSync(join(configOf(w, '.workbuddy'), 'plugins', 'installed_plugins.json')));
  assert.equal(existsSync(configOf(w)), false);
});

test('workbuddy: the name from another folder needs --replace (nothing runs); with it, add repoints (no remove)', async () => {
  const w = world();
  w.plant('workbuddy/other-folder');
  const ctx = onMac(w);
  const refused = await runAgentAction(ctx, 'workbuddy', 'update');
  assert.equal(refused.error?.code, 'needs_replace');
  assert.deepEqual(w.calls, []);
  assert.equal(existsSync(w.market), false, 'nothing is assembled before the refusal');
  const replaced = await runAgentAction(ctx, 'workbuddy', 'update', { replace: true });
  assert.equal(replaced.ok, true, JSON.stringify(replaced.error));
  assert.deepEqual(argv(w.calls), [`workbuddy plugin marketplace add ${w.market}`, 'workbuddy plugin update open-artifacts@open-artifacts']);
  assert.deepEqual([replaced.app?.plugin.state, replaced.app?.plugin.source], ['current', 'managed']);

  // The person's own marketplace stays on an uninstall.
  const own = world();
  own.plant('workbuddy/other-folder');
  const mine = onMac(own);
  const removed = await runAgentAction(mine, 'workbuddy', 'uninstall');
  assert.equal(removed.ok, true, JSON.stringify(removed.error));
  assert.deepEqual(argv(own.calls), ['workbuddy plugin uninstall open-artifacts@open-artifacts']);
  assert.ok(JSON.parse(readFileSync(join(configOf(own), 'plugins', 'known_marketplaces.json'), 'utf8'))['open-artifacts']);
});

test('workbuddy signed out: every action stops with app_signed_out, whatever the exit code, and leaves nothing', async () => {
  const w = world();
  const ctx = onMac(w);
  mkdirSync(configOf(w), { recursive: true });
  writeFileSync(join(configOf(w), 'fake-signed-out'), '');
  const out = await runAgentAction(ctx, 'workbuddy', 'install');
  assert.equal(out.ok, false);
  assert.equal(out.error?.code, 'app_signed_out');
  assert.equal(out.error?.message, 'WorkBuddy is signed out: open it and sign in, then run again.');
  assert.deepEqual(argv(w.calls), [`workbuddy plugin marketplace add ${w.market}`], 'it stops at the first command');
  assert.equal(existsSync(join(w.market, 'workbuddy')), false, 'the folder assembled for it is taken back');
  assert.equal(readLedger(w.ctx).apps.workbuddy, undefined);

  // The sentence with exit code 0 is the same refusal.
  rmSync(join(configOf(w), 'fake-signed-out'));
  const quiet = answering(ctx, (args) => args[1] === 'install', { code: 0, stdout: 'Authentication required. Please use /login command to sign in to your account', stderr: '' });
  assert.equal((await runAgentAction(quiet, 'workbuddy', 'install')).error?.code, 'app_signed_out');

  // An uninstall too (tolerated steps), so that it is not taken for an uninstall that did not work.
  assert.equal((await runAgentAction(ctx, 'workbuddy', 'install')).ok, true);
  writeFileSync(join(configOf(w), 'fake-signed-out'), '');
  const kept = await runAgentAction(ctx, 'workbuddy', 'uninstall');
  assert.equal(kept.error?.code, 'app_signed_out');
  assert.equal(kept.app?.plugin.state, 'current');
  assert.ok(existsSync(join(w.market, 'workbuddy')));
});

test('workbuddy: a printed ✘ Failed stops a step that must work, exit code 0 or not; an uninstall leaves it to detection', async () => {
  const w = world();
  const ctx = onMac(w);
  const failing = answering(ctx, (args) => args[1] === 'install', { code: 0, stdout: '✘ Failed to install plugin open-artifacts@open-artifacts: disk full', stderr: '' });
  const result = await runAgentAction(failing, 'workbuddy', 'install');
  assert.equal(result.error?.code, 'step_failed');
  assert.match(result.error!.message, /^A step failed: Install the plugin with the app\. \(CODEBUDDY_FORCE_LITE_WB_BUNDLE=1 /);
  assert.equal(result.steps.at(-1)?.code, 0);
  assert.equal(existsSync(join(w.market, 'workbuddy')), false);

  const fresh = world();
  const added = answering(onMac(fresh), (args) => args[1] === 'marketplace', { code: 0, stdout: '✘ Failed to add marketplace: no marketplace', stderr: '' });
  const notAdded = await runAgentAction(added, 'workbuddy', 'install');
  assert.equal(notAdded.error?.code, 'step_failed');
  assert.deepEqual(labels(notAdded).at(-1), 'step-marketplace-add');

  // Installed; a marketplace remove that prints a failure does not stop the uninstall, whose plugin is gone.
  w.calls.length = 0;
  assert.equal((await runAgentAction(ctx, 'workbuddy', 'install')).ok, true);
  const removeFails = answering(ctx, (args) => args[1] === 'marketplace', { code: 0, stdout: '✘ Failed to remove marketplace: Marketplace open-artifacts not found', stderr: '' });
  const removed = await runAgentAction(removeFails, 'workbuddy', 'uninstall');
  assert.equal(removed.ok, true, JSON.stringify(removed.error));
  assert.equal(removed.app?.plugin.state, 'absent');
});

test('workbuddy remove-legacy: only what its files list (it never had the old name)', async () => {
  const w = world();
  w.plant('workbuddy/installed');
  const ctx = onMac(w);
  assert.ok(!(await statusOf(ctx)).actions.includes('remove-legacy'));
  writeJsonAt(join(configOf(w), 'plugins', 'known_marketplaces.json'), {
    ...JSON.parse(readFileSync(join(configOf(w), 'plugins', 'known_marketplaces.json'), 'utf8')),
    'open-artifact': { source: { source: 'directory', path: w.other }, installLocation: w.other },
  });
  const status = await statusOf(ctx);
  assert.deepEqual(status.actions, ['uninstall', 'repair', 'remove-legacy', 'guide']);
  const result = await runAgentAction(ctx, 'workbuddy', 'remove-legacy');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(argv(w.calls), ['workbuddy plugin marketplace remove open-artifact']);
});

// ---- by hand

test('workbuddy guide: prepare the folder, add it in the app as a marketplace, install; on macOS the same with its command line', async () => {
  const w = world();
  const ctx = onMac(w);
  const cli = cliIn(ctx);
  const before = await guideFor(ctx, 'workbuddy');
  assert.deepEqual(stepCodes(before), ['guide-use-install', 'guide-prepare', 'guide-workbuddy-add-marketplace', 'guide-workbuddy-install', 'guide-workbuddy-cli', 'guide-run', 'guide-run']);
  assert.equal(before.steps[0]!.command, 'open-artifacts agents install workbuddy');
  assert.equal(before.steps[1]!.path, join(w.market, 'workbuddy'));
  assert.equal(before.steps[2]!.path, w.market);
  assert.equal(agentText(before.steps[2]!), `In WorkBuddy, add the folder ${w.market} as a plugin marketplace.`);
  const prefix = `CODEBUDDY_FORCE_LITE_WB_BUNDLE=1 CODEBUDDY_CONFIG_DIR=${shellWord(configOf(w), 'darwin')} ${shellWord(cli, 'darwin')}`;
  assert.ok(prefix.includes('"'), 'the path inside "WorkBuddy AI.app" is quoted');
  assert.deepEqual(before.steps.slice(-2).map((step) => step.command), [`${prefix} plugin marketplace add ${shellWord(w.market, 'darwin')}`, `${prefix} plugin install open-artifacts@open-artifacts --scope user`]);

  const prepared = await runAgentAction(ctx, 'workbuddy', 'prepare');
  assert.equal(prepared.ok, true, JSON.stringify(prepared.error));
  assert.deepEqual(labels(prepared), ['step-assemble', 'step-marketplace-file']);
  assert.ok(existsSync(join(w.market, 'workbuddy', '.codebuddy-plugin', 'plugin.json')));
  assert.ok(existsSync(join(w.market, '.codebuddy-plugin', 'marketplace.json')), 'the folder is a marketplace to add');
  assert.deepEqual(w.calls, [], 'nothing of WorkBuddy’s runs');
  assert.ok(!stepCodes(await guideFor(ctx, 'workbuddy')).includes('guide-prepare'));

  // Elsewhere: the steps in the app only.
  const linux = world();
  mkdirSync(configOf(linux));
  const there = await guideFor({ ...linux.ctx, platform: 'linux' }, 'workbuddy');
  assert.deepEqual(stepCodes(there), ['guide-prepare', 'guide-workbuddy-add-marketplace', 'guide-workbuddy-install']);
});
