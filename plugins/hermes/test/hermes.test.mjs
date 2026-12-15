/**
 * The Hermes plugin (plugins/hermes, Python) without Hermes: its cached tool schemas are the daemon's, the shipped
 * profile is the one the plugin says hello with, and in a fake gateway (test/fake_gateway.py) against a real daemon in
 * a temporary OPEN_ARTIFACTS_HOME, through `open-artifacts harness --stdio`, it registers the three tools and its hooks,
 * makes an artifact, takes the owner's Ask live as a user turn, and hands a refused one over in the next turn as data.
 * A page's model round (test/sample_cases.py) is checked with Hermes's model call faked, alone and through the real
 * stdio bridge to the kit's fake daemon.
 *
 * The Python parts are skipped, saying so, when python3 (3.9 or later) is not on the PATH.
 *
 * Run: node --test plugins/hermes/test/hermes.test.mjs
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { TOOL_DEFINITIONS } from '@openartifactsai/protocol';
import { startFakeDaemon } from '@openartifactsai/harness-kit/testing';

const here = dirname(fileURLToPath(import.meta.url));
const plugin = join(here, '..');
const repo = join(plugin, '..', '..');

/** Why the Python parts cannot run here, or null. */
function noPython() {
  const found = spawnSync('python3', ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], { encoding: 'utf8' });
  if (found.error || found.status !== 0) return 'python3 is not on the PATH';
  const [major, minor] = found.stdout.trim().split('.').map(Number);
  return major > 3 || (major === 3 && minor >= 9) ? null : `python3 is ${found.stdout.trim()}; the plugin needs 3.9 or later`;
}
const skip = noPython();
if (skip) console.log(`# plugins/hermes: skipped: ${skip}`);

describe('the Hermes plugin', () => {
  it('ships the daemon\'s tool schemas', () => {
    const cached = JSON.parse(readFileSync(join(plugin, 'schemas.json'), 'utf8')).tools;
    const shape = (tools) => tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
    assert.deepEqual(shape(cached), shape(TOOL_DEFINITIONS), 'refresh plugins/hermes/schemas.json from TOOL_DEFINITIONS');
  });

  it('says hello with the shipped profile', { skip: skip ?? false }, () => {
    const shipped = JSON.parse(readFileSync(join(repo, 'packages', 'daemon', 'harnesses', 'hermes.json'), 'utf8'));
    const run = spawnSync('python3', ['-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("oa_hermes", sys.argv[1] + "/__init__.py", submodule_search_locations=[sys.argv[1]])
m = importlib.util.module_from_spec(spec); sys.modules["oa_hermes"] = m; spec.loader.exec_module(m)
a = m.Adapter(object(), data_dir=sys.argv[2])
print(json.dumps({"harness": a.bridge.harness, "hello": a.bridge._hello}))
`, plugin, mkdtempSync(join(tmpdir(), 'oa-hermes-hello-'))], { encoding: 'utf8', env: { ...process.env, OPEN_ARTIFACTS_HERMES_AGENT_NAME: '', PYTHONDONTWRITEBYTECODE: '1' } });
    assert.equal(run.status, 0, run.stderr);
    const { harness, hello } = JSON.parse(run.stdout);
    assert.equal(harness, shipped.name);
    assert.equal(hello.harness, shipped.name);
    for (const key of ['title', 'agentName', 'level', 'entry', 'plugin', 'sessionEnv', 'open']) assert.equal(hello.profile[key], shipped[key], key);
    assert.deepEqual(hello.profile.markers, shipped.markers);
    assert.deepEqual(hello.profile.wake, shipped.wake);
    assert.deepEqual(hello.profile.policy, shipped.policy);
    assert.deepEqual(hello.caps.wake, shipped.caps.wake);
    assert.equal(hello.caps.tools, shipped.caps.tools);
    // plugin.yaml keeps the version (raised with the others at a release); the hello reports that one.
    const { version } = JSON.parse(readFileSync(join(repo, 'packages', 'daemon', 'package.json'), 'utf8'));
    assert.equal(readFileSync(join(plugin, 'plugin.yaml'), 'utf8').match(/^version:\s*(\S+)/m)?.[1], version, 'raise plugins/hermes/plugin.yaml with the release');
    assert.equal(hello.kit.version, version);
  });

  it('reads the names from before 0.23: OPEN_ARTIFACT_* variables, and its old data folder while there is no new one', { skip: skip ?? false }, () => {
    const hermesHome = mkdtempSync(join(tmpdir(), 'oa-hermes-legacy-'));
    try {
      const load = () => {
        const env = { ...process.env, HERMES_HOME: hermesHome, OPEN_ARTIFACT_HERMES_AGENT_NAME: 'Old name', PYTHONDONTWRITEBYTECODE: '1' };
        for (const key of ['OPEN_ARTIFACTS_HERMES_AGENT_NAME', 'OPEN_ARTIFACTS_HERMES_DATA', 'OPEN_ARTIFACT_HERMES_DATA']) delete env[key];
        const run = spawnSync('python3', ['-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("oa_hermes", sys.argv[1] + "/__init__.py", submodule_search_locations=[sys.argv[1]])
m = importlib.util.module_from_spec(spec); sys.modules["oa_hermes"] = m; spec.loader.exec_module(m)
a = m.Adapter(object())
print(json.dumps({"agent": a.bridge._hello["caps"]["agentName"], "data": str(a.data_dir)}))
`, plugin], { encoding: 'utf8', env });
        assert.equal(run.status, 0, run.stderr);
        return JSON.parse(run.stdout);
      };
      assert.deepEqual(load(), { agent: 'Old name', data: join(hermesHome, 'plugin_data', 'open-artifacts') });
      mkdirSync(join(hermesHome, 'plugin_data', 'open-artifact'), { recursive: true });
      assert.equal(load().data, join(hermesHome, 'plugin_data', 'open-artifact'));
      mkdirSync(join(hermesHome, 'plugin_data', 'open-artifacts'));
      assert.equal(load().data, join(hermesHome, 'plugin_data', 'open-artifacts'));
    } finally {
      rmSync(hermesHome, { recursive: true, force: true });
    }
  });

  it('keeps sessions and publishing accounts separate across gateway profiles', { skip: skip ?? false }, () => {
    const run = spawnSync('python3', [join(here, 'profile_cases.py')], { encoding: 'utf8', timeout: 50_000, env: { ...outerEnv(), PYTHONDONTWRITEBYTECODE: '1' } });
    assert.equal(run.status, 0, run.stderr);
  });

  // 2026-11-27: the release's hermes/ folder carries the runtime, but the plugin ran only the `open-artifacts` on the
  // PATH, so a folder installed as the README says answered every tool call `unavailable`.
  it('runs the runtime its folder carries, else the one on the PATH, unless OPEN_ARTIFACTS_CLI says otherwise', { skip: skip ?? false }, () => {
    const folder = mkdtempSync(join(tmpdir(), 'oa-hermes-cli-'));
    for (const file of ['__init__.py', 'bridge.py', 'plugin.yaml']) writeFileSync(join(folder, file), readFileSync(join(plugin, file)));
    const command = (env) => {
      const run = spawnSync('python3', ['-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("oa_hermes", sys.argv[1] + "/__init__.py", submodule_search_locations=[sys.argv[1]])
m = importlib.util.module_from_spec(spec); sys.modules["oa_hermes"] = m; spec.loader.exec_module(m)
print(json.dumps(m.Adapter(object(), data_dir=sys.argv[2]).bridge.command()))
`, folder, join(folder, 'data')], { encoding: 'utf8', env: { ...process.env, OPEN_ARTIFACTS_CLI: '', PYTHONDONTWRITEBYTECODE: '1', ...env } });
      assert.equal(run.status, 0, run.stderr);
      return JSON.parse(run.stdout);
    };
    try {
      const tail = ['harness', '--stdio', '--harness', 'hermes'];
      const onPath = command();
      // On Windows the PATH has npm's open-artifacts.cmd.
      assert.match(onPath[0], process.platform === 'win32' ? /open-artifacts(\.cmd)?$/i : /open-artifacts$/);
      assert.deepEqual(onPath.slice(1), tail);
      const script = join(folder, 'skills', 'open-artifacts', 'scripts', 'open-artifacts.mjs');
      mkdirSync(dirname(script), { recursive: true });
      writeFileSync(script, '');
      const carried = command();
      assert.match(carried[0], /node(\.exe)?$/i);
      // The system's own answer on both sides: it also writes out a Windows short name (RUNNER~1), as Python does.
      assert.equal(realpathSync.native(carried[1]), realpathSync.native(script));
      assert.deepEqual(carried.slice(2), tail);
      const npx = command({ OPEN_ARTIFACTS_CLI: 'npx @openartifactsai/cli' });
      // Windows starts only a program named by its file, so the plugin looks npx up on the PATH (npx.cmd).
      if (process.platform === 'win32') assert.match(npx[0], /npx(\.cmd)?$/i);
      else assert.equal(npx[0], 'npx');
      assert.deepEqual(npx.slice(1), ['@openartifactsai/cli', ...tail]);
      if (process.platform === 'win32') {
        const node = 'C:\\Program Files\\nodejs\\node.exe';
        const cli = command({ OPEN_ARTIFACTS_CLI: `"${node}" C:\\oa\\open-artifacts.mjs` });
        assert.equal(cli[0].toLowerCase(), node.toLowerCase(), 'a backslash in OPEN_ARTIFACTS_CLI is a path separator');
        assert.deepEqual(cli.slice(1), ['C:\\oa\\open-artifacts.mjs', ...tail], 'a backslash in OPEN_ARTIFACTS_CLI is a path separator');
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe('the Hermes plugin\'s bridge', { skip: skip ?? false }, () => {
  it('fails only the requests of the process that ended, gives up a write the child does not take, and on Windows ends the bridge below the shell but not the daemon', { timeout: 60_000 }, () => {
    const run = spawnSync('python3', [join(here, 'bridge_cases.py')], { encoding: 'utf8', timeout: 50_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    assert.deepEqual(run.stdout.trim().split(/\r?\n/), ['stale-exit ok', 'stuck-write ok', 'legacy-home ok', ...(process.platform === 'win32' ? ['tree-kill ok'] : [])]);
  });
});

/** The daemon's command line as one file, for `OPEN_ARTIFACTS_CLI`. */
function buildCli(dir) {
  const bin = join(dir, 'open-artifacts.mjs');
  buildSync({
    entryPoints: [join(repo, 'packages/daemon/src/bin/open-artifacts.ts')],
    outfile: bin,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    charset: 'utf8',
    legalComments: 'none',
    logLevel: 'silent',
    banner: { js: "import { createRequire as __r } from 'node:module'; const require = __r(import.meta.url);" },
  });
  return bin;
}

/** The environment without the agent session these tests may run inside (its keys would be taken for the test's). */
function outerEnv() {
  const outer = { ...process.env };
  for (const name of Object.keys(outer)) if (/^(HERMES_SESSION_|HERMES_AGENT$|OPEN_ARTIFACTS_)/.test(name)) delete outer[name];
  return outer;
}

describe('a page\'s model round in the Hermes plugin', { skip: skip ?? false }, () => {
  it('declares caps.sample with ctx.llm, sends the round alone, maps refusals and the model choice', { timeout: 60_000 }, () => {
    const run = spawnSync('python3', [join(here, 'sample_cases.py')], { encoding: 'utf8', timeout: 50_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    assert.deepEqual(run.stdout.trim().split(/\r?\n/), ['caps ok', 'messages ok', 'answer ok', 'model ok', 'refusals ok', 'wire ok']);
  });

  it('answers through the real stdio bridge: the answer whole, session_expired and prompt_too_large', { timeout: 90_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'oa-hermes-sample-'));
    const home = join(dir, 'home');
    mkdirSync(home);
    const fake = await startFakeDaemon({ home, version: '999.0.0' });
    const bin = buildCli(dir);
    const child = spawn('python3', [join(here, 'sample_cases.py'), '--serve'], {
      env: { ...outerEnv(), OPEN_ARTIFACTS_HOME: home, OPEN_ARTIFACTS_CLI: `"${process.execPath}" "${bin}"`, OPEN_ARTIFACTS_HERMES_DATA: join(dir, 'data'), PYTHONDONTWRITEBYTECODE: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    try {
      const deadline = Date.now() + 60_000;
      while (!(out.includes('ready') && fake.hellos.length)) {
        if (Date.now() > deadline || child.exitCode !== null) assert.fail(`the plugin did not connect:\n${out}\n${err}`);
        await new Promise((done) => setTimeout(done, 50));
      }
      const hello = fake.hellos.at(-1);
      assert.equal(hello.harness, 'hermes');
      assert.deepEqual(hello.caps.sample, { tiers: ['default'] });

      const round = fake.sample({ system: 'SYS', turns: [{ role: 'user', content: 'Say hi' }], maxOutputTokens: 321, session: 'agent:main:x' });
      const answer = await round.result;
      assert.equal(answer.stop, 'end');
      assert.equal(answer.model, 'fake/model');
      assert.deepEqual(answer.usage, { input: 5, output: 2 });
      assert.deepEqual(JSON.parse(answer.text), { messages: [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'Say hi' }], max_tokens: 321 });
      assert.deepEqual(round.deltas, [], 'the answer comes whole');

      await assert.rejects(fake.sample({ turns: [{ role: 'user', content: 'auth' }] }).result, (e) => e.code === 'session_expired');
      await assert.rejects(fake.sample({ turns: [{ role: 'user', content: 'overflow' }] }).result, (e) => e.code === 'prompt_too_large');
    } finally {
      child.stdin.end();
      await new Promise((done) => (child.exitCode !== null ? done() : child.once('exit', done)));
      await fake.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the Hermes plugin in a fake gateway, against a real daemon', { skip: skip ?? false }, () => {
  let dir;
  let env;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'oa-hermes-'));
    const bin = buildCli(dir);
    const type = join(dir, 'types', 'note');
    mkdirSync(type, { recursive: true });
    writeFileSync(join(type, 'artifact-type.json'), JSON.stringify({ name: 'Note', description: 'A one-page note as a local HTML file.', when: 'The person wants a short note.' }));
    writeFileSync(join(type, 'index.html'), '<!doctype html><title>note</title><iframe src="note.html"></iframe>\n');
    mkdirSync(join(dir, 'builtin'));
    mkdirSync(join(dir, 'work'));
    // These tests may run inside an agent's session (a Hermes gateway's tool commands carry HERMES_SESSION_KEY): the
    // plugin would take that session for the test's own.
    env = {
      ...outerEnv(),
      OPEN_ARTIFACTS_HOME: join(dir, 'home'),
      OPEN_ARTIFACTS_USER_TYPES: join(dir, 'types'),
      OPEN_ARTIFACTS_BUILTIN_TYPES: join(dir, 'builtin'),
      OPEN_ARTIFACTS_DAEMON_BIN: bin,
      OPEN_ARTIFACTS_PORT: '0',
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_IDLE_MS: '0',
      OPEN_ARTIFACTS_WAKE_MERGE_MS: '20',
      OPEN_ARTIFACTS_CLI: `"${process.execPath}" "${bin}"`,
      OPEN_ARTIFACTS_HERMES_DATA: join(dir, 'plugin-data'),
      OA_TEST_WORK: join(dir, 'work'),
      PYTHONDONTWRITEBYTECODE: '1',
    };
  });

  after(() => {
    try {
      const { pid } = JSON.parse(readFileSync(join(dir, 'home', 'daemon.json'), 'utf8'));
      if (pid) process.kill(pid, 'SIGTERM');
    } catch {
      // no daemon came up
    }
    rmSync(dir, { recursive: true, force: true });
  });

  it('registers its tools and hooks, makes an artifact, takes the owner\'s Ask live and hands a refused one over as data', { timeout: 120_000 }, () => {
    const run = spawnSync('python3', [join(here, 'fake_gateway.py')], { env, encoding: 'utf8', timeout: 110_000 });
    const lines = run.stdout.trim().split(/\r?\n/);
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    assert.deepEqual(lines.map((line) => line.split(' ')[0]), ['routing', 'failed-call', 'register', 'tools', 'live', 'inbox', 'PASS']);
    assert.match(lines[2], /^register ok daemon=\S+ inbox\.return=True$/);
    assert.match(lines[3], /attached=True/);
    assert.equal(lines[4], 'live ok via=live');
  });
});
