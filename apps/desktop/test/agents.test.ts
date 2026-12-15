import type { TestApp as DesktopTestApp } from './lib/app.ts';
import { present } from './lib/assertions.ts';
import type { TestProfile } from './lib/env.ts';
/**
 * Agent plugins, end to end: the carried command line's `agents` run by the app over a throwaway HOME and a fake
 * Applications folder (`OPEN_ARTIFACTS_AGENTS_APP_DIRS`, with no command-line folder and no login shell), so nothing of
 * this computer's agent apps is read or changed. Cursor, Antigravity and DeepSeek Harness are "installed" as empty
 * `.app` folders. The sidebar's Agent plugins row opens its page on the home tab (that row in front, not Library or
 * Settings; no such section in Settings), and the Library and Settings rows leave it; the app menu's Agent Plugins… opens
 * it too. Each row's state is a badge (Not installed, Up to date, Update available…), "Installing…" while it works, and
 * how an action went shows under its row. Install is blue; Update and Migrate are orange, like their badge. Install and Uninstall (asked first) on Cursor; the folder of the old name
 * moved to the new one with Migrate;
 * DeepSeek Harness's Steps; the skill for other agents: every global folder listed (not installed), Install in
 * `~/.agents/skills`, an older copy in `~/.claude/skills` (the dot) brought up to date, two projects at once through
 * the folders the test picks (`test.pickNext`), linked from `.claude/skills` by default, one of them uninstalled (asked
 * first) with its link; a third installed in `.claude/skills`, linked from a folder added in the dialog, which remembers
 * the choice. The MCP entry in each format, and its Install button while no global copy is there. A second app: a new version of
 * this app with a plugin to move says so once in the notice, whose button opens the page (in Chinese); the sidebar's
 * Agent plugins has a dot.
 *
 * While one row installs, the others can be clicked, and each result shows under its own row. Update all (plain, off while
 * every plugin is up to date, the version it goes to said beside it) brings two older plugins up to date together. With fake command lines
 * (`e2e/lib/fake-agent-bin.mjs`), Pi and OpenCode install with one click, and on macOS Orca's request for approval is a question
 * whose Approve runs it again with the fingerprint.
 *
 * Copy, Show in Finder and links are only logged in test mode.
 */
import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { launchApp } from './lib/app.ts';
import { APP, freePort, leftovers, makeProfile, stopDaemon, until } from './lib/env.ts';

const T = { timeout: 180_000 };
const js = (value: unknown) => JSON.stringify(value);
const VERSION = (JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')) as { version: string }).version;
/** Whether `link` is a link (a junction on Windows) that leads to the folder `to`. */
const linksTo = (link: string, to: string) => {
  try {
    return lstatSync(link).isSymbolicLink() && realpathSync(link) === realpathSync(to);
  } catch {
    return false;
  }
};
/** Whether anything is at `path`, a link that leads nowhere included. */
const there = (path: string) => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

/**
 * The fake Applications folder and the environment that points the engine at it. Windows has no `.app` (the engine
 * looks for one only on macOS): there each of the three is found by its configuration folder in the throwaway HOME.
 */
function fakeApps(profile: TestProfile) {
  const apps = join(profile.root, 'Applications');
  const bin = join(profile.root, 'bin');
  for (const name of ['Cursor.app', 'Antigravity.app', 'DeepSeek Harness.app']) mkdirSync(join(apps, name, 'Contents'), { recursive: true });
  if (process.platform === 'win32') for (const dir of [['.cursor'], ['.gemini', 'config'], ['.dsh']]) mkdirSync(join(profile.home, ...dir), { recursive: true });
  mkdirSync(bin, { recursive: true });
  return { OPEN_ARTIFACTS_AGENTS_APP_DIRS: apps, OPEN_ARTIFACTS_AGENTS_BIN_DIRS: bin, OPEN_ARTIFACTS_AGENTS_LOGIN_SHELL: 'off' };
}
/** A fake command line at `file` that answers as `app` does (`e2e/lib/fake-agent-apps.mjs`), under the HOME it is run with. */
function fakeProgram(file: string, app: string) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\nexec ${js(process.execPath)} ${js(join(APP, '..', '..', 'e2e', 'lib', 'fake-agent-bin.mjs'))} ${app} "$@"\n`);
  chmodSync(file, 0o755);
}
/** Cursor's plugin folder under the old name, as Open Artifact 0.22 put it. */
function legacyCursor(profile: TestProfile) {
  const dir = join(profile.home, '.cursor', 'plugins', 'local', 'open-artifact');
  mkdirSync(join(dir, '.cursor-plugin'), { recursive: true });
  writeFileSync(join(dir, '.cursor-plugin', 'plugin.json'), js({ name: 'open-artifact', version: '0.22.0' }));
  return dir;
}

function on(app: DesktopTestApp) {
  const run = <T = unknown>(expression: string) => app.chrome.evaluate<T>(expression);
  const waitFor = (expression: string, timeoutMs = 60_000) => app.chrome.waitFor(expression, timeoutMs);
  const click = (selector: string) =>
    run<boolean>(`(() => { const b = document.querySelector(${js(selector)}); if (!b || b.disabled) return false; b.click(); return true; })()`);
  const row = (id: string) => `[data-testid=agent-row][data-app=${id}]`;
  return {
    run,
    waitFor,
    click,
    row,
    /** An app's row's state, or null when it is not among the detected. */
    state: (id: string) => run<string | null>(`document.querySelector(${js(row(id))})?.dataset.state ?? null`),
    text: (selector: string) => run<string | null>(`document.querySelector(${js(selector)})?.textContent ?? null`),
    /** A row's badge: its state (`busy` while it works) and its words. */
    badge: (selector: string) => run<{ state: string; text: string } | null>(`(() => { const b = document.querySelector(${js(`${selector} [data-testid=agents-badge]`)}); return b ? { state: b.dataset.state, text: b.textContent } : null; })()`),
    /** A row with what shows under it (how its last action went): the item around it. */
    under: (selector: string) => `.agents-item:has(> ${selector})`,
    /**
     * Whether the button `selector` finds, enabled, is filled like Update (orange) or like Install (the blue accent):
     * its fill against a probe beside it filled with each colour, and never with the other.
     */
    filled: (selector: string, as: 'update' | 'install') =>
      waitFor(
        `(() => { const b = document.querySelector(${js(selector)}); if (!b || b.disabled) return false; const probe = (fill) => { const p = document.createElement('span'); p.style.background = fill; b.after(p); const c = getComputedStyle(p).backgroundColor; p.remove(); return c; }; const own = getComputedStyle(b).backgroundColor, update = probe('var(--agents-update-bg)'), install = probe('var(--oa-page-accent)'); return update !== install && own === ${as === 'update' ? 'update' : 'install'}; })()`,
        20_000,
      ),
    /**
     * Records the badges that say an action is under way, as they show (they may be gone before a poll would see them);
     * `seen()` gives their words.
     */
    async watchBusy() {
      await run(`(() => { window.__busy = []; window.__busyWatch?.disconnect(); window.__busyWatch = new MutationObserver(() => { for (const b of document.querySelectorAll('.agents-item[data-busy=true] [data-testid=agents-badge][data-state=busy]')) if (!window.__busy.includes(b.textContent)) window.__busy.push(b.textContent); }); window.__busyWatch.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true }); return true; })()`);
      return { seen: () => run<string[]>(`(window.__busyWatch.disconnect(), window.__busy)`) };
    },
    /** Waits for nothing to be under way and the list read. */
    idle: () =>
      waitFor(
        `!!document.querySelector('[data-testid=agents-list]') && !document.querySelector('.agents-block .oa-spinner, .agents-item[data-busy=true], [data-testid=agents-loading]') && ![...document.querySelectorAll('[data-testid=agent-primary], [data-testid=agents-add-projects], [data-testid=agents-redetect]')].some((b) => b.disabled)`,
      ),
    /** A place of the skill's: a global folder by its id, or a project's row by its folder's name. */
    place: (which: { target: string } | { project: string }) =>
      'target' in which
        ? `[data-testid=agent-skill-place][data-kind=global][data-target=${which.target}]`
        : `[data-testid=agent-skill-place][data-kind=project]:has(.agents-path[title*=${js(`${sep}${which.project}${sep}`)}])`,
    /** Says yes to the question showing. */
    async yes() {
      assert.ok(await waitFor(`!!document.querySelector('[data-testid=agents-confirm-yes]')`, 20_000), 'no question');
      assert.ok(await until(async () => (await app.state()).overlay, 5000), 'the window is not covered while the question shows');
      assert.equal(await click('[data-testid=agents-confirm-yes]'), true);
    },
    /** Opens Agent plugins from the sidebar's row. */
    async open() {
      assert.ok(await waitFor(`!!document.querySelector('[data-testid=nav-agents]')`), 'no Agent plugins in the sidebar');
      assert.equal(await click('[data-testid=nav-agents]'), true);
      assert.ok(await waitFor(`!!document.querySelector('[data-testid=agents-page]')`), 'the page did not open');
      assert.ok(await waitFor(`!!document.querySelector('[data-testid=agents-detected]')`), 'the list was not read');
    },
  };
}

const finish = async (app: DesktopTestApp | null, profile: TestProfile) => {
  await app?.quit();
  await stopDaemon(profile);
  const left = leftovers(profile);
  if (!process.env.OA_DESKTOP_KEEP) rmSync(profile.root, { recursive: true, force: true });
  assert.deepEqual(left, [], 'processes of the test profile still run');
};

describe('Agent plugins', () => {
  let profile: TestProfile;
  let app: DesktopTestApp | null = null;
  let ui: ReturnType<typeof on>;

  before(async () => {
    profile = makeProfile('oa-desktop-agents-');
    app = await launchApp(profile, await freePort(), { env: fakeApps(profile) });
    await app.line(/\[desktop\] ready /);
    await app.connect();
    ui = on(present(app));
    await app.line(/agents: \d+ app\(s\) found/);
  });

  after(() => finish(app, profile));

  it('lists the apps found in the fake Applications folder, none with the plugin; the rest are folded away', T, async () => {
    await ui.open();
    // A page of its own on the home tab, in place of the library: its title, no settings list beside it, its row the
    // one in front.
    const current = (id: string) => `document.querySelector('[data-testid=nav-${id}]').getAttribute('aria-current')`;
    const only = (id: string) => `${['library', 'agents', 'settings'].map((row) => `${current(row)} ${row === id ? "=== 'page'" : '=== null'}`).join(' && ')}`;
    assert.ok(await ui.waitFor(only('agents')));
    assert.equal(await ui.text('[data-testid=agents-page] h1'), 'Agent plugins');
    assert.equal(await ui.run<boolean>(`document.querySelector('[data-testid=home]').hidden`), true);
    assert.equal(await ui.run<boolean>(`!!document.querySelector('[data-testid=agents] .oa-set-nav')`), false);
    assert.equal((await present(app).state()).overlay, false);
    // Library leaves it; Settings has no such section and leaves it too.
    assert.equal(await ui.click('[data-testid=nav-library]'), true);
    assert.ok(await ui.waitFor(`!document.querySelector('[data-testid=agents-page]') && !document.querySelector('[data-testid=home]').hidden && ${only('library')}`));
    await ui.open();
    assert.equal(await ui.click('[data-testid=nav-settings]'), true);
    assert.ok(await ui.waitFor(`!document.querySelector('[data-testid=agents-page]') && !!document.querySelector('[data-testid=settings-view]') && ${only('settings')}`));
    assert.equal(await ui.run<boolean>(`[...document.querySelectorAll('.oa-set-nav-item')].some((item) => item.dataset.section === 'agents')`), false);
    // The app menu's Agent Plugins…, from the settings view.
    assert.ok((await present(app).command('agents')).ok);
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agents-detected]') && ${only('agents')}`), 'Agent Plugins… did not open the page');
    assert.equal(await ui.state('cursor'), 'absent');
    assert.equal(await ui.state('antigravity'), 'absent');
    assert.deepEqual(await ui.badge(ui.row('cursor')), { state: 'absent', text: 'Not installed' });
    assert.equal(await ui.run(`document.querySelector('${ui.row('cursor')} [data-testid=agent-primary]')?.dataset.action`), 'install');
    assert.ok(await ui.filled(`${ui.row('cursor')} [data-testid=agent-primary]`, 'install'), 'Install is not blue');
    assert.equal(await ui.run(`document.querySelector('${ui.row('dsh')} [data-testid=agent-primary]')?.dataset.action`), 'guide');
    // Not found: folded, with a link to each one's setup page.
    assert.equal(await ui.run(`document.querySelectorAll('[data-testid=agent-missing]').length`), 0);
    assert.equal(await ui.click('[data-testid=agents-not-detected-toggle]'), true);
    assert.ok(await ui.waitFor(`document.querySelectorAll('[data-testid=agent-missing]').length > 0`));
    assert.ok(await ui.run<boolean>(`!!document.querySelector('[data-testid=agent-missing][data-app=claude-code]')`));
    assert.equal(await ui.click('[data-testid=agent-missing][data-app=claude-code] [data-testid=agent-docs]'), true);
    assert.ok(await present(app).line(/plugins\/claude-code/, 5000));
    // The carried version, Node not found here (no node on the test's PATH), no dot on Agent plugins.
    assert.match(present(await ui.text('[data-testid=agents-version]')), new RegExp(VERSION.replace(/\./g, '\\.')));
    assert.ok(await ui.run<boolean>(`!!document.querySelector('[data-testid=agents-node]')`));
    assert.equal(await ui.run<boolean>(`!!document.querySelector('[data-testid=agents-dot]')`), false);
  });

  it('Install puts the plugin in Cursor’s plugin folder of the throwaway HOME; Uninstall asks first', T, async () => {
    const folder = join(profile.home, '.cursor', 'plugins', 'local', 'open-artifacts');
    const busy = await ui.watchBusy();
    assert.equal(await ui.click(`${ui.row('cursor')} [data-testid=agent-primary]`), true);
    assert.ok(await ui.waitFor(`document.querySelector(${js(ui.row('cursor'))})?.dataset.state === 'current'`), await ui.text('[data-testid=agents-result]') ?? '');
    assert.ok((await busy.seen()).includes('Installing…'), 'the row never said Installing…');
    assert.ok(existsSync(join(folder, '.cursor-plugin', 'plugin.json')), 'no plugin folder');
    assert.deepEqual(await ui.badge(ui.row('cursor')), { state: 'current', text: 'Up to date' });
    // How it went, under Cursor's row: done, with the next steps; the × puts it away.
    const note = ui.under(ui.row('cursor'));
    assert.ok(await ui.waitFor(`document.querySelector(${js(`${note} [data-testid=agents-result]`)})?.dataset.ok === 'true'`), 'no result under the row');
    assert.ok(await ui.run<number>(`document.querySelectorAll(${js(`${note} [data-testid=agents-next]`)}).length`), 'no next steps');
    assert.equal(await ui.click(`${note} [data-testid=agents-result-dismiss]`), true);
    assert.ok(await ui.waitFor(`!document.querySelector('[data-testid=agents-result]')`), 'the result stayed');
    // Up to date: no main button; Uninstall in the menu.
    await ui.idle();
    assert.equal(await ui.run<boolean>(`!!document.querySelector('${ui.row('cursor')} [data-testid=agent-primary]')`), false);
    assert.equal(await ui.click(`${ui.row('cursor')} [data-testid=agent-more]`), true);
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agent-menu-uninstall]')`));
    assert.equal(await ui.click('[data-testid=agent-menu-reveal]'), true);
    assert.ok(await present(app).line(new RegExp(`reveal ${folder.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')} \\(test mode: not shown\\)`), 5000));
    assert.equal(await ui.click(`${ui.row('cursor')} [data-testid=agent-more]`), true);
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agent-menu-uninstall]')`));
    assert.equal(await ui.click('[data-testid=agent-menu-uninstall]'), true);
    assert.ok(await ui.waitFor(`document.querySelector('[data-testid=agents-confirm-reason]')?.dataset.code === 'uninstall'`));
    // Cancel leaves it.
    assert.equal(await ui.click('[data-testid=agents-confirm-cancel]'), true);
    assert.ok(await ui.waitFor(`!document.querySelector('[data-testid=agents-confirm]')`));
    assert.ok(existsSync(folder));
    assert.equal(await ui.click(`${ui.row('cursor')} [data-testid=agent-more]`), true);
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agent-menu-uninstall]')`));
    assert.equal(await ui.click('[data-testid=agent-menu-uninstall]'), true);
    await ui.yes();
    assert.ok(await ui.waitFor(`document.querySelector(${js(ui.row('cursor'))})?.dataset.state === 'absent'`));
    assert.equal(existsSync(folder), false, 'the plugin folder is still there');
  });

  it('the folder of the old name is found again on Re-detect and moved with Migrate; Agent plugins has a dot meanwhile', T, async () => {
    const old = legacyCursor(profile);
    await ui.idle();
    assert.equal(await ui.click('[data-testid=agents-redetect]'), true);
    assert.ok(await ui.waitFor(`document.querySelector(${js(ui.row('cursor'))})?.dataset.state === 'legacy'`));
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agents-dot]')`), 'no dot on Agent plugins');
    assert.equal(await ui.run(`document.querySelector('[data-testid=agents-dot]').getAttribute('aria-label')`), 'Updates available');
    assert.equal(await ui.run(`document.querySelector('${ui.row('cursor')} [data-testid=agent-primary]')?.dataset.action`), 'migrate');
    assert.ok(await ui.filled(`${ui.row('cursor')} [data-testid=agent-primary]`, 'update'), 'Migrate is not orange like Update');
    assert.equal(await ui.click(`${ui.row('cursor')} [data-testid=agent-primary]`), true);
    await ui.yes();
    assert.ok(await ui.waitFor(`document.querySelector(${js(ui.row('cursor'))})?.dataset.state === 'current'`), await ui.text('[data-testid=agents-result]') ?? '');
    assert.equal(existsSync(old), false, 'the old folder is still there');
    assert.ok(existsSync(join(profile.home, '.cursor', 'plugins', 'local', 'open-artifacts', '.cursor-plugin', 'plugin.json')));
    assert.ok(await ui.waitFor(`!document.querySelector('[data-testid=agents-dot]')`), 'the dot stayed');
  });

  it("DeepSeek Harness installs its plugin itself: its Steps say how; nothing is changed", T, async () => {
    await ui.idle();
    assert.equal(await ui.click(`${ui.row('dsh')} [data-testid=agent-primary]`), true);
    assert.ok(await ui.waitFor(`document.querySelectorAll('[data-testid=agents-step]').length >= 2`), 'no steps');
    assert.ok(await until(async () => (await present(app).state()).overlay, 5000), 'the window is not covered while the steps show');
    const codes = await ui.run<string[]>(`[...document.querySelectorAll('[data-testid=agents-step]')].map((s) => s.dataset.code)`);
    assert.ok(codes.includes('guide-dsh-add-plugin'), js(codes));
    // In this app's words, not a code.
    assert.equal(await ui.run<boolean>(`[...document.querySelectorAll('[data-testid=agents-step]')].some((s) => /guide-/.test(s.textContent))`), false);
    assert.equal(await ui.click('[data-testid=agents-steps-close]'), true);
    assert.ok(await ui.waitFor(`!document.querySelector('[data-testid=agents-steps]')`));
    // On Windows its folder in HOME is how it was found (`fakeApps`): left empty.
    if (process.platform === 'win32') assert.deepEqual(readdirSync(join(profile.home, '.dsh')), []);
    else assert.equal(existsSync(join(profile.home, '.dsh')), false);
  });

  it("Hermes, a guide app with Prepare: the plugin folder is put in the managed folder and the steps are read again", T, async () => {
    await ui.idle();
    mkdirSync(join(profile.home, '.hermes'), { recursive: true });
    assert.equal(await ui.click('[data-testid=agents-redetect]'), true);
    assert.ok(await ui.waitFor(`!!document.querySelector('${ui.row('hermes')}')`), 'Hermes is not listed');
    assert.equal(await ui.click(`${ui.row('hermes')} [data-testid=agent-primary]`), true);
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agents-prepare]')`), 'no Prepare button');
    assert.equal(await ui.click('[data-testid=agents-prepare]'), true);
    // The result, with the next step in words, shows inside the dialog.
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agents-steps] [data-testid=agents-result][data-ok=true] [data-testid=agents-next]')`), 'no result in the dialog');
    assert.equal(await ui.run<boolean>(`!/prepared-follow-guide/.test(document.querySelector('[data-testid=agents-steps]').textContent)`), true);
    // The steps were read again: the folder is there, so no step prepares it.
    assert.ok(await ui.waitFor(`document.querySelectorAll('[data-testid=agents-step]').length > 0 && ![...document.querySelectorAll('[data-testid=agents-step]')].some((s) => s.dataset.code === 'guide-prepare')`), 'the steps still prepare the folder');
    assert.ok(existsSync(join(profile.oaHome, 'agent-plugins', 'hermes', 'plugin.yaml')), 'the folder was not prepared');
    assert.equal(await ui.click('[data-testid=agents-steps-close]'), true);
    // Nothing of Hermes's own was changed.
    assert.equal(existsSync(join(profile.home, '.hermes', 'plugins')), false);
  });

  it('Pi and OpenCode install with one click; Orca asks to approve what the plugin may do, and Approve runs it again with the fingerprint', { ...T, skip: process.platform === 'win32' && 'the fake command lines are shell scripts' }, async () => {
    await ui.idle();
    fakeProgram(join(profile.root, 'bin', 'pi'), 'pi');
    fakeProgram(join(profile.root, 'bin', 'opencode'), 'opencode');
    const orca = process.platform === 'darwin';
    if (orca) {
      fakeProgram(join(profile.root, 'Applications', 'Orca.app', 'Contents', 'Resources', 'bin', 'orca'), 'orca');
      // Orca runs.
      mkdirSync(join(profile.home, 'Library', 'Application Support', 'orca'), { recursive: true });
      writeFileSync(join(profile.home, 'Library', 'Application Support', 'orca', 'orca-runtime.json'), js({ pid: 1 }));
    }
    assert.equal(await ui.click('[data-testid=agents-redetect]'), true);
    assert.ok(await ui.waitFor(`document.querySelector(${js(`${ui.row('pi')} [data-testid=agent-primary]`)})?.dataset.action === 'install'`), 'Pi offers no Install');

    // Pi: Install is the main button, its result shows under its row, and the steps by hand stay in its ⋯ menu.
    assert.equal(await ui.click(`${ui.row('pi')} [data-testid=agent-primary]`), true);
    assert.ok(await ui.waitFor(`document.querySelector(${js(ui.row('pi'))})?.dataset.state === 'current'`), (await ui.text(`${ui.under(ui.row('pi'))} [data-testid=agents-result]`)) ?? 'Pi was not installed');
    assert.ok(await ui.waitFor(`document.querySelector(${js(`${ui.under(ui.row('pi'))} [data-testid=agents-result]`)})?.dataset.ok === 'true'`), 'no result under Pi');
    assert.deepEqual(await ui.badge(ui.row('pi')), { state: 'current', text: 'Up to date' });
    const settings = JSON.parse(readFileSync(join(profile.home, '.pi', 'agent', 'settings.json'), 'utf8')) as { packages: string[] };
    assert.deepEqual(settings.packages, [`npm:pi-open-artifacts@${VERSION}`]);

    // OpenCode: the same one click; its command line is OpenCode 2's (the fake prints `opencode v2.5.1`).
    assert.ok(await ui.waitFor(`document.querySelector(${js(`${ui.row('opencode')} [data-testid=agent-primary]`)})?.dataset.action === 'install'`), 'OpenCode offers no Install');
    assert.equal(await ui.click(`${ui.row('opencode')} [data-testid=agent-primary]`), true);
    assert.ok(await ui.waitFor(`document.querySelector(${js(ui.row('opencode'))})?.dataset.state === 'current'`), (await ui.text(`${ui.under(ui.row('opencode'))} [data-testid=agents-result]`)) ?? 'OpenCode was not installed');
    assert.deepEqual(await ui.badge(ui.row('opencode')), { state: 'current', text: 'Up to date' });
    const opencode = JSON.parse(readFileSync(join(profile.home, '.config', 'opencode', 'opencode.json'), 'utf8')) as { plugins: string[] };
    assert.deepEqual(opencode.plugins, [`opencode-open-artifacts@${VERSION}`]);
    if (!orca) return;

    // Orca: the first install asks; the question names what the plugin may do, and Approve installs it.
    await ui.idle();
    assert.equal(await ui.run<string | null>(`document.querySelector(${js(`${ui.row('orca')} [data-testid=agent-primary]`)})?.dataset.action ?? null`), 'install');
    assert.equal(await ui.click(`${ui.row('orca')} [data-testid=agent-primary]`), true);
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agents-confirm-reason][data-code=approve]')`), 'no question about the approval');
    const reason = (await ui.text('[data-testid=agents-confirm-reason][data-code=approve]')) ?? '';
    assert.match(reason, /trusted-worker: agent:read, workspace:read/);
    assert.match(reason, /ap1-[0-9a-f]+/);
    assert.equal(await ui.text('[data-testid=agents-confirm-yes]'), 'Approve');
    await ui.yes();
    assert.ok(await ui.waitFor(`document.querySelector(${js(ui.row('orca'))})?.dataset.state === 'current'`), (await ui.text(`${ui.under(ui.row('orca'))} [data-testid=agents-result]`)) ?? 'Orca was not installed');
    const lock = JSON.parse(readFileSync(join(profile.home, 'Library', 'Application Support', 'orca', 'plugins', 'plugins.lock.json'), 'utf8')) as { plugins: Record<string, { approved?: boolean }> };
    assert.equal(lock.plugins['openartifactsai.open-artifacts']?.approved, true);
  });

  it('the skill for other agents: every global folder, installed or not; Install in ~/.agents/skills', T, async () => {
    await ui.idle();
    // Every known skills folder is a row, the shared one first, none with the skill yet.
    const targets = await ui.run<string[]>(`[...document.querySelectorAll('[data-testid=agent-skill-place][data-kind=global]')].map((r) => r.dataset.target)`);
    assert.equal(targets[0], 'default');
    assert.ok(targets.includes('claude-code') && targets.includes('cursor'), js(targets));
    assert.equal(await ui.run<boolean>(`[...document.querySelectorAll('[data-testid=agent-skill-place][data-kind=global]')].every((r) => r.dataset.state === 'absent')`), true);
    assert.equal(await ui.text(`${ui.place({ target: 'claude-code' })} [data-testid=agent-skill-state]`), 'Claude Code');
    assert.deepEqual(await ui.badge(ui.place({ target: 'claude-code' })), { state: 'absent', text: 'Not installed' });
    // No global copy yet: the MCP entry has none to run, and says so with a button that installs one.
    assert.ok(await ui.run<boolean>(`!!document.querySelector('[data-testid=agents-mcp-missing] [data-testid=agents-mcp-install]') && !document.querySelector('[data-testid=agents-mcp-text]')`));
    assert.match(present(await ui.text(`${ui.place({ target: 'claude-code' })} .agents-path`)), /^~\/\.claude\/skills$/);
    assert.ok(await ui.run<boolean>(`!!document.querySelector('[data-testid=agents-no-projects]')`));
    assert.equal(await ui.click(`${ui.place({ target: 'default' })} [data-testid=agent-skill-install]`), true);
    assert.ok(await ui.waitFor(`document.querySelector(${js(ui.place({ target: 'default' }))})?.dataset.state === 'current'`), (await ui.text('[data-testid=agents-result]')) ?? '');
    assert.ok(existsSync(join(profile.home, '.agents', 'skills', 'open-artifacts', 'SKILL.md')));
    assert.ok(await ui.waitFor(`!!document.querySelector(${js(`${ui.under(ui.place({ target: 'default' }))} [data-testid=agents-result][data-ok=true]`)})`), 'no result under the folder');
    // The MCP entry to paste, once a global copy is there, in the form each client takes; Copy is only logged.
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agents-mcp-text]') && !document.querySelector('[data-testid=agents-mcp-missing]')`));
    const entry = () => ui.text('[data-testid=agents-mcp-text]');
    assert.match(present(await entry()), /"mcpServers"[\s\S]*"open-artifacts"[\s\S]*"mcp"/);
    for (const [format, shape] of [
      ['vscode', /"servers"[\s\S]*"type": "stdio"/],
      ['toml', /^\[mcp_servers\.open-artifacts\]\ncommand = "/],
      // Quoted when the path needs it ('…' on macOS, "…" on Windows, where a short 8.3 name such as RUNNER~1 has a ~).
      ['command', /open-artifacts\.mjs['"]? mcp$/],
    ] as const) {
      assert.equal(await ui.click(`[data-testid=agents-mcp-format] [data-value=${format}]`), true);
      assert.ok(await ui.waitFor(`${js(shape.source)} && new RegExp(${js(shape.source)}, ${js(shape.flags)}).test(document.querySelector('[data-testid=agents-mcp-text]').textContent)`), `${format}: ${await entry()}`);
    }
    assert.equal(await ui.click('[data-testid=agents-mcp-copy]'), true);
    assert.ok(await present(app).line(/agents: copy \d+ characters \(test mode: not copied\)/, 5000));
    assert.ok(await ui.waitFor(`document.querySelector('[data-testid=agents-mcp-copy]')?.dataset.copied === 'true'`), 'Copy did not say Copied');
  });

  it('an older copy in ~/.claude/skills puts the dot on Agent plugins; Update brings it to this version and the dot goes', T, async () => {
    const copy = join(profile.home, '.claude', 'skills', 'open-artifacts');
    mkdirSync(join(copy, 'vendor'), { recursive: true });
    writeFileSync(join(copy, 'vendor', 'runtime.json'), js({ version: '0.0.1' }));
    await ui.idle();
    assert.equal(await ui.click('[data-testid=agents-redetect]'), true);
    assert.ok(await ui.waitFor(`document.querySelector(${js(ui.place({ target: 'claude-code' }))})?.dataset.state === 'outdated'`));
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agents-dot]')`), 'no dot on Agent plugins');
    assert.match(present(await ui.text(`${ui.place({ target: 'claude-code' })} [data-testid=agent-skill-state]`)), new RegExp(`0\\.0\\.1 → ${VERSION.replace(/\./g, '\\.')}`));
    assert.deepEqual(await ui.badge(ui.place({ target: 'claude-code' })), { state: 'outdated', text: 'Update available' });
    await ui.idle();
    assert.ok(await ui.filled(`${ui.place({ target: 'claude-code' })} [data-testid=agent-skill-update]`, 'update'), 'Update is not orange');
    assert.equal(await ui.click(`${ui.place({ target: 'claude-code' })} [data-testid=agent-skill-update]`), true);
    assert.ok(await ui.waitFor(`document.querySelector(${js(ui.place({ target: 'claude-code' }))})?.dataset.state === 'current'`), (await ui.text('[data-testid=agents-result]')) ?? '');
    assert.equal((JSON.parse(readFileSync(join(copy, 'vendor', 'runtime.json'), 'utf8')) as { version: string }).version, VERSION);
    assert.ok(await ui.waitFor(`!document.querySelector('[data-testid=agents-dot]')`), 'the dot stayed');
  });

  it('Add Projects installs a whole copy into two projects at once, linked from .claude/skills; each is listed with its version; Uninstall one asks first and takes its link', T, async () => {
    const projects = ['ferry-project', 'harbor-project'].map((name) => join(profile.root, name));
    for (const project of projects) {
      mkdirSync(project);
      await present(app).chrome.evaluate(`desktop.test.pickNext(${js(project)})`);
    }
    await ui.idle();
    assert.equal(await ui.click('[data-testid=agents-add-projects]'), true);
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agents-project-dialog]')`));
    // A whole copy in each project: no form to choose.
    assert.equal(await ui.run<boolean>(`!!document.querySelector('[data-testid=agents-project-form]')`), false);
    assert.match(present(await ui.text('[data-testid=agents-project-size]')), /about 70 MB/);
    // The copy goes in .agents/skills; .claude/skills gets a link to it, .github/skills does not.
    assert.equal(await ui.run(`document.querySelector('[data-testid=agents-project-subdir]').value`), '.agents/skills');
    const checked = () => ui.run<string[]>(`[...document.querySelectorAll('[data-testid=agents-project-link]')].filter((l) => l.querySelector('input').checked).map((l) => l.dataset.dir)`);
    assert.deepEqual(await checked(), ['.claude/skills']);
    assert.ok(await ui.run<boolean>(`!!document.querySelector('[data-testid=agents-project-link][data-dir=".github/skills"]')`));
    assert.equal(await ui.click('[data-testid=agents-project-choose]'), true);
    assert.ok(await ui.waitFor(`document.querySelectorAll('[data-testid=agent-skill-place][data-kind=project]').length === 2`), (await ui.text('[data-testid=agents-batch]')) ?? '');
    // How it went, for each folder.
    assert.ok(await ui.waitFor(`document.querySelectorAll('[data-testid=agents-batch] [data-testid=agents-batch-item][data-ok=true]').length === 2`));
    for (const project of projects) {
      const copy = join(project, '.agents', 'skills', 'open-artifacts');
      assert.ok(existsSync(join(copy, 'SKILL.md')), project);
      assert.ok(linksTo(join(project, '.claude', 'skills', 'open-artifacts'), copy), `${project}: .claude/skills has no link to the copy`);
      assert.equal(there(join(project, '.github', 'skills')), false);
      const row = ui.place({ project: project.split(/[\\/]/).pop() ?? '' });
      assert.equal(await ui.run(`document.querySelector(${js(row)})?.dataset.state`), 'current');
      assert.equal(await ui.run(`document.querySelector(${js(row)})?.dataset.form`), 'full');
      assert.ok(existsSync(join(copy, 'vendor', 'runtime.json')), `${project}: not a whole copy`);
      assert.deepEqual(await ui.badge(row), { state: 'current', text: 'Up to date' });
      assert.match(present(await ui.text(`${row} [data-testid=agent-skill-state]`)), new RegExp(`^\\.agents/skills · linked from \\.claude/skills · Version ${VERSION.replace(/\./g, '\\.')}$`));
    }

    await ui.idle();
    const ferry = ui.place({ project: 'ferry-project' });
    assert.equal(await ui.click(`${ferry} [data-testid=agent-skill-more]`), true);
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agent-skill-remove]')`));
    assert.equal(await ui.click('[data-testid=agent-skill-remove]'), true);
    assert.ok(await ui.waitFor(`document.querySelector('[data-testid=agents-confirm-reason]')?.dataset.code === 'remove-skill'`));
    await ui.yes();
    assert.ok(await ui.waitFor(`document.querySelectorAll('[data-testid=agent-skill-place][data-kind=project]').length === 1`));
    assert.equal(existsSync(join(projects[0], '.agents', 'skills', 'open-artifacts')), false, 'the copy is still there');
    assert.equal(there(join(projects[0], '.claude', 'skills', 'open-artifacts')), false, 'the link is still there');
    assert.ok(linksTo(join(projects[1], '.claude', 'skills', 'open-artifacts'), join(projects[1], '.agents', 'skills', 'open-artifacts')), 'the other project lost its link');
    assert.ok(existsSync(join(projects[1], '.agents', 'skills', 'open-artifacts', 'SKILL.md')), 'the other project lost its copy');
    assert.ok(existsSync(join(profile.home, '.agents', 'skills', 'open-artifacts', 'SKILL.md')), 'the global copy went too');
  });

  it('Add Projects: the copy in .claude/skills, linked from a folder added in the dialog; the result shows under its row; the choice is kept', T, async () => {
    const project = join(profile.root, 'quay-project');
    mkdirSync(project);
    await present(app).chrome.evaluate(`desktop.test.pickNext(${js(project)})`);
    await ui.idle();
    assert.equal(await ui.click('[data-testid=agents-add-projects]'), true);
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agents-project-dialog]')`));
    const set = (selector: string, kind: 'HTMLInputElement' | 'HTMLSelectElement', value: string, event: 'input' | 'change') =>
      ui.run<boolean>(`(() => { const e = document.querySelector(${js(selector)}); Object.getOwnPropertyDescriptor(${kind}.prototype, 'value').set.call(e, ${js(value)}); e.dispatchEvent(new Event(${js(event)}, { bubbles: true })); return true; })()`);
    const links = () => ui.run<{ dir: string; checked: boolean }[]>(`[...document.querySelectorAll('[data-testid=agents-project-link]')].map((l) => ({ dir: l.dataset.dir, checked: l.querySelector('input').checked }))`);
    // The copy in .claude/skills: it is no longer a folder to link from, and .agents/skills is (not checked).
    await set('[data-testid=agents-project-subdir]', 'HTMLSelectElement', '.claude/skills', 'change');
    assert.ok(await ui.waitFor(`![...document.querySelectorAll('[data-testid=agents-project-link]')].some((l) => l.dataset.dir === '.claude/skills')`));
    assert.deepEqual(await links(), [{ dir: '.agents/skills', checked: false }, { dir: '.github/skills', checked: false }]);
    // A folder that is not one inside the project is refused; one that is gets added, checked.
    await set('[data-testid=agents-project-dir-input]', 'HTMLInputElement', '../elsewhere', 'input');
    assert.equal(await ui.click('[data-testid=agents-project-dir-add]'), true);
    assert.ok(await ui.waitFor(`document.querySelector('[data-testid=agents-project-dir-input]').getAttribute('aria-invalid') === 'true'`), 'the folder was not refused');
    await set('[data-testid=agents-project-dir-input]', 'HTMLInputElement', '.windsurf/skills/', 'input');
    assert.equal(await ui.click('[data-testid=agents-project-dir-add]'), true);
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agents-project-link][data-dir=".windsurf/skills"] [data-testid=agents-project-link-remove]')`), 'the folder was not added');
    assert.deepEqual((await links()).filter((link) => link.checked).map((link) => link.dir), ['.windsurf/skills']);
    assert.equal(await ui.click('[data-testid=agents-project-choose]'), true);
    const row = ui.place({ project: 'quay-project' });
    assert.ok(await ui.waitFor(`document.querySelector(${js(row)})?.dataset.state === 'current'`), (await ui.text('[data-testid=agents-result]')) ?? '');
    const copy = join(project, '.claude', 'skills', 'open-artifacts');
    assert.ok(existsSync(join(copy, 'SKILL.md')), 'no copy in .claude/skills');
    assert.ok(linksTo(join(project, '.windsurf', 'skills', 'open-artifacts'), copy), '.windsurf/skills has no link to the copy');
    assert.equal(there(join(project, '.agents')), false, 'something went in .agents/skills');
    assert.equal(await ui.run(`document.querySelector(${js(row)}).closest('.agents-item')?.dataset.links`), '.windsurf/skills');
    // One project picked: how it went shows under its row, not as a list under the heading.
    // (A project's row is found by :has(), which cannot go inside another :has().)
    assert.ok(await ui.waitFor(`!!document.querySelector(${js(row)})?.closest('.agents-item')?.querySelector('[data-testid=agents-result][data-ok=true]')`), 'no result under the row');
    assert.equal(await ui.run<boolean>(`!!document.querySelector('[data-testid=agents-batch]')`), false);
    // The dialog opens with the same choice.
    await ui.idle();
    assert.equal(await ui.click('[data-testid=agents-add-projects]'), true);
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agents-project-dialog]')`));
    assert.equal(await ui.run(`document.querySelector('[data-testid=agents-project-subdir]').value`), '.claude/skills');
    assert.deepEqual((await links()).filter((link) => link.checked).map((link) => link.dir), ['.windsurf/skills']);
    assert.equal(await ui.click('[data-testid=agents-project-cancel]'), true);
    assert.ok(await ui.waitFor(`!document.querySelector('[data-testid=agents-project-dialog]')`));
  });

  it('an action that fails says why, with the failing step', T, async () => {
    // Antigravity's plugin folder cannot be made: a file stands where it goes.
    mkdirSync(join(profile.home, '.gemini', 'config'), { recursive: true });
    writeFileSync(join(profile.home, '.gemini', 'config', 'plugins'), 'not a folder');
    await ui.idle();
    assert.equal(await ui.click(`${ui.row('antigravity')} [data-testid=agent-primary]`), true);
    assert.ok(await ui.waitFor(`document.querySelector(${js(`${ui.under(ui.row('antigravity'))} [data-testid=agents-result]`)})?.dataset.ok === 'false'`, 60_000), 'no failure under the row');
    assert.match(present(await ui.text(`${ui.under(ui.row('antigravity'))} [data-testid=agents-error]`)), /Antigravity/);
    assert.match(present(await ui.text(`${ui.under(ui.row('antigravity'))} [data-testid=agents-result]`)), /The step that failed: /);
    assert.equal(await ui.state('antigravity'), 'absent');
  });

  it('while one row installs, the others can be clicked: each runs, and says how it went under its own row', T, async () => {
    rmSync(join(profile.home, '.gemini', 'config', 'plugins'));
    await ui.idle();
    const folder = ui.place({ target: 'cursor' });
    assert.equal(await ui.run(`document.querySelector(${js(folder)})?.dataset.state`), 'absent');
    // As soon as Antigravity's row says it is under way, the folder's Install is clicked (no wait: it may be quick).
    await ui.run(`(() => {
      window.__second = null;
      const watch = new MutationObserver(() => {
        if (window.__second || !document.querySelector(${js(`${ui.under(ui.row('antigravity'))}[data-busy=true]`)})) return;
        const button = document.querySelector(${js(`${folder} [data-testid=agent-skill-install]`)});
        window.__second = { enabled: !!button && !button.disabled, others: [...document.querySelectorAll('[data-testid=agent-primary], [data-testid=agents-add-projects]')].every((b) => !b.disabled || b.closest('.agents-item[data-busy=true]')) };
        button?.click();
        watch.disconnect();
      });
      watch.observe(document.body, { subtree: true, childList: true, attributes: true });
      return true;
    })()`);
    assert.equal(await ui.click(`${ui.row('antigravity')} [data-testid=agent-primary]`), true);
    assert.ok(await ui.waitFor(`!!window.__second`, 20_000), 'Antigravity never showed it was under way');
    assert.deepEqual(await ui.run(`window.__second`), { enabled: true, others: true }, 'the other rows were locked while one ran');
    assert.ok(await ui.waitFor(`document.querySelector(${js(ui.row('antigravity'))})?.dataset.state === 'current' && document.querySelector(${js(folder)})?.dataset.state === 'current'`), (await ui.text('[data-testid=agents-list]')) ?? '');
    assert.ok(existsSync(join(profile.home, '.cursor', 'skills', 'open-artifacts', 'SKILL.md')));
    // Both results stay, each under its own row; no request was refused.
    assert.ok(await ui.waitFor(`!!document.querySelector(${js(`${ui.under(ui.row('antigravity'))} [data-testid=agents-result][data-ok=true]`)}) && !!document.querySelector(${js(`${ui.under(folder)} [data-testid=agents-result][data-ok=true]`)})`), 'a result is missing');
    assert.equal(await ui.run<boolean>(`!!document.querySelector('[data-testid=agents-request-error]')`), false);
  });

  it('Update all is off while every plugin is up to date, with the version beside it; older plugins are brought up to date together', T, async () => {
    const button = '[data-testid=agents-apps-update-all]';
    const hint = '[data-testid=agents-apps-hint]';
    const disabled = () => ui.run<boolean>(`document.querySelector(${js(button)}).disabled`);
    await ui.idle();
    assert.equal(await ui.state('cursor'), 'current');
    assert.equal(await ui.state('antigravity'), 'current');
    // Everything is up to date: the button is there, plain, and off; the version is said beside it, not on it.
    assert.equal(await ui.text(button), 'Update all');
    assert.equal(await disabled(), true);
    assert.equal(await ui.run(`document.querySelector(${js(button)}).dataset.variant`), 'default');
    assert.equal(await ui.text(hint), `All up to date, ${VERSION}`);
    // Two older plugins: the manifest and the runtime of the skill in each say 0.0.1.
    const folders = [join(profile.home, '.cursor', 'plugins', 'local', 'open-artifacts'), join(profile.home, '.gemini', 'config', 'plugins', 'open-artifacts')];
    const manifests = [join(folders[0], '.cursor-plugin', 'plugin.json'), join(folders[1], 'plugin.json')];
    const runtimes = folders.map((folder) => join(folder, 'skills', 'open-artifacts', 'vendor', 'runtime.json'));
    const versionOf = (file: string) => (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version;
    for (const file of [...manifests, ...runtimes]) writeFileSync(file, js({ ...(JSON.parse(readFileSync(file, 'utf8')) as object), version: '0.0.1' }));
    assert.equal(await ui.click('[data-testid=agents-redetect]'), true);
    assert.ok(await ui.waitFor(`document.querySelector(${js(ui.row('cursor'))})?.dataset.state === 'outdated' && document.querySelector(${js(ui.row('antigravity'))})?.dataset.state === 'outdated'`));
    await ui.idle();
    assert.equal(await disabled(), false);
    assert.equal(await ui.text(button), 'Update all');
    assert.equal(await ui.run(`document.querySelector(${js(button)}).dataset.variant`), 'default', 'Update all is not a main button');
    assert.equal(await ui.text(hint), `2 to update → ${VERSION}`);
    assert.equal(await ui.run(`document.querySelector(${js(button)}).title`), `Update 2 plugins to ${VERSION}`);
    assert.equal(await ui.click(button), true);
    assert.ok(await ui.waitFor(`document.querySelector(${js(ui.row('cursor'))})?.dataset.state === 'current' && document.querySelector(${js(ui.row('antigravity'))})?.dataset.state === 'current'`), (await ui.text('[data-testid=agents-list]')) ?? '');
    assert.deepEqual([...manifests, ...runtimes].map(versionOf), [VERSION, VERSION, VERSION, VERSION]);
    // How it went, together, under the group; the button is off again.
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agents-batch][data-ok=true]')`), 'no result for the queue');
    assert.equal(await ui.text('[data-testid=agents-batch] .agents-result-head .oa-set-note'), 'Updated 2 of 2 plugins.');
    assert.equal(await ui.run<number>(`document.querySelectorAll('[data-testid=agents-batch-item][data-ok=true]').length`), 2);
    assert.ok(await ui.waitFor(`document.querySelector(${js(button)}).disabled`));
    assert.equal(await ui.text(hint), `All up to date, ${VERSION}`);
  });
});

describe('Agent plugins: the notice of a new version, in Chinese', () => {
  let profile: TestProfile;
  let app: DesktopTestApp | null = null;
  let port: number;

  before(async () => {
    profile = makeProfile('oa-desktop-agents-notice-');
    port = await freePort();
    legacyCursor(profile);
    mkdirSync(join(profile.oaHome, 'desktop', 'user-data'), { recursive: true });
    writeFileSync(join(profile.oaHome, 'desktop', 'user-data', 'settings.json'), js({ locale: 'zh-CN', agentsNoticeVersion: '0.0.1' }));
  });

  after(() => finish(app, profile));

  it('says once that an app has a plugin to move; its button opens Agent plugins', T, async () => {
    app = await launchApp(profile, port, { env: fakeApps(profile), defaultLocale: false });
    await app.line(/\[desktop\] ready /);
    await app.connect();
    const ui = on(app);
    const shown = await until(() => present(app).chrome.evaluate<{ id: string | null; name: string } | null>('desktop.test.notice()'), 60_000);
    assert.equal(shown?.name, '1 个 agent 应用里的插件可以升级', 'no notice');
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agents-dot]')`));
    const settings = JSON.parse(readFileSync(join(profile.oaHome, 'desktop', 'user-data', 'settings.json'), 'utf8')) as { agentsNoticeVersion: string };
    assert.equal(settings.agentsNoticeVersion, VERSION);
    // Its button, from the notice's own page.
    const target = await present(app).cdp.waitTarget((t) => t.type === 'page' && t.url.endsWith('/renderer/notice/notice.html'));
    const page = await present(app).cdp.attach(target.targetId);
    await page.send('Runtime.enable');
    assert.equal(await page.evaluate<string>(`document.querySelector('[data-testid=notice-reveal]').textContent`), '打开 Agent 插件');
    await page.evaluate<boolean>(`document.querySelector('[data-testid=notice-reveal]').click(), true`);
    assert.ok(await ui.waitFor(`!!document.querySelector('[data-testid=agents-page]')`), 'Agent plugins did not open');
    assert.equal(await ui.run(`document.querySelector('[data-testid=nav-agents]').getAttribute('aria-current')`), 'page');
    assert.equal((await ui.text('[data-testid=nav-agents]'))?.trim(), 'Agent 插件');
    assert.ok(await ui.waitFor(`document.querySelector(${js(ui.row('cursor'))})?.dataset.state === 'legacy'`));
    // The page in Chinese.
    assert.equal(await ui.text('[data-testid=agents-page] h1'), 'Agent 插件');
    assert.equal(await ui.run(`document.querySelector('${ui.row('cursor')} [data-testid=agent-primary]')?.textContent.trim()`), '迁移');
    assert.match(present(await ui.text(`${ui.row('cursor')} [data-testid=agent-state]`)), /0\.22\.0/);
    assert.equal(await ui.run<boolean>(`/[\\u4e00-\\u9fff]/.test(document.querySelector('[data-testid=agents-detected]').textContent)`), true);
    assert.equal(await present(app).chrome.evaluate(`desktop.test.notice()`), null);
  });

  it('not again for the same version', T, async () => {
    await present(app).quit();
    app = await launchApp(profile, port, { env: fakeApps(profile), defaultLocale: false });
    await app.line(/\[desktop\] ready /);
    await app.connect();
    await app.line(/agents: \d+ app\(s\) found/);
    await new Promise((done) => setTimeout(done, 1000));
    assert.equal(await app.chrome.evaluate('desktop.test.notice()'), null);
    assert.equal(app.lines.some((line) => line.includes('notice says')), false);
    // The dot stays while there is something to do.
    assert.ok(await app.chrome.waitFor(`!!document.querySelector('[data-testid=agents-dot]')`, 20_000));
  });
});
