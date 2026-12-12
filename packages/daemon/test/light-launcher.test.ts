/**
 * The light launcher (`src/light-launcher.ts`) as each light plugin sets it up: MiniMax Code's (`plugins/minimax/src/`)
 * and Doubao Work's (`plugins/doubao/src/`, whose own tests, `plugins/doubao/test/launch.test.ts`, cover choosing a
 * runtime, the registries and the download). Here: the harness, the plugin folder and the environment each runtime is
 * run with, the language of the lines, and the hook that never downloads. Every home, registry and runtime is a
 * temporary one on this computer (a fake npm registry on 127.0.0.1); nothing reaches the network.
 */
import { tempDir } from './helpers.ts';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { DOUBAO } from '../../../plugins/doubao/src/launch.ts';
import { MINIMAX } from '../../../plugins/minimax/src/launch.ts';
import { ENGLISH_WORDS, HOOK_COMMAND, LAUNCHER_PROTOCOLS, RUNTIME_PATH_COMMAND, RUNTIME_VERSION, childEnv, downloadRuntime, findRuntime, launch } from '../src/light-launcher.ts';
import { makeRuntime, startRegistry, tarball, type FakeEntry, type FakeRegistry } from './runtime-fixtures.ts';

/**
 * A runtime's entry that writes what it was run with (its arguments, the harness and plugin folder it was given, the
 * names of the app variables it sees) into the file named after `--report`, then exits with code 7.
 */
const REPORTING_ENTRY = `import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const at = args.indexOf('--report');
writeFileSync(args[at + 1], JSON.stringify({ args, harness: process.env.OPEN_ARTIFACTS_HARNESS ?? null, plugin: process.env.OPEN_ARTIFACTS_PLUGIN_DIR ?? null, app: Object.keys(process.env).filter((name) => /^(MINIMAX|MAVIS|MCODE|DOUBAO)_/.test(name)).sort() }));
process.exit(7);
`;

/** A runtime folder of `version` in `<home>/runtime/<version>/` that reports how it was run. */
function sharedRuntime(home: string, version = RUNTIME_VERSION): string {
  const dir = makeRuntime(join(home, 'runtime', version), version, LAUNCHER_PROTOCOLS);
  writeFileSync(join(dir, 'scripts', 'open-artifacts.mjs'), REPORTING_ENTRY);
  return dir;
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
async function registry(): Promise<FakeRegistry> {
  const started = await startRegistry([{ version: RUNTIME_VERSION, tarball: reportingTarball(RUNTIME_VERSION) }]);
  registries.push(started);
  return started;
}

/** A home and the environment of an app's process that uses it, with nothing of this computer's npm or machine policy. */
function app(extra: NodeJS.ProcessEnv = {}): { home: string; env: NodeJS.ProcessEnv } {
  const home = tempDir('open-artifacts-light-home-');
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    OPEN_ARTIFACTS_HOME: home,
    OPEN_ARTIFACTS_MACHINE_POLICY: join(home, 'no-policy.json'),
    NPM_CONFIG_USERCONFIG: join(home, 'no-npmrc'),
    ...extra,
  };
  return { home, env };
}

/** A MiniMax plugin folder as MiniMax Code keeps it, and its skill folder. */
function miniMaxPlugin(): { root: string; skillDir: string } {
  const root = join(tempDir('open-artifacts-minimax-data-'), 'plugins', 'open-artifacts');
  const skillDir = join(root, 'skills', 'open-artifacts');
  mkdirSync(join(skillDir, 'scripts'), { recursive: true });
  mkdirSync(join(root, '.minimax-plugin'));
  writeFileSync(join(root, '.minimax-plugin', 'plugin.json'), '{}');
  return { root: realpathSync(root), skillDir: realpathSync(skillDir) };
}

const report = (file: string): { args: string[]; harness: string; plugin: string; app: string[] } => JSON.parse(readFileSync(file, 'utf8'));
const tarballRequests = (r: FakeRegistry): number => r.requests.filter((q) => q.path.startsWith('/tarballs/')).length;

test('minimax: the runtime runs as harness minimax with the plugin root as its folder, never MiniMax credentials', async () => {
  const { home, env } = app({
    MCODE_PROVIDER_API_KEY: 'test-value',
    MINIMAX_API_KEY: 'test-value',
    MAVIS_ACCESS_TOKEN: 'test-value',
    MCODE_CLIENT_SECRET: 'test-value',
    MINIMAX_PLUGIN_ROOT: '/plugin',
    MINIMAX_PROJECT_DIR: '/project',
    MINIMAX_DATA_DIR: '/data',
  });
  sharedRuntime(home);
  const { root, skillDir } = miniMaxPlugin();
  const file = join(home, 'report.json');
  const said: string[] = [];
  assert.equal(await launch(MINIMAX, ['mcp', '--harness', 'minimax', '--no-workspace', '--report', file], { env, skillDir, say: (line) => said.push(line) }), 7, 'its exit code comes back');
  assert.deepEqual(said, []);
  const seen = report(file);
  assert.deepEqual(seen.args, ['mcp', '--harness', 'minimax', '--no-workspace', '--report', file]);
  assert.equal(seen.harness, 'minimax');
  assert.equal(seen.plugin, root, 'the folder holding .minimax-plugin/, two above the skill');
  assert.deepEqual(seen.app, ['MINIMAX_DATA_DIR', 'MINIMAX_PLUGIN_ROOT', 'MINIMAX_PROJECT_DIR'], 'the paths stay; the credentials do not');
  assert.equal(MINIMAX.pluginDir(skillDir), root);
  assert.equal(MINIMAX.words, ENGLISH_WORDS);
});

test('doubao: harness doubao with the skill folder, through the same launcher', async () => {
  const { home, env } = app({ DOUBAO_OFFICE_CLI_TOKEN: 'test-value', DOUBAO_OFFICE_AGENT_NAME: 'doubao_moa' });
  sharedRuntime(home);
  const skillDir = tempDir('open-artifacts-doubao-skill-');
  const file = join(home, 'report.json');
  assert.equal(await launch(DOUBAO, ['artifact', '--report', file], { env, skillDir }), 7);
  const seen = report(file);
  assert.equal(seen.harness, 'doubao');
  assert.equal(seen.plugin, skillDir);
  assert.deepEqual(seen.app, ['DOUBAO_OFFICE_AGENT_NAME']);
});

test('a harness named already stays, and other runtimes’ folders are dropped from the environment', () => {
  const { home, env } = app();
  sharedRuntime(home);
  const other = makeRuntime(join(tempDir('open-artifacts-other-runtime-'), 'rt'), '0.0.1', LAUNCHER_PROTOCOLS);
  const found = findRuntime(home);
  const out = childEnv(
    MINIMAX,
    { ...env, OPEN_ARTIFACTS_HARNESS: 'cli', OPEN_ARTIFACTS_SHELL_DIR: join(other, 'vendor', 'shell') },
    found.chosen!,
    [...found.candidates, { source: 'registered', dir: other, bin: join(other, 'scripts', 'open-artifacts.mjs'), version: '0.0.1', protocols: LAUNCHER_PROTOCOLS }],
    '/data/plugins/open-artifacts/skills/open-artifacts',
  );
  assert.equal(out.OPEN_ARTIFACTS_HARNESS, 'cli');
  assert.equal(out.OPEN_ARTIFACTS_SHELL_DIR, undefined);
  assert.equal(out.OPEN_ARTIFACTS_PLUGIN_DIR, resolve('/data/plugins/open-artifacts'));
});

for (const [label, plugin] of [
  ['minimax', MINIMAX],
  ['doubao', DOUBAO],
] as const) {
  test(`${label}: a hook never downloads: with no runtime here it ends at once with code 0, saying nothing`, async () => {
    const origin = await registry();
    const { home, env } = app({ OPEN_ARTIFACTS_REGISTRY: origin.url });
    const skillDir = label === 'minimax' ? miniMaxPlugin().skillDir : tempDir('open-artifacts-doubao-skill-');
    const say = (): void => assert.fail('nothing to say');
    for (const event of ['SessionStart', 'UserPromptSubmit', 'Stop']) {
      assert.equal(await launch(plugin, [HOOK_COMMAND, event, '--harness', label], { env, skillDir, say }), 0, event);
    }
    assert.deepEqual(origin.requests, [], 'nothing asked of the registry');
    assert.equal(existsSync(join(home, 'runtime')), false, 'and nothing installed');
    // Refused downloads say nothing to a hook either.
    assert.equal(await launch(plugin, [HOOK_COMMAND, 'Stop'], { env: { ...env, OPEN_ARTIFACTS_RUNTIME_UPDATE: 'off' }, skillDir, say }), 0);
    // Another command downloads it; then the hook runs it.
    const said: string[] = [];
    const file = join(home, 'report.json');
    assert.equal(await launch(plugin, ['mcp', '--report', file], { env, skillDir, say: (line) => said.push(line) }), 7);
    assert.equal(tarballRequests(origin), 1);
    assert.ok(said.length > 0, 'the download is told');
    assert.equal(await launch(plugin, [HOOK_COMMAND, 'Stop', '--report', file], { env, skillDir, say }), 7);
    assert.deepEqual(report(file).args, [HOOK_COMMAND, 'Stop', '--report', file]);
    assert.equal(tarballRequests(origin), 1);
  });
}

test('minimax: the lines for the agent are in English', async () => {
  const origin = await registry();
  const { home } = app();
  const said: string[] = [];
  const dir = await downloadRuntime({ home, registries: [`${origin.url}/missing/`, origin.url], say: (line) => said.push(line), words: MINIMAX.words });
  assert.equal(dir, join(home, 'runtime', RUNTIME_VERSION));
  const text = said.join('\n');
  assert.match(text, /answered 404\.; downloading from 127\.0\.0\.1:\d+ instead\./);
  assert.match(text, new RegExp(`first use: downloading the Open Artifacts runtime ${RUNTIME_VERSION.replace(/\./g, '\\.')} \\(about 1 MB, from 127\\.0\\.0\\.1:\\d+\\)`));
  assert.match(said.at(-1)!, /is installed \(sha512 checked\)/);
  assert.doesNotMatch(text, /[　-鿿]/, 'no Chinese');
  await assert.rejects(downloadRuntime({ home: app().home, registries: [`${origin.url}/missing/`], say: () => {}, words: MINIMAX.words }), /@openartifactsai\/cli@.* was not found \(.*answered 404/);
});

test('minimax: refused in English, with how to install by hand, when downloads are off or the pin keeps the version out', async () => {
  const origin = await registry();
  const { home, env } = app({ OPEN_ARTIFACTS_REGISTRY: origin.url, OPEN_ARTIFACTS_RUNTIME_UPDATE: 'off' });
  const { skillDir } = miniMaxPlugin();
  const said: string[] = [];
  assert.equal(await launch(MINIMAX, ['mcp'], { env, skillDir, say: (line) => said.push(line) }), 1);
  assert.match(said.join('\n'), /this computer turns runtime downloads off \(OPEN_ARTIFACTS_RUNTIME_UPDATE\)/);
  assert.ok(said.join('\n').includes(`npm install -g @openartifactsai/cli@${RUNTIME_VERSION}`));
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ runtime: { pin: `<${RUNTIME_VERSION}` } }));
  said.length = 0;
  assert.equal(await launch(MINIMAX, ['mcp'], { env: { ...env, OPEN_ARTIFACTS_RUNTIME_UPDATE: undefined }, skillDir, say: (line) => said.push(line) }), 1);
  assert.match(said.join('\n'), /runtime\.pin in settings\.json \(<.*\) keeps out/);
  assert.equal(origin.requests.length, 0, 'nothing asked of the registry');
});

test('minimax: runtime-path says which runtime would run, and downloads nothing', async () => {
  const origin = await registry();
  const { home, env } = app({ OPEN_ARTIFACTS_REGISTRY: origin.url });
  const { skillDir } = miniMaxPlugin();
  let out = '';
  assert.equal(await launch(MINIMAX, [RUNTIME_PATH_COMMAND], { env, skillDir, out: (text) => (out += text), say: () => assert.fail('nothing to say') }), 0);
  const answer = JSON.parse(out) as Record<string, unknown>;
  assert.equal(answer.runtime, null);
  assert.equal(answer.required, RUNTIME_VERSION);
  assert.equal(answer.home, home);
  assert.equal(answer.download, `on first use: ${origin.url}/`);
  assert.equal(origin.requests.length, 0);
});
