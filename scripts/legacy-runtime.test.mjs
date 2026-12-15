/**
 * `scripts/legacy-runtime.mjs` and the shims it lists: what the builds keep of the names before Open Artifact was
 * renamed Open Artifacts. The bridge packages build-npm --legacy stages, the deprecations publish-npm
 * --deprecate-legacy plans, and the two shims a 0.22 harness-kit or daemon runs.
 *
 * Run: node --test scripts/legacy-runtime.test.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BRIDGE_VERSION, LEGACY_BIN, LEGACY_DSH_INSTANCE, LEGACY_PACKAGES, LEGACY_RUNTIME_FILES, deprecations, legacyPackageField, toBridge, writeLegacyBundle } from './legacy-runtime.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPOSITORY = 'https://github.com/openartifactsai/open-artifacts';
const P = { min: 1, max: 2 };
const dirs = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp() {
  // The real path: what a script sees as its own path (macOS's temporary folder is behind a link).
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'oa-legacy-')));
  dirs.push(dir);
  return dir;
}

function touch(file, text = '') {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

describe('the runtime folder', () => {
  it('lists the old entry and bundle', () => {
    assert.deepEqual(LEGACY_RUNTIME_FILES, ['scripts/open-artifact.mjs', 'vendor/open-artifact.mjs']);
    assert.deepEqual(legacyPackageField(P), { openArtifact: { protocols: P } });
  });

  it('the skill carries the old entry, a shim', () => {
    assert.equal(existsSync(join(REPO, 'skills', 'open-artifacts', 'scripts', 'open-artifact.mjs')), true);
  });

  it('the old entry runs the launcher as itself, with the old variables it does not point at its own pieces', () => {
    const dir = temp();
    copyFileSync(join(REPO, 'skills', 'open-artifacts', 'scripts', 'open-artifact.mjs'), join(dir, 'open-artifact.mjs'));
    writeFileSync(
      join(dir, 'open-artifacts.mjs'),
      `const pick = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('OPEN_ARTIFACT')));
console.log(JSON.stringify({ argv1: process.argv[1], argv: process.argv.slice(2), env: pick }));\n`,
    );
    const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('OPEN_ARTIFACT')));
    const env = { ...clean, OPEN_ARTIFACT_HOME: '/old/home', OPEN_ARTIFACT_HARNESS: 'old-app', OPEN_ARTIFACTS_HARNESS: 'new-app', OPEN_ARTIFACT_SHELL_DIR: '/old/shell', OPEN_ARTIFACT_DAEMON_BIN: '/old/bin.mjs' };
    const out = JSON.parse(execFileSync(process.execPath, [join(dir, 'open-artifact.mjs'), 'daemon', 'start'], { env, encoding: 'utf8' }));
    assert.equal(out.argv1, join(dir, 'open-artifacts.mjs'));
    assert.deepEqual(out.argv, ['daemon', 'start']);
    assert.equal(out.env.OPEN_ARTIFACTS_HOME, '/old/home', 'an old name with no new one: adopted');
    assert.equal(out.env.OPEN_ARTIFACTS_HARNESS, 'new-app', 'a new name already set wins');
    assert.equal(out.env.OPEN_ARTIFACTS_SHELL_DIR, undefined, "the older caller's own pieces are not this runtime's");
    assert.equal(out.env.OPEN_ARTIFACTS_DAEMON_BIN, undefined);
  });

  it('writes the old bundle beside the bundle, which runs it as itself', () => {
    const vendor = temp();
    assert.equal(writeLegacyBundle(vendor), false, 'no bundle: nothing written');
    assert.equal(existsSync(join(vendor, 'open-artifact.mjs')), false);
    writeFileSync(join(vendor, 'open-artifacts.mjs'), 'console.log(process.argv[1]);\n');
    assert.equal(writeLegacyBundle(vendor), true);
    assert.equal(execFileSync(process.execPath, [join(vendor, 'open-artifact.mjs')], { encoding: 'utf8' }).trim(), join(vendor, 'open-artifacts.mjs'));
  });
});

describe('the bridge packages', () => {
  it('the CLI: the old name, only the old command, both protocol fields, a README that says where it moved', () => {
    const dir = temp();
    const published = {
      name: '@openartifactsai/cli',
      version: BRIDGE_VERSION,
      description: 'The open-artifacts command.',
      bin: { 'open-artifacts': 'scripts/open-artifacts.mjs' },
      files: ['scripts', 'vendor', 'LICENSE'],
      openArtifacts: { protocols: P },
      ...legacyPackageField(P),
    };
    touch(join(dir, 'package.json'), JSON.stringify(published));
    const bridge = toBridge(dir, 'cli', published, { repository: REPOSITORY });
    assert.deepEqual(readJson(join(dir, 'package.json')), bridge);
    assert.equal(bridge.name, '@open-artifact/cli');
    assert.deepEqual(bridge.bin, { 'open-artifact': 'scripts/open-artifact.mjs' });
    assert.deepEqual(bridge.bin, LEGACY_BIN);
    assert.deepEqual(bridge.openArtifacts, { protocols: P });
    assert.deepEqual(bridge.openArtifact, { protocols: P });
    assert.match(bridge.description, /^Moved to @openartifactsai\/cli\./);
    assert.deepEqual(bridge.files, ['scripts', 'vendor', 'LICENSE', 'README.md']);
    assert.deepEqual(published.files, ['scripts', 'vendor', 'LICENSE'], 'the new package is left as it was');
    const readme = readFileSync(join(dir, 'README.md'), 'utf8');
    assert.match(readme, /^# @open-artifact\/cli/);
    assert.match(readme, /npm uninstall -g @open-artifact\/cli && npm install -g @openartifactsai\/cli/);
    assert.equal(existsSync(join(dir, 'README.zh-CN.md')), false, 'not among its files');
  });

  it('DSH: the 0.22 loader id and cordis instance, so it updates the plugin installed by the old name in place', () => {
    const dir = temp();
    const published = { name: 'dsh-open-artifacts', version: BRIDGE_VERSION, description: 'Open Artifacts in DSH.', files: ['lib', 'cordis.patch.yml', 'LICENSE'] };
    touch(join(dir, 'lib', 'client.js'), 'define({\n\tid: "dsh-open-artifacts",\n\tdeps: [],\n});\nconst kind = "dsh-open-artifacts:event";\n');
    touch(join(dir, 'cordis.patch.yml'), '- insert:\n    - id: open-artifacts\n      name: dsh-open-artifacts\n      config: {}\n');
    const bridge = toBridge(dir, 'dsh-open-artifacts', published, { repository: REPOSITORY });
    assert.equal(bridge.name, 'dsh-open-artifact');
    assert.equal(bridge.bin, undefined);
    const client = readFileSync(join(dir, 'lib', 'client.js'), 'utf8');
    assert.match(client, /\tid: "dsh-open-artifact",/);
    assert.match(client, /"dsh-open-artifacts:event"/, 'only the loader id changes');
    assert.equal(readFileSync(join(dir, 'cordis.patch.yml'), 'utf8'), `- insert:\n    - id: ${LEGACY_DSH_INSTANCE}\n      name: dsh-open-artifact\n      config: {}\n`);
    assert.match(readFileSync(join(dir, 'README.md'), 'utf8'), /Plugins page/);
  });

  it('DSH: a build that changed under it fails the bridge instead of shipping it half renamed', () => {
    const dir = temp();
    const published = { name: 'dsh-open-artifacts', version: BRIDGE_VERSION, description: '', files: ['lib'] };
    touch(join(dir, 'lib', 'client.js'), 'define({ name: "dsh-open-artifacts" });\n');
    touch(join(dir, 'cordis.patch.yml'), '- insert:\n    - id: open-artifacts\n      name: dsh-open-artifacts\n');
    assert.throws(() => toBridge(dir, 'dsh-open-artifacts', published, { repository: REPOSITORY }), /client\.js has no/);
  });

  it('Pi and OMP: the old name, and a README in each language they ship', () => {
    for (const [folder, newName, oldName, step] of [
      ['pi-open-artifacts', 'pi-open-artifacts', 'pi-open-artifact', /pi remove npm:pi-open-artifact/],
      ['omp-open-artifacts', 'omp-open-artifacts', 'omp-open-artifact', /omp plugin uninstall omp-open-artifact/],
    ]) {
      const dir = temp();
      const published = { name: newName, version: BRIDGE_VERSION, description: 'x', files: ['src', 'README.md', 'README.zh-CN.md', 'LICENSE'], dependencies: { '@openartifactsai/harness-kit': BRIDGE_VERSION } };
      const bridge = toBridge(dir, folder, published, { repository: REPOSITORY });
      assert.equal(bridge.name, oldName);
      assert.equal(bridge.name, LEGACY_PACKAGES[folder]);
      assert.deepEqual(bridge.dependencies, { '@openartifactsai/harness-kit': BRIDGE_VERSION }, 'it runs on the new packages');
      assert.deepEqual(bridge.files, published.files);
      assert.match(readFileSync(join(dir, 'README.md'), 'utf8'), step);
      const zh = readFileSync(join(dir, 'README.zh-CN.md'), 'utf8');
      assert.match(zh, /已改名为/);
      assert.match(zh, step);
    }
  });

  it('only the four packages have a bridge', () => {
    assert.throws(() => toBridge(temp(), 'protocol', { name: '@openartifactsai/protocol', files: [] }, { repository: REPOSITORY }), /no bridge for protocol/);
  });
});

describe('deprecating the old names', () => {
  it('every old library and plugin; the old CLI only below the bridge', () => {
    const plan = deprecations(['@openartifactsai/protocol', '@openartifactsai/cli', 'dsh-open-artifacts', 'pi-open-artifacts', 'omp-open-artifacts', 'something-else']);
    assert.deepEqual(
      plan.map(({ name, range }) => `${name}@${range}`),
      ['@open-artifact/protocol@*', `@open-artifact/cli@<${BRIDGE_VERSION}`, 'dsh-open-artifact@*', 'pi-open-artifact@*', 'omp-open-artifact@*'],
    );
    assert.equal(plan[0].message, 'Open Artifact is now Open Artifacts: use @openartifactsai/protocol instead.');
    assert.equal(plan[1].message, 'Open Artifact is now Open Artifacts: use @openartifactsai/cli (the open-artifacts command) instead.');
  });

  it('publish-npm --deprecate-legacy --dry-run plans every package build-npm stages, offline', () => {
    const names = execFileSync(process.execPath, [join(REPO, 'scripts', 'build-npm.mjs'), '--names'], { encoding: 'utf8' }).split('\n').filter(Boolean);
    assert.ok(names.includes('@openartifactsai/cli') && names.includes('@openartifactsai/protocol') && names.includes('dsh-open-artifacts'));
    // opencode-open-artifacts came after the rename: no old name, nothing to deprecate.
    assert.ok(names.includes('opencode-open-artifacts'));
    const renamed = names.filter((name) => name !== 'opencode-open-artifacts');
    // No registry answers here: a dry run must not ask one.
    const env = { ...process.env, npm_config_registry: 'http://127.0.0.1:9/', GITHUB_ACTIONS: '' };
    const out = execFileSync(process.execPath, [join(REPO, 'scripts', 'publish-npm.mjs'), '--deprecate-legacy', '--dry-run'], { env, encoding: 'utf8' });
    const lines = out.split('\n').filter((line) => line.startsWith('npm deprecate: ') && line.endsWith('(dry run)'));
    assert.equal(lines.length, renamed.length);
    assert.ok(!lines.some((line) => line.includes('opencode-open-artifact')));
    assert.ok(lines.includes(`npm deprecate: @open-artifact/cli@<${BRIDGE_VERSION} "Open Artifact is now Open Artifacts: use @openartifactsai/cli (the open-artifacts command) instead." (dry run)`));
    assert.ok(lines.includes('npm deprecate: @open-artifact/harness-kit@* "Open Artifact is now Open Artifacts: use @openartifactsai/harness-kit instead." (dry run)'));
    assert.ok(lines.includes('npm deprecate: dsh-open-artifact@* "Open Artifact is now Open Artifacts: use dsh-open-artifacts instead." (dry run)'));
    assert.match(out, new RegExp(`npm deprecate: ${renamed.length} packages to deprecate`));
  });
});
