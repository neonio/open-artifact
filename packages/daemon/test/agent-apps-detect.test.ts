/**
 * What the `agents` engine finds: each driver against the apps' own files (the fixtures, in the shapes the apps wrote
 * them), and the state, actions and notes worked out from them. Detection only reads: no command line runs.
 */

import { canSymlink, manifestAt, world, writeJsonAt } from './agent-apps-helpers.ts';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AgentAppStatus } from '../src/agent-apps/contract.ts';
import { inspect, listAgents } from '../src/agent-apps/engine.ts';
import { driverOf } from '../src/agent-apps/registry.ts';
import type { World } from './agent-apps-helpers.ts';

async function statusOf(w: World, id: string, ctx = w.ctx): Promise<AgentAppStatus> {
  return (await inspect(ctx, driverOf(id)!)).status;
}
const codes = (status: AgentAppStatus): string[] => status.notes.map((note) => note.code);

test('claude-code: installed from the managed marketplace is current; a newer runtime makes it outdated', async () => {
  const w = world({ programs: ['claude'] });
  w.plant('claude/installed');
  const status = await statusOf(w, 'claude-code');
  assert.equal(status.app.found, true);
  assert.equal(status.app.by, 'cli');
  assert.deepEqual(status.plugin, { state: 'current', version: '0.25.0', path: join(w.userHome, '.claude', 'plugins', 'cache', 'open-artifacts', 'open-artifacts', '0.25.0'), source: 'managed', legacy: null });
  assert.deepEqual(status.actions, ['uninstall', 'repair']);
  assert.deepEqual(codes(status), []);
  const later = await statusOf(w, 'claude-code', w.withVersion('0.25.1'));
  assert.equal(later.plugin.state, 'outdated');
  assert.deepEqual(later.actions, ['update', 'uninstall', 'repair']);
  const older = await statusOf(w, 'claude-code', w.withVersion('0.24.0'));
  assert.equal(older.plugin.state, 'newer');
  assert.deepEqual(older.actions, ['uninstall']);
  assert.ok(codes(older).includes('newer-than-here'));
});

test('claude-code: enabledPlugins false is reported as turned off', async () => {
  const w = world({ programs: ['claude'] });
  w.plant('claude/disabled');
  const status = await statusOf(w, 'claude-code');
  assert.equal(status.plugin.state, 'current');
  assert.ok(codes(status).includes('disabled'));
});

test('claude-code: empty registries are absent; a leftover old marketplace is a note and remove-legacy', async () => {
  const empty = world({ programs: ['claude'] });
  empty.plant('claude/uninstalled');
  const none = await statusOf(empty, 'claude-code');
  assert.equal(none.plugin.state, 'absent');
  assert.deepEqual(none.actions, ['install']);

  const w = world({ programs: ['claude'] });
  w.plant('claude/legacy-leftover');
  const status = await statusOf(w, 'claude-code');
  assert.equal(status.plugin.state, 'absent');
  assert.equal(status.plugin.legacy, null);
  assert.deepEqual(status.actions, ['install', 'remove-legacy']);
  assert.deepEqual(codes(status), ['legacy-leftover']);
  assert.equal(status.notes[0]!.args?.path, w.other);
});

test('claude-code: CLAUDE_CONFIG_DIR is where its files are', async () => {
  const w = world({ programs: ['claude'] });
  w.plant('claude/installed');
  const moved = join(w.userHome, 'elsewhere');
  const ctx = { ...w.ctx, env: { ...w.ctx.env, CLAUDE_CONFIG_DIR: moved } };
  assert.equal((await statusOf(w, 'claude-code', ctx)).plugin.state, 'absent');
  const { renameSync } = await import('node:fs');
  renameSync(join(w.userHome, '.claude'), moved);
  assert.equal((await statusOf(w, 'claude-code', ctx)).plugin.state, 'broken', 'the install path still names ~/.claude');
});

test('claude-code: a registered plugin whose folder is gone is broken (repair)', async () => {
  const w = world({ programs: ['claude'] });
  w.plant('claude/installed');
  const { rmSync } = await import('node:fs');
  rmSync(join(w.userHome, '.claude', 'plugins', 'cache'), { recursive: true });
  const status = await statusOf(w, 'claude-code');
  assert.equal(status.plugin.state, 'broken');
  assert.deepEqual(status.actions, ['repair', 'uninstall']);
  assert.deepEqual(codes(status), ['broken-folder-missing']);
});

test('claude-code: a marketplace of the name from another folder is another source', async () => {
  const w = world({ programs: ['claude'] });
  w.plant('claude/installed');
  writeJsonAt(join(w.userHome, '.claude', 'plugins', 'known_marketplaces.json'), { 'open-artifacts': { source: { source: 'directory', path: w.other }, installLocation: w.other } });
  const status = await statusOf(w, 'claude-code');
  assert.equal(status.plugin.source, 'directory');
  assert.deepEqual(codes(status), ['replaces-other-source']);
});

test('codex: installed (cached version), the old name alone (legacy), both, and CODEX_HOME', async () => {
  const w = world({ programs: ['codex'] });
  w.plant('codex/installed');
  const status = await statusOf(w, 'codex');
  assert.equal(status.plugin.state, 'current');
  assert.equal(status.plugin.source, 'managed');

  const old = world({ programs: ['codex'] });
  old.plant('codex/legacy');
  const legacy = await statusOf(old, 'codex');
  assert.equal(legacy.plugin.state, 'legacy');
  assert.equal(legacy.plugin.version, '0.21.0');
  assert.equal(legacy.plugin.source, 'directory');
  assert.deepEqual(legacy.actions, ['migrate', 'remove-legacy']);

  const both = world({ programs: ['codex'] });
  both.plant('codex/legacy');
  both.plant('codex/installed');
  // Both names in one config.toml.
  const { appendFileSync, readFileSync } = await import('node:fs');
  appendFileSync(join(both.userHome, '.codex', 'config.toml'), `\n${readFileSync(join(old.userHome, '.codex', 'config.toml'), 'utf8').split(old.other).join(both.other)}`);
  const together = await statusOf(both, 'codex');
  assert.equal(together.plugin.state, 'current');
  assert.deepEqual(together.plugin.legacy, { version: '0.21.0', path: join(both.userHome, '.codex', 'plugins', 'cache', 'open-artifact', 'open-artifact', '0.21.0') });
  assert.deepEqual(together.actions, ['uninstall', 'repair', 'remove-legacy']);
  assert.ok(codes(together).includes('legacy-also-installed'));

  const ctx = { ...w.ctx, env: { ...w.ctx.env, CODEX_HOME: join(w.userHome, 'nowhere') } };
  assert.equal((await statusOf(w, 'codex', ctx)).plugin.state, 'absent');
});

test('copilot: enabled true is installed, false (left by uninstall) is not; the old name enabled with its plugin gone is dangling', async () => {
  const w = world({ programs: ['copilot'] });
  w.plant('copilot/installed');
  manifestAt(join(w.market, 'copilot'), 'plugin.json', 'open-artifacts', '0.25.0');
  const status = await statusOf(w, 'copilot');
  assert.equal(status.plugin.state, 'current');
  assert.equal(status.plugin.path, join(w.market, 'copilot'));

  const gone = world({ programs: ['copilot'] });
  gone.plant('copilot/uninstalled');
  const none = await statusOf(gone, 'copilot');
  assert.equal(none.plugin.state, 'absent');
  assert.deepEqual(codes(none), []);

  const dangling = world({ programs: ['copilot'] });
  dangling.plant('copilot/legacy-dangling');
  // The old marketplace folder (a checkout) now holds the renamed plugin.
  manifestAt(join(dangling.other, 'copilot'), 'plugin.json', 'open-artifacts', '0.25.0');
  const old = await statusOf(dangling, 'copilot');
  assert.equal(old.plugin.state, 'legacy');
  assert.ok(codes(old).includes('legacy-dangling'));
  assert.deepEqual(old.actions, ['migrate', 'remove-legacy']);
});

test('grok: the registry is the truth (config.toml keeps a name after uninstall); a git install is another source', async () => {
  const w = world({ programs: ['grok'] });
  w.plant('grok/installed');
  const status = await statusOf(w, 'grok');
  assert.equal(status.plugin.state, 'current');
  assert.equal(status.plugin.source, 'managed');

  const gone = world({ programs: ['grok'] });
  gone.plant('grok/uninstalled');
  assert.equal((await statusOf(gone, 'grok')).plugin.state, 'absent');

  const git = world({ programs: ['grok'] });
  git.plant('grok/legacy-git');
  const legacy = await statusOf(git, 'grok');
  assert.equal(legacy.plugin.state, 'legacy');
  assert.equal(legacy.plugin.source, 'git');
  assert.equal(legacy.plugin.version, '0.21.0');
});

test('cursor and antigravity: a folder copied by hand, one installed here, another plugin, a link', async () => {
  const w = world();
  const local = join(w.userHome, '.cursor', 'plugins', 'local');
  manifestAt(join(local, 'open-artifact'), join('.cursor-plugin', 'plugin.json'), 'open-artifact', '0.18.0');
  const legacy = await statusOf(w, 'cursor');
  assert.equal(legacy.app.by, 'config');
  assert.equal(legacy.plugin.state, 'legacy');
  assert.equal(legacy.plugin.source, 'copy');
  assert.deepEqual(legacy.actions, ['migrate', 'remove-legacy']);

  const plugins = join(w.userHome, '.gemini', 'config', 'plugins');
  manifestAt(join(plugins, 'open-artifacts'), 'plugin.json', 'open-artifacts', '0.23.0');
  const copied = await statusOf(w, 'antigravity');
  assert.equal(copied.plugin.state, 'outdated');
  assert.equal(copied.plugin.source, 'copy');
  assert.ok(codes(copied).includes('replaces-other-source'));
  writeJsonAt(join(plugins, 'open-artifacts', '.open-artifacts-install.json'), { version: '0.23.0' });
  assert.equal((await statusOf(w, 'antigravity')).plugin.source, 'managed');

  manifestAt(join(local, 'open-artifacts'), join('.cursor-plugin', 'plugin.json'), 'someone-else', '1.0.0');
  const foreign = await statusOf(w, 'cursor');
  assert.deepEqual(foreign.actions, []);
  assert.ok(codes(foreign).includes('foreign-folder'));
});

test('cursor: a link in its plugin folder is dev and never changed', { skip: !canSymlink && 'symbolic links need privileges here' }, async () => {
  const w = world();
  const local = join(w.userHome, '.cursor', 'plugins', 'local');
  const checkout = join(w.other, 'cursor');
  manifestAt(checkout, join('.cursor-plugin', 'plugin.json'), 'open-artifacts', '0.26.0');
  mkdirSync(local, { recursive: true });
  symlinkSync(checkout, join(local, 'open-artifacts'), 'dir');
  const status = await statusOf(w, 'cursor');
  assert.equal(status.plugin.state, 'dev');
  assert.deepEqual(status.actions, []);
  assert.ok(codes(status).includes('dev-link'));
});

test('dsh: a link: dependency is dev; an npm one is read from node_modules; without the app’s command line only the guide', async () => {
  const w = world();
  w.plant('dsh/link');
  writeJsonAt(join(w.other, 'dsh', 'package.json'), { name: 'dsh-open-artifacts', version: '0.25.0' });
  const dev = await statusOf(w, 'dsh');
  assert.equal(dev.method, 'cli');
  assert.equal(dev.plugin.state, 'dev');
  assert.equal(dev.plugin.version, '0.25.0');
  assert.deepEqual(dev.actions, ['guide']);
  assert.ok(codes(dev).includes('cli-not-found'), 'a dsh on PATH is not the app’s');

  const npm = world();
  const profile = join(npm.userHome, '.dsh', 'profiles', 'desktop');
  writeJsonAt(join(profile, 'package.json'), { dependencies: { 'dsh-open-artifacts': '^0.24.0' } });
  writeJsonAt(join(profile, 'node_modules', 'dsh-open-artifacts', 'package.json'), { name: 'dsh-open-artifacts', version: '0.24.2' });
  const outdated = await statusOf(npm, 'dsh');
  assert.equal(outdated.plugin.state, 'outdated');
  assert.equal(outdated.plugin.source, 'npm');
});

test('an app with no command line, no .app and no folder is not found; one with only its folder has no actions without its CLI', async () => {
  const w = world();
  const status = await statusOf(w, 'claude-code');
  assert.equal(status.app.found, false);
  assert.deepEqual(status.actions, []);
  assert.deepEqual(codes(status), ['app-not-found']);
  mkdirSync(join(w.userHome, '.claude'));
  const configOnly = await statusOf(w, 'claude-code');
  assert.equal(configOnly.app.by, 'config');
  assert.deepEqual(configOnly.actions, []);
  assert.deepEqual(codes(configOnly), ['cli-not-found']);
});

test('a runtime without plugin files offers no install, and says so', async () => {
  const w = world({ programs: ['claude'] });
  const ctx = { ...w.ctx, runtimeDir: null };
  const status = await statusOf(w, 'claude-code', ctx);
  assert.deepEqual(status.actions, []);
  assert.ok(codes(status).includes('runtime-incomplete'));
});

test('the daemon running from a folder an action changes is a note in the list', async () => {
  const w = world({ programs: ['claude'] });
  w.plant('claude/installed');
  const cache = join(w.userHome, '.claude', 'plugins', 'cache', 'open-artifacts', 'open-artifacts', '0.25.0');
  w.daemon.alive = { pid: process.pid, version: '0.25.0', startedAt: '2026-12-05T10:00:00.000Z' };
  writeJsonAt(join(w.home, 'runtimes.json'), { runtimes: [{ dir: join(cache, 'skills', 'open-artifacts'), version: '0.25.0', harness: 'daemon', seenAt: '2026-12-05T10:00:01.000Z' }] });
  const status = await statusOf(w, 'claude-code');
  assert.ok(codes(status).includes('daemon-in-use'));
  assert.equal(status.notes.find((n) => n.code === 'daemon-in-use')!.args?.path, cache);
});

test('the list reads only: no command line runs, nothing is written', async () => {
  const w = world({ programs: ['claude', 'codex', 'copilot', 'grok'] });
  w.plant('claude/installed');
  w.plant('codex/legacy');
  const report = await listAgents(w.ctx);
  assert.equal(report.version, '0.25.0');
  assert.deepEqual(report.apps.map((app) => app.id), ['claude-code', 'codex', 'copilot', 'grok', 'workbuddy', 'cursor', 'antigravity', 'hermes', 'devin', 'pi', 'omp', 'opencode', 'dsh', 'orca', 'zcode', 'doubao', 'kimi', 'minimax']);
  // node --version is the only program it may start (node is not on this world's PATH: none).
  assert.deepEqual(w.calls, []);
  assert.equal(existsSync(w.home), false, 'the Open Artifacts home is not made');
  assert.equal(report.skills.length, 0);
  assert.equal(report.mcp, null);
});
