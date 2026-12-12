/**
 * The MiniMax Code plugin (`plugins/minimax`): its manifest (`.minimax-plugin/plugin.json`, MiniMax's own format) carries
 * this build's version and names the MCP file, the hooks and the skill; the MCP file is the `minimax` profile's server
 * (`node ./skills/…/open-artifacts.mjs mcp --harness minimax --no-workspace`: MiniMax resolves `./` against the plugin's
 * folder and starts one server for all its sessions, in the home folder); the hooks are Claude Code's document with
 * timeouts MiniMax takes. The build writes the whole plugin (the skill as it is, the light launcher bundled) and checks
 * it by MiniMax's rules. Then, run as MiniMax runs them: `open-artifacts hook … --harness minimax` with MiniMax's input
 * and only the variables it passes on, answered in the `claude-code` dialect; and the bridge with `--no-workspace`,
 * started in the home folder, whose calls go to the session the hooks registered and into its folder.
 */

import { TEST_HOME, tempDir } from './helpers.ts';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';
import { artifactIdOf, type ToolCallResult } from '@openartifactsai/protocol';
import pkg from '../package.json' with { type: 'json' };
import { startDaemon, type Daemon } from '../src/daemon.ts';
import { harnessProfile } from '../src/harness-profiles.ts';
import { MINIMAX_HOOK_VARIABLES, MINIMAX_LIMITS, miniMaxPluginProblems } from '../src/minimax-package.ts';
import { sessionKeyOf } from '../src/store.ts';

const REPO = resolve(import.meta.dirname, '..', '..', '..');
const BIN = fileURLToPath(new URL('../src/bin/open-artifacts.ts', import.meta.url));
const PLUGIN = join(REPO, 'plugins', 'minimax');
const LAUNCHER = './skills/open-artifacts/scripts/open-artifacts.mjs';
const json = (file: string): Record<string, any> => JSON.parse(readFileSync(join(PLUGIN, file), 'utf8')) as Record<string, any>;

let daemon: Daemon;
before(async () => {
  daemon = await startDaemon({ port: 0, quiet: true, shellDir: tempDir('open-artifacts-shell-'), homeDir: tempDir('open-artifacts-no-home-') });
});
after(() => daemon.close());

/**
 * The environment of a MiniMax hook: only the variables MiniMax passes on (PATH, HOME…) and those it sets (the plugin's
 * folder and the session's). Plus the test's home, which a real hook finds as the default one.
 */
function hookEnv(root: string, project: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of MINIMAX_HOOK_VARIABLES) if (process.env[name] !== undefined) env[name] = process.env[name];
  Object.assign(env, { MINIMAX_PLUGIN_ROOT: root, CLAUDE_PLUGIN_ROOT: root, PLUGIN_ROOT: root, MINIMAX_PROJECT_DIR: project, CLAUDE_PROJECT_DIR: project });
  return { ...env, OPEN_ARTIFACTS_HOME: TEST_HOME };
}

/** Runs `open-artifacts hook <event> --harness minimax` as MiniMax does: in the session's folder, its input on stdin. */
function hook(event: string, input: object, project: string, root: string): Promise<{ code: number | null; stdout: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [BIN, 'hook', event, '--harness', 'minimax'], { cwd: project, env: hookEnv(root, project), stdio: ['pipe', 'pipe', 'inherit'] });
    let stdout = '';
    child.stdout!.on('data', (chunk) => (stdout += chunk));
    child.on('error', fail);
    child.on('close', (code) => done({ code, stdout }));
    child.stdin!.end(JSON.stringify(input));
  });
}

/** What MiniMax Code (Claude Code's format) gives a hook on stdin for `event` in session `session` of `project`. */
function input(event: string, session: string, project: string, extra: Record<string, unknown>): Record<string, unknown> {
  return { hook_event_name: event, session_id: session, transcript_path: join(project, '.transcript.jsonl'), cwd: project, turn_id: 't-1', model: 'MiniMax-M2', permission_mode: 'default', ...extra };
}

test('the manifest has the version of this build (every plugin’s) and names what MiniMax loads', () => {
  const manifest = json('.minimax-plugin/plugin.json');
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.name, 'open-artifacts', 'MiniMax registers it under its name');
  assert.equal(manifest.displayName, 'Open Artifacts');
  assert.equal(manifest.version, (pkg as { version: string }).version, 'one version for the plugin and the runtime it carries');
  const claude = (JSON.parse(readFileSync(join(REPO, 'plugins', 'claude-code', '.claude-plugin', 'plugin.json'), 'utf8')) as { version: string }).version;
  assert.equal(manifest.version, claude, 'one version for every plugin');
  assert.equal(manifest.category, 'Productivity');
  assert.ok(manifest.exampleQueries.length >= 1 && manifest.exampleQueries.length <= MINIMAX_LIMITS.exampleQueries);
  assert.deepEqual(manifest.apps, []);
  assert.deepEqual(manifest.mcpServers, ['open-artifacts.mcp.json']);
  assert.deepEqual(manifest.skills, ['skills/open-artifacts/SKILL.md']);
  assert.deepEqual(manifest.hooks, ['hooks/hooks.json']);
  assert.equal(manifest.icon, 'assets/icon.png');
  assert.deepEqual([...readFileSync(join(PLUGIN, 'assets', 'icon.png')).subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'a PNG');
  // The skill and its launcher are the build's; a plugin.json at the root would be read instead of MiniMax's own.
  for (const entry of ['skills', 'plugin.json', '.claude-plugin']) assert.equal(existsSync(join(PLUGIN, entry)), false, entry);
  assert.equal(JSON.stringify(manifest).includes('TODO'), false);
});

test('the MCP file is the minimax profile’s server: the plugin’s launcher, with no workspace of its own', () => {
  const file = json('open-artifacts.mcp.json');
  assert.deepEqual(Object.keys(file), ['schemaVersion', 'mcpServers']);
  assert.deepEqual(Object.keys(file.mcpServers), ['open-artifacts']);
  const server = file.mcpServers['open-artifacts'];
  assert.equal(server.type, 'stdio');
  assert.equal(server.command, 'node', 'a program on the PATH: MiniMax runs no path');
  assert.deepEqual(server.args, [LAUNCHER, 'mcp', '--harness', 'minimax', '--no-workspace']);
  assert.ok(Number.isInteger(server.timeout) && server.timeout >= 120000, 'a call may wait for a page or an export');
  const profile = harnessProfile('minimax');
  assert.equal(profile.mcp?.command, server.command);
  assert.deepEqual(profile.mcp?.args, server.args);
  assert.equal(profile.title, 'MiniMax Code');
  assert.equal(profile.agentName, 'MiniMax');
  assert.equal(profile.entry, 'mcp');
  assert.equal(profile.plugin, 'open-artifacts');
  assert.equal(profile.hookDialect, 'claude-code');
  assert.deepEqual(profile.wake, ['inbox']);
  assert.equal(profile.wakesIdle, false, 'nothing starts a turn in an idle session');
  assert.equal(profile.open, 'browser');
  assert.equal(profile.sessionEnv, undefined, 'MiniMax names no session to its MCP server');
  assert.equal(profile.policy?.artifacts, 'workspace');
});

test('the hooks: SessionStart, UserPromptSubmit and Stop, each the plugin’s launcher within MiniMax’s 10 seconds', () => {
  const file = json('hooks/hooks.json');
  assert.deepEqual(Object.keys(file), ['hooks']);
  assert.deepEqual(Object.keys(file.hooks), ['SessionStart', 'UserPromptSubmit', 'Stop']);
  for (const [event, groups] of Object.entries(file.hooks as Record<string, Array<{ matcher?: string; hooks: Array<Record<string, unknown>> }>>)) {
    assert.equal(groups.length, 1, event);
    assert.equal(groups[0]!.matcher, undefined, event);
    assert.deepEqual(groups[0]!.hooks, [{ type: 'command', command: `node "\${MINIMAX_PLUGIN_ROOT}/skills/open-artifacts/scripts/open-artifacts.mjs" hook ${event} --harness minimax`, timeout: 10 }]);
  }
});

test('the plugin the build writes: the skill as it is, the launcher bundled, nothing MiniMax would refuse', async () => {
  const { writeWrapper, LEFT_OUT, AGENT_PLUGIN_WRAPPERS } = (await import(pathToFileURL(join(REPO, 'scripts', 'plugin-wrappers.mjs')).href)) as {
    writeWrapper: (options: { repo: string; name: string; target: string }) => void;
    LEFT_OUT: Record<string, string[]>;
    AGENT_PLUGIN_WRAPPERS: string[];
  };
  assert.ok(AGENT_PLUGIN_WRAPPERS.includes('minimax'), 'the skill carries it for `agents install minimax`');
  assert.deepEqual(LEFT_OUT.minimax, ['src']);
  const target = join(tempDir('open-artifacts-minimax-build-'), 'open-artifacts');
  writeWrapper({ repo: REPO, name: 'minimax', target });
  assert.deepEqual(miniMaxPluginProblems(target), []);
  const skill = join(target, 'skills', 'open-artifacts');
  assert.equal(readFileSync(join(skill, 'SKILL.md'), 'utf8'), readFileSync(join(REPO, 'skills', 'open-artifacts', 'SKILL.md'), 'utf8'), 'the skill as every plugin carries it');
  assert.deepEqual(readdirSync(join(skill, 'reference')).sort(), readdirSync(join(REPO, 'skills', 'open-artifacts', 'reference')).sort());
  assert.deepEqual(readdirSync(join(skill, 'scripts')), ['open-artifacts.mjs']);
  for (const entry of ['src', 'test', 'vendor', 'node_modules']) assert.equal(existsSync(join(target, entry)), false, entry);
  assert.equal(existsSync(join(skill, 'vendor')), false, 'no runtime inside: the launcher finds or downloads it');
  // The launcher runs on its own (no import outside node:), says what it would run, and a hook with no runtime here
  // ends at once with nothing said.
  const launcher = join(skill, 'scripts', 'open-artifacts.mjs');
  assert.deepEqual([...new Set(readFileSync(launcher, 'utf8').match(/from ["'][^"']+["']/g))].filter((from) => !/["']node:/.test(from)), []);
  const home = tempDir('open-artifacts-minimax-runtime-home-');
  const env = { PATH: process.env.PATH, ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), OPEN_ARTIFACTS_HOME: home, OPEN_ARTIFACTS_REGISTRY: 'http://127.0.0.1:9/', OPEN_ARTIFACTS_MACHINE_POLICY: join(home, 'no-policy.json') };
  const where = spawnSync(process.execPath, [launcher, 'runtime-path'], { env, encoding: 'utf8' });
  assert.equal(where.status, 0, where.stderr);
  assert.equal((JSON.parse(where.stdout) as { required: string }).required, (pkg as { version: string }).version);
  const stop = spawnSync(process.execPath, [launcher, 'hook', 'Stop', '--harness', 'minimax'], { env, encoding: 'utf8', input: '{}' });
  assert.deepEqual([stop.status, stop.stdout, stop.stderr], [0, '', '']);
  assert.equal(existsSync(join(home, 'runtime')), false, 'nothing downloaded');
});

test('hook --harness minimax: MiniMax’s input, the claude-code answers, and a Stop that continues the turn again', async () => {
  const project = tempDir('open-artifacts-minimax-ws-');
  const root = tempDir('open-artifacts-minimax-plugin-');
  const key = sessionKeyOf({ harness: 'minimax', session: 'mm-s1', workspace: project })!;
  daemon.inbox.append(key, { kind: 'wake', text: 'Rename the board' });

  const started = await hook('SessionStart', input('SessionStart', 'mm-s1', project, { source: 'startup' }), project, root);
  assert.equal(started.code, 0);
  assert.deepEqual(JSON.parse(started.stdout), { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'Rename the board' } });
  assert.equal(daemon.inbox.count(key), 0);
  assert.equal(daemon.harnesses.workspaceOf({ harness: 'minimax', session: 'mm-s1', workspace: null }), project, 'the session’s folder');

  daemon.inbox.append(key, { kind: 'wake', text: 'Add a title' });
  const prompted = await hook('UserPromptSubmit', input('UserPromptSubmit', 'mm-s1', project, { prompt: 'go on' }), project, root);
  assert.deepEqual(JSON.parse(prompted.stdout), { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'Add a title' } });

  daemon.inbox.append(key, { kind: 'wake', text: 'Move the card' });
  const stopped = await hook('Stop', input('Stop', 'mm-s1', project, { stop_hook_active: false, last_assistant_message: 'Done.' }), project, root);
  assert.equal(stopped.code, 0);
  assert.deepEqual(JSON.parse(stopped.stdout), { decision: 'block', reason: 'Move the card' }, 'MiniMax goes on with the reason as a new message');

  // The Stop of the turn that went on: MiniMax takes a block again (up to 8 a turn), so what waits is given.
  daemon.inbox.append(key, { kind: 'wake', text: 'Recolor the chart' });
  const again = await hook('Stop', input('Stop', 'mm-s1', project, { stop_hook_active: true, last_assistant_message: 'Moved it.' }), project, root);
  assert.deepEqual(JSON.parse(again.stdout), { decision: 'block', reason: 'Recolor the chart' });
  assert.equal(daemon.inbox.count(key), 0);
  const done = await hook('Stop', input('Stop', 'mm-s1', project, { stop_hook_active: true, last_assistant_message: 'Recolored.' }), project, root);
  assert.deepEqual([done.code, done.stdout], [0, ''], 'nothing waits: the turn ends');
});

/** A stdio MCP bridge MiniMax would start: `open-artifacts mcp --harness minimax …` in `cwd`, JSON-RPC by line. */
function bridge(args: string[], cwd: string, env: NodeJS.ProcessEnv = {}) {
  const child = spawn(process.execPath, [BIN, 'mcp', '--harness', 'minimax', ...args], { cwd, env: { ...process.env, OPEN_ARTIFACTS_HOME: TEST_HOME, ...env }, stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: child.stdout! });
  const pending = new Map<number, (msg: Record<string, any>) => void>();
  lines.on('line', (line) => {
    try {
      const msg = JSON.parse(line) as Record<string, any>;
      if (typeof msg.id === 'number') pending.get(msg.id)?.(msg);
    } catch {
      /* not an answer */
    }
  });
  let id = 0;
  const call = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Record<string, any>>((done, fail) => {
      const mine = ++id;
      const timer = setTimeout(() => fail(new Error(`no answer to ${method}`)), 10000);
      pending.set(mine, (msg) => {
        clearTimeout(timer);
        pending.delete(mine);
        done(msg);
      });
      child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: mine, method, params })}\n`);
    });
  /** Makes a design artifact through the bridge; the artifact as the daemon keeps it. */
  const publish = async (title: string) => {
    const answer = await call('tools/call', { name: 'Artifact', arguments: { action: 'publish', type_url: 'open-artifacts://type/design', title, open: 'never' } });
    assert.equal(answer.result?.isError, false, JSON.stringify(answer));
    const made = JSON.parse(answer.result.content[0].text as string) as ToolCallResult;
    return daemon.store.require(artifactIdOf(String(made.url))!);
  };
  const close = () => {
    lines.close();
    child.kill();
  };
  return { call, publish, close };
}

test('mcp --no-workspace: started in the home folder, its calls go to the session the hooks registered, in its folder', async () => {
  const home = tempDir('open-artifacts-minimax-home-');
  const project = tempDir('open-artifacts-minimax-project-');
  const root = tempDir('open-artifacts-minimax-plugin-');
  // The hook registers the session (with this process among its ancestors, as MiniMax's is among the bridge's).
  const started = await hook('SessionStart', input('SessionStart', 'mm-s2', project, { source: 'startup' }), project, root);
  assert.equal(started.code, 0);

  const flagged = bridge(['--no-workspace'], home);
  try {
    assert.ok((await flagged.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcode', version: '3.1.24' } })).result);
    const made = await flagged.publish('Made in MiniMax');
    assert.deepEqual(made.owner, { harness: 'minimax', session: 'mm-s2', workspace: project });
    assert.ok(made.root.startsWith(join(project, 'artifacts')), made.root);
  } finally {
    flagged.close();
  }

  // The same by the variable.
  const byVariable = bridge([], home, { OPEN_ARTIFACTS_NO_WORKSPACE: '1' });
  try {
    const made = await byVariable.publish('Made by the variable');
    assert.deepEqual(made.owner, { harness: 'minimax', session: 'mm-s2', workspace: project });
  } finally {
    byVariable.close();
  }

  // Without it, the home folder is the workspace: no session there, and the artifact would land in it.
  const plain = bridge([], home);
  try {
    const made = await plain.publish('Made in the home folder');
    assert.deepEqual(made.owner, { harness: 'minimax', session: null, workspace: home });
    assert.ok(made.root.startsWith(join(home, 'artifacts')), made.root);
  } finally {
    plain.close();
  }
});
