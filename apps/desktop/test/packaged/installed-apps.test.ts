import type { Harness } from '@openartifactsai/harness-kit';
import { createHarness } from '@openartifactsai/harness-kit';
import { errorInfo } from '../../src/errors.ts';
import type { InstallRecord } from '../../src/installed-app-types.ts';
import type { SettingsValues } from '../../src/settings.ts';
import type { ArtifactAppManifest } from '../../src/types.ts';
import type { TestApp as DesktopTestApp, TestArtifactApp } from '../lib/app.ts';
import { appsOn } from '../lib/app.ts';
import { present } from '../lib/assertions.ts';
import type { TestProfile } from '../lib/env.ts';
import type { AppPlist } from '../lib/plist.ts';
/**
 * "Install as app" with the packaged app (`npm run package` first). Run with `npm run test:packaged`.
 *
 * Everything runs in a throwaway profile: the desktop app is started as `packaged.test.ts` starts it (`--home` a
 * throwaway folder, a port that is not 4800, `--test-mode`, the profile's HOME), so its install folder is
 * `<profile HOME>/Applications/Open Artifacts Apps/` and nothing is written to the person's Applications. The apps it
 * makes are started only through `launchArtifactApp` (their executable directly, `--test-mode`, the same port; their
 * home is the throwaway one their `artifact-app.json` names). Nothing is opened with `open` or Launch Services: test
 * mode's install answers `launch: 'skipped'`.
 *
 * - Installed through the desktop app's IPC (`desktop.apps.install`): the package is there, signed (`codesign --verify
 *   --strict`), with its own bundle id and display name, the manifest and the record; a clone takes little space.
 * - Two artifacts of one title make two packages.
 * - Cold start with no node on PATH and no daemon: the app starts the daemon with the desktop app's executable, an
 *   edit is saved to the folder, and the desktop app shows it.
 * - One instance of an app; the desktop app and two artifacts' apps run side by side.
 * - Its menu, "All artifacts" handed to the desktop app, the question about unsaved work, the desktop app's look and
 *   language.
 * - An agent's open never lands in an artifact's app (with the desktop app running, and without it).
 * - A broken manifest, a removed record, an artifact removed from the library: a reason, never a blank window.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { forgetLaunchedDefaults, launchApp, launchArtifactApp, library } from '../lib/app.ts';
import { TYPES, editorFrame } from '../lib/editing.ts';
import { APP, NO_NODE_PATH, alive, daemonState, freePort, leftovers, makeProfile, processes, stopDaemon, treeOf, until } from '../lib/env.ts';

const T = { timeout: 300_000 };
const js = (value: unknown) => JSON.stringify(value);
const BUNDLE = join(APP, 'dist', 'Open Artifacts-darwin-arm64', 'Open Artifacts.app');
const binaryOf = (bundle: string) => join(bundle, 'Contents', 'MacOS', 'Open Artifacts');
const plistOf = (bundle: string) =>
  JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', join(bundle, 'Contents', 'Info.plist')], { encoding: 'utf8' })) as AppPlist;
const manifestPath = (bundle: string) => join(bundle, 'Contents', 'Resources', 'artifact-app.json');
const SESSION = { session: 'installed-apps', workspace: null as string | null };

/** APFS gives an unmodified clone and its source the same content ID. Keep the 64-bit IDs as strings. */
function contentIds(bundle: string, paths: string[]) {
  const script = String.raw`
    ObjC.import('Foundation');
    function run(paths) {
      const bundle = paths.shift();
      const key = $('NSURLFileContentIdentifierKey');
      return paths.map(name => {
        const path = bundle + '/' + name;
        const value = Ref();
        if (!$.NSURL.fileURLWithPath(path).getResourceValueForKeyError(value, key, null)) throw new Error('No content ID for ' + path);
        return ObjC.unwrap(value[0].stringValue);
      }).join('\n');
    }`;
  const ids = execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, bundle, ...paths], { encoding: 'utf8' }).trim().split('\n');
  assert.equal(ids.length, paths.length);
  assert.ok(ids.every((id) => /^[1-9]\d*$/.test(id)), 'expected APFS content IDs');
  return ids;
}

/** Count bytes shared after signing. Free space on the volume changes with unrelated writes. */
function cloneSize(bundle: string) {
  // Count each file once, without following the links in Electron Framework.framework.
  const files = execFileSync('/usr/bin/find', ['.', '-type', 'f', '-size', '+0c', '-print0'], { cwd: BUNDLE, encoding: 'utf8' }).split('\0').filter(Boolean);
  const source = contentIds(BUNDLE, files);
  const target = contentIds(bundle, files);
  let size = 0;
  let shared = 0;
  for (const [i, file] of files.entries()) {
    const original = statSync(join(BUNDLE, file));
    const installed = statSync(join(bundle, file));
    assert.equal(installed.dev, original.dev);
    assert.notEqual(installed.ino, original.ino, `hard link to the template: ${file}`);
    size += original.size;
    if (source[i] === target[i]) shared += original.size;
  }
  return { shared, size };
}

/** Every `.app` under `dir`. */
function appsUnder(dir: string) {
  const out: string[] = [];
  const walk = (at: string) => {
    let names: string[] = [];
    try {
      names = readdirSync(at);
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(at, name);
      let isDir = false;
      try {
        isDir = statSync(path).isDirectory();
      } catch {
        continue;
      }
      if (!isDir) continue;
      if (name.endsWith('.app')) out.push(path);
      else walk(path);
    }
  };
  walk(dir);
  return out;
}

describe('install as app (the packaged app)', { skip: process.platform === 'win32' ? 'installing an artifact as an app is macOS only' : false }, () => {
  let profile: TestProfile;
  let port: number;
  let desktop: DesktopTestApp | null;
  let agent: Harness;
  const running = new Set<TestArtifactApp>();
  /** artifact id → { installId, displayName, bundle, record } */
  const installed: Record<string, { installId: string; displayName: string; bundle: string; record: InstallRecord }> = {};
  let docId: string;
  let sameA: string;
  let sameB: string;

  const installDir = () => join(profile.home, 'Applications', 'Open Artifacts Apps');
  const recordPath = (installId: string) => join(profile.oaHome, 'desktop', 'apps', `${installId}.json`);
  const startDesktop = async (args: string[] = []) => {
    desktop = await launchApp(profile, port, { binary: binaryOf(BUNDLE), args });
    await desktop.line(/\[desktop\] ready /, 90_000);
    await desktop.connect();
    return desktop;
  };
  /** The desktop app, started when a test before this one left it stopped. */
  const needDesktop = async () => desktop ?? startDesktop();
  const stopDesktop = async () => {
    await desktop?.quit({ force: true });
    desktop = null;
  };
  const startArtifactApp = async (id: string, { connect = true, defaultLocale = true } = {}) => {
    const one = await launchArtifactApp(profile, port, { binary: binaryOf(installed[id].bundle), defaultLocale });
    running.add(one);
    if (connect) {
      await one.ready();
      await one.connect();
    }
    return one;
  };
  const stopArtifactApp = async (one: TestArtifactApp, options?: Parameters<TestArtifactApp['quit']>[0]) => {
    const exit = await one.quit(options);
    running.delete(one);
    return exit;
  };
  /** `desktop.apps.<call>(…)` through the desktop app's preload; its answers come as `{ ok, value }`. */
  const apps = appsOn(() => present(desktop));
  const install = async (id: string) => {
    const result = await apps('install', id);
    assert.ok(result?.state?.state === 'installed', js(result));
    const { installId, displayName } = result.state;
    installed[id] = {
      installId,
      displayName,
      bundle: join(installDir(), `${displayName}.app`),
      record: JSON.parse(readFileSync(recordPath(installId), 'utf8')),
    };
    return result;
  };
  const agentDoc = async (title: string) => {
    const made = await agent.call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/docs', title }, SESSION);
    const id = String(made.url).replace('open-artifacts://artifact/', '');
    assert.ok(id.startsWith('art_'), js(made));
    return id;
  };

  before(async () => {
    assert.ok(existsSync(binaryOf(BUNDLE)), `${BUNDLE} is missing: run npm run package in apps/desktop`);
    profile = makeProfile('oa-desktop-apps-');
    SESSION.workspace = profile.artifacts;
    port = await freePort();
    assert.notEqual(port, 4800);
    await startDesktop();
    const line = await present(desktop).profileLine();
    assert.equal(line.guarded, true, js(line));
    assert.equal(line.home, profile.oaHome);
    // An agent app with no `open` of its own (Claude Code through the kit).
    agent = await createHarness({ harness: 'claude-code', home: profile.oaHome, autoStart: false, reconnect: { minMs: 200, maxMs: 1000 }, log: () => {} });
    await agent.ready();
    await agent.attach(SESSION);
  });

  // An app a failed test left running would make the next start of it a second instance.
  beforeEach(async () => {
    for (const one of [...running]) await stopArtifactApp(one, { force: true }).catch(() => {});
  });

  after(async () => {
    for (const one of running) await one.quit({ force: true }).catch(() => {});
    try {
      agent?.close();
    } catch {}
    await desktop?.quit({ force: true }).catch(() => {});
    await stopDaemon(profile);
    // The preferences macOS kept for the apps this file started (their exact bundle ids only).
    forgetLaunchedDefaults();
    const left = leftovers(profile);
    rmSync(profile.root, { recursive: true, force: true });
    assert.deepEqual(left, [], 'processes of the test profile still run');
    assert.equal(existsSync(profile.root), false, 'the throwaway profile (and the apps in it) is still there');
  });

  it("installed through the desktop app's IPC: a signed package with its own id and name, its manifest and record; a clone", T, async (t) => {
    assert.ok(await until(async () => js(await present(desktop).menu()).includes('"new:docs"'), 20_000), 'File ▸ New has no Docs');
    const made = await present(desktop).command('new:docs');
    assert.ok(made.ok, js(made));
    docId = made.value.id;
    const before = await apps('state', docId);
    assert.ok(before.state === 'available', js(before));
    assert.equal(before.needsCopy, false, js(before));
    assert.match(before.suggestedName, /^[\x20-\x7e]+$/, `an ASCII name is expected for the ps checks: ${before.suggestedName}`);

    const result = await install(docId);
    assert.equal(result.launch, 'skipped', js(result));
    const { bundle, installId, displayName, record } = installed[docId];
    assert.equal(displayName, before.suggestedName);
    assert.ok(existsSync(binaryOf(bundle)), `no package at ${bundle}`);
    assert.ok(bundle.startsWith(`${profile.home}/Applications/Open Artifacts Apps/`), bundle);
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', bundle]);

    const plist = plistOf(bundle);
    assert.equal(plist.CFBundleIdentifier, `dev.openartifact.app.${installId}`);
    assert.equal(plist.CFBundleDisplayName, displayName);
    assert.equal(plist.CFBundleName, 'Open Artifacts');
    assert.equal(plist.CFBundleExecutable, 'Open Artifacts');
    assert.equal(plist.CFBundleIconFile, 'AppIcon.icns');
    assert.equal('CFBundleURLTypes' in plist, false);
    assert.ok(existsSync(join(bundle, 'Contents', 'Resources', 'AppIcon.icns')));

    const manifest = JSON.parse(readFileSync(manifestPath(bundle), 'utf8')) as ArtifactAppManifest;
    assert.equal(manifest.home, profile.oaHome);
    assert.equal(manifest.artifactId, docId);
    assert.equal(manifest.installId, installId);

    assert.equal(record.phase, 'installed', js(record));
    assert.equal(record.artifactId, docId);
    assert.equal(record.bundlePath, bundle);
    assert.equal(record.templatePath, BUNDLE);
    assert.equal(record.cloned, true, js(record));
    assert.ok(!('tempPath' in record), js(record));

    assert.match(present(desktop).lines.join('\n'), /installed apps: open .* \(test mode: not opened\)/);
    const again = await apps('install', docId);
    assert.equal(again.reused, true, js(again));
    assert.equal(appsUnder(installDir()).length, 1, js(appsUnder(installDir())));

    const { shared, size } = cloneSize(bundle);
    t.diagnostic(`APFS clone shares ${shared} of ${size} bytes with the template`);
    assert.ok(shared > size * 3 / 4, 'the installed app must share over three quarters of the template');
  });

  it('two artifacts of one title make two packages', T, async () => {
    sameA = await agentDoc('Field notes');
    sameB = await agentDoc('Field notes');
    await install(sameA);
    await install(sameB);
    const a = installed[sameA];
    const b = installed[sameB];
    assert.equal(a.displayName, 'Field notes');
    assert.equal(b.displayName, 'Field notes (2)');
    assert.notEqual(a.bundle, b.bundle);
    assert.notEqual(plistOf(a.bundle).CFBundleIdentifier, plistOf(b.bundle).CFBundleIdentifier);
    for (const one of [a, b]) execFileSync('/usr/bin/codesign', ['--verify', '--strict', one.bundle]);
    assert.equal(appsUnder(installDir()).length, 3);
  });

  it("cold start, no node on PATH and no daemon: the desktop app's executable runs the daemon; an edit is saved and the desktop app shows it", T, async () => {
    let found: string | null | undefined = null;
    try {
      found = execFileSync('/usr/bin/which', ['node'], { env: { PATH: NO_NODE_PATH }, encoding: 'utf8' }).trim();
    } catch {
      // none
    }
    assert.equal(found, null, `node is on ${NO_NODE_PATH}`);
    await stopDesktop();
    const stopped = await stopDaemon(profile);
    assert.ok(stopped, 'no daemon was running');
    assert.ok(await until(() => !daemonState(profile)?.pid || !alive(present(daemonState(profile)).pid), 15_000), 'the daemon is still there');

    const one = await startArtifactApp(docId);
    const ready = await one.ready();
    assert.equal(ready.problem, null, js(ready));
    assert.equal(ready.daemonExe, binaryOf(BUNDLE), js(ready));
    assert.match(one.lines.join('\n'), /daemon start: the desktop app/);
    const state = daemonState(profile);
    assert.ok(state?.pid && alive(state.pid), 'no daemon');
    assert.equal(new URL(state.url).port, String(port));
    const tree = treeOf(state.pid, processes());
    for (const p of tree) assert.ok(p.command.startsWith(binaryOf(BUNDLE)), `not the desktop app's executable: ${p.command}`);

    const info = await one.info();
    assert.equal(info.artifactId, docId);
    assert.equal(info.home, profile.oaHome);
    assert.equal(info.harness, 'open-artifacts-app');
    assert.ok(info.windowTitle, js(info));
    assert.ok(await until(async () => (await one.info()).status === 'ready', 30_000), js(await one.info()));
    const page = (await one.info()).page;
    assert.equal(new URL(present(page).url).pathname, `/a/${docId}`, js(page));
    assert.equal(present(page).sandbox, true);
    assert.equal(present(page).nodeIntegration, false);
    assert.equal(present(page).preload, null);
    assert.equal(present(page).partition, 'persist:open-artifacts-pages', js(page));

    const root = (await library(daemonState(profile), `artifact?id=${docId}`)).root;
    assert.ok(root.startsWith(`${profile.root}/`), root);
    const view = await one.view(docId);
    assert.ok(await view.waitInFrame(editorFrame('docs'), TYPES.docs.drawn, 30_000), "the editor did not draw in the artifact's app");
    await TYPES.docs.edit(view, editorFrame('docs'));
    assert.ok(await until(() => TYPES.docs.onDisk(root), 20_000), 'the edit did not reach the folder');
    assert.ok(await until(async () => (await one.info()).saved === 'saved', 20_000), js(await one.info()));
    const exit = await stopArtifactApp(one);
    assert.equal(exit?.code, 0, js(exit));

    await startDesktop(['--open', docId]);
    assert.ok(
      await until(async () => (await present(desktop).state()).tabs.find((x) => x.id === docId)?.status === 'ready', 30_000),
      'the desktop app did not open it',
    );
    const again = await present(desktop).view(docId);
    assert.ok(await again.waitInFrame(editorFrame('docs'), TYPES.docs.shown, 20_000), 'the desktop app does not show the edit');
  });

  it("one instance of an app; the desktop app and two artifacts' apps run side by side", T, async () => {
    await needDesktop();
    const first = await startArtifactApp(docId);
    const second = await launchArtifactApp(profile, port, { binary: binaryOf(installed[docId].bundle) });
    assert.ok(await until(() => second.exited, 20_000), 'a second start of the same app did not exit');
    assert.equal(present<import('../lib/env.ts').ProcessExit | null>(second.exited).code, 0, js(second.exited));
    await first.line(/\[artifact-app\] second start/, 10_000);
    const other = await startArtifactApp(sameA);
    assert.ok(await until(async () => (await other.info()).status === 'ready', 30_000), js(await other.info()));
    assert.equal(first.exited, null);
    assert.equal(other.exited, null);
    assert.equal(present(desktop).exited, null);
    assert.equal(
      (await present(desktop).state()).tabs.some((x) => x.id === docId),
      true,
    );
    await stopArtifactApp(other);
    assert.equal(first.exited, null, 'quitting one app quit another');
    await stopArtifactApp(first);
    assert.equal(present(desktop).exited, null, "quitting an artifact's app quit the desktop app");
  });

  it('its menu, "All artifacts" to the desktop app, the question about unsaved work, the desktop app\'s look and language', T, async () => {
    await stopDesktop();
    // The desktop app's settings (a guarded run keeps them in the home): dark, Chinese.
    const dir = join(profile.oaHome, 'desktop', 'user-data');
    const file = join(dir, 'settings.json');
    mkdirSync(dir, { recursive: true });
    const settings: Partial<SettingsValues> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    writeFileSync(file, `${js({ ...settings, theme: 'dark', locale: 'zh-CN' })}\n`);
    const one = await startArtifactApp(docId, { defaultLocale: false });
    assert.ok(await until(async () => (await one.info()).status === 'ready', 30_000), js(await one.info()));
    let info = await one.info();
    assert.equal(info.theme, 'dark', js(info));
    assert.equal(info.locale, 'zh', js(info));
    assert.equal(info.view.lang, 'zh-CN', js(info.view));

    const ids: string[] = [];
    const walk = (items: import('../../src/menu.ts').MenuSnapshot[] | null | undefined) => {
      for (const item of items ?? []) {
        if (item.id) ids.push(item.id);
        walk(item.submenu);
      }
    };
    const menu = await one.page.evaluate<import('../../src/menu').MenuSnapshot[] | null>('artifactApp.test.menu()');
    walk(menu);
    for (const id of ['about', 'library', 'reveal', 'close-window', 'reload']) assert.ok(ids.includes(id), `no ${id} in the menu: ${js(ids)}`);
    assert.ok(!ids.some((id) => id.startsWith('new:')), `the desktop app's New items: ${js(ids)}`);

    const handed = await one.page.evaluate<import('../../src/types.ts').Reply<boolean>>(`artifactApp.test.command('library', null)`);
    assert.equal(handed?.ok, true, js(handed));
    info = await one.info();
    assert.deepEqual(
      info.handoffs.map((entry) => [entry.to, entry.what, entry.id]),
      [['desktop', 'library', null]],
      js(info.handoffs),
    );
    assert.equal(info.handoffs[0].exe, binaryOf(BUNDLE));
    assert.match(one.lines.join('\n'), /hand-off .*\(test mode: not started\)/);
    assert.equal(desktop, null, 'the desktop app was started');

    // The initial Shell save report must arrive before injecting a test state.
    assert.ok(await until(async () => (await one.info()).saved !== null, 10_000), 'no initial save state from the Shell');
    // Unsaved work, the window closed: waited for (it does not save here), then asked; Cancel keeps the app.
    await one.page.evaluate<boolean>(`artifactApp.test.saved({ state: 'unsaved', leaveLosesWork: true })`);
    await one.page.evaluate<boolean>('artifactApp.test.closeWindow()');
    assert.ok(await one.page.waitFor(`!document.querySelector('[data-testid=ask]').hidden`, 15_000), 'no question about the unsaved work');
    assert.ok((await one.page.evaluate<string>(`document.querySelector('[data-testid=ask-title]').textContent`)).length > 0);
    await one.page.evaluate<boolean>(`document.querySelector('[data-testid=ask-cancel]').click(), true`);
    assert.ok(await one.page.waitFor(`document.querySelector('[data-testid=ask]').hidden`, 5000), 'the question stayed');
    assert.equal(one.exited, null, 'Cancel quit the app');
    assert.match(one.lines.join('\n'), /answer close: cancel/);
    // Asked again, Yes: the window closes and the app quits.
    await one.page.evaluate<boolean>('artifactApp.test.closeWindow()');
    assert.ok(await one.page.waitFor(`!document.querySelector('[data-testid=ask]').hidden`, 15_000), 'not asked again');
    await one.page.evaluate<boolean>(`document.querySelector('[data-testid=ask-yes]').click(), true`).catch(() => {});
    assert.ok(await until(() => one.exited, 15_000), 'Yes did not close the app');
    running.delete(one);
    assert.equal(present<import('../lib/env.ts').ProcessExit | null>(one.exited).code, 0, js(one.exited));
    writeFileSync(file, `${js({ ...settings, theme: 'system', locale: 'system' })}\n`);
  });

  it("an agent's open never lands in an artifact's app (the desktop app running, and not)", T, async (t) => {
    await needDesktop();
    const turned = await library(daemonState(profile), 'desktop.settings', { openInDesktop: true });
    assert.equal(turned.openInDesktop, true, js(turned));
    const one = await startArtifactApp(sameA);
    assert.ok(await until(async () => (await one.info()).status === 'ready', 30_000), js(await one.info()));

    const opened = await agent.call('Artifact', { action: 'open', url: `open-artifacts://artifact/${sameA}` }, SESSION);
    assert.equal('opened_in' in opened ? opened.opened_in : undefined, 'desktop', js(opened));
    assert.ok(await until(async () => (await present(desktop).state()).tabs.some((x) => x.id === sameA), 15_000), 'no tab of it in the desktop app');
    let info = await one.info();
    assert.deepEqual(info.handoffs, []);
    assert.equal(new URL(present(info.page).url).pathname, `/a/${sameA}`);
    assert.doesNotMatch(one.lines.join('\n'), /host\.open refused/);

    await stopDesktop();
    const alone = await agent
      .call('Artifact', { action: 'open', url: `open-artifacts://artifact/${sameA}` }, SESSION)
      .catch((error: unknown) => ({ error: String(errorInfo(error).message) }));
    assert.notEqual('opened_in' in alone ? alone.opened_in : undefined, 'open-artifacts-app', js(alone));
    t.diagnostic(`with the desktop app running: ${js(opened)}; without it: ${js(alone)}`);
    await new Promise((done) => setTimeout(done, 1500));
    info = await one.info();
    assert.deepEqual(info.handoffs, []);
    assert.equal(new URL(present(info.page).url).pathname, `/a/${sameA}`);
    assert.doesNotMatch(one.lines.join('\n'), /host\.open refused/);
    await stopArtifactApp(one);
    await library(daemonState(profile), 'desktop.settings', { openInDesktop: false });
  });

  it('a broken manifest: the app says why and exits; the desktop app says it needs repair', T, async (t) => {
    const { bundle } = installed[sameB];
    const kept = readFileSync(manifestPath(bundle));
    try {
      writeFileSync(manifestPath(bundle), '{ not json');
      const one = await startArtifactApp(sameB, { connect: false });
      assert.ok(await until(() => one.exited, 30_000), 'the app with a broken manifest did not exit');
      running.delete(one);
      assert.equal(present<import('../lib/env.ts').ProcessExit | null>(one.exited).code, 2, js(one.exited));
      assert.match(one.lines.join('\n'), /\[artifact-app\] cannot start: /);
      await needDesktop();
      const state = await apps('state', sameB);
      assert.ok(state.state === 'needsRepair', js(state));
      t.diagnostic(`the desktop app: ${js(state)}; the app: ${one.lines.find((line) => line.includes('cannot start'))}`);
    } finally {
      writeFileSync(manifestPath(bundle), kept);
    }
    const state = await apps('state', sameB);
    assert.ok(state.state === 'installed', js(state));
  });

  it('its record removed: the app shows why (needs repair) and starts no daemon', T, async () => {
    const { installId } = installed[sameB];
    const kept = readFileSync(recordPath(installId));
    await stopDesktop();
    await stopDaemon(profile);
    try {
      unlinkSync(recordPath(installId));
      const one = await startArtifactApp(sameB);
      const ready = JSON.parse((await one.line(/\[artifact-app\] ready \{/)).replace(/^.*?ready /, '')) as Awaited<ReturnType<typeof one.ready>>;
      assert.equal(ready.problem, 'needs-repair', js(ready));
      assert.equal(ready.reason, 'no-record', js(ready));
      assert.equal(await one.status(), 'problem');
      const info = await one.info();
      assert.equal(info.problem?.kind, 'needs-repair', js(info));
      assert.ok(
        await until(async () => (await one.page.evaluate<string>(`document.querySelector('[data-testid=status-title]').textContent`)).length > 0, 5000),
        'the status page says nothing',
      );
      assert.doesNotMatch(one.lines.join('\n'), /daemon start/);
      assert.equal(daemonState(profile)?.pid && alive(present(daemonState(profile)).pid) ? 'running' : 'none', 'none', 'a daemon was started');
      const exit = await stopArtifactApp(one, { force: true });
      assert.equal(exit?.code, 0, js(exit));
    } finally {
      writeFileSync(recordPath(installId), kept);
    }
  });

  it('an artifact removed from the library: "not found", at start and while running', T, async () => {
    await needDesktop();
    // At start.
    const forgot = await library(daemonState(profile), 'artifacts.delete', { id: sameB });
    assert.ok(forgot, js(forgot));
    const one = await startArtifactApp(sameB);
    assert.ok(await until(async () => (await one.info()).problem?.kind === 'not-found', 15_000), js(await one.info()));
    assert.equal(await one.status(), 'problem');
    await stopArtifactApp(one, { force: true });
    // While running.
    const two = await startArtifactApp(sameA);
    assert.ok(await until(async () => (await two.info()).status === 'ready', 30_000), js(await two.info()));
    await library(daemonState(profile), 'artifacts.delete', { id: sameA });
    assert.ok(await until(async () => (await two.info()).problem?.kind === 'not-found', 15_000), js(await two.info()));
    assert.equal(await two.status(), 'problem');
    assert.equal((await two.info()).hasView, false);
    await stopArtifactApp(two, { force: true });
  });
});
