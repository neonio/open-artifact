/**
 * The `agents` actions against the fake apps (`e2e/lib/fake-agent-apps.mjs`, which write their registries the way the
 * real ones do): what each runs, the apps' quirks, the refusals, and that success is what detection finds afterwards.
 */

import { canSymlink, filesUnder, manifestAt, world, writeJsonAt } from './agent-apps-helpers.ts';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AgentsContext } from '../src/agent-apps/context.ts';
import { runAgentAction, updateAllAgents } from '../src/agent-apps/engine.ts';
import { readLedger } from '../src/agent-apps/ledger.ts';
import type { Call, World } from './agent-apps-helpers.ts';

const argv = (calls: Call[]): string[] => calls.map((call) => `${call.app} ${call.args.join(' ')}`);
const marketWord = (w: World): string => w.market;

test('claude-code install: the managed marketplace, then the plugin; detection says it worked; the ledger records it', async () => {
  const w = world({ programs: ['claude'] });
  const result = await runAgentAction(w.ctx, 'claude-code', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(argv(w.calls), [`claude plugin marketplace add ${marketWord(w)} --json`, 'claude plugin install open-artifacts@open-artifacts --json']);
  assert.equal(result.app?.plugin.state, 'current');
  assert.equal(result.app?.plugin.source, 'managed');
  assert.deepEqual(result.next, [{ code: 'claude-reload' }]);
  assert.deepEqual(result.steps.map((s) => s.label), ['step-assemble', 'step-marketplace-file', 'step-marketplace-add', 'step-plugin-install']);
  assert.ok(existsSync(join(w.market, 'claude-code', 'skills', 'open-artifacts', 'vendor', 'runtime.json')));
  assert.ok(existsSync(join(w.market, '.claude-plugin', 'marketplace.json')));
  assert.equal(readLedger(w.ctx).apps['claude-code']?.version, '0.25.0');
});

test('claude-code: a marketplace already pointing at the managed folder is not added again; update runs plugin update', async () => {
  const w = world({ programs: ['claude'] });
  assert.equal((await runAgentAction(w.ctx, 'claude-code', 'install')).ok, true);
  w.calls.length = 0;
  const ctx = w.withVersion('0.25.1');
  const result = await runAgentAction(ctx, 'claude-code', 'update');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(argv(w.calls), ['claude plugin update open-artifacts@open-artifacts --json']);
  assert.equal(result.app?.plugin.version, '0.25.1');
});

test('claude-code: the name from another folder needs --replace (nothing runs); with it, add repoints (no remove)', async () => {
  const w = world({ programs: ['claude'] });
  writeJsonAt(join(w.userHome, '.claude', 'plugins', 'known_marketplaces.json'), { 'open-artifacts': { source: { source: 'directory', path: w.other }, installLocation: w.other } });
  const refused = await runAgentAction(w.ctx, 'claude-code', 'install');
  assert.equal(refused.ok, false);
  assert.equal(refused.error?.code, 'needs_replace');
  assert.deepEqual(w.calls, []);
  assert.equal(existsSync(w.market), false, 'nothing is assembled before the refusal');
  const replaced = await runAgentAction(w.ctx, 'claude-code', 'install', { replace: true });
  assert.equal(replaced.ok, true, JSON.stringify(replaced.error));
  assert.deepEqual(argv(w.calls), [`claude plugin marketplace add ${w.market} --json`, 'claude plugin install open-artifacts@open-artifacts --json']);
});

test('claude-code uninstall: only what is installed, the managed marketplace, and the managed folder', async () => {
  const w = world({ programs: ['claude'] });
  await runAgentAction(w.ctx, 'claude-code', 'install');
  w.calls.length = 0;
  const result = await runAgentAction(w.ctx, 'claude-code', 'uninstall');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(argv(w.calls), ['claude plugin uninstall open-artifacts@open-artifacts --json', 'claude plugin marketplace remove open-artifacts --json']);
  assert.equal(result.app?.plugin.state, 'absent');
  assert.equal(existsSync(join(w.market, 'claude-code')), false);
  assert.equal(existsSync(join(w.market, '.claude-plugin', 'marketplace.json')), false);
  assert.equal(readLedger(w.ctx).apps['claude-code'], undefined);
  const again = await runAgentAction(w.ctx, 'claude-code', 'uninstall');
  assert.equal(again.error?.code, 'not_available');
});

test('claude-code remove-legacy: only what the registry lists (uninstalling what is not installed exits 1)', async () => {
  const w = world({ programs: ['claude'] });
  w.plant('claude/legacy-leftover');
  const result = await runAgentAction(w.ctx, 'claude-code', 'remove-legacy');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(argv(w.calls), ['claude plugin marketplace remove open-artifact --json']);
  assert.deepEqual(result.app?.notes, []);
});

test('codex migrate: the old name removed (best effort), the new installed; a marketplace from elsewhere is removed first', async () => {
  const w = world({ programs: ['codex'] });
  w.plant('codex/legacy');
  mkdirSync(join(w.other, '.agents', 'plugins'), { recursive: true });
  const result = await runAgentAction(w.ctx, 'codex', 'migrate');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(argv(w.calls), [
    'codex plugin remove open-artifact@open-artifact --json',
    'codex plugin marketplace remove open-artifact',
    `codex plugin marketplace add ${w.market}`,
    'codex plugin add open-artifacts@open-artifacts --json',
  ]);
  assert.equal(result.app?.plugin.state, 'current');
  assert.equal(result.app?.plugin.legacy, null);
  assert.deepEqual(result.next, [{ code: 'codex-restart' }, { code: 'codex-approve-hooks' }]);

  // Another folder registered under the new name: codex refuses to add over it, so it is removed first (with --replace).
  const other = world({ programs: ['codex'] });
  writeJsonAt(join(other.other, '.agents', 'plugins', 'marketplace.json'), { name: 'open-artifacts', plugins: [] });
  mkdirSync(join(other.userHome, '.codex'), { recursive: true });
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(other.userHome, '.codex', 'config.toml'), `[marketplaces.open-artifacts]\nsource_type = "local"\nsource = ${JSON.stringify(other.other)}\n`);
  assert.equal((await runAgentAction(other.ctx, 'codex', 'install')).error?.code, 'needs_replace');
  const replaced = await runAgentAction(other.ctx, 'codex', 'install', { replace: true });
  assert.equal(replaced.ok, true, JSON.stringify(replaced.error));
  assert.deepEqual(argv(other.calls), ['codex plugin marketplace remove open-artifacts', `codex plugin marketplace add ${other.market}`, 'codex plugin add open-artifacts@open-artifacts --json']);
});

test('codex: plugin remove exits 0 whatever happened, so uninstall is decided by detection', async () => {
  const w = world({ programs: ['codex'] });
  await runAgentAction(w.ctx, 'codex', 'install');
  w.calls.length = 0;
  // A remove that "succeeds" but leaves the plugin in place.
  const stuck: AgentsContext = { ...w.ctx, exec: async () => ({ code: 0, stdout: '', stderr: '' }) };
  const result = await runAgentAction(stuck, 'codex', 'uninstall');
  assert.equal(result.ok, false);
  assert.equal(result.error?.code, 'verify_failed');
  assert.ok(existsSync(join(w.market, 'codex')), 'the managed folder stays when the uninstall did not work');
});

test('copilot: marketplace add is skipped when registered (it refuses even the same folder); update with nothing to tell it runs nothing; uninstall leaves false', async () => {
  const w = world({ programs: ['copilot'] });
  const installed = await runAgentAction(w.ctx, 'copilot', 'install');
  assert.equal(installed.ok, true, JSON.stringify(installed.error));
  assert.deepEqual(argv(w.calls), [`copilot plugin marketplace add ${w.market}`, 'copilot plugin install open-artifacts@open-artifacts']);
  w.calls.length = 0;
  const repaired = await runAgentAction(w.ctx, 'copilot', 'repair');
  assert.equal(repaired.ok, true, JSON.stringify(repaired.error));
  assert.deepEqual(argv(w.calls), ['copilot plugin uninstall open-artifacts@open-artifacts', 'copilot plugin marketplace remove open-artifacts', `copilot plugin marketplace add ${w.market}`, 'copilot plugin install open-artifacts@open-artifacts']);
  w.calls.length = 0;
  const updated = await runAgentAction(w.withVersion('0.25.1'), 'copilot', 'update');
  assert.equal(updated.ok, true, JSON.stringify(updated.error));
  assert.deepEqual(argv(w.calls), [], 'it runs the plugin from the replaced folder');
  assert.equal(updated.app?.plugin.version, '0.25.1');
  w.calls.length = 0;
  const removed = await runAgentAction(w.withVersion('0.25.1'), 'copilot', 'uninstall');
  assert.equal(removed.ok, true, JSON.stringify(removed.error));
  const settings = JSON.parse(readFileSync(join(w.userHome, '.copilot', 'settings.json'), 'utf8')) as { enabledPlugins: Record<string, boolean> };
  assert.equal(settings.enabledPlugins['open-artifacts@open-artifacts'], false);
  assert.equal(removed.app?.plugin.state, 'absent');
});

test('copilot remove-legacy: a dangling old name is uninstalled; a marketplace remove that fails is reported as left', async () => {
  const w = world({ programs: ['copilot'] });
  w.plant('copilot/legacy-dangling');
  // The old marketplace folder is gone: copilot's marketplace remove exits 1.
  const result = await runAgentAction(w.ctx, 'copilot', 'remove-legacy');
  assert.deepEqual(argv(w.calls), ['copilot plugin uninstall open-artifact@open-artifact', 'copilot plugin marketplace remove open-artifact']);
  assert.equal(result.ok, false);
  assert.equal(result.error?.code, 'verify_failed');
  assert.deepEqual(result.next.map((n) => n.code), ['legacy-left']);
});

test('grok: install with --trust; update is uninstall and install (install over an install exits 1, update does nothing)', async () => {
  const w = world({ programs: ['grok'] });
  const installed = await runAgentAction(w.ctx, 'grok', 'install');
  assert.equal(installed.ok, true, JSON.stringify(installed.error));
  assert.deepEqual(argv(w.calls), [`grok plugin install ${join(w.market, 'grok')} --trust`]);
  w.calls.length = 0;
  const updated = await runAgentAction(w.withVersion('0.25.1'), 'grok', 'update');
  assert.equal(updated.ok, true, JSON.stringify(updated.error));
  assert.deepEqual(argv(w.calls), ['grok plugin uninstall open-artifacts', `grok plugin install ${join(w.market, 'grok')} --trust`]);
  assert.equal(updated.app?.plugin.version, '0.25.1');
  assert.ok(!w.calls.some((call) => call.args[1] === 'update'));
});

test('grok migrate from a git install of the old name', async () => {
  const w = world({ programs: ['grok'] });
  w.plant('grok/legacy-git');
  const result = await runAgentAction(w.ctx, 'grok', 'migrate');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(argv(w.calls), ['grok plugin uninstall open-artifact', `grok plugin install ${join(w.market, 'grok')} --trust`]);
  assert.equal(result.app?.plugin.legacy, null);
});

test('a failing step stops the action and puts the managed folder back as it was', async () => {
  const w = world({ programs: ['claude'] });
  await runAgentAction(w.ctx, 'claude-code', 'install');
  const before = filesUnder(join(w.market, 'claude-code'));
  const failing: AgentsContext = { ...w.withVersion('0.25.1'), exec: async () => ({ code: 1, stdout: '', stderr: 'boom' }) };
  const result = await runAgentAction(failing, 'claude-code', 'update');
  assert.equal(result.ok, false);
  assert.equal(result.error?.code, 'step_failed');
  assert.equal(result.steps.at(-1)?.tail, 'boom');
  assert.equal(result.steps.at(-1)?.code, 1);
  assert.deepEqual(filesUnder(join(w.market, 'claude-code')), before);
  const runtime = JSON.parse(readFileSync(join(w.market, 'claude-code', 'skills', 'open-artifacts', 'vendor', 'runtime.json'), 'utf8')) as { version: string };
  assert.equal(runtime.version, '0.25.0');
});

test('the daemon running from a folder the action changes: refused without --restart-daemon (nothing runs); with it, stopped and started again', async () => {
  const w = world({ programs: ['claude'] });
  await runAgentAction(w.ctx, 'claude-code', 'install');
  w.calls.length = 0;
  const skill = join(w.market, 'claude-code', 'skills', 'open-artifacts');
  w.daemon.alive = { pid: process.pid, version: '0.25.0', startedAt: '2026-12-05T10:00:00.000Z' };
  w.daemon.line = `/usr/local/bin/node ${join(skill, 'vendor', 'open-artifacts.mjs')} daemon run`;
  mkdirSync(join(skill, 'vendor'), { recursive: true });
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(skill, 'vendor', 'open-artifacts.mjs'), '');
  const ctx = w.withVersion('0.25.1');
  const refused = await runAgentAction(ctx, 'claude-code', 'update');
  assert.equal(refused.error?.code, 'daemon_in_use');
  assert.deepEqual(w.calls, []);
  assert.deepEqual(w.daemon.done, []);
  const done = await runAgentAction(ctx, 'claude-code', 'update', { restartDaemon: true });
  assert.equal(done.ok, true, JSON.stringify(done.error));
  assert.deepEqual(w.daemon.done, ['stop', 'ensure']);
  assert.deepEqual(done.steps.map((s) => s.label).filter((l) => l.startsWith('step-daemon')), ['step-daemon-stop', 'step-daemon-ensure']);
  assert.ok(done.next.some((n) => n.code === 'daemon-restarted'));
});

test('cursor (copy): install puts the folder in place with its mark; migrate removes the old folder; uninstall removes it', async () => {
  const w = world();
  const local = join(w.userHome, '.cursor', 'plugins', 'local');
  manifestAt(join(local, 'open-artifact'), join('.cursor-plugin', 'plugin.json'), 'open-artifact', '0.18.0');
  const migrated = await runAgentAction(w.ctx, 'cursor', 'migrate');
  assert.equal(migrated.ok, true, JSON.stringify(migrated.error));
  assert.ok(existsSync(join(local, 'open-artifacts', '.open-artifacts-install.json')));
  assert.equal(existsSync(join(local, 'open-artifact')), false);
  assert.equal(migrated.app?.plugin.source, 'managed');
  assert.deepEqual(migrated.next, [{ code: 'cursor-reload' }]);
  const removed = await runAgentAction(w.ctx, 'cursor', 'uninstall');
  assert.equal(removed.ok, true);
  assert.equal(existsSync(join(local, 'open-artifacts')), false);
  assert.deepEqual(w.calls, []);
});

test('antigravity (copy): a folder copied by hand needs --replace; a copy that fails leaves the old folder', async () => {
  const w = world();
  const plugins = join(w.userHome, '.gemini', 'config', 'plugins');
  manifestAt(join(plugins, 'open-artifacts'), 'plugin.json', 'open-artifacts', '0.23.0');
  assert.equal((await runAgentAction(w.ctx, 'antigravity', 'update')).error?.code, 'needs_replace');
  const broken: AgentsContext = { ...w.ctx, copyTree: async () => Promise.reject(new Error('disk full')) };
  const failed = await runAgentAction(broken, 'antigravity', 'update', { replace: true });
  assert.equal(failed.error?.code, 'copy_failed');
  assert.deepEqual(filesUnder(join(plugins, 'open-artifacts')), ['plugin.json']);
  const done = await runAgentAction(w.ctx, 'antigravity', 'update', { replace: true });
  assert.equal(done.ok, true, JSON.stringify(done.error));
  assert.deepEqual(done.next, [{ code: 'antigravity-restart' }, { code: 'antigravity-allow-tools' }]);
});

test('copy refusals: another plugin in the folder, and a link', async () => {
  const w = world();
  const local = join(w.userHome, '.cursor', 'plugins', 'local');
  manifestAt(join(local, 'open-artifacts'), join('.cursor-plugin', 'plugin.json'), 'someone-else', '1.0.0');
  const foreign = await runAgentAction(w.ctx, 'cursor', 'install');
  assert.equal(foreign.error?.code, 'foreign_folder');
  assert.deepEqual(filesUnder(join(local, 'open-artifacts')), ['.cursor-plugin/plugin.json']);
});

test('copy refusal of a link', { skip: !canSymlink && 'symbolic links need privileges here' }, async () => {
  const w = world();
  const local = join(w.userHome, '.cursor', 'plugins', 'local');
  const checkout = join(w.other, 'cursor');
  manifestAt(checkout, join('.cursor-plugin', 'plugin.json'), 'open-artifacts', '0.24.0');
  mkdirSync(local, { recursive: true });
  symlinkSync(checkout, join(local, 'open-artifacts'), 'dir');
  const result = await runAgentAction(w.ctx, 'cursor', 'update');
  assert.equal(result.error?.code, 'dev_install');
  assert.deepEqual(filesUnder(checkout), ['.cursor-plugin/plugin.json']);
});

test('unknown apps, guide apps, apps not here and apps without their command line are refused', async () => {
  const w = world();
  assert.equal((await runAgentAction(w.ctx, 'nope', 'install')).error?.code, 'unknown_app');
  assert.equal((await runAgentAction(w.ctx, 'dsh', 'install')).error?.code, 'not_available');
  mkdirSync(join(w.userHome, '.zcode'));
  assert.equal((await runAgentAction(w.ctx, 'zcode', 'install')).error?.code, 'not_available');
  // Doubao Work with no dbx (and no npx): its command line is not found.
  mkdirSync(join(w.userHome, 'Library', 'Application Support', 'DoubaoWork'), { recursive: true });
  const doubao = await runAgentAction({ ...w.ctx, platform: 'darwin' }, 'doubao', 'install');
  assert.equal(doubao.error?.code, 'cli_not_found');
  assert.match(doubao.error!.message, /^The command line dbx was not found\. Install Node\.js 22\.13\.0 or later .*OPEN_ARTIFACTS_DBX_BIN; or follow the steps by hand/);
  mkdirSync(join(w.userHome, '.claude'));
  assert.equal((await runAgentAction(w.ctx, 'claude-code', 'install')).error?.code, 'cli_not_found');
  w.install('claude');
  assert.equal((await runAgentAction({ ...w.ctx, runtimeDir: null }, 'claude-code', 'install')).error?.code, 'runtime_incomplete');
});

test('update --all: only outdated apps that are not guide, never a migration or a replacement', async () => {
  const w = world({ programs: ['claude', 'codex', 'grok'] });
  await runAgentAction(w.ctx, 'claude-code', 'install');
  w.plant('codex/legacy');
  // Grok from a git repository: outdated, but another source.
  writeJsonAt(join(w.userHome, '.grok', 'installed-plugins', 'registry.json'), {
    version: 1,
    repos: { r: { kind: { type: 'Git', url: 'https://example.com/r' }, path: join(w.userHome, '.grok', 'installed-plugins', 'r'), plugins: { 'open-artifacts': { version: '0.24.0' } } } },
  });
  manifestAt(join(w.userHome, '.grok', 'installed-plugins', 'r'), join('.grok-plugin', 'plugin.json'), 'open-artifacts', '0.24.0');
  w.calls.length = 0;
  const batch = await updateAllAgents(w.withVersion('0.25.1'));
  assert.deepEqual(batch.results.map((r) => [r.app?.id, r.ok, r.error?.code ?? null]), [
    ['claude-code', true, null],
    ['grok', false, 'needs_replace'],
  ]);
  assert.equal(batch.ok, false);
  assert.ok(!w.calls.some((call) => call.app === 'codex'));
  assert.ok(!w.calls.some((call) => call.app === 'grok'));
});
