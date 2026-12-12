/**
 * The WorkBuddy plugin (`plugins/workbuddy`): its manifest, MCP server and hooks agree with the `workbuddy` harness
 * profile, and run the launcher of the skill it carries at its root (`scripts/open-artifacts.mjs`, no `skills/`
 * folder); the MCP server runs without a channel (WorkBuddy's desktop app registers none, and stops the server after a
 * turn), so nothing wakes an idle task; its hooks are shell command strings (WorkBuddy runs a hook's `command` through
 * a shell and reads no `args`); and `open-artifacts hook … --harness workbuddy` reads WorkBuddy's input (no folder in
 * its SessionStart: `CODEBUDDY_PROJECT_DIR` names the task's) and answers in Claude Code's shape.
 */

import { TEST_HOME, tempDir } from './helpers.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { agentSessionOf } from '../src/agent-session.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';
import { harnessProfile } from '../src/harness-profiles.ts';
import { sessionKeyOf } from '../src/store.ts';

const BIN = fileURLToPath(new URL('../src/bin/open-artifacts.ts', import.meta.url));
const PLUGIN = resolve(import.meta.dirname, '..', '..', '..', 'plugins', 'workbuddy');
const SHIPPED = [resolve(import.meta.dirname, '..', 'harnesses')];
const SCRIPT = '${CODEBUDDY_PLUGIN_ROOT}/scripts/open-artifacts.mjs';
const json = (file: string): Record<string, unknown> => JSON.parse(readFileSync(resolve(PLUGIN, file), 'utf8')) as Record<string, unknown>;

let daemon: Daemon;
before(async () => {
  daemon = await startDaemon({ port: 0, quiet: true, shellDir: tempDir('open-artifacts-shell-'), homeDir: tempDir('open-artifacts-no-home-') });
});
after(() => daemon.close());

/** Runs `open-artifacts hook <event> --harness workbuddy` the way WorkBuddy does: its input on stdin, its variables set. */
function hook(event: string, input: object, cwd: string, env: Record<string, string>): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [BIN, 'hook', event, '--harness', 'workbuddy'], {
      cwd,
      env: { ...process.env, OPEN_ARTIFACTS_HOME: TEST_HOME, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout!.on('data', (chunk) => (stdout += chunk));
    child.stderr!.on('data', (chunk) => {
      stderr += chunk;
      process.stderr.write(chunk);
    });
    child.on('error', fail);
    child.on('close', (code) => done({ code, stdout, stderr }));
    child.stdin!.end(JSON.stringify(input));
  });
}

test('the plugin is a CodeBuddy plugin folder, and its MCP server is the profile\'s', () => {
  const manifest = json('.codebuddy-plugin/plugin.json');
  assert.equal(manifest.name, 'open-artifacts');
  const version = (JSON.parse(readFileSync(resolve(PLUGIN, '..', 'claude-code', '.claude-plugin', 'plugin.json'), 'utf8')) as { version: string }).version;
  assert.equal(manifest.version, version, 'one version for every plugin');
  assert.equal((manifest.userConfig as Record<string, { default: string }>).remote?.default, '', 'an unset remote is empty, not a missing value');
  const server = (json('.mcp.json').mcpServers as Record<string, { command: string; args: string[]; env: Record<string, string> }>)['open-artifacts']!;
  const profile = harnessProfile('workbuddy');
  assert.equal(server.command, profile.mcp?.command);
  assert.deepEqual(server.args, profile.mcp?.args);
  // No --channel: WorkBuddy's desktop app takes no plugin server for a channel, and stops it 30 s after a turn.
  assert.deepEqual(server.args, [SCRIPT, 'mcp', '--harness', 'workbuddy']);
  assert.equal(server.env.OPEN_ARTIFACTS_PLUGIN_REMOTE, '${user_config.remote}');
  assert.equal(profile.title, 'WorkBuddy');
  assert.equal(profile.hookDialect, 'claude-code');
  assert.equal(profile.sessionEnv, 'CODEBUDDY_SESSION_ID');
  assert.equal(profile.wakesIdle, false, 'nothing starts a turn in an idle task');
  assert.equal(profile.open, undefined, 'the agent shows the link in WorkBuddy’s own preview panel');
  assert.equal(profile.policy?.artifacts, 'workspace');
  // The skill is copied to the plugin's root by the build: the plugin's own files leave room for it, and name no skills.
  assert.equal(manifest.skills, undefined);
  for (const entry of ['skills', 'SKILL.md', 'scripts', 'reference', 'vendor']) assert.equal(existsSync(resolve(PLUGIN, entry)), false, entry);
});

test('hooks.json installs SessionStart, UserPromptSubmit and Stop as shell commands naming the workbuddy harness', () => {
  const hooks = json('hooks/hooks.json').hooks as Record<string, Array<{ hooks: Array<Record<string, unknown>> }>>;
  assert.deepEqual(Object.keys(hooks), ['SessionStart', 'UserPromptSubmit', 'Stop']);
  for (const [event, groups] of Object.entries(hooks)) {
    assert.equal(groups.length, 1, event);
    const [command] = groups[0]!.hooks;
    assert.equal(command!.type, 'command');
    // WorkBuddy reads no `args`: the whole command line is the string, the path quoted for the shell.
    assert.equal(command!.args, undefined, event);
    assert.equal(command!.command, `node "${SCRIPT}" hook ${event} --harness workbuddy`);
    assert.ok((command!.timeout as number) >= 10, event);
  }
});

test('the marketplace catalog WorkBuddy reads first (.codebuddy-plugin) points at the plugin folder', () => {
  const market = JSON.parse(readFileSync(resolve(PLUGIN, '..', '_marketplace', '.codebuddy-plugin', 'marketplace.json'), 'utf8')) as { name: string; plugins: Array<{ name: string; source: string }> };
  assert.equal(market.name, 'open-artifacts');
  assert.deepEqual(market.plugins.map((p) => [p.name, p.source]), [['open-artifacts', './workbuddy']]);
});

test('a command WorkBuddy\'s agent runs is the workbuddy harness\'s, with its session', () => {
  assert.deepEqual(agentSessionOf({ CODEBUDDY_SESSION_ID: 'wb-1' }, SHIPPED), { harness: 'workbuddy', variable: 'CODEBUDDY_SESSION_ID', session: 'wb-1' });
});

test('hook --harness workbuddy: the session from session_id, the folder from CODEBUDDY_PROJECT_DIR, the messages as context', async () => {
  const project = tempDir('open-artifacts-workbuddy-ws-');
  const root = tempDir('open-artifacts-workbuddy-plugin-');
  const env = { CODEBUDDY_PLUGIN_ROOT: root, CLAUDE_PLUGIN_ROOT: root, CODEBUDDY_PROJECT_DIR: project, CODEBUDDY_SESSION_ID: 'wb-s1' };
  const key = sessionKeyOf({ harness: 'workbuddy', session: 'wb-s1', workspace: project })!;
  daemon.inbox.append(key, { kind: 'wake', text: 'Rename the board' });

  // WorkBuddy's SessionStart names no folder, and its hooks may run elsewhere: CODEBUDDY_PROJECT_DIR is the folder.
  const started = await hook('SessionStart', { hook_event_name: 'SessionStart', session_id: 'wb-s1', source: 'startup', transcript_path: '' }, root, env);
  assert.equal(started.code, 0);
  assert.deepEqual(JSON.parse(started.stdout), { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'Rename the board' } });
  assert.equal(daemon.inbox.count(key), 0);
  assert.equal(daemon.harnesses.workspaceOf({ harness: 'workbuddy', session: 'wb-s1', workspace: null }), project);

  daemon.inbox.append(key, { kind: 'wake', text: 'Add a title' });
  const prompted = await hook('UserPromptSubmit', { hook_event_name: 'UserPromptSubmit', session_id: 'wb-s1', cwd: project, prompt: 'go on' }, project, env);
  assert.deepEqual(JSON.parse(prompted.stdout), { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'Add a title' } });

  daemon.inbox.append(key, { kind: 'wake', text: 'Move the card' });
  const stopped = await hook('Stop', { hook_event_name: 'Stop', session_id: 'wb-s1', cwd: project, stop_hook_active: false }, project, env);
  assert.deepEqual(JSON.parse(stopped.stdout), { decision: 'block', reason: 'Move the card' });

  const quiet = await hook('Stop', { hook_event_name: 'Stop', session_id: 'wb-s1', cwd: project, stop_hook_active: true }, project, env);
  assert.equal(quiet.code, 0);
  assert.equal(quiet.stdout, '');
});

test('hook --harness workbuddy: a ps that refuses -o (Git Bash on Windows) is not heard, and the task is there once its hook ran', async () => {
  // Issue #144: under Git Bash every hook printed "ps: unknown option -- o"; the session's page said offline all along.
  const project = tempDir('open-artifacts-workbuddy-ps-ws-');
  const bin = tempDir('open-artifacts-workbuddy-ps-bin-');
  writeFileSync(join(bin, 'ps'), '#!/bin/sh\necho "ps: unknown option -- o" >&2\nexit 1\n');
  chmodSync(join(bin, 'ps'), 0o755);
  const env = { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, CODEBUDDY_PLUGIN_ROOT: tempDir('open-artifacts-workbuddy-plugin-'), CODEBUDDY_PROJECT_DIR: project, CODEBUDDY_SESSION_ID: 'wb-ps' };
  const ref = { harness: 'workbuddy', session: 'wb-ps', workspace: project };
  assert.equal(daemon.harnesses.statusOf(ref).status, 'offline');
  const started = await hook('SessionStart', { hook_event_name: 'SessionStart', session_id: 'wb-ps', source: 'startup', transcript_path: '' }, project, env);
  assert.equal(started.code, 0);
  assert.equal(started.stderr, '');
  assert.deepEqual([daemon.harnesses.statusOf(ref).live, daemon.harnesses.statusOf(ref).status], [true, 'idle']);
});
