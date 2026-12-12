/**
 * Kimi Work: where its command line is (only inside `Kimi.app`, or named by `OPEN_ARTIFACTS_KIMI_BIN`; macOS only), the
 * Node.js it runs with, which share folder its files are in, what the engine finds there (the fixtures, in the shapes
 * Kimi wrote them: a registration in its Personal market, its `installed.json` and copy), what it runs (the fake
 * `kimi-daimon` in `e2e/lib/fake-agent-apps.mjs`, run in process) and what the person clicks after it (install, update:
 * pending until then), Kimi's refusals, a name installed elsewhere, and the steps by hand.
 */

import { REPO, world, writeJsonAt } from './agent-apps-helpers.ts';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { shellWord } from '../src/paths.ts';
import { agentText, type AgentAppStatus, type AgentGuide } from '../src/agent-apps/contract.ts';
import type { AgentsContext, ExecResult } from '../src/agent-apps/context.ts';
import { guideFor, inspect, runAgentAction } from '../src/agent-apps/engine.ts';
import { readLedger } from '../src/agent-apps/ledger.ts';
import { driverOf } from '../src/agent-apps/registry.ts';
import type { Call, World } from './agent-apps-helpers.ts';

/** What the person does in Kimi Work (the fake's stand-ins for their clicks). */
const kimiApp = (await import(pathToFileURL(join(REPO, 'e2e', 'lib', 'fake-agent-apps.mjs')).href)) as {
  clickKimiInstall(share: string): string;
  installKimiDirectly(share: string, folder: string): string;
};

const CLI = ['Contents', 'Resources', 'resources', 'daimon-bundle', 'bin', 'kimi-daimon'];
const NODE = ['Contents', 'Resources', 'resources', 'runtime', 'node'];
const argv = (calls: Call[]): string[] => calls.map((call) => `${call.app} ${call.args.join(' ')}`);
const labels = (result: { steps: Array<{ label: string }> }): string[] => result.steps.map((step) => step.label);
const codes = (status: AgentAppStatus): string[] => status.notes.map((note) => note.code);
const stepCodes = (guide: AgentGuide): string[] => guide.steps.map((step) => step.code);
const statusOf = async (ctx: AgentsContext): Promise<AgentAppStatus> => (await inspect(ctx, driverOf('kimi')!)).status;
/** Kimi Work's share folder, where it is when nothing names another. */
const shareOf = (w: World): string => join(w.userHome, 'Library', 'Application Support', 'kimi-desktop', 'daimon-share');
const registrationOf = (share: string): Record<string, unknown> | null => {
  const file = join(share, 'daimon', 'plugin-market', 'personal', 'open-artifacts.json');
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : null;
};
/** Kimi's copy of the plugin, once installed. */
const copyOf = (w: World): string => join(shareOf(w), 'daimon', 'runtime', 'kimi-code', 'home', 'plugins', 'managed', 'open-artifacts');

/**
 * A context on macOS whose Applications folder holds `Kimi.app`, with its command line inside unless `cli` is false,
 * and the Node.js it carries unless `node` is false.
 */
function onMac(w: World, options: { cli?: boolean; node?: boolean; ctx?: AgentsContext } = {}): AgentsContext {
  const apps = join(w.userHome, '..', 'Applications');
  const bundle = join(apps, 'Kimi.app');
  mkdirSync(bundle, { recursive: true });
  for (const [want, parts] of [
    [options.cli !== false, CLI],
    [options.node !== false, NODE],
  ] as const) {
    if (!want) continue;
    mkdirSync(dirname(join(bundle, ...parts)), { recursive: true });
    writeFileSync(join(bundle, ...parts), '');
  }
  return { ...(options.ctx ?? w.ctx), platform: 'darwin', appDirs: [apps] };
}
/** The command line inside the `.app` of `onMac`, as the engine finds it, and the Node.js beside it. */
const cliIn = (ctx: AgentsContext): string => posix.join(ctx.appDirs[0]!, 'Kimi.app', ...CLI);
const nodeIn = (ctx: AgentsContext): string => resolve(dirname(cliIn(ctx)), '..', '..', 'runtime', 'node');
/** A context whose command line answers `answer` for the calls `when` picks (the rest go to the fake). */
const answering = (ctx: AgentsContext, when: (args: readonly string[]) => boolean, answer: ExecResult): AgentsContext => ({
  ...ctx,
  exec: async (file, args, options) => (when(args) ? answer : ctx.exec(file, args, options)),
});
/** The managed folder as `agents install` leaves it, at `version` (only its manifest). */
const managedAt = (w: World, version: string): void => writeJsonAt(join(w.market, 'kimi', 'kimi.plugin.json'), { name: 'open-artifacts', version });

// ---- where it is

test('kimi: its command line is only the one inside Kimi.app (or the one OPEN_ARTIFACTS_KIMI_BIN names), on macOS', async () => {
  // Give the simulated Mac a POSIX PATH even when the test runs on Windows.
  const bin = '/test-bin';
  const file = posix.join(bin, 'kimi-daimon');
  const none = world({
    overrides: {
      platform: 'darwin',
      env: { PATH: bin },
      exists: (path) => path === file || path === posix.join(bin, 'kimi') || existsSync(path),
    },
  });
  const missing = await statusOf(none.ctx);
  assert.equal(missing.app.found, false);
  assert.equal(missing.app.cli, null);
  assert.deepEqual(missing.actions, ['guide'], 'only the steps by hand');
  assert.deepEqual(none.calls, []);

  const w = world();
  const ctx = onMac(w);
  const found = await statusOf(ctx);
  assert.deepEqual(found.app, { found: true, by: 'cli', cli: cliIn(ctx), bundle: posix.join(ctx.appDirs[0]!, 'Kimi.app') });
  assert.equal(found.title, 'Kimi Work');
  assert.equal(found.method, 'cli');
  assert.equal(found.plugin.state, 'absent');
  assert.deepEqual(found.actions, ['install', 'guide', 'prepare']);
  assert.deepEqual(codes(found), []);
  assert.deepEqual(w.calls, [], 'the list runs nothing of Kimi’s');

  // Named by its variable.
  const named = { ...onMac(none, { cli: false }), env: { ...none.ctx.env, OPEN_ARTIFACTS_KIMI_BIN: file } };
  assert.equal((await statusOf(named)).app.cli, file);

  // The .app without its command line, and the app's folder alone: found, nothing to run.
  const bare = world();
  const bundleOnly = await statusOf(onMac(bare, { cli: false }));
  assert.equal(bundleOnly.app.by, 'bundle');
  assert.ok(codes(bundleOnly).includes('cli-not-found'));
  assert.deepEqual(bundleOnly.actions, ['guide', 'prepare']);
  const refused = await runAgentAction(onMac(bare, { cli: false }), 'kimi', 'install');
  assert.equal(refused.error?.code, 'cli_not_found');
  assert.match(refused.error!.message, /OPEN_ARTIFACTS_KIMI_BIN/);
  const folder = world();
  mkdirSync(join(folder.userHome, 'Library', 'Application Support', 'kimi-desktop'), { recursive: true });
  assert.equal((await statusOf({ ...folder.ctx, platform: 'darwin' })).app.by, 'config');

  // Elsewhere it is not looked for, and a command line named there changes nothing.
  for (const platform of ['linux', 'win32'] as const) {
    const there = await statusOf({ ...onMac(world()), platform });
    assert.equal(there.app.found, false, platform);
    assert.deepEqual(codes(there), ['detection-other-system'], platform);
  }
  const elsewhere = { ...named, platform: 'linux' as const };
  const notThere = await runAgentAction(elsewhere, 'kimi', 'install');
  assert.equal(notThere.error?.code, 'not_available');
  assert.deepEqual(none.calls, []);
  assert.equal(existsSync(join(none.market, 'kimi')), false);
});

test('kimi: its share folder is $KIMI_SHARE_DIR, else the one daimon-storage.json names, else daimon-share', async () => {
  const w = world();
  w.plant('kimi/installed');
  managedAt(w, '0.25.0');
  const ctx = onMac(w);
  assert.equal((await statusOf(ctx)).plugin.state, 'current');
  const moved = join(w.userHome, 'kimi-share');
  rmSync(moved, { recursive: true, force: true });
  mkdirSync(dirname(moved), { recursive: true });
  // Kimi's own pointer to a share folder it was moved to.
  writeJsonAt(join(w.userHome, 'Library', 'Application Support', 'kimi-desktop', 'daimon-storage.json'), { shareDir: moved });
  assert.equal((await statusOf(ctx)).plugin.state, 'absent', 'read there, where nothing is');
  writeJsonAt(join(w.userHome, 'Library', 'Application Support', 'kimi-desktop', 'daimon-storage.json'), { shareDir: 'relative/share' });
  assert.equal((await statusOf(ctx)).plugin.state, 'current', 'a relative one is not followed');
  assert.equal((await statusOf({ ...ctx, env: { ...ctx.env, KIMI_SHARE_DIR: moved } })).plugin.state, 'absent');
});

// ---- what is installed

test('kimi: registered and not installed is pending at the folder’s version; installed is current, outdated, off, or pending an update', async () => {
  const w = world();
  w.plant('kimi/registered');
  managedAt(w, '0.25.0');
  const ctx = onMac(w);
  const registered = await statusOf(ctx);
  assert.deepEqual(registered.plugin, { state: 'current', version: '0.25.0', path: join(w.market, 'kimi'), source: 'managed', legacy: null });
  assert.deepEqual(registered.notes, [{ code: 'kimi-install-pending', args: { version: '0.25.0' } }]);
  assert.deepEqual(registered.actions, ['guide', 'install'], 'registering again may be asked for, not offered first');
  // Kimi reads the folder's version each time: the one there, not the one it registered.
  managedAt(w, '0.24.0');
  assert.deepEqual([(await statusOf(ctx)).plugin.state, (await statusOf(ctx)).plugin.version], ['outdated', '0.24.0']);
  rmSync(join(w.market, 'kimi'), { recursive: true });
  const gone = await statusOf(ctx);
  assert.equal(gone.plugin.state, 'broken');
  assert.deepEqual(codes(gone), ['broken-folder-missing']);
  assert.deepEqual(gone.actions, ['install', 'guide', 'prepare']);

  const installed = world();
  installed.plant('kimi/installed');
  managedAt(installed, '0.25.0');
  const at = onMac(installed);
  const current = await statusOf(at);
  assert.deepEqual(current.plugin, { state: 'current', version: '0.25.0', path: copyOf(installed), source: 'managed', legacy: null });
  assert.deepEqual(current.notes, []);
  assert.deepEqual(current.actions, ['guide'], 'nothing to do, and no uninstall: that is done in the app');
  const later = await statusOf(onMac(installed, { ctx: installed.withVersion('0.25.1') }));
  assert.equal(later.plugin.state, 'outdated');
  assert.deepEqual(later.actions, ['update', 'guide']);
  // The folder at a newer version (an update registered it): Kimi offers Update until the person clicks it.
  managedAt(installed, '0.25.1');
  const pending = await statusOf(onMac(installed, { ctx: installed.withVersion('0.25.1') }));
  assert.deepEqual([pending.plugin.state, pending.plugin.version, pending.plugin.path, pending.plugin.source], ['current', '0.25.1', copyOf(installed), 'managed']);
  assert.deepEqual(pending.notes, [{ code: 'kimi-update-pending', args: { version: '0.25.1', installed: '0.25.0' } }]);
  assert.deepEqual(pending.actions, ['guide', 'install']);

  const off = world();
  off.plant('kimi/disabled');
  managedAt(off, '0.25.0');
  assert.deepEqual(codes(await statusOf(onMac(off))), ['disabled']);

  // Kimi's copy gone.
  const broken = world();
  broken.plant('kimi/installed');
  managedAt(broken, '0.25.0');
  rmSync(copyOf(broken), { recursive: true });
  const missing = await statusOf(onMac(broken));
  assert.equal(missing.plugin.state, 'broken');
  assert.deepEqual(codes(missing), ['broken-folder-missing']);
});

test('kimi: registered from another folder is another source; installed with no registration is Kimi’s refusal to come', async () => {
  const w = world();
  w.plant('kimi/other-folder');
  writeJsonAt(join(w.other, 'kimi', 'kimi.plugin.json'), { name: 'open-artifacts', version: '0.24.0' });
  const other = await statusOf(onMac(w));
  assert.deepEqual([other.plugin.state, other.plugin.version, other.plugin.source], ['outdated', '0.24.0', 'directory']);
  assert.deepEqual(codes(other), ['replaces-other-source']);
  assert.deepEqual(other.actions, ['update', 'guide']);

  const direct = world();
  direct.plant('kimi/installed-elsewhere');
  const elsewhere = await statusOf(onMac(direct));
  assert.deepEqual([elsewhere.plugin.state, elsewhere.plugin.version, elsewhere.plugin.source], ['outdated', '0.24.0', 'directory']);
  assert.deepEqual(codes(elsewhere), ['replaces-other-source', 'kimi-installed-elsewhere']);
  assert.deepEqual(elsewhere.notes.at(-1), { code: 'kimi-installed-elsewhere', args: { path: join(direct.other, 'kimi') } });
  assert.match(agentText(elsewhere.notes.at(-1)!), /uninstall it in Kimi Work \(Plugins, the Installed tab\)/);
});

// ---- what the engine runs

test('kimi install and update: register the managed folder with the Node.js the app carries; the person installs and updates in the app', async () => {
  const w = world();
  const ctx = onMac(w);
  const share = shareOf(w);
  const folder = join(w.market, 'kimi');
  const result = await runAgentAction(ctx, 'kimi', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(argv(w.calls), [`kimi-daimon kimi-plugin register-personal ${folder} --share-dir ${share} --json`]);
  assert.equal(w.calls[0]!.env.DAIMON_BUNDLE_NODE_BIN, nodeIn(ctx), 'the launcher needs a Node.js; the app carries one');
  assert.ok(w.calls[0]!.env.PATH);
  assert.deepEqual(labels(result), ['step-assemble', 'step-kimi-register']);
  // The command a step shows is one to copy: the variable comes first, the share folder (with a space) quoted.
  assert.equal(result.steps[1]!.command, `DAIMON_BUNDLE_NODE_BIN=${shellWord(nodeIn(ctx), 'darwin')} ${shellWord(cliIn(ctx), 'darwin')} kimi-plugin register-personal ${shellWord(folder, 'darwin')} --share-dir ${shellWord(share, 'darwin')} --json`);
  assert.ok(shellWord(share, 'darwin').startsWith('"') || shellWord(share, 'darwin').startsWith("'"));
  // Registered, not installed: what Kimi lists to install, at this version.
  assert.deepEqual(result.app?.plugin, { state: 'current', version: '0.25.0', path: folder, source: 'managed', legacy: null });
  assert.ok(codes(result.app!).includes('kimi-install-pending'));
  assert.deepEqual(result.next, [{ code: 'kimi-install-in-app' }]);
  assert.equal(agentText(result.next[0]!), 'In Kimi Work, open Plugins, the Personal tab, and install Open Artifacts (+): chats use it without a restart.');
  assert.equal(registrationOf(share)?.sourcePath, realpathSync(folder));
  assert.equal(registrationOf(share)?.pluginVersion, '0.25.0');
  // The plugin it assembled carries the skill at its root, beside kimi.plugin.json.
  for (const entry of ['SKILL.md', join('scripts', 'open-artifacts.mjs'), join('vendor', 'runtime.json'), 'kimi.plugin.json']) assert.ok(existsSync(join(folder, entry)), entry);
  assert.equal(existsSync(join(folder, 'skills')), false);
  assert.equal(readLedger(w.ctx).apps.kimi?.method, 'cli');

  // The person installs it in Kimi Work: Kimi's copy is what is read now.
  kimiApp.clickKimiInstall(share);
  const installed = await statusOf(ctx);
  assert.deepEqual([installed.plugin.state, installed.plugin.path, installed.notes], ['current', copyOf(w), []]);
  assert.deepEqual(installed.actions, ['guide']);
  assert.equal((await runAgentAction(ctx, 'kimi', 'uninstall')).error?.code, 'not_available', 'Kimi has no command that removes it');

  // A newer runtime: update registers the folder again, now at that version; Kimi offers Update until it is clicked.
  w.calls.length = 0;
  const later = onMac(w, { ctx: w.withVersion('0.25.1') });
  const updated = await runAgentAction(later, 'kimi', 'update');
  assert.equal(updated.ok, true, JSON.stringify(updated.error));
  assert.deepEqual(argv(w.calls), [`kimi-daimon kimi-plugin register-personal ${folder} --share-dir ${share} --json`]);
  assert.deepEqual(updated.app?.plugin, { state: 'current', version: '0.25.1', path: copyOf(w), source: 'managed', legacy: null });
  assert.deepEqual(updated.app?.notes, [{ code: 'kimi-update-pending', args: { version: '0.25.1', installed: '0.25.0' } }]);
  assert.deepEqual(updated.next, [{ code: 'kimi-update-in-app' }]);
  assert.equal(registrationOf(share)?.pluginVersion, '0.25.1');
  // Asked for again before the click (install, as Desktop's button and the guide name it): the same steps.
  w.calls.length = 0;
  const again = await runAgentAction(later, 'kimi', 'install');
  assert.equal(again.ok, true, JSON.stringify(again.error));
  assert.equal(w.calls.length, 1);
  assert.deepEqual(again.next, [{ code: 'kimi-update-in-app' }]);
  kimiApp.clickKimiInstall(share);
  const done = await statusOf(later);
  assert.deepEqual([done.plugin.state, done.plugin.version, done.notes], ['current', '0.25.1', []]);

  assert.equal((await runAgentAction(later, 'kimi', 'install')).error?.code, 'not_available', 'current: nothing is offered but the steps by hand');
});

test('kimi: what Kimi refuses (its JSON) stops the action and takes the folder back; no Node.js, a failed step', async () => {
  const w = world();
  const ctx = onMac(w);
  const register = (args: readonly string[]): boolean => args[1] === 'register-personal';
  const refused = await runAgentAction(
    answering(ctx, register, { code: 1, stdout: JSON.stringify({ ok: false, error: 'manifest 缺少 version。\n市场依赖版本号检测更新' }, null, 2), stderr: '2026-12-08T10:00:00.000Z ERROR standalone-runtime manifest 缺少 version' }),
    'kimi',
    'install',
  );
  assert.equal(refused.ok, false);
  assert.equal(refused.error?.code, 'kimi_refused');
  assert.equal(refused.error?.message, 'Kimi Work did not register the plugin: manifest 缺少 version。 市场依赖版本号检测更新');
  assert.equal(existsSync(join(w.market, 'kimi')), false, 'the folder assembled for it is taken back');
  assert.equal(readLedger(w.ctx).apps.kimi, undefined);
  // What Kimi says of a name installed elsewhere (measured), had it run: its sentence is the reason.
  const conflict = '插件「open-artifacts」已通过其他来源安装。为避免覆盖，请先卸载已有同名插件后重试。';
  const named = await runAgentAction(answering(ctx, register, { code: 1, stdout: JSON.stringify({ ok: false, error: conflict }), stderr: '' }), 'kimi', 'install');
  assert.equal(named.error?.message, `Kimi Work did not register the plugin: ${conflict}`);
  // Exit code 0 is no registration without {"ok": true}.
  const quiet = await runAgentAction(answering(ctx, register, { code: 0, stdout: '{"ok": false, "error": "已登记失败"}', stderr: '' }), 'kimi', 'install');
  assert.equal(quiet.error?.code, 'kimi_refused');
  const garbled = await runAgentAction(answering(ctx, register, { code: 0, stdout: 'Usage: kimi-daimon …', stderr: '' }), 'kimi', 'install');
  assert.equal(garbled.error?.code, 'step_failed');
  assert.match(garbled.error!.message, /^A step failed: Register the plugin folder in Kimi Work’s Personal plugins\. \(DAIMON_BUNDLE_NODE_BIN=/);
  assert.equal(registrationOf(shareOf(w)), null);

  // An app without the Node.js where it was measured: the command line runs without it, and fails as its launcher does.
  const bare = world();
  const noNode = onMac(bare, { node: false });
  const failed = await runAgentAction(noNode, 'kimi', 'install');
  assert.equal(failed.error?.code, 'step_failed');
  assert.equal(bare.calls[0]!.env.DAIMON_BUNDLE_NODE_BIN, undefined);
  assert.equal(failed.steps.at(-1)?.code, 127);
  assert.match(failed.steps.at(-1)!.tail, /requires Node/);
  assert.ok(failed.steps.at(-1)!.command!.startsWith(shellWord(cliIn(noNode), 'darwin')));
});

test('kimi: a folder registered elsewhere needs --replace, then is registered from the managed one; one installed elsewhere is refused before it runs', async () => {
  const w = world();
  w.plant('kimi/other-folder');
  writeJsonAt(join(w.other, 'kimi', 'kimi.plugin.json'), { name: 'open-artifacts', version: '0.24.0' });
  const ctx = onMac(w);
  const asked = await runAgentAction(ctx, 'kimi', 'update');
  assert.equal(asked.error?.code, 'needs_replace');
  assert.deepEqual(w.calls, []);
  assert.equal(existsSync(w.market), false, 'nothing is assembled before the refusal');
  const replaced = await runAgentAction(ctx, 'kimi', 'update', { replace: true });
  assert.equal(replaced.ok, true, JSON.stringify(replaced.error));
  assert.equal(registrationOf(shareOf(w))?.sourcePath, realpathSync(join(w.market, 'kimi')));
  assert.deepEqual([replaced.app?.plugin.state, replaced.app?.plugin.source, replaced.app?.plugin.path], ['current', 'managed', copyOf(w)]);
  assert.deepEqual(replaced.next, [{ code: 'kimi-update-in-app' }], 'Kimi runs 0.24.0 from the other folder until Update');

  const direct = world();
  direct.plant('kimi/installed-elsewhere');
  const there = onMac(direct);
  assert.equal((await runAgentAction(there, 'kimi', 'update')).error?.code, 'needs_replace');
  const blocked = await runAgentAction(there, 'kimi', 'update', { replace: true });
  assert.equal(blocked.error?.code, 'kimi_installed_elsewhere');
  assert.equal(blocked.error?.message, `Kimi Work has Open Artifacts installed from ${join(direct.other, 'kimi')}: uninstall it in Kimi Work (Plugins, the Installed tab), then run again.`);
  assert.deepEqual(direct.calls, [], 'Kimi would refuse it: nothing runs');
  assert.equal(existsSync(join(direct.market, 'kimi')), false);
});

// ---- by hand

test('kimi guide: prepare the folder, register it with the command line inside the app, install it in Plugins → Personal', async () => {
  const w = world();
  const ctx = onMac(w);
  const folder = join(w.market, 'kimi');
  const before = await guideFor(ctx, 'kimi');
  assert.deepEqual(stepCodes(before), ['guide-use-install', 'guide-prepare', 'guide-kimi-register', 'guide-run', 'guide-kimi-install']);
  assert.equal(before.steps[0]!.command, 'open-artifacts agents install kimi');
  assert.equal(before.steps[1]!.path, folder);
  assert.equal(before.steps[2]!.path, folder);
  assert.equal(agentText(before.steps[2]!), `Register the folder ${folder} in Kimi Work’s Personal plugins with the command line inside Kimi Work, in a terminal:`);
  assert.equal(
    before.steps[3]!.command,
    `DAIMON_BUNDLE_NODE_BIN=${shellWord(nodeIn(ctx), 'darwin')} ${shellWord(cliIn(ctx), 'darwin')} kimi-plugin register-personal ${shellWord(folder, 'darwin')} --share-dir ${shellWord(shareOf(w), 'darwin')} --json`,
  );

  const prepared = await runAgentAction(ctx, 'kimi', 'prepare');
  assert.equal(prepared.ok, true, JSON.stringify(prepared.error));
  assert.deepEqual(labels(prepared), ['step-assemble']);
  assert.ok(existsSync(join(folder, 'kimi.plugin.json')));
  assert.ok(existsSync(join(folder, 'SKILL.md')));
  assert.deepEqual(w.calls, [], 'nothing of Kimi’s runs');
  assert.deepEqual(prepared.next, [{ code: 'prepared-follow-guide', args: { path: folder, command: 'open-artifacts agents guide kimi' } }]);
  assert.ok(!stepCodes(await guideFor(ctx, 'kimi')).includes('guide-prepare'));

  // Installed: the same, and how to remove it in the app.
  const installed = world();
  installed.plant('kimi/installed');
  managedAt(installed, '0.25.0');
  const steps = stepCodes(await guideFor(onMac(installed), 'kimi'));
  assert.deepEqual(steps, ['guide-kimi-register', 'guide-run', 'guide-kimi-install', 'guide-kimi-remove']);

  // Elsewhere: only what is done in the app.
  const linux = world();
  assert.deepEqual(stepCodes(await guideFor({ ...linux.ctx, platform: 'linux' }, 'kimi')), ['guide-kimi-install']);
});
