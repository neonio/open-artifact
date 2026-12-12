/**
 * The Doubao Work plugin's launcher (`plugins/doubao/src/launch.ts`): which runtime it runs, the registries it
 * downloads from, the download itself, and how it runs the runtime. Every home, registry and runtime is a temporary
 * one on this computer (a fake npm registry on 127.0.0.1); nothing reaches the network.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { compareVersions, runtimeInfo } from '@openartifactsai/harness-kit';
import { makeRuntime, sri, startRegistry, tarball, type FakeEntry, type FakeRegistry } from '../../../packages/daemon/test/runtime-fixtures.ts';
import { LAUNCHER_PROTOCOLS, RUNTIME_PATH_COMMAND, RUNTIME_VERSION, childEnv, downloadRuntime, findRuntime, main, registriesFor } from '../src/launch.ts';

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function tempDir(label: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `open-artifacts-doubao-${label}-`)));
  made.push(dir);
  return dir;
}

/** A version older than the plugin's, and two newer ones. */
const OLDER = '0.0.1';
const major = Number(RUNTIME_VERSION.split('.')[0]);
const NEWER = `${major + 1}.0.0`;
const NEWEST = `${major + 2}.0.0`;

/**
 * A runtime's entry that writes what it was run with (its arguments, the harness and plugin folder it was given, the
 * names of the DOUBAO_ variables it sees) into the file named after `--report`, then exits with code 7.
 */
const REPORTING_ENTRY = `import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const at = args.indexOf('--report');
writeFileSync(args[at + 1], JSON.stringify({ args, harness: process.env.OPEN_ARTIFACTS_HARNESS ?? null, plugin: process.env.OPEN_ARTIFACTS_PLUGIN_DIR ?? null, doubao: Object.keys(process.env).filter((name) => name.startsWith('DOUBAO_')).sort() }));
process.exit(7);
`;

/** A runtime folder of `version` in `<home>/runtime/<version>/` that reports how it was run. */
function sharedRuntime(home: string, version: string, protocols = LAUNCHER_PROTOCOLS): string {
  const dir = makeRuntime(join(home, 'runtime', version), version, protocols);
  writeFileSync(join(dir, 'scripts', 'open-artifacts.mjs'), REPORTING_ENTRY);
  return dir;
}

/** A home and the environment of a Doubao task that uses it, with nothing of this computer's npm or machine policy. */
function task(extra: NodeJS.ProcessEnv = {}): { home: string; env: NodeJS.ProcessEnv } {
  const home = tempDir('home');
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    OPEN_ARTIFACTS_HOME: home,
    OPEN_ARTIFACTS_MACHINE_POLICY: join(home, 'no-policy.json'),
    NPM_CONFIG_USERCONFIG: join(home, 'no-npmrc'),
    DOUBAO_OFFICE_AGENT_NAME: 'doubao_moa',
    DOUBAO_SANDBOX_TYPE: 'Local',
    MCP_VM_CONVERSATION_ID: 'conversation-1',
    ...extra,
  };
  return { home, env };
}

/** The tarball npm would serve of `version`, whose entry reports how it was run. */
function reportingTarball(version: string): Buffer {
  const entries: FakeEntry[] = [
    { name: 'package/package.json', data: JSON.stringify({ name: '@openartifactsai/cli', version, openArtifacts: { protocols: LAUNCHER_PROTOCOLS } }) },
    { name: 'package/scripts/open-artifacts.mjs', data: REPORTING_ENTRY, mode: 0o755 },
    { name: 'package/vendor/open-artifacts.mjs', data: `// daemon ${version}\n` },
  ];
  return tarball(entries);
}

const registries: FakeRegistry[] = [];
after(async () => {
  for (const registry of registries) await registry.close();
});
async function registry(versions: Parameters<typeof startRegistry>[0]): Promise<FakeRegistry> {
  const started = await startRegistry(versions);
  registries.push(started);
  return started;
}
const tarballRequests = (r: FakeRegistry): number => r.requests.filter((q) => q.path.startsWith('/tarballs/')).length;

test('runtime: the highest one at the plugin version or later, registered or shared, whose protocols fit', () => {
  const { home } = task();
  sharedRuntime(home, OLDER);
  assert.equal(findRuntime(home).chosen, null, 'a runtime older than the plugin is not run');
  sharedRuntime(home, RUNTIME_VERSION);
  assert.equal(findRuntime(home).chosen?.version, RUNTIME_VERSION);
  // A newer one another app registered, in its own folder.
  const registered = sharedRuntime(tempDir('app'), NEWER);
  writeFileSync(join(home, 'runtimes.json'), JSON.stringify({ runtimes: [{ dir: registered, version: NEWER, harness: 'claude-code' }] }));
  const found = findRuntime(home);
  assert.equal(found.chosen?.dir, registered);
  assert.equal(found.chosen?.source, 'registered');
  assert.equal(found.candidates.length, 3);
  // A still newer one that speaks no protocol of this build.
  sharedRuntime(home, NEWEST, { min: LAUNCHER_PROTOCOLS.max + 1, max: LAUNCHER_PROTOCOLS.max + 1 });
  assert.equal(findRuntime(home).chosen?.version, NEWER);
});

test('runtime: the person pin keeps the choice in range, and says when it keeps out the plugin version', () => {
  const { home } = task();
  sharedRuntime(home, RUNTIME_VERSION);
  sharedRuntime(home, NEWER);
  const pin = (range: string): void => writeFileSync(join(home, 'settings.json'), JSON.stringify({ runtime: { pin: range } }));
  pin(`<${NEWER}`);
  assert.equal(findRuntime(home).chosen?.version, RUNTIME_VERSION);
  pin(`>=${NEWEST}`);
  let found = findRuntime(home);
  assert.equal(found.chosen, null, 'no runtime in the pin');
  assert.equal(found.pinBlocks, true, 'and the plugin version is out of it: nothing to download either');
  rmSync(join(home, 'runtime'), { recursive: true });
  pin(`>=${RUNTIME_VERSION}`);
  found = findRuntime(home);
  assert.equal(found.chosen, null);
  assert.equal(found.pinBlocks, false, 'the plugin version is in the pin: it may be downloaded');
  assert.equal(found.pin, `>=${RUNTIME_VERSION}`);
});

test('registries: the one named for Open Artifacts alone, else npm configuration then npmjs', () => {
  const { home, env } = task();
  assert.deepEqual(registriesFor(env, home), ['https://registry.npmjs.org/']);
  const npmrc = join(home, 'npmrc');
  writeFileSync(npmrc, 'registry=https://registry.npmmirror.com\n');
  assert.deepEqual(registriesFor({ ...env, NPM_CONFIG_GLOBALCONFIG: npmrc }, home), ['https://registry.npmmirror.com/', 'https://registry.npmjs.org/'], "Doubao Work's global npmrc");
  assert.deepEqual(registriesFor({ ...env, NPM_CONFIG_USERCONFIG: npmrc }, home), ['https://registry.npmmirror.com/', 'https://registry.npmjs.org/']);
  assert.deepEqual(registriesFor({ ...env, npm_config_registry: 'https://npm.example.com/' }, home), ['https://npm.example.com/', 'https://registry.npmjs.org/']);
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ runtime: { registry: 'https://mirror.example.com/npm' } }));
  assert.deepEqual(registriesFor({ ...env, NPM_CONFIG_GLOBALCONFIG: npmrc }, home), ['https://mirror.example.com/npm/'], 'the person named one: no other');
  assert.deepEqual(registriesFor({ ...env, OPEN_ARTIFACTS_REGISTRY: 'http://127.0.0.1:9/' }, home), ['http://127.0.0.1:9/']);
});

test('download: the next registry when one lacks the version or answers 404; verified, and in place once', async () => {
  const { home } = task();
  const data = reportingTarball(RUNTIME_VERSION);
  const mirror = await registry([{ version: OLDER, tarball: reportingTarball(OLDER) }]);
  const origin = await registry([{ version: RUNTIME_VERSION, tarball: data }]);
  const said: string[] = [];
  const dir = await downloadRuntime({ home, registries: [`${mirror.url}/missing/`, mirror.url, origin.url], say: (line) => said.push(line) });
  assert.equal(dir, join(home, 'runtime', RUNTIME_VERSION));
  assert.equal(runtimeInfo(dir)?.version, RUNTIME_VERSION);
  const record = JSON.parse(readFileSync(join(dir, '.install.json'), 'utf8')) as { integrity: string; registry: string };
  assert.equal(record.integrity, sri(data));
  assert.equal(record.registry, origin.url);
  assert.equal(tarballRequests(mirror), 0);
  assert.match(said.join('\n'), /answered 404\.，改从 127\.0\.0\.1:\d+ 下载/);
  assert.match(said.join('\n'), new RegExp(`上还没有 ${RUNTIME_VERSION.replace(/\./g, '\\.')}，改从`));
  assert.match(said.join('\n'), /第一次使用，正在下载 Open Artifacts 运行时 .*（约 1 MB，来自 127\.0\.0\.1:\d+）/);
  assert.match(said.at(-1)!, /已装好（sha512 已核对）/);
  // Installed: the next one is not downloaded again.
  assert.equal(await downloadRuntime({ home, registries: [origin.url], say: () => {} }), dir);
  assert.equal(tarballRequests(origin), 1);
});

test('download: a tarball whose sha512 does not match is not installed, and no other registry is tried', async () => {
  const { home } = task();
  const bad = await registry([{ version: RUNTIME_VERSION, tarball: reportingTarball(RUNTIME_VERSION), integrity: sri(Buffer.from('something else')) }]);
  const other = await registry([{ version: RUNTIME_VERSION, tarball: reportingTarball(RUNTIME_VERSION) }]);
  await assert.rejects(downloadRuntime({ home, registries: [bad.url, other.url], say: () => {} }), /does not match the registry's integrity/);
  assert.deepEqual(existsSync(join(home, 'runtime')) ? readdirSync(join(home, 'runtime')) : [], [], 'no runtime and no staging folder');
  assert.equal(other.requests.length, 0);
  await assert.rejects(downloadRuntime({ home, registries: [`${bad.url}/missing/`], say: () => {} }), /找不到 @openartifactsai\/cli@.*answered 404/);
});

test('download: two at once install one runtime, and leave no staging folder', async () => {
  const { home } = task();
  const origin = await registry([{ version: RUNTIME_VERSION, tarball: reportingTarball(RUNTIME_VERSION) }]);
  const both = await Promise.all([1, 2].map(() => downloadRuntime({ home, registries: [origin.url], say: () => {} })));
  assert.equal(both[0], both[1]);
  assert.equal(runtimeInfo(both[0]!)?.version, RUNTIME_VERSION);
  assert.deepEqual(readdirSync(join(home, 'runtime')), [RUNTIME_VERSION]);
});

test('run: the runtime gets the arguments, harness doubao and the skill folder, never Doubao credentials; its exit code comes back', async () => {
  const { home, env } = task({ DOUBAO_OFFICE_USER_ACCESS_TOKEN: 'test-value', DOUBAO_OFFICE_CLI_TOKEN: 'test-value', DOUBAO_API_KEY: 'test-value' });
  sharedRuntime(home, RUNTIME_VERSION);
  const skillDir = tempDir('skill');
  const report = join(home, 'report.json');
  const code = await main(['artifact', '{"action":"list"}', '--report', report], { env, skillDir, say: () => assert.fail('nothing to say') });
  assert.equal(code, 7);
  const seen = JSON.parse(readFileSync(report, 'utf8')) as { args: string[]; harness: string; plugin: string; doubao: string[] };
  assert.deepEqual(seen.args, ['artifact', '{"action":"list"}', '--report', report]);
  assert.equal(seen.harness, 'doubao');
  assert.equal(seen.plugin, skillDir);
  assert.deepEqual(seen.doubao, ['DOUBAO_OFFICE_AGENT_NAME', 'DOUBAO_SANDBOX_TYPE'], 'the markers stay; the credentials do not');
  // A harness named already stays.
  assert.equal(await main(['x', '--report', report], { env: { ...env, OPEN_ARTIFACTS_HARNESS: 'cli' }, skillDir }), 7);
  assert.equal((JSON.parse(readFileSync(report, 'utf8')) as { harness: string }).harness, 'cli');
});

test('run: with no runtime here, the first call downloads the plugin version and runs it', async () => {
  const origin = await registry([
    { version: RUNTIME_VERSION, tarball: reportingTarball(RUNTIME_VERSION) },
    { version: NEWER, tarball: reportingTarball(NEWER) },
  ]);
  const { home, env } = task({ OPEN_ARTIFACTS_REGISTRY: origin.url });
  const report = join(home, 'report.json');
  const said: string[] = [];
  assert.equal(await main(['artifact', '--report', report], { env, skillDir: tempDir('skill'), say: (line) => said.push(line) }), 7);
  assert.deepEqual(readdirSync(join(home, 'runtime')), [RUNTIME_VERSION], 'exactly the plugin version, not the latest');
  assert.match(said.join('\n'), /正在下载/);
  said.length = 0;
  assert.equal(await main(['artifact', '--report', report], { env, skillDir: tempDir('skill'), say: (line) => said.push(line) }), 7);
  assert.deepEqual(said, [], 'the second call runs it at once');
  assert.equal(tarballRequests(origin), 1);
});

test('run: refused, with how to install by hand, when the machine turns downloads off or the pin keeps the version out', async () => {
  const origin = await registry([{ version: RUNTIME_VERSION, tarball: reportingTarball(RUNTIME_VERSION) }]);
  const { home, env } = task({ OPEN_ARTIFACTS_REGISTRY: origin.url, OPEN_ARTIFACTS_RUNTIME_UPDATE: 'off' });
  const said: string[] = [];
  assert.equal(await main(['artifact'], { env, skillDir: tempDir('skill'), say: (line) => said.push(line) }), 1);
  assert.match(said.join('\n'), /关掉了运行时下载（OPEN_ARTIFACTS_RUNTIME_UPDATE）/);
  assert.ok(said.join('\n').includes(`npm install -g @openartifactsai/cli@${RUNTIME_VERSION}`));
  const policy = join(home, 'policy.json');
  writeFileSync(policy, JSON.stringify({ runtimeUpdate: 'off' }));
  said.length = 0;
  assert.equal(await main(['artifact'], { env: { ...env, OPEN_ARTIFACTS_RUNTIME_UPDATE: undefined, OPEN_ARTIFACTS_MACHINE_POLICY: policy }, skillDir: tempDir('skill'), say: (line) => said.push(line) }), 1);
  assert.ok(said.join('\n').includes(policy));
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ runtime: { pin: `<${RUNTIME_VERSION}` } }));
  said.length = 0;
  assert.equal(await main(['artifact'], { env: { ...env, OPEN_ARTIFACTS_RUNTIME_UPDATE: undefined }, skillDir: tempDir('skill'), say: (line) => said.push(line) }), 1);
  assert.match(said.join('\n'), /runtime\.pin（<.*）不包含/);
  assert.equal(origin.requests.length, 0, 'nothing asked of the registry');
});

test('runtime-path: which runtime would run, without downloading or running anything', async () => {
  const origin = await registry([{ version: RUNTIME_VERSION, tarball: reportingTarball(RUNTIME_VERSION) }]);
  const { home, env } = task({ OPEN_ARTIFACTS_REGISTRY: origin.url });
  let out = '';
  const answer = async (): Promise<Record<string, unknown>> => {
    out = '';
    assert.equal(await main([RUNTIME_PATH_COMMAND], { env, skillDir: tempDir('skill'), out: (text) => (out += text), say: () => assert.fail('nothing to say') }), 0);
    return JSON.parse(out) as Record<string, unknown>;
  };
  let shown = await answer();
  assert.equal(shown.runtime, null);
  assert.equal(shown.required, RUNTIME_VERSION);
  assert.equal(shown.home, home);
  assert.equal(shown.download, `on first use: ${origin.url}/`);
  assert.equal(origin.requests.length, 0);
  const dir = sharedRuntime(home, NEWER);
  shown = await answer();
  assert.equal(shown.runtime, dir);
  assert.equal(shown.version, NEWER);
  assert.equal(shown.source, 'shared');
  assert.equal(shown.download, undefined);
  assert.ok(compareVersions(NEWER, RUNTIME_VERSION) > 0);
});

test('child environment: variables pointing into another runtime folder are dropped', () => {
  const { home, env } = task();
  const chosen = sharedRuntime(home, RUNTIME_VERSION);
  const other = sharedRuntime(tempDir('other'), OLDER);
  const found = findRuntime(home);
  mkdirSync(join(other, 'vendor', 'shell'), { recursive: true });
  const out = childEnv({ ...env, OPEN_ARTIFACTS_SHELL_DIR: join(other, 'vendor', 'shell'), OPEN_ARTIFACTS_DAEMON_BIN: join(other, 'scripts', 'open-artifacts.mjs') }, found.chosen!, [
    ...found.candidates,
    { source: 'registered', dir: other, bin: join(other, 'scripts', 'open-artifacts.mjs'), version: OLDER, protocols: LAUNCHER_PROTOCOLS },
  ], home);
  assert.equal(out.OPEN_ARTIFACTS_SHELL_DIR, undefined);
  assert.equal(out.OPEN_ARTIFACTS_DAEMON_BIN, undefined);
  assert.equal(out.OPEN_ARTIFACTS_HARNESS, 'doubao');
  assert.equal(out.OPEN_ARTIFACTS_PLUGIN_DIR, home);
  assert.equal(found.chosen?.dir, chosen);
});
