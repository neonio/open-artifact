// The MiniMax Code plugin, as MiniMax Code loads and runs it: the plugin the skill build writes
// (`skills/open-artifacts/vendor/agent-plugins/minimax/`, the same files as `dist/plugins/minimax/`), copied to where
// MiniMax keeps a local plugin (`~/.minimax/plugins/open-artifacts`, under a temporary home whose path has a space), then
// run as MiniMax runs it. A hook is the command of `hooks/hooks.json` with `${NAME}` filled in from the hook's
// environment, run by the system shell in the session's folder, with Claude Code's input on stdin and only the
// variables MiniMax passes on (so no OPEN_ARTIFACTS_HOME: the hooks and the bridge find the default home under the
// temporary one). The MCP server is `open-artifacts.mcp.json`'s command and arguments, `./` resolved against the
// plugin's folder, started once in the home folder. The runtime is this build's (the built skill, registered in the
// home's runtimes.json): nothing is downloaded, and no test reaches the network.
//
//  (a) The plugin MiniMax loads: no problem by MiniMax's rules (`miniMaxPluginProblems`), its manifest of this version,
//      the skill as every plugin carries it; `dist/plugins/minimax/`, when there, is the same files.
//  (b) The plugin's launcher finds the registered runtime of this build (`runtime-path`), and downloads nothing.
//  (c) SessionStart, as MiniMax runs it: ends within the hook's timeout, starts the daemon in the default home, and
//      registers the session in its folder.
//  (d) The MCP server MiniMax starts in the home folder (`--no-workspace`): its tools; an artifact it makes goes in the
//      session's folder (`artifacts/<slug>`) and belongs to the hook's session.
//  (e) A comment sent from the artifact's page comes back in the next UserPromptSubmit hook as
//      `{hookSpecificOutput: {hookEventName: "UserPromptSubmit", additionalContext}}`.
//  (f) One sent while the agent works comes back in the Stop hook as `{decision: "block", reason}` (MiniMax goes on with
//      the reason as a new message); the Stop of the turn that went on (`stop_hook_active: true`) gives what waits
//      again (the claude-code dialect), and ends the turn when nothing does.
//
// Needs `npm run build` and `node scripts/build-skill.mjs`; skipped, and says why, otherwise. No browser.
//
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { after, before, describe, it } from 'node:test';
import { MINIMAX_HOOK_VARIABLES, MINIMAX_MANIFEST, miniMaxPluginProblems } from '../packages/daemon/src/minimax-package.ts';
import { run } from './lib/cli.mjs';
import { alive, until } from './lib/http.mjs';
import { removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 300000 };
const SKILL = path.join(repoRoot, 'skills', 'open-artifacts');
const BUILT = path.join(SKILL, 'vendor', 'agent-plugins', 'minimax');
const LAUNCHER = 'skills/open-artifacts/scripts/open-artifacts.mjs';

/** Why this suite cannot run here, or false. */
function skipReason() {
  const needed = ['vendor/open-artifacts.mjs', 'vendor/runtime.json', 'vendor/shell', `vendor/agent-plugins/minimax/${LAUNCHER}`];
  const missing = needed.filter(f => !fs.existsSync(path.join(SKILL, f)));
  return missing.length ? `the skill folder is not built (npm run build, node scripts/build-skill.mjs): no ${missing.join(', ')}` : false;
}
const skip = skipReason();
if (skip) console.log(`# minimax: skipped: ${skip}`);
const version = skip ? '0.0.0' : JSON.parse(fs.readFileSync(path.join(SKILL, 'vendor', 'runtime.json'), 'utf8')).version;

/** A TCP port nobody listens on now. */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Makes every file and folder under `dir` read-only (`on`), or writable again, as MiniMax leaves its hook copies. */
function readOnly(dir, on) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const child = path.join(dir, e.name);
    if (e.isDirectory()) readOnly(child, on);
    else fs.chmodSync(child, on ? 0o444 : 0o644);
  }
  fs.chmodSync(dir, on ? 0o555 : 0o755);
}

/** Every file under `dir`, as `/`-separated paths. */
function filesUnder(dir, rel = '') {
  return fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap(e => {
    const child = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? filesUnder(dir, child) : [child];
  });
}

describe('MiniMax Code plugin: loaded, its hooks and its MCP server run as MiniMax runs them', { skip }, () => {
  const ctx = {};

  /** The hook of `event` from the plugin's hooks.json, run as MiniMax runs it; its exit code, output and duration. */
  const hook = (event, input) =>
    new Promise((resolve, reject) => {
      const [handler] = ctx.hooks.hooks[event][0].hooks;
      const command = handler.command.replace(/\$\{([A-Z][A-Z0-9_]*)\}/g, (all, name) => ctx.hookEnv[name] ?? all);
      const started = Date.now();
      const child = spawn(command, { shell: true, cwd: ctx.project, env: ctx.hookEnv, stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', d => (stdout += d));
      child.stderr.on('data', d => (stderr += d));
      const timer = setTimeout(() => child.kill('SIGKILL'), 60000);
      child.on('error', reject);
      child.on('close', code => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr, ms: Date.now() - started, timeout: handler.timeout });
      });
      child.stdin.end(JSON.stringify({ hook_event_name: event, session_id: ctx.session, transcript_path: path.join(ctx.project, '.transcript.jsonl'), cwd: ctx.project, turn_id: 't-1', permission_mode: 'default', ...input }));
    });
  /** A hook that must end within its timeout with code 0; its output parsed (null when it printed nothing). */
  const answer = async (event, input) => {
    const r = await hook(event, input);
    assert.equal(r.code, 0, `${event}: ${r.stderr}`);
    assert.ok(r.ms < r.timeout * 1000, `${event} took ${r.ms} ms, more than MiniMax's ${r.timeout} s`);
    return r.stdout.trim() ? JSON.parse(r.stdout) : null;
  };
  /** A call to the daemon's API with its token. */
  const api = async (name, body) => {
    const state = JSON.parse(fs.readFileSync(path.join(ctx.home, 'daemon.json'), 'utf8'));
    const res = await fetch(`${state.url}/api/open-artifacts.${name}`, { method: 'POST', headers: { Authorization: `Bearer ${state.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    assert.equal(res.status, 200, `${name}: ${res.status} ${text}`);
    return JSON.parse(text);
  };
  /** A JSON-RPC call to the MCP server MiniMax started. */
  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++ctx.nextId;
      const timer = setTimeout(() => reject(new Error(`no answer to ${method}`)), 60000);
      ctx.pending.set(id, msg => {
        clearTimeout(timer);
        resolve(msg);
      });
      ctx.mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  /** An `Artifact` call through the MCP server; its JSON answer. */
  const artifact = async args => {
    const msg = await rpc('tools/call', { name: 'Artifact', arguments: args });
    assert.equal(msg.result?.isError, false, JSON.stringify(msg));
    return JSON.parse(msg.result.content[0].text);
  };

  before(async () => {
    const root = tmpDir('minimax');
    ctx.userHome = path.join(root, 'user home');
    // MiniMax's data folder and its plugins (MINIMAX_DATA_DIR unset), and a project.
    ctx.plugin = path.join(ctx.userHome, '.minimax', 'plugins', 'open-artifacts');
    ctx.project = path.join(ctx.userHome, 'Projects', 'e2e-project');
    fs.mkdirSync(ctx.project, { recursive: true });
    fs.cpSync(BUILT, ctx.plugin, { recursive: true });
    ctx.hooks = JSON.parse(fs.readFileSync(path.join(ctx.plugin, 'hooks', 'hooks.json'), 'utf8'));
    ctx.session = 'minimax-e2e-session-1';
    // The default Open Artifacts home under the temporary one: this build's runtime registered, a port of its own.
    ctx.home = path.join(ctx.userHome, '.agents', 'open-artifacts');
    fs.mkdirSync(ctx.home, { recursive: true });
    fs.writeFileSync(path.join(ctx.home, 'runtimes.json'), JSON.stringify({ runtimes: [{ dir: SKILL, version, harness: 'minimax' }] }));
    fs.writeFileSync(path.join(ctx.home, 'settings.json'), JSON.stringify({ serverPort: await freePort() }));
    // MiniMax's own environment, as far as it passes it on: the allow-list (with this Node first on the PATH).
    const base = {};
    for (const name of MINIMAX_HOOK_VARIABLES) if (process.env[name] !== undefined) base[name] = process.env[name];
    Object.assign(base, { HOME: ctx.userHome, USERPROFILE: ctx.userHome, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ''}` });
    for (const name of Object.keys(base)) if (/^(MINIMAX|CLAUDE|CODEX)_|^PLUGIN_/.test(name)) delete base[name];
    // A hook runs from a read-only copy of the plugin MiniMax keeps by its content (`<data>/v2/plugin-hook-cache/`),
    // with a data folder of its own: that, and the copy's and the session's folders.
    ctx.hookRoot = path.join(ctx.userHome, '.minimax', 'v2', 'plugin-hook-cache', 'sha256-tree-v1-e2e');
    fs.cpSync(ctx.plugin, ctx.hookRoot, { recursive: true });
    readOnly(ctx.hookRoot, true);
    const hookData = path.join(ctx.userHome, '.minimax', 'v2', 'plugin-data', 'hooks', 'open-artifacts');
    fs.mkdirSync(hookData, { recursive: true });
    ctx.hookEnv = { ...base, MINIMAX_PLUGIN_ROOT: ctx.hookRoot, CLAUDE_PLUGIN_ROOT: ctx.hookRoot, CODEX_PLUGIN_ROOT: ctx.hookRoot, PLUGIN_ROOT: ctx.hookRoot, CLAUDE_PLUGIN_DATA: hookData, PLUGIN_DATA: hookData, MINIMAX_PROJECT_DIR: ctx.project, CLAUDE_PROJECT_DIR: ctx.project, CODEX_PROJECT_DIR: ctx.project };
    // The MCP server: nothing names a session or a folder. (No registry reachable: a download would fail at once.)
    ctx.mcpEnv = { ...base, OPEN_ARTIFACTS_REGISTRY: 'http://127.0.0.1:9/' };
    ctx.pending = new Map();
    ctx.nextId = 0;
  });

  after(async () => {
    if (ctx.mcp && ctx.mcp.exitCode === null) {
      ctx.mcp.stdin.end();
      await until(() => ctx.mcp.exitCode !== null, 5000);
      if (ctx.mcp.exitCode === null) ctx.mcp.kill();
    }
    try {
      const state = JSON.parse(fs.readFileSync(path.join(ctx.home, 'daemon.json'), 'utf8'));
      if (state?.pid && alive(state.pid)) {
        process.kill(state.pid, 'SIGTERM');
        await until(() => !alive(state.pid), 10000);
      }
    } catch {}
    if (ctx.hookRoot) readOnly(ctx.hookRoot, false);
    removeTmp();
  });

  it('(a) the plugin is one MiniMax loads: its rules, this version, the skill every plugin carries', T, () => {
    assert.deepEqual(miniMaxPluginProblems(ctx.plugin), []);
    const manifest = JSON.parse(fs.readFileSync(path.join(ctx.plugin, ...MINIMAX_MANIFEST.split('/')), 'utf8'));
    assert.equal(manifest.name, 'open-artifacts');
    assert.equal(manifest.version, version);
    assert.equal(fs.existsSync(path.join(ctx.plugin, 'plugin.json')), false, 'no Agent Plugins manifest at the root');
    assert.equal(fs.readFileSync(path.join(ctx.plugin, 'skills', 'open-artifacts', 'SKILL.md'), 'utf8'), fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8'));
    const files = filesUnder(ctx.plugin).sort();
    assert.ok(files.length < 32, files.join(', '));
    assert.ok(!files.some(f => /(^|\/)(src|test|vendor|node_modules)\//.test(f) || f.endsWith('.ts')), files.join(', '));
    const launcher = fs.readFileSync(path.join(ctx.plugin, ...LAUNCHER.split('/')), 'utf8');
    assert.ok(!/from ['"](?!node:)[^'"]+['"]/.test(launcher), 'the launcher imports Node built-ins only');
    // The plugin the plugins build wrote, when there is one: the same files.
    const dist = path.join(repoRoot, 'dist', 'plugins', 'minimax');
    if (fs.existsSync(dist)) {
      assert.deepEqual(filesUnder(dist).sort(), files, dist);
      for (const file of files) assert.ok(fs.readFileSync(path.join(dist, file)).equals(fs.readFileSync(path.join(ctx.plugin, file))), `${dist}: ${file}`);
    }
  });

  it('(b) the launcher finds this build’s runtime, registered, and downloads nothing', T, async () => {
    const r = await run(path.join(ctx.plugin, ...LAUNCHER.split('/')), ['runtime-path'], { cwd: ctx.project, env: ctx.hookEnv });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.json.runtime, SKILL);
    assert.equal(r.json.version, version);
    assert.equal(r.json.source, 'registered');
    assert.equal(r.json.home, ctx.home, 'the default home under the home folder');
    assert.equal(fs.existsSync(path.join(ctx.home, 'runtime')), false);
  });

  it('(c) SessionStart: within its timeout, the daemon started in the default home, the session registered in its folder', T, async () => {
    const started = await answer('SessionStart', { source: 'startup', model: 'MiniMax-M2' });
    assert.ok(started === null || started.hookSpecificOutput?.hookEventName === 'SessionStart', JSON.stringify(started));
    const state = JSON.parse(fs.readFileSync(path.join(ctx.home, 'daemon.json'), 'utf8'));
    assert.equal(state.version, version);
    // The session MiniMax's MCP server (no folder, no session of its own) will be taken for.
    const { session } = await api('session.resolve', { harness: 'minimax', workspace: null, pids: [] });
    assert.deepEqual(session, { harness: 'minimax', session: ctx.session, workspace: ctx.project });
  });

  it('(d) the MCP server MiniMax starts in the home folder makes the artifact in the session’s folder, for the session', T, async () => {
    const config = JSON.parse(fs.readFileSync(path.join(ctx.plugin, 'open-artifacts.mcp.json'), 'utf8'));
    const server = config.mcpServers['open-artifacts'];
    assert.equal(server.type, 'stdio');
    const args = server.args.map(arg => (/^\.\.?[\\/]/.test(arg) ? path.resolve(ctx.plugin, arg) : arg));
    ctx.mcp = spawn(server.command, args, { cwd: ctx.userHome, env: { ...ctx.mcpEnv, ...(server.env ?? {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
    ctx.mcpErr = '';
    ctx.mcp.stderr.on('data', d => (ctx.mcpErr += d));
    createInterface({ input: ctx.mcp.stdout }).on('line', line => {
      try {
        const msg = JSON.parse(line);
        if (typeof msg.id === 'number') ctx.pending.get(msg.id)?.(msg);
      } catch {}
    });
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcode', version: '3.1.24' } });
    assert.ok(init.result?.serverInfo, `${JSON.stringify(init)}\n${ctx.mcpErr}`);
    ctx.mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    const tools = (await rpc('tools/list')).result.tools.map(t => t.name);
    for (const name of ['Artifact', 'ArtifactData', 'ArtifactComments']) assert.ok(tools.includes(name), tools.join(', '));
    const made = await artifact({ action: 'publish', type_url: 'open-artifacts://type/page', title: 'MiniMax page', open: 'never' });
    assert.ok(made.root.startsWith(path.join(ctx.project, 'artifacts') + path.sep), `in the session's folder: ${made.root}`);
    ctx.made = made;
    const listed = await artifact({ action: 'list' });
    const mine = listed.artifacts.find(a => a.url === made.url);
    assert.ok(mine, JSON.stringify(listed.artifacts));
    assert.equal(mine.owner, `minimax:${ctx.session}`);
    assert.equal(mine.mine, true);
    assert.equal(fs.existsSync(path.join(ctx.userHome, 'artifacts')), false, 'nothing in the home folder');
  });

  /** A comment sent from the artifact's page. */
  const ask = async text => {
    const id = /artifact\/([A-Za-z0-9_-]+)/.exec(ctx.made.url)[1];
    const asked = await api('artifacts.ask', { id, text });
    assert.equal(asked.via, 'inbox', JSON.stringify(asked));
  };

  it('(e) a comment from the page comes back in the next UserPromptSubmit hook', T, async () => {
    await ask('Make the title blue');
    const prompted = await answer('UserPromptSubmit', { prompt: 'go on' });
    assert.equal(prompted?.hookSpecificOutput?.hookEventName, 'UserPromptSubmit', JSON.stringify(prompted));
    assert.match(prompted.hookSpecificOutput.additionalContext, /Make the title blue/);
    assert.equal(await answer('UserPromptSubmit', { prompt: 'and?' }), null, 'given once');
  });

  it('(f) one sent while the agent works continues the turn from the Stop hook, and from the Stop of the turn that went on', T, async () => {
    await ask('Add a subtitle');
    const stopped = await answer('Stop', { stop_hook_active: false, last_assistant_message: 'Done.' });
    assert.equal(stopped?.decision, 'block', JSON.stringify(stopped));
    assert.match(stopped.reason, /Add a subtitle/);
    await ask('Now make it bold');
    const again = await answer('Stop', { stop_hook_active: true, last_assistant_message: 'Added it.' });
    assert.equal(again?.decision, 'block', JSON.stringify(again));
    assert.match(again.reason, /Now make it bold/);
    assert.equal(await answer('Stop', { stop_hook_active: true, last_assistant_message: 'Bold now.' }), null, 'nothing waits: the turn ends');
  });
});
