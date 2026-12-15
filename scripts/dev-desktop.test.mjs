import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import test from 'node:test';
import { changeKind, desktopBundles, desktopRunsChange, developmentProfile, isRestartCommand, lockProfile, pinDevelopmentRuntime, sharedRuntimeChange } from './dev-desktop.mjs';

test('Desktop launcher supplies isolated defaults and accepts explicit profile overrides', () => {
  const defaults = developmentProfile();
  assert.equal(defaults.port, 4890);
  assert.ok(defaults.home.endsWith(`${sep}.desktop-dev`), defaults.home);
  assert.deepEqual(defaults.problems, []);
  const custom = developmentProfile(['--home', '/tmp/oa-desktop-custom', '--port=14901', '--open', 'my-artifact']);
  assert.equal(custom.home, resolve('/tmp/oa-desktop-custom'));
  assert.equal(custom.port, 14901);
  assert.deepEqual(custom.open, ['my-artifact']);
  assert.throws(() => developmentProfile(['--port', '4800']), /does not use port 4800/);
  assert.throws(() => developmentProfile(['--home', '~/.agents/open-artifacts']), /does not use the default home/);
  assert.throws(() => developmentProfile(['--port', 'invalid']), /not a port number/);
  assert.throws(() => developmentProfile(['--home']), /needs a value/);
});

test('Desktop launcher --shared-home names the default home and no port of its own', () => {
  // The person's own home is found where it is now (the home before 0.23 may be moved): never on this machine here.
  const asked = [];
  const findHome = (userHome) => (asked.push(userHome), join(userHome, '.agents/open-artifacts'));
  const shared = developmentProfile(['--shared-home'], { findHome });
  assert.deepEqual(asked, [homedir()]);
  assert.deepEqual(shared.problems, []);
  assert.equal(shared.sharedHome, true);
  assert.equal(shared.home, join(homedir(), '.agents/open-artifacts'));
  assert.equal(shared.port, null);
  assert.deepEqual(shared.args.slice(0, 2), ['--home', shared.home]);
  assert.ok(!shared.args.includes('4890'));
  assert.throws(() => developmentProfile(['--shared-home', '--home', '/tmp/oa-desktop-custom'], { findHome }), /uses the default home/);
  assert.equal(developmentProfile().sharedHome, false);
});

test('with --shared-home, runtime changes after the first build rebuild nothing, but the command line’s own rebuild the runtime', () => {
  assert.equal(sharedRuntimeChange({ sharedHome: true, runtimeBuilt: true }), false);
  // Desktop runs the command line it carries (Agent plugins, runtime status): a change to its source rebuilds it.
  assert.equal(sharedRuntimeChange({ sharedHome: true, runtimeBuilt: true, commandLine: true }), true);
  for (const path of ['packages/daemon/src/agent-apps/engine.ts', 'packages/daemon/src/bin/open-artifacts.ts', join('packages', 'daemon', 'src', 'server.ts')])
    assert.equal(desktopRunsChange(path), true, path);
  for (const path of ['packages/harness-kit/src/daemon.ts', 'packages/docs-editor/src/App.tsx', 'artifact-types/slides/artifact-type.json', 'apps/desktop/src/agent-apps.ts'])
    assert.equal(desktopRunsChange(path), false, path);
  // The first build still makes the runtime Desktop carries; a normal profile always rebuilds it.
  assert.equal(sharedRuntimeChange({ sharedHome: true, runtimeBuilt: false }), true);
  assert.equal(sharedRuntimeChange({ sharedHome: false, runtimeBuilt: true }), true);
});

test('only the runtime inputs Desktop compiles into its own bundle wait for an app restart; editors never do', () => {
  for (const path of ['packages/harness-kit/src/client.ts', 'packages/protocol/src/index.ts', 'packages/daemon/src/agent-apps/contract.ts', join('packages', 'harness-kit', 'src', 'daemon.ts')])
    assert.equal(desktopBundles(path), true, path);
  for (const path of ['packages/design-editor/src/App.tsx', 'packages/shell/src/main.ts', 'packages/daemon/src/server.ts', 'artifact-types/design/SKILL.md', 'packages/harness-kit/test/client.test.ts'])
    assert.equal(desktopBundles(path), false, path);
});

test('a restart is asked for with r, rs or restart typed in the launcher’s terminal', () => {
  for (const line of ['r', 'rs', 'restart', ' R ', 'RS']) assert.equal(isRestartCommand(line), true, line);
  for (const line of ['', 'q', 'reload', 'rr', 'r now']) assert.equal(isRestartCommand(line), false, line);
});

test('rebuild routing covers runtime inputs and main/preload dependencies without watching generated output', () => {
  for (const path of ['apps/desktop/src/main.ts', 'apps/desktop/src/preload.ts', 'apps/desktop/renderer/src/words.ts', 'packages/library-page/src/library/index.ts', 'apps/desktop/renderer/notice/notice.ts'])
    assert.equal(changeKind(path), 'desktop', path);
  for (const path of ['packages/daemon/src/server.ts', 'packages/shell/src/main.ts', 'packages/docs-editor/src/App.tsx', 'packages/docs-editor/index.html', 'packages/docs-editor/vite.config.ts', 'packages/wasm-sheets/generated/engine.wasm', 'artifact-types/slides/artifact-type.json', 'scripts/build-skill.mjs'])
    assert.equal(changeKind(path), 'runtime', path);
  for (const path of ['apps/desktop/out/main.mjs', 'apps/desktop/resources/runtime/vendor/runtime.json', 'artifact-types/slides/scripts/cli.mjs', 'packages/docs-editor/dist/index.html', 'packages/daemon/test/server.test.ts', 'apps/desktop/renderer/src/App.tsx', 'packages/ui/src/tab-strip.tsx', 'packages/library-page/src/ArtifactsPage.tsx', 'README.md'])
    assert.equal(changeKind(path), null, path);
});

test('only one runner owns a development profile, and stale locks can be replaced', () => {
  const home = mkdtempSync(join(tmpdir(), 'oa-dev-lock-'));
  try {
    const unlock = lockProfile(home);
    assert.throws(() => lockProfile(home), /already running/);
    unlock();
    // A positive pid beyond the platform's pid range cannot name a live process.
    writeFileSync(join(home, 'desktop/dev-runner.json'), JSON.stringify({ pid: 2147483647 }));
    lockProfile(home)();
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('the local runtime pin follows checkout versions while preserving other development settings', () => {
  const home = mkdtempSync(join(tmpdir(), 'oa-dev-runtime-'));
  try {
    const file = join(home, 'settings.json');
    writeFileSync(file, JSON.stringify({ other: true, runtime: { pin: '^9', update: 'prompt' } }));
    pinDevelopmentRuntime(home, '0.17.0');
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { other: true, runtime: { pin: '0.17.0', update: 'prompt' } });
    pinDevelopmentRuntime(home, '0.17.1');
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).runtime.pin, '0.17.1');
  } finally { rmSync(home, { recursive: true, force: true }); }
});
