/**
 * The Kimi Work plugin (`plugins/kimi`): its manifest (`kimi.plugin.json`, the only one Kimi reads) carries this build's
 * version, the `kimi` profile's MCP server and three hooks in Kimi's own shape (an array of `{event, command, timeout}`,
 * shell command strings run in the plugin's folder), and what Kimi's plugin checks ask of a plugin in its Personal
 * market (an icon at its root, a category, the localized texts); the skill is copied to its root by the build. Then
 * `open-artifacts hook … --harness kimi` reads Kimi's input (snake_case, the session's folder as `cwd`, run in the
 * plugin's folder) and answers in the `kimi` dialect: context for SessionStart and UserPromptSubmit, a denied Stop
 * with the messages as its reason, and nothing taken by a Stop the turn already went on for.
 */

import { TEST_HOME, tempDir } from './helpers.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import pkg from '../package.json' with { type: 'json' };
import { agentSessionOf } from '../src/agent-session.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';
import { harnessProfile } from '../src/harness-profiles.ts';
import { sessionKeyOf } from '../src/store.ts';

const BIN = fileURLToPath(new URL('../src/bin/open-artifacts.ts', import.meta.url));
const PLUGIN = resolve(import.meta.dirname, '..', '..', '..', 'plugins', 'kimi');
const SHIPPED = [resolve(import.meta.dirname, '..', 'harnesses')];
const json = (file: string): Record<string, unknown> => JSON.parse(readFileSync(resolve(PLUGIN, file), 'utf8')) as Record<string, unknown>;
/** The categories Kimi's plugin-builder takes (`plugin_common.py`, Kimi.app 3.2.31). */
const KIMI_CATEGORIES = ['PRODUCTIVITY', 'DEVELOPER', 'FINANCE', 'LIFESTYLE_HEALTH', 'SYSTEM'];
/** What a file in `interface.locales` may localize (its `validate_plugin.py`). */
const LOCALIZABLE = ['displayName', 'shortDescription', 'longDescription', 'developerName', 'tryPrompts', 'mcpOverrides', 'skillOverrides'];

let daemon: Daemon;
before(async () => {
  daemon = await startDaemon({ port: 0, quiet: true, shellDir: tempDir('open-artifacts-shell-'), homeDir: tempDir('open-artifacts-no-home-') });
});
after(() => daemon.close());

/** Runs `open-artifacts hook <event> --harness kimi` the way Kimi Work does: in the plugin's folder, its input on stdin. */
function hook(event: string, input: object, cwd: string, env: Record<string, string>): Promise<{ code: number | null; stdout: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [BIN, 'hook', event, '--harness', 'kimi'], {
      cwd,
      env: { ...process.env, OPEN_ARTIFACTS_HOME: TEST_HOME, ...env },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    let stdout = '';
    child.stdout!.on('data', (chunk) => (stdout += chunk));
    child.on('error', fail);
    child.on('close', (code) => done({ code, stdout }));
    child.stdin!.end(JSON.stringify(input));
  });
}

test('kimi.plugin.json has the version of this build (every plugin’s), and its MCP server is the profile’s', () => {
  const manifest = json('kimi.plugin.json');
  assert.equal(manifest.name, 'open-artifacts', 'Kimi registers it under its name');
  assert.equal(manifest.version, (pkg as { version: string }).version, 'one version for the plugin and the runtime it carries');
  const claude = (JSON.parse(readFileSync(resolve(PLUGIN, '..', 'claude-code', '.claude-plugin', 'plugin.json'), 'utf8')) as { version: string }).version;
  assert.equal(manifest.version, claude, 'one version for every plugin');
  const servers = manifest.mcpServers as Record<string, { command: string; args: string[] }>;
  assert.deepEqual(Object.keys(servers), ['open-artifacts']);
  const profile = harnessProfile('kimi');
  assert.equal(servers['open-artifacts']!.command, profile.mcp?.command);
  assert.deepEqual(servers['open-artifacts']!.args, profile.mcp?.args);
  // Kimi starts it in the plugin's folder and rewrites a `./` path to its copy there.
  assert.deepEqual(servers['open-artifacts']!.args, ['./scripts/open-artifacts.mjs', 'mcp', '--harness', 'kimi']);
  assert.equal(profile.title, 'Kimi Work');
  assert.equal(profile.agentName, 'Kimi');
  assert.equal(profile.hookDialect, 'kimi');
  assert.equal(profile.sessionEnv, 'KIMI_CODE_SESSION_ID');
  assert.deepEqual(profile.wake, ['inbox']);
  assert.equal(profile.wakesIdle, false, 'nothing starts a turn in an idle chat');
  assert.equal(profile.open, undefined, 'the agent opens the link in Kimi Work’s own browser');
  assert.equal(profile.policy?.artifacts, 'workspace');
  // The skill is copied to the plugin's root by the build: the plugin's own files leave room for it, and name no skills
  // (the root SKILL.md is then its only skill).
  assert.equal(manifest.skills, undefined);
  for (const entry of ['skills', 'SKILL.md', 'scripts', 'reference', 'vendor']) assert.equal(existsSync(resolve(PLUGIN, entry)), false, entry);
  assert.equal(JSON.stringify(manifest).includes('TODO'), false);
});

test('kimi.plugin.json installs SessionStart, UserPromptSubmit and Stop as shell commands run in the plugin’s folder', () => {
  const hooks = json('kimi.plugin.json').hooks as Array<Record<string, unknown>>;
  assert.deepEqual(
    hooks.map((h) => h.event),
    ['SessionStart', 'UserPromptSubmit', 'Stop'],
  );
  for (const entry of hooks) {
    // Kimi's schema is strict: another key voids the entry.
    assert.deepEqual(Object.keys(entry).sort(), ['command', 'event', 'timeout']);
    // Its hooks run in the plugin's folder: a relative path, no variable for a shell to expand (Windows too).
    assert.equal(entry.command, `node scripts/open-artifacts.mjs hook ${entry.event as string} --harness kimi`);
    assert.ok((entry.timeout as number) >= 10 && (entry.timeout as number) <= 600, String(entry.event));
  }
});

test('what Kimi’s plugin checks ask of a Personal plugin: an icon at its root, a category, the texts in Chinese too', () => {
  const icon = readFileSync(resolve(PLUGIN, 'icon.png'));
  assert.deepEqual([...icon.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'a PNG');
  assert.ok(statSync(resolve(PLUGIN, 'icon.png')).size <= 256 * 1024, 'the Personal market drops a larger icon');
  const manifest = json('kimi.plugin.json');
  const itf = manifest.interface as Record<string, unknown>;
  assert.equal(itf.displayName, 'Open Artifacts');
  assert.ok(KIMI_CATEGORIES.includes(itf.category as string), 'without one, the plugin may not show in the market');
  assert.equal(itf.defaultLocale, 'en-US');
  assert.equal(itf.locales, './locales/');
  assert.ok((itf.tryPrompts as string[]).length > 0);
  assert.deepEqual(Object.keys(itf.mcpOverrides as object), Object.keys(manifest.mcpServers as object));
  assert.deepEqual(Object.keys(itf.skillOverrides as object), ['open-artifacts'], 'the root SKILL.md’s name');
  const zh = json('locales/zh-CN.json');
  assert.deepEqual(
    Object.keys(zh).filter((key) => !LOCALIZABLE.includes(key)),
    [],
  );
  for (const key of ['displayName', 'shortDescription', 'longDescription', 'developerName']) assert.ok(typeof zh[key] === 'string' && zh[key], key);
  assert.ok((zh.tryPrompts as string[]).length > 0);
  assert.deepEqual(Object.keys(zh.mcpOverrides as object), Object.keys(itf.mcpOverrides as object));
  assert.deepEqual(Object.keys(zh.skillOverrides as object), Object.keys(itf.skillOverrides as object));
});

test('a command Kimi Work’s agent runs is the kimi harness’s, with its session', () => {
  assert.deepEqual(agentSessionOf({ KIMI_CODE_SESSION_ID: 'k-1', KIMI_CODE_WORKSPACE_ID: 'w-1' }, SHIPPED), { harness: 'kimi', variable: 'KIMI_CODE_SESSION_ID', session: 'k-1' });
});

test('hook --harness kimi: the session and its folder from the input, context, a denied Stop, and a second Stop that waits', async () => {
  const project = tempDir('open-artifacts-kimi-ws-');
  const root = tempDir('open-artifacts-kimi-plugin-');
  // As Kimi runs a plugin's hooks: in the plugin's folder, with its own variables.
  const env = { KIMI_PLUGIN_ROOT: root, KIMI_CODE_HOME: tempDir('open-artifacts-kimi-home-') };
  const key = sessionKeyOf({ harness: 'kimi', session: 'k-s1', workspace: project })!;
  daemon.inbox.append(key, { kind: 'wake', text: 'Rename the board' });

  const started = await hook('SessionStart', { hook_event_name: 'SessionStart', session_id: 'k-s1', cwd: project, client_type: 'desktop', source: 'startup' }, root, env);
  assert.equal(started.code, 0);
  assert.deepEqual(JSON.parse(started.stdout), { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'Rename the board' } });
  assert.equal(daemon.inbox.count(key), 0);
  assert.equal(daemon.harnesses.workspaceOf({ harness: 'kimi', session: 'k-s1', workspace: null }), project, 'the session’s folder, not the plugin’s');

  daemon.inbox.append(key, { kind: 'wake', text: 'Add a title' });
  const prompted = await hook('UserPromptSubmit', { hook_event_name: 'UserPromptSubmit', session_id: 'k-s1', cwd: project, prompt: 'go on' }, root, env);
  assert.deepEqual(JSON.parse(prompted.stdout), { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'Add a title' } });

  daemon.inbox.append(key, { kind: 'wake', text: 'Move the card' });
  const stopped = await hook('Stop', { hook_event_name: 'Stop', session_id: 'k-s1', cwd: project, stop_hook_active: false, response_text: 'Done.' }, root, env);
  assert.equal(stopped.code, 0);
  assert.deepEqual(JSON.parse(stopped.stdout), { hookSpecificOutput: { hookEventName: 'Stop', permissionDecision: 'deny', permissionDecisionReason: 'Move the card' } });

  // The Stop of the turn that went on: Kimi would ignore what it said, so the message waits for the next prompt.
  daemon.inbox.append(key, { kind: 'wake', text: 'Recolor the chart' });
  const again = await hook('Stop', { hook_event_name: 'Stop', session_id: 'k-s1', cwd: project, stop_hook_active: true, response_text: 'Moved it.' }, root, env);
  assert.equal(again.code, 0);
  assert.equal(again.stdout, '');
  assert.equal(daemon.inbox.count(key), 1);
  const next = await hook('UserPromptSubmit', { hook_event_name: 'UserPromptSubmit', session_id: 'k-s1', cwd: project, prompt: 'and?' }, root, env);
  assert.deepEqual(JSON.parse(next.stdout), { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'Recolor the chart' } });
});
