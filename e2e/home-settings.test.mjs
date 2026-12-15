// End-to-end test of the daemon's home page, in Chrome: a real daemon (in this process, from source, in a temporary
// home). `/` is the library page under its title and two tabs, Artifacts and Settings (no gear); the Settings tab
// opens the settings view in the same place and the address follows it (`#settings/<section>`,
// pushed from the library, so the browser's Back returns there); `#models` and `#settings/types` open on their section;
// the Artifacts tab and the browser's Back both return to the library, and Forward opens the section again. Settings
// → Access saves the limits into models.json, Settings → Types turns a type off and on (settings.json's
// `disabledTypes`), and the old home page's address (`/_open-artifacts/home/`) lands on `/`, its query and fragment
// kept.
//
// An app that frames `/` with harness-kit's `embedLibrary` (bundled from source, in a page on another origin): the page
// answers `home_ready`, lists only the artifacts of the app's harness (its hello's `library`), and a card of one of the
// app's own sessions sends `open_session` for that session before `open_artifact`.
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch } from './lib/browser.mjs';
import { until } from './lib/http.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 90000 };
const IGNORE = [/favicon\.ico/];
/** The library (not the settings view) is on screen, its tiles drawn. */
const LIBRARY = "!!document.querySelector('.oa-tile[data-type]') && !document.querySelector('[data-testid=settings-view]')";
/** Settings → `section` is on screen. */
/** The tabs under the title: each one's name and whether it is the one on screen. */
const TABS = "[...document.querySelectorAll('.oa-tabs .oa-tab')].map(t => [t.textContent, t.getAttribute('aria-current')])";
const SECTION = section => `!!document.querySelector('[data-testid=settings-view] [data-settings-section=${section}]')`;
/** The harness of the app that frames the home page below. */
const APP_HARNESS = 'e2e-home-app';

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  if (!fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'home', 'library', 'index.html'))) return 'the home page is not built (npm run build)';
  return false;
}

/** A TCP port nobody listens on now. */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

describe("the daemon's home page: the library page and its settings", { skip: skip() }, () => {
  const ctx = {};
  /** A real click in the middle of the element `selector` of the top page. */
  const clickOn = async (page, selector) => {
    assert.ok(await page.waitFor(`!!document.querySelector(${JSON.stringify(selector)})`, 10000), `nothing matches ${selector}`);
    const at = await page.evaluate(
      `(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`,
    );
    await page.click(...at);
  };
  const address = page => page.evaluate('location.pathname + location.search + location.hash');
  /** What has the keyboard: its test id, its label or its text. */
  const focusedOn = page =>
    page.evaluate("(() => { const e = document.activeElement; if (!e || e === document.body) return 'body'; return e.dataset.testid || e.getAttribute('aria-label') || e.textContent.trim().slice(0, 40) || e.tagName; })()");
  const settings = () => JSON.parse(fs.readFileSync(path.join(ctx.home, 'settings.json'), 'utf8'));
  /** Goes `by` entries through the tab's history, as the browser's Back (-1) and Forward (1) buttons do. */
  const travel = async (page, by) => {
    const { currentIndex, entries } = await page.cdp('Page.getNavigationHistory', {});
    const to = entries[currentIndex + by];
    assert.ok(to, `no history entry ${by} from ${currentIndex} of ${entries.length}`);
    await page.cdp('Page.navigateToHistoryEntry', { entryId: to.id });
  };
  const historyLength = async page => (await page.cdp('Page.getNavigationHistory', {})).entries.length;
  /** An artifact of a session of `harness`, made as that app's agent makes one. */
  const make = async (title, harness, session) => {
    const caller = { harness, session, workspace: ctx.workspace };
    const made = await ctx.daemon.tools.call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/page', title, open: 'never' }, caller);
    assert.equal(made.error, undefined, JSON.stringify(made.error));
    await ctx.daemon.tools.call('Artifact', { action: 'publish', url: made.url, files: { 'index.html': `<!doctype html><title>${title}</title><p>${title}</p>` } }, caller);
    return ctx.daemon.store.require(made.url);
  };

  before(async () => {
    const tmp = tmpDir('home-settings');
    ctx.home = path.join(tmp, 'home');
    ctx.workspace = path.join(tmp, 'workspace');
    fs.mkdirSync(ctx.home, { recursive: true });
    fs.mkdirSync(ctx.workspace, { recursive: true });
    fs.writeFileSync(path.join(ctx.home, 'settings.json'), JSON.stringify({ homeWorkspace: path.join(tmp, 'home-workspace') }));
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_TRUST_PROJECTS']) delete process.env[name];
    const port = await freePort();
    Object.assign(process.env, {
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_USER_TYPES: path.join(tmp, 'types'),
      OPEN_ARTIFACTS_INSTALLED_TYPES: path.join(tmp, 'installed-types'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmp, 'servers'),
      OPEN_ARTIFACTS_PORT: String(port),
      // Settings → Sharing reads the official site: here a port nobody listens on, so nothing leaves this computer.
      OPEN_ARTIFACTS_OFFICIAL_SITE_URL: `http://127.0.0.1:${await freePort()}`,
    });
    const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
    ctx.daemon = await startDaemon({ port, idleMs: 0, quiet: true, browse: null, harnessCli: async () => [] });
    ctx.mine = await make('Harbour notes', APP_HARNESS, 'app-session-1');
    ctx.theirs = await make('Ferry times', 'e2e-other-app', 'other-session-1');
    ctx.browser = await launch({ width: 1200, height: 860 });
  });

  after(async () => {
    await ctx.browser?.close();
    await new Promise(done => (ctx.appServer ? ctx.appServer.close(done) : done()));
    await ctx.daemon?.close();
    removeTmp();
  });

  it('/ is the library page, every artifact listed; its Settings tab opens Settings and the address says so', T, async () => {
    const page = await ctx.browser.load(`${ctx.daemon.origin}/`, { ready: LIBRARY, ignore: IGNORE });
    try {
      assert.deepEqual(page.problems, []);
      assert.ok(await page.waitFor("document.querySelectorAll('.oa-item').length === 2", 10000), 'both artifacts are listed');
      assert.deepEqual((await page.evaluate("[...document.querySelectorAll('.oa-item .oa-name')].map(e => e.textContent)")).sort(), ['Ferry times', 'Harbour notes']);
      assert.equal(await address(page), '/');
      // The title, then the tabs (Artifacts is the one on screen), with the library's tools at the tabs' end; no gear.
      assert.equal(await page.evaluate("document.querySelector('.oa-heading h1')?.textContent"), 'Open Artifacts');
      assert.deepEqual(await page.evaluate(TABS), [['Artifacts', 'page'], ['Settings', null]]);
      assert.equal(await page.evaluate("!!document.querySelector('.oa-tabbar .oa-tools .oa-tool[aria-label=\"Sort and filter\"]')"), true);
      assert.equal(await page.evaluate("!!document.querySelector('[data-testid=open-settings]')"), false, 'the gear is gone');
      const entries = await historyLength(page);
      // The Settings tab: the first section (Sharing), in a new history entry.
      await clickOn(page, '[data-testid=tab-settings]');
      assert.ok(await page.waitFor(SECTION('sharing'), 10000), 'Settings → Sharing is on screen');
      // The title and the tabs stay, Settings now the one on screen; the library's tools are not there.
      assert.equal(await page.evaluate("document.querySelector('.oa-heading h1')?.textContent"), 'Open Artifacts');
      assert.deepEqual(await page.evaluate(TABS), [['Artifacts', null], ['Settings', 'page']]);
      assert.equal(await page.evaluate("document.querySelectorAll('.oa-tabbar .oa-tools .oa-tool').length"), 0);
      assert.equal(await address(page), '/#settings/sharing');
      assert.equal(await historyLength(page), entries + 1, 'the library stays one Back away');
      // Another section takes the same entry's place.
      await clickOn(page, '.oa-set-nav-item[data-section=types]');
      assert.ok(await page.waitFor(SECTION('types'), 10000), 'Settings → Types is on screen');
      assert.equal(await address(page), '/#settings/types');
      assert.equal(await historyLength(page), entries + 1);
      // `/index.html` is the same page.
      const index = await ctx.browser.load(`${ctx.daemon.origin}/index.html`, { ready: LIBRARY, ignore: IGNORE });
      assert.deepEqual(index.problems, []);
      await index.close();
    } finally {
      await page.close();
    }
  });

  it('#models and #settings/types open on their section; the Artifacts tab returns to the library and stays on the page', T, async () => {
    const models = await ctx.browser.load(`${ctx.daemon.origin}/#models`, { ready: SECTION('models'), ignore: IGNORE });
    try {
      assert.deepEqual(models.problems, []);
      assert.ok(await models.waitFor("!!document.querySelector('[data-testid=model-settings]')", 10000), 'the Models section is drawn');
      // Said the settings view's way, in place of what was asked.
      assert.equal(await address(models), '/#settings/models');
    } finally {
      await models.close();
    }
    const page = await ctx.browser.load(`${ctx.daemon.origin}/#settings/types`, { ready: SECTION('types'), ignore: IGNORE });
    try {
      assert.ok(await page.waitFor("!!document.querySelector('[data-type-id=docs]')", 10000), 'the Types section lists the types');
      const entries = await historyLength(page);
      // Opened here, so no entry of the library's is behind it: the Artifacts tab shows the library in the same entry.
      await clickOn(page, '[data-testid=tab-artifacts]');
      assert.ok(await page.waitFor(LIBRARY, 10000), 'the library is on screen');
      assert.equal(await address(page), '/');
      assert.equal(await historyLength(page), entries);
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it("from the library: the Artifacts tab and the browser's Back both return there; Forward opens the section again", T, async () => {
    const page = await ctx.browser.load(`${ctx.daemon.origin}/`, { ready: LIBRARY, ignore: IGNORE });
    try {
      // The Artifacts tab: the library again, and the address without the settings.
      await clickOn(page, '[data-testid=tab-settings]');
      assert.ok(await page.waitFor(SECTION('sharing'), 10000));
      await clickOn(page, '[data-testid=tab-artifacts]');
      assert.ok(await page.waitFor(LIBRARY, 10000), 'the Artifacts tab shows the library');
      assert.ok(await page.waitFor("location.hash === ''", 5000), `the address: ${await address(page)}`);

      // The browser's Back, from another section.
      await clickOn(page, '[data-testid=tab-settings]');
      assert.ok(await page.waitFor(SECTION('sharing'), 10000));
      await clickOn(page, '.oa-set-nav-item[data-section=access]');
      assert.ok(await page.waitFor(SECTION('access'), 10000));
      await travel(page, -1);
      assert.ok(await page.waitFor(LIBRARY, 10000), 'Back shows the library');
      assert.equal(await address(page), '/');
      await travel(page, 1);
      assert.ok(await page.waitFor(SECTION('access'), 10000), 'Forward shows the section again');
      assert.equal(await address(page), '/#settings/access');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('shows Settings → Access and the Shell’s Share button in Brazilian Portuguese', T, async t => {
    if (!fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'shell', 'index.html'))) return t.skip('the Shell is not built (npm run build)');
    const pt = await launch({ args: ['--lang=pt-BR', '--accept-lang=pt-BR'] });
    try {
      const home = await pt.load(`${ctx.daemon.origin}/#settings/access`, { ready: SECTION('access'), ignore: IGNORE });
      assert.deepEqual(home.problems, []);
      assert.equal(await home.evaluate('document.documentElement.lang'), 'pt-BR');
      assert.deepEqual(await home.evaluate(TABS), [['Artefatos', null], ['Configurações', 'page']]);
      assert.equal(await home.evaluate("document.querySelector('.oa-set-nav-item[data-section=access]').textContent.trim()"), 'Acesso e limites');
      await home.close();

      const shell = await pt.load(`${ctx.daemon.origin}/a/${ctx.mine.id}`, { ready: "!!document.querySelector('iframe[name]')", ignore: IGNORE });
      assert.deepEqual(shell.problems, []);
      assert.equal(await shell.evaluate('document.documentElement.lang'), 'pt-BR');
      assert.equal(await shell.evaluate("document.querySelector('header button[aria-label=Compartilhar]')?.textContent.trim()"), 'Compartilhar');
      await shell.close();
    } finally {
      await pt.close();
    }
  });

  it('Settings → Access saves the limits into models.json', T, async () => {
    const page = await ctx.browser.load(`${ctx.daemon.origin}/#settings/access`, { ready: "!!document.querySelector('[data-limit=perArtifactPerHour]')", ignore: IGNORE });
    try {
      const fill = async (name, value) => {
        await clickOn(page, `[data-limit=${name}]`);
        await page.press('a', { meta: process.platform === 'darwin', ctrl: process.platform !== 'darwin', commands: ['selectAll'] });
        await page.press('Delete');
        await page.type(value);
      };
      await fill('perArtifactPerHour', '7');
      await fill('maxOutputTokens', '1234');
      const save = "[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save limits')";
      assert.ok(await page.waitFor(`${save} && !${save}.disabled`, 5000), 'Save limits is on');
      const at = await page.evaluate(`(() => { const r = ${save}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      await page.click(...at);
      assert.ok(await page.waitFor("[...document.querySelectorAll('[role=status]')].some(e => e.textContent === 'Saved.')", 10000), 'it says Saved.');
      const models = JSON.parse(fs.readFileSync(path.join(ctx.home, 'models.json'), 'utf8'));
      assert.deepEqual(models.limits, { perArtifactPerHour: 7, maxOutputTokens: 1234 });
      // Read again, the form shows what was saved.
      await page.cdp('Page.reload', {});
      assert.ok(await page.waitFor("document.querySelector('[data-limit=perArtifactPerHour]')?.value === '7'", 10000), 'the saved limit is shown after a reload');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('Settings → Types turns a type off and on with its switch', T, async () => {
    const page = await ctx.browser.load(`${ctx.daemon.origin}/#settings/types`, { ready: "!!document.querySelector('[data-type-id=whiteboard] [role=switch]')", ignore: IGNORE });
    try {
      const toggle = '[data-type-id=whiteboard] [role=switch]';
      assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(toggle)}).getAttribute('aria-checked')`), 'true');
      await clickOn(page, toggle);
      assert.ok(await page.waitFor(`document.querySelector(${JSON.stringify(toggle)})?.getAttribute('aria-checked') === 'false'`, 10000), 'switched off');
      assert.deepEqual(settings().disabledTypes, ['whiteboard']);
      await clickOn(page, toggle);
      assert.ok(await page.waitFor(`document.querySelector(${JSON.stringify(toggle)})?.getAttribute('aria-checked') === 'true'`, 10000), 'switched on');
      assert.deepEqual(settings().disabledTypes ?? [], []);
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  // 2026-12-05 (#127): a settings dialog that opened with the keyboard still on its button closed on no key, Tab went
  // to the page behind it, a right click on the scrim closed it, and on closing the keyboard fell to the body.
  it('a dialog keeps the keyboard: Tab goes round it, Escape and a click outside close it, the keyboard goes back', T, async () => {
    const page = await ctx.browser.load(`${ctx.daemon.origin}/#settings/types`, { ready: "!!document.querySelector('[data-testid=install-type]')", ignore: IGNORE });
    const DIALOG = "!!document.querySelector('[data-testid=install-type-dialog]')";
    try {
      await clickOn(page, '[data-testid=install-type]');
      assert.ok(await page.waitFor(`${DIALOG} && !!document.activeElement?.closest('.oa-dialog')`, 5000), `the keyboard moves into the dialog: ${await focusedOn(page)}`);
      for (let i = 0; i < 8; i++) {
        await page.press('Tab');
        assert.ok(await page.evaluate("!!document.activeElement?.closest('[data-testid=install-type-dialog]')"), `Tab ${i + 1} stays in the dialog: ${await focusedOn(page)}`);
      }
      await page.press('Tab', { shift: true });
      assert.ok(await page.evaluate("!!document.activeElement?.closest('[data-testid=install-type-dialog]')"), 'and so does Shift+Tab');
      await page.press('Escape');
      assert.ok(await page.waitFor(`!${DIALOG}`, 5000), 'Escape closes it');
      assert.equal(await focusedOn(page), 'install-type', 'the keyboard is back on the button that opened it');

      await clickOn(page, '[data-testid=install-type]');
      assert.ok(await page.waitFor(DIALOG, 5000));
      // A right click outside the panel leaves it open; a click closes it.
      await page.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 12, y: 12, button: 'right', buttons: 2, clickCount: 1 });
      await page.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 12, y: 12, button: 'right', buttons: 0, clickCount: 1 });
      await new Promise((done) => setTimeout(done, 300));
      assert.equal(await page.evaluate(DIALOG), true, 'a right click on the scrim does not close it');
      assert.ok(await page.evaluate("!!document.activeElement?.closest('[data-testid=install-type-dialog]')"), `nor take the keyboard out of it: ${await focusedOn(page)}`);
      await page.click(12, 12);
      assert.ok(await page.waitFor(`!${DIALOG}`, 5000), 'a click on the scrim closes it');
      assert.equal(await focusedOn(page), 'install-type');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  // 2026-12-05 (#127): Escape that dropped an input method's candidates closed the dialog and lost what was typed, and
  // the choices of a segmented control did not follow the arrow keys.
  it('New type: an input method keeps its Escape; the arrow keys move a choice; Escape closes', T, async () => {
    const page = await ctx.browser.load(`${ctx.daemon.origin}/#settings/types`, { ready: "!!document.querySelector('[data-testid=new-type]')", ignore: IGNORE });
    const DIALOG = "!!document.querySelector('[data-testid=new-type-dialog]')";
    try {
      await clickOn(page, '[data-testid=new-type]');
      assert.ok(await page.waitFor(`${DIALOG} && document.activeElement?.name === 'id'`, 5000), `the id box has the keyboard: ${await focusedOn(page)}`);
      await page.type('my');
      await page.cdp('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
      await page.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 229 });
      await page.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await page.cdp('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
      await new Promise((done) => setTimeout(done, 300));
      assert.equal(await page.evaluate(DIALOG), true, "the input method's Escape leaves the dialog open");
      assert.equal(await page.evaluate("document.querySelector('[data-testid=new-type-dialog] input[name=id]').value"), 'my', 'and what was typed');

      // The template choice: one Tab stop, at the choice that is on; the arrows, Home and End choose.
      const radios = "[...document.querySelectorAll('[data-testid=new-type-dialog] [role=radiogroup]')[0].querySelectorAll('[role=radio]')]";
      const state = () => page.evaluate(`${radios}.map((r) => [r.dataset.value, r.getAttribute('aria-checked'), r.tabIndex, r === document.activeElement])`);
      assert.deepEqual(await state(), [['page', 'true', 0, false], ['data', 'false', -1, false]]);
      await page.evaluate(`${radios}[0].focus()`);
      await page.press('ArrowRight');
      assert.ok(await page.waitFor(`${radios}[1].getAttribute('aria-checked') === 'true'`, 5000), 'ArrowRight chooses the next one');
      assert.deepEqual(await state(), [['page', 'false', -1, false], ['data', 'true', 0, true]]);
      await page.press('ArrowRight');
      assert.ok(await page.waitFor(`${radios}[0].getAttribute('aria-checked') === 'true'`, 5000), 'and goes round');
      await page.press('End');
      assert.ok(await page.waitFor(`${radios}[1].getAttribute('aria-checked') === 'true' && ${radios}[1] === document.activeElement`, 5000), 'End chooses the last');
      await page.press('Home');
      assert.ok(await page.waitFor(`${radios}[0].getAttribute('aria-checked') === 'true' && ${radios}[0] === document.activeElement`, 5000), 'Home the first');

      await page.press('Escape');
      assert.ok(await page.waitFor(`!${DIALOG}`, 5000), 'Escape closes it');
      assert.equal(await focusedOn(page), 'new-type');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  // 2026-12-05 (#127): the delete dialog opened with the keyboard on Delete, and closing it left the keyboard nowhere.
  it("an artifact's delete dialog opens on Cancel and gives the keyboard back to its menu's button", T, async () => {
    const page = await ctx.browser.load(`${ctx.daemon.origin}/`, { ready: LIBRARY, ignore: IGNORE });
    const DIALOG = "!!document.querySelector('.oa-dialog[role=dialog]')";
    try {
      const more = "[...document.querySelectorAll('.oa-item')].find((e) => e.querySelector('.oa-name')?.textContent === 'Harbour notes').querySelector('.oa-act[aria-haspopup=menu]')";
      for (const [item, opens] of [
        ['Rename', "document.activeElement?.tagName === 'INPUT'"],
        ['Delete', "document.activeElement?.textContent.trim() === 'Cancel'"],
      ]) {
        await page.evaluate(`${more}.click()`);
        assert.ok(await page.waitFor("!!document.activeElement?.closest('.oa-menu')", 5000), 'the menu opens with the keyboard in it');
        await page.press(item === 'Rename' ? 'r' : 'ArrowUp');
        if (item === 'Delete') {
          assert.ok(await page.waitFor("document.activeElement?.textContent.trim() === 'Delete'", 5000), `Up goes to Delete: ${await focusedOn(page)}`);
          await page.press('Enter');
        }
        assert.ok(await page.waitFor(`${DIALOG} && ${opens}`, 5000), `${item} opens with the keyboard in place: ${await focusedOn(page)}`);
        await page.press('Escape');
        assert.ok(await page.waitFor(`!${DIALOG}`, 5000), `Escape closes ${item}`);
        assert.equal(await page.evaluate(`document.activeElement === ${more}`), true, `the keyboard is back on the artifact's menu button: ${await focusedOn(page)}`);
      }
      assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.oa-item .oa-name')].map((e) => e.textContent).sort()"), ['Ferry times', 'Harbour notes'], 'nothing was renamed or deleted');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it("the old home page's address lands on /, its query and fragment kept", T, async () => {
    const page = await ctx.browser.load(`${ctx.daemon.origin}/_open-artifacts/home/?from=bookmark#settings/types`, { ready: SECTION('types'), ignore: IGNORE });
    try {
      assert.equal(await address(page), '/?from=bookmark#settings/types');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
    const plain = await ctx.browser.load(`${ctx.daemon.origin}/_open-artifacts/home/index.html`, { ready: LIBRARY, ignore: IGNORE });
    try {
      assert.equal(await address(plain), '/');
    } finally {
      await plain.close();
    }
  });

  it("an app that frames / with embedLibrary: home_ready, only its harness's artifacts, and its session opened first", T, async () => {
    const { build } = await import('esbuild');
    const kit = await build({
      stdin: { contents: "export { embedLibrary } from './packages/harness-kit/src/embed/index.ts';", resolveDir: repoRoot, loader: 'ts' },
      bundle: true,
      format: 'iife',
      globalName: 'kit',
      platform: 'browser',
      write: false,
      logLevel: 'error',
    });
    const home = `${ctx.daemon.origin}/`;
    // The app's own page, on an origin of its own: what an agent app's renderer does with harness-kit.
    const app = `<!doctype html><meta charset="utf-8"><title>app</title><body style="margin:0">
<iframe id="home" style="border:0;width:1000px;height:760px"></iframe>
<script src="/kit.js"></script>
<script>
  window.got = [];
  window.ready = 0;
  kit.embedLibrary(document.getElementById('home'), {
    url: ${JSON.stringify(home)},
    harness: ${JSON.stringify(APP_HARNESS)},
    agentName: 'E2E App',
    onOpenSession: (request) => got.push(['open_session', request]),
    onOpenArtifact: (artifact) => got.push(['open_artifact', artifact]),
    onReady: () => window.ready++,
  });
</script>`;
    ctx.appServer = http.createServer((req, res) => {
      if (req.url === '/kit.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(kit.outputFiles[0].text);
      if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(app);
      res.writeHead(404).end();
    });
    await new Promise(done => ctx.appServer.listen(0, '127.0.0.1', done));
    const appOrigin = `http://127.0.0.1:${ctx.appServer.address().port}`;

    const page = await ctx.browser.load(`${appOrigin}/`, { ready: 'window.ready > 0', ignore: IGNORE });
    try {
      /** The titles the framed home page lists. */
      const listed = async () =>
        (await page.evaluateAll(`location.origin === ${JSON.stringify(ctx.daemon.origin)} && document.querySelector('.oa-tile') ? [...document.querySelectorAll('.oa-item .oa-name')].map(e => e.textContent) : undefined`).catch(() => [])).find(
          v => Array.isArray(v),
        );
      // Only the app's harness's: the other app's artifact is not there.
      assert.ok(await until(async () => JSON.stringify(await listed()) === JSON.stringify(['Harbour notes']), 15000).catch(() => false), `listed: ${JSON.stringify(await listed())}`);
      assert.equal(await page.evaluate('window.ready'), 1, 'home_ready once');

      // Its card: the app is asked for its session, then shown the artifact.
      const inFrame = (
        await page.evaluateAll(
          `location.origin === ${JSON.stringify(ctx.daemon.origin)} ? (() => { const item = [...document.querySelectorAll('.oa-item')].find(i => i.querySelector('.oa-name')?.textContent === 'Harbour notes'); const card = item?.querySelector('.oa-card, .oa-row'); if (!card) return null; card.scrollIntoView({ block: 'center' }); const r = card.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })() : undefined`,
        )
      ).find(v => Array.isArray(v));
      assert.ok(inFrame, 'the card is drawn');
      const frame = await page.evaluate("(() => { const r = document.getElementById('home').getBoundingClientRect(); return [r.x, r.y]; })()");
      await page.click(frame[0] + inFrame[0], frame[1] + inFrame[1]);
      assert.ok(await page.waitFor('window.got.length >= 2', 15000), `the app was sent: ${JSON.stringify(await page.evaluate('window.got'))}`);
      const got = await page.evaluate('window.got');
      assert.deepEqual(got.map(([what]) => what), ['open_session', 'open_artifact'], JSON.stringify(got));
      assert.deepEqual(got[0][1], { session: 'app-session-1', harness: APP_HARNESS });
      const { type, ...shown } = got[1][1];
      assert.deepEqual(shown, { url: `open-artifacts://artifact/${ctx.mine.id}`, id: ctx.mine.id, title: 'Harbour notes' });
      assert.match(type, /page/i, 'its type, as the list names it');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });
});
