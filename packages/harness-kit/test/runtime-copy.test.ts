/**
 * A runtime its host's package manager replaces in place (`OwnRuntime.copy`; `createHarness` with `update: "bundled"`)
 * starts from its copy in `<home>/runtime/<version>/`, made first when there is none, so the daemon never works inside
 * the host's folder and the host's next update can replace it. On Windows a folder a running process works in cannot be
 * renamed: a plugin updated by pnpm failed halfway, its folder left with only `vendor/` (issue #145).
 *
 * Each runtime's entry here is a stand-in daemon: it moves into its runtime's `vendor/artifact-types/demo` (as a type
 * server works in its type's folder), answers health and writes `daemon.json` saying which file it is and where it works.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { PROTOCOL_MAX, PROTOCOL_MIN } from '@openartifactsai/protocol';
import { createHarness, ensureDaemon, keepRuntimeCopy, type DaemonStart } from '../src/index.ts';
import { realOrResolved } from '../src/runtimes.ts';

const PROTOCOLS = { min: PROTOCOL_MIN, max: PROTOCOL_MAX };

const fakeDaemon = (name: string, version: string): string => `
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const home = process.env.OPEN_ARTIFACTS_HOME;
const entry = fileURLToPath(import.meta.url);
process.chdir(join(dirname(dirname(entry)), 'vendor', 'artifact-types', 'demo'));
const server = createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ openArtifacts: 1, version: ${JSON.stringify(version)} })); });
server.listen(0, '127.0.0.1', () => {
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'daemon.json'), JSON.stringify({ url: 'http://127.0.0.1:' + server.address().port, pid: process.pid, token: 't', version: ${JSON.stringify(version)}, which: ${JSON.stringify(name)}, entry, cwd: process.cwd() }));
});
`;

interface Started {
  pid: number;
  which: string;
  entry: string;
  cwd: string;
}

const dirs: string[] = [];
const pids: number[] = [];
const children: ChildProcess[] = [];
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

afterEach(async () => {
  for (const child of children.splice(0)) if (child.pid) pids.push(child.pid);
  const ended = pids.splice(0);
  for (const pid of ended) if (alive(pid)) process.kill(pid, 'SIGKILL');
  // The stand-ins work inside the folders removed below, which Windows refuses while they run.
  for (let waited = 0; waited < 5_000 && ended.some(alive); waited += 50) await new Promise((r) => setTimeout(r, 50));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** A host's folder under `node_modules` holding a whole runtime at `version`, and an empty home. */
function setUp(version = '1.0.0') {
  const base = realOrResolved(mkdtempSync(join(tmpdir(), 'oa-kit-copy-')));
  dirs.push(base);
  const plugin = join(base, 'profile', 'node_modules', 'host-plugin');
  runtime(plugin, version, 'in place');
  // What the package manager put beside it stays out of the copy.
  mkdirSync(join(plugin, 'node_modules', 'dep'), { recursive: true });
  writeFileSync(join(plugin, 'node_modules', 'dep', 'index.js'), '');
  const home = join(base, 'home');
  mkdirSync(home);
  return { base, plugin, home };
}

/** A runtime folder: package.json, the launcher and the vendored daemon (both stand-ins), and a type folder. */
function runtime(dir: string, version: string, name: string): string {
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  mkdirSync(join(dir, 'vendor', 'artifact-types', 'demo'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'host-plugin', version, openArtifacts: { protocols: PROTOCOLS } }));
  writeFileSync(join(dir, 'scripts', 'open-artifacts.mjs'), fakeDaemon(`${name} (launcher)`, version));
  writeFileSync(join(dir, 'vendor', 'open-artifacts.mjs'), fakeDaemon(`${name} (vendored)`, version));
  return dir;
}

const cleanEnv = (home: string): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, OPEN_ARTIFACTS_HOME: home };
  delete env.OPEN_ARTIFACTS_DAEMON_BIN;
  return env;
};

async function start(plugin: string, home: string, copy: boolean, version = '1.0.0'): Promise<Started> {
  const own = { dir: plugin, bin: join(plugin, 'vendor', 'open-artifacts.mjs'), version, protocols: PROTOCOLS, ...(copy ? { copy } : {}) };
  const state = (await ensureDaemon({ own, env: cleanEnv(home), home, timeoutMs: 10_000 })) as unknown as Started;
  pids.push(state.pid);
  return state;
}

const inside = (dir: string, path: string): boolean => !relative(realOrResolved(dir), realOrResolved(path)).startsWith('..');
const staging = (home: string): string[] => readdirSync(join(home, 'runtime')).filter((name) => name.startsWith('.staging-'));

describe('a runtime its host replaces in place', () => {
  it('starts from its copy in the shared folder, made first, and leaves the host folder free to be replaced', async () => {
    const { plugin, home } = setUp('1.0.0');
    const state = await start(plugin, home, true);
    const copy = join(home, 'runtime', '1.0.0');
    // The copy's launcher started, as any shared runtime, and works in the copy.
    assert.equal(state.which, 'in place (launcher)');
    assert.equal(realOrResolved(state.entry), realOrResolved(join(copy, 'scripts', 'open-artifacts.mjs')));
    assert.ok(inside(copy, state.cwd), state.cwd);
    assert.ok(!inside(plugin, state.cwd), state.cwd);
    assert.equal(existsSync(join(copy, 'node_modules')), false);
    assert.deepEqual(staging(home), []);
    // The package manager can now replace the host's folder while the daemon runs (on Windows it could not before).
    renameSync(plugin, `${plugin}_old`);
    renameSync(`${plugin}_old`, plugin);
  });

  it('uses a copy already there rather than making another', async () => {
    const { plugin, home } = setUp('1.0.0');
    runtime(join(home, 'runtime', '1.0.0'), '1.0.0', 'kept earlier');
    const state = await start(plugin, home, true);
    assert.equal(state.which, 'kept earlier (launcher)');
    assert.deepEqual(staging(home), []);
  });

  it('starts where it is when the copy cannot be made, and says so in daemon.out', async () => {
    const { plugin, home } = setUp('1.0.0');
    // `<home>/runtime` is a file: nothing can be copied under it.
    writeFileSync(join(home, 'runtime'), '');
    const state = await start(plugin, home, true);
    assert.equal(state.which, 'in place (vendored)');
    assert.match(readFileSync(join(home, 'logs', 'daemon.out'), 'utf8'), /could not copy .*host-plugin.* starting it where it is/);
  });

  it('a newer runtime already on the computer still wins, and nothing is copied', async () => {
    const { plugin, home } = setUp('1.0.0');
    runtime(join(home, 'runtime', '2.0.0'), '2.0.0', 'newer');
    const state = await start(plugin, home, true);
    assert.equal(state.which, 'newer (launcher)');
    assert.equal(existsSync(join(home, 'runtime', '1.0.0')), false);
  });

  it('without copy, the caller\'s own runtime starts where it is, even beside a copy of the same version', async () => {
    const { plugin, home } = setUp('1.0.0');
    runtime(join(home, 'runtime', '1.0.0'), '1.0.0', 'kept earlier');
    const state = await start(plugin, home, false);
    assert.equal(state.which, 'in place (vendored)');
  });

  it('keepRuntimeCopy keeps the first copy when two are made at once', async () => {
    const { plugin, home } = setUp('1.0.0');
    const [a, b] = await Promise.all([keepRuntimeCopy(home, plugin, '1.0.0'), keepRuntimeCopy(home, plugin, '1.0.0')]);
    assert.equal(a, b);
    assert.deepEqual(readdirSync(join(home, 'runtime')), ['1.0.0']);
  });
});

describe('createHarness and a bundled runtime', () => {
  const started = async (update: 'bundled' | 'prompt'): Promise<{ seen: DaemonStart[]; plugin: string; home: string }> => {
    const { plugin, home } = setUp('1.0.0');
    const seen: DaemonStart[] = [];
    const harness = await createHarness({
      harness: 'copy-test',
      agentName: 'Agent',
      home,
      runtime: { dir: plugin, version: '1.0.0', update },
      daemon: {
        env: cleanEnv(home),
        timeoutMs: 10_000,
        spawn: (s) => {
          seen.push(s);
          const child = spawn(process.execPath, [s.bin, ...s.args], { env: s.env, stdio: 'ignore' });
          children.push(child);
          return child;
        },
      },
      reconnect: { minMs: 60_000, maxMs: 60_000 },
      caps: { tools: 'native', library: 'own' },
      wake: () => 'queued',
    });
    try {
      // The stand-in speaks no Harness API: the connection fails, but the start was asked for.
      await harness.ready().catch(() => undefined);
    } finally {
      harness.close();
    }
    return { seen, plugin, home };
  };

  it('starts a runtime declared update: "bundled" from its copy', async () => {
    const { seen, home } = await started('bundled');
    assert.equal(realOrResolved(seen[0]!.bin), realOrResolved(join(home, 'runtime', '1.0.0', 'scripts', 'open-artifacts.mjs')));
  });

  it('starts any other runtime it carries where it is', async () => {
    const { seen, plugin } = await started('prompt');
    assert.equal(realOrResolved(seen[0]!.bin), realOrResolved(join(plugin, 'scripts', 'open-artifacts.mjs')));
  });
});
