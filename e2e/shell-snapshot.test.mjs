// End-to-end test of the Shell's bar in a snapshot view, in Chrome: the real Shell from `packages/shell`, mounted by a
// test page (`fixtures/snapshot-shell/`, built here with Vite) the way a page that shows a read-only snapshot of an
// artifact to anyone with a link mounts it: its own boot with `snapshot`, its main action and title menu rows set with
// `setSnapshotActions`, and a static page framed as the artifact.
//
// The bar shows the home link (an icon), the title as a menu button, "Read-only" as quiet text and the main action, and
// nothing a snapshot cannot do (no ⋯ menu either). The title's menu, from the real mouse and keyboard, starts with when
// the snapshot was updated (a line, not a row), then the page's rows and separators: its link opens in a new tab with
// `rel="noopener noreferrer nofollow"`, its actions run, the arrow keys move through the rows, and Escape gives the focus
// back to the title. The main action goes busy with its progress, back to idle, to failed and runs again. At 360 and
// 375 px nothing overflows and the read-only mark is only for screen readers; in dark mode the bar is dark; with nothing
// but the flag the title is plain text; a docs artifact keeps the shorter bar.
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { clickOn } from './lib/host-page.mjs';
import { browserOff, fixtures, removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 120000 };
const shots = screenshots();

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  return false;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' };

/** Serves `dir` on a port of this computer; resolves to its origin and a stop. */
function serve(dir) {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(dir, name.endsWith('/') ? `${name}index.html` : name);
    if (!file.startsWith(dir) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, stop: () => new Promise(r => server.close(r)) })));
}

/** The bar's interactive controls, by accessible name (a link's or button's label, else its text). */
const CONTROLS = `[...document.querySelectorAll('header a, header button')].filter(e => e.getClientRects().length).map(e => e.getAttribute('aria-label') || e.textContent.trim())`;
const BAR = "document.querySelector('header[data-shell-snapshot]')";
const MAIN = "document.querySelector('[data-shell-snapshot-main]')";
const TITLE = "document.querySelector('[data-shell-title]')";
const TRIGGER = "document.querySelector('[data-shell-snapshot-menu]')";
const POPUP = "document.querySelector('[role=menu]')";
const TITLE_TEXT = 'Quarterly review for the whole team, with every number from the last three months';
const ROW_NAMES = "[...document.querySelectorAll('[role=menuitem]')].map(e => e.textContent.trim())";
/** The open menu's children in order: the updated line, a separator, or a row by its text. */
const MENU_SHAPE = `[...${POPUP}.children].map(e => e.matches('[data-shell-snapshot-updated]') ? 'updated' : e.getAttribute('role') === 'separator' ? '—' : e.textContent.trim())`;
/** The focused element: a row's text, the title button, or its tag. */
const FOCUSED = `(() => { const e = document.activeElement; return e === ${TRIGGER} ? 'title' : e?.getAttribute('role') === 'menuitem' ? e.textContent.trim() : e?.tagName; })()`;

describe('the Shell’s bar in a snapshot view', { skip: skip() }, () => {
  let browser;
  let site;
  let out;

  before(async () => {
    out = tmpDir('snapshot-shell');
    const { build } = await import('vite');
    const { default: tailwindcss } = await import('@tailwindcss/vite');
    await build({
      configFile: false,
      root: path.join(fixtures, 'snapshot-shell'),
      base: './',
      logLevel: 'warn',
      plugins: [tailwindcss()],
      build: {
        outDir: out,
        emptyOutDir: true,
        target: 'es2022',
        chunkSizeWarningLimit: 4000,
        rollupOptions: { onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning); } },
      },
    });
    site = await serve(out);
    browser = await launch({ width: 1280, height: 800 });
  }, { timeout: 180000 });

  after(async () => {
    await browser?.close();
    await site?.stop();
    removeTmp();
  });

  /** Opens the test page with `query`, once the bar and the framed page are there. */
  async function open(query = '') {
    const page = await browser.load(`${site.origin}/${query}`, { ready: BAR, settle: 300 });
    assert.ok(await page.waitFor("document.querySelector('iframe') && !document.querySelector('[data-shell-loading]')", 15000), 'the framed page shows');
    assert.ok((await page.evaluateAll("!!document.getElementById('snapshot-page')")).includes(true), 'the snapshot’s page is framed');
    return page;
  }

  it('shows the home link, the title as a menu button, the read-only mark and the main action; nothing else', T, async () => {
    const page = await open();
    const bar = await page.evaluate(`(() => {
      const brand = document.querySelector('[data-shell-snapshot-brand]');
      const title = ${TITLE};
      const readOnly = document.querySelector('[data-shell-snapshot-readonly]');
      const box = e => { const r = e.getBoundingClientRect(); return { width: r.width, height: r.height }; };
      return {
        brand: brand && { tag: brand.tagName, href: brand.getAttribute('href'), label: brand.getAttribute('aria-label'), target: brand.getAttribute('target'), icon: !!brand.querySelector('svg'), text: brand.textContent.trim(), ...box(brand) },
        title: { tag: title.tagName, text: title.textContent.trim(), menu: title === ${TRIGGER}, chevron: !!title.querySelector('svg'), popup: title.getAttribute('aria-haspopup'), expanded: title.getAttribute('aria-expanded') },
        readOnly: { text: readOnly.textContent, title: readOnly.title, icon: !!readOnly.querySelector('svg'), size: getComputedStyle(readOnly).fontSize, quiet: getComputedStyle(readOnly).color !== getComputedStyle(title).color },
        updatedInBar: !!document.querySelector('header [data-shell-snapshot-updated]'),
        more: !!document.querySelector('[data-shell-snapshot-more]'),
        order: [...document.querySelectorAll('header [data-shell-snapshot-brand], header [data-shell-title], header [data-shell-snapshot-readonly], header [data-shell-snapshot-main]')].map(e => Object.keys(e.dataset).find(k => k.startsWith('shell'))),
        controls: ${CONTROLS},
        height: ${BAR}.getBoundingClientRect().height,
        ask: !!document.querySelector('aside'),
      };
    })()`);
    assert.deepEqual(bar.brand, { tag: 'A', href: '/', label: 'Open Artifacts', target: null, icon: true, text: '', width: 32, height: 32 }, 'an icon the size of the bar’s buttons, no visible label, same tab');
    assert.deepEqual(bar.title, { tag: 'BUTTON', text: TITLE_TEXT, menu: true, chevron: true, popup: 'menu', expanded: 'false' });
    assert.equal(bar.readOnly.text, 'Read-only');
    assert.match(bar.readOnly.title, /read-only snapshot/i);
    assert.equal(bar.readOnly.icon, false, 'no lock, no pill');
    assert.equal(bar.readOnly.size, '13px');
    assert.ok(bar.readOnly.quiet, 'muted next to the title');
    assert.equal(bar.updatedInBar, false, 'when it was updated is in the title menu, not the bar');
    assert.equal(bar.more, false, 'no ⋯ menu');
    assert.deepEqual(bar.order, ['shellSnapshotBrand', 'shellTitle', 'shellSnapshotReadonly', 'shellSnapshotMain']);
    // Only what a snapshot can do: no artifact menu, Share, History, comments, Ask, account or Close.
    assert.deepEqual(bar.controls, ['Open Artifacts', TITLE_TEXT, 'Make a copy']);
    assert.equal(bar.height, 48);
    assert.equal(bar.ask, false);
    // The home link's name is its tooltip.
    await page.hover(...(await page.evaluate(`(() => { const r = document.querySelector('[data-shell-snapshot-brand]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`)));
    assert.ok(await page.waitFor("[...document.querySelectorAll('[role=tooltip], [data-side]')].some(e => e.textContent.trim() === 'Open Artifacts' && e.getClientRects().length)", 5000), 'the home link’s tooltip');
    await shots(page, 'snapshot-wide.png');
    await page.close();
  });

  it('?ask=1 and ?panel=share open nothing in a snapshot view', T, async () => {
    const page = await open('?ask=1&panel=share');
    assert.equal(await page.evaluate("!!document.querySelector('aside')"), false, 'no Ask pane');
    assert.deepEqual(await page.evaluate(CONTROLS), ['Open Artifacts', TITLE_TEXT, 'Make a copy']);
    await page.close();
  });

  it('the main action: busy with its progress, then idle; failed, and a press runs it again', T, async () => {
    const page = await open();
    const state = () => page.evaluate(`(() => { const b = ${MAIN}; return { phase: b.dataset.shellSnapshotMain, text: b.textContent.trim(), busy: b.getAttribute('aria-busy'), presses: window.__SNAPSHOT_E2E__.presses, status: document.querySelector('header [role=status]')?.textContent ?? '' }; })()`);
    assert.deepEqual(await state(), { phase: 'idle', text: 'Make a copy', busy: null, presses: 0, status: '' });
    await clickOn(page, MAIN, 'Make a copy');
    assert.ok(await page.waitFor(`${MAIN}.dataset.shellSnapshotMain === 'busy'`, 5000));
    assert.deepEqual(await state(), { phase: 'busy', text: 'Working…', busy: 'true', presses: 1, status: 'Working…' });
    await clickOn(page, MAIN, 'the busy button');
    assert.equal((await state()).presses, 1, 'a press while busy runs nothing');
    await page.evaluate("window.__SNAPSHOT_E2E__.progress('Copying 3 of 12…')");
    assert.ok(await page.waitFor(`${MAIN}.textContent.includes('Copying 3 of 12')`, 5000));
    await new Promise(r => setTimeout(r, 300));
    await shots(page, 'snapshot-busy.png');
    await page.evaluate('window.__SNAPSHOT_E2E__.finish()');
    assert.ok(await page.waitFor(`${MAIN}.dataset.shellSnapshotMain === 'idle'`, 5000));
    assert.equal((await state()).text, 'Make a copy');

    await clickOn(page, MAIN, 'Make a copy');
    assert.ok(await page.waitFor(`${MAIN}.dataset.shellSnapshotMain === 'busy'`, 5000));
    await page.evaluate("window.__SNAPSHOT_E2E__.fail('Could not copy: no room left')");
    assert.ok(await page.waitFor(`${MAIN}.dataset.shellSnapshotMain === 'failed'`, 5000));
    assert.deepEqual(await state(), { phase: 'failed', text: 'Could not copy: no room left', busy: null, presses: 2, status: 'Could not copy: no room left' });
    await new Promise(r => setTimeout(r, 300)); // the button's colours ease over
    await shots(page, 'snapshot-failed.png');
    // From the keyboard: Enter on the focused button runs it again.
    await page.evaluate(`${MAIN}.focus()`);
    await page.press('Enter');
    assert.ok(await page.waitFor(`${MAIN}.dataset.shellSnapshotMain === 'busy'`, 5000));
    assert.equal((await state()).presses, 3);
    await page.evaluate('window.__SNAPSHOT_E2E__.finish()');
    assert.ok(await page.waitFor(`${MAIN}.dataset.shellSnapshotMain === 'idle'`, 5000));
    await page.close();
  });

  it('the title menu with the mouse: when it was updated, then the rows and separators; a link to a new tab, an action that runs', T, async () => {
    const page = await open();
    await clickOn(page, TRIGGER, 'the title');
    assert.ok(await page.waitFor(`${POPUP} && document.querySelectorAll('[role=menuitem]').length === 3`, 5000), 'the menu opens');
    // The popup opens before the trigger's background has finished its transition.
    await page.evaluate(`Promise.all(${TRIGGER}.getAnimations().map(animation => animation.finished))`);
    const menu = await page.evaluate(`(() => {
      const time = ${POPUP}.querySelector('[data-shell-snapshot-updated]');
      const trigger = ${TRIGGER}.getBoundingClientRect();
      const popup = ${POPUP}.getBoundingClientRect();
      return {
        shape: ${MENU_SHAPE},
        updated: { tag: time.tagName, text: time.textContent, title: time.title, dateTime: time.getAttribute('datetime'), role: time.getAttribute('role'), row: !!time.closest('[role=menuitem]'), tabIndex: time.tabIndex },
        rows: [...document.querySelectorAll('[role=menuitem]')].map(e => ({ tag: e.tagName, text: e.textContent.trim(), icon: !!e.querySelector('svg'), href: e.getAttribute('href'), target: e.getAttribute('target'), rel: e.getAttribute('rel') })),
        expanded: ${TRIGGER}.getAttribute('aria-expanded'),
        open: ${TRIGGER}.hasAttribute('data-popup-open'),
        pill: getComputedStyle(${TRIGGER}).backgroundColor,
        left: popup.left - trigger.left,
        below: popup.top - trigger.bottom,
      };
    })()`);
    assert.deepEqual(menu.shape, ['updated', '—', 'Print', '—', 'Report this page', 'Copy link'], 'no separator first, last or doubled');
    assert.equal(menu.updated.tag, 'TIME');
    assert.equal(menu.updated.text, 'Updated 27 minutes ago');
    assert.ok(menu.updated.title.length > 10 && /\d{4}/.test(menu.updated.title), `full date and time on hover: ${menu.updated.title}`);
    assert.ok(Number.isFinite(Date.parse(menu.updated.dateTime)));
    assert.equal(menu.updated.role, null, 'a line, not a row');
    assert.equal(menu.updated.row, false);
    assert.equal(menu.updated.tabIndex, -1, 'not focusable');
    assert.deepEqual(menu.rows, [
      { tag: 'DIV', text: 'Print', icon: true, href: null, target: null, rel: null },
      { tag: 'A', text: 'Report this page', icon: true, href: 'https://example.com/report', target: '_blank', rel: 'noopener noreferrer nofollow' },
      { tag: 'DIV', text: 'Copy link', icon: true, href: null, target: null, rel: null },
    ]);
    assert.equal(menu.expanded, 'true');
    assert.ok(menu.open);
    assert.notEqual(menu.pill, 'rgba(0, 0, 0, 0)', 'the open title has its pill');
    assert.ok(Math.abs(menu.left) <= 2, `aligned to the title's start (${menu.left}px)`);
    assert.ok(menu.below >= 0 && menu.below <= 12, `below the title (${menu.below}px)`);
    await new Promise(r => setTimeout(r, 200)); // the menu fades in
    await shots(page, 'snapshot-menu.png');
    await clickOn(page, "[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.trim() === 'Copy link')", 'Copy link');
    assert.ok(await page.waitFor("window.__SNAPSHOT_E2E__.selected.join() === 'Copy link'", 5000));
    assert.ok(await page.waitFor("document.querySelectorAll('[role=menuitem]').length === 0", 5000), 'the menu closes');
    await page.close();
  });

  it('the title menu from the keyboard: Enter opens it, the arrows move through the rows, Escape gives the focus back', T, async () => {
    const page = await open();
    await page.evaluate(`${TRIGGER}.focus()`);
    await page.press('Enter');
    assert.ok(await page.waitFor(`document.querySelectorAll('[role=menuitem]').length === 3`, 5000), 'Enter opens it');
    assert.ok(await page.waitFor(`${FOCUSED} === 'Print'`, 5000), 'on the first row, not the updated line');
    const seen = [];
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowUp']) {
      await page.press(key);
      await new Promise(r => setTimeout(r, 50));
      seen.push(await page.evaluate(FOCUSED));
    }
    assert.deepEqual(seen, ['Report this page', 'Copy link', 'Report this page'], 'over the separator, never to the updated line');
    await page.press('ArrowUp');
    assert.ok(await page.waitFor(`${FOCUSED} === 'Print'`, 5000));
    await page.press('Enter');
    assert.ok(await page.waitFor("window.__SNAPSHOT_E2E__.selected.join() === 'Print'", 5000), 'Enter runs the row');
    assert.ok(await page.waitFor(`document.querySelectorAll('[role=menuitem]').length === 0 && document.activeElement === ${TRIGGER}`, 5000), 'the menu closes, the focus back on the title');
    await page.press('Enter');
    assert.ok(await page.waitFor(`document.querySelectorAll('[role=menuitem]').length === 3`, 5000));
    await page.press('Escape');
    assert.ok(await page.waitFor(`document.querySelectorAll('[role=menuitem]').length === 0 && document.activeElement === ${TRIGGER}`, 5000), 'Escape closes it and gives the focus back');
    const ring = await page.evaluate(`(() => { const s = getComputedStyle(${TRIGGER}); return { visible: ${TRIGGER}.matches(':focus-visible'), style: s.outlineStyle, width: parseFloat(s.outlineWidth) }; })()`);
    assert.ok(ring.visible && ring.style !== 'none' && ring.width >= 1, `a visible focus ring: ${JSON.stringify(ring)}`);
    await page.close();
  });

  it('with no rows the title menu has only when it was updated', T, async () => {
    const page = await open('?rows=0');
    await clickOn(page, TRIGGER, 'the title');
    assert.ok(await page.waitFor(`${POPUP} && ${POPUP}.querySelector('[data-shell-snapshot-updated]')`, 5000));
    assert.deepEqual(await page.evaluate(MENU_SHAPE), ['updated']);
    assert.deepEqual(await page.evaluate(ROW_NAMES), []);
    await page.press('Escape');
    assert.ok(await page.waitFor(`!${POPUP}`, 5000));
    await page.close();
  });

  it('at 360 and 375 px: the read-only mark only for screen readers, the title truncated, nothing overflows sideways', T, async () => {
    const page = await open();
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 720, deviceScaleFactor: 1, mobile: false });
    assert.ok(await page.waitFor('innerWidth === 360', 5000));
    const narrow = await page.evaluate(`(() => {
      const shown = e => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
      const header = ${BAR};
      const main = ${MAIN};
      const title = ${TITLE};
      const label = title.querySelector('span');
      const readOnly = document.querySelector('[data-shell-snapshot-readonly]');
      return {
        pageWidth: document.documentElement.scrollWidth,
        headerOverflow: header.scrollWidth - header.clientWidth,
        rightmost: Math.max(...[...header.querySelectorAll('*')].filter(shown).map(e => e.getBoundingClientRect().right)),
        titleTruncated: label.scrollWidth > label.clientWidth,
        titleBeforeMain: title.getBoundingClientRect().right <= main.getBoundingClientRect().left,
        mainWidth: main.getBoundingClientRect().width,
        mainName: main.textContent.trim(),
        readOnlyWidth: readOnly.getBoundingClientRect().width,
        readOnlyName: readOnly.textContent.trim(),
        brandWidth: document.querySelector('[data-shell-snapshot-brand]').getBoundingClientRect().width,
        controls: ${CONTROLS},
      };
    })()`);
    assert.equal(narrow.pageWidth, 360);
    assert.ok(narrow.headerOverflow <= 0, `the bar overflows by ${narrow.headerOverflow}px`);
    assert.ok(narrow.rightmost <= 360, `something ends at ${narrow.rightmost}px`);
    assert.ok(narrow.titleTruncated, 'the title truncates');
    assert.ok(narrow.titleBeforeMain, 'and stops before the main action');
    assert.ok(narrow.mainWidth <= 34, `the main action is an icon (${narrow.mainWidth}px)`);
    assert.equal(narrow.mainName, 'Make a copy', 'and keeps its name');
    assert.ok(narrow.readOnlyWidth <= 1, `the read-only mark is visually hidden (${narrow.readOnlyWidth}px)`);
    assert.equal(narrow.readOnlyName, 'Read-only', 'and still read out');
    assert.equal(narrow.brandWidth, 32);
    assert.deepEqual(narrow.controls, ['Open Artifacts', TITLE_TEXT, 'Make a copy']);
    await shots(page, 'snapshot-360.png');
    // The menu opens inside the narrow screen.
    await clickOn(page, TRIGGER, 'the title');
    assert.ok(await page.waitFor(`document.querySelectorAll('[role=menuitem]').length === 3`, 5000));
    const popup = await page.evaluate(`(() => { const r = ${POPUP}.getBoundingClientRect(); return { left: r.left, right: r.right }; })()`);
    assert.ok(popup.left >= 0 && popup.right <= 360, `the menu fits: ${JSON.stringify(popup)}`);
    await new Promise(r => setTimeout(r, 200)); // the menu fades in
    await shots(page, 'snapshot-360-menu.png');
    await page.press('Escape');
    assert.ok(await page.waitFor(`!${POPUP}`, 5000));
    // And at 375 px, a common phone width.
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 375, height: 720, deviceScaleFactor: 1, mobile: false });
    assert.ok(await page.waitFor('innerWidth === 375', 5000));
    assert.ok(await page.evaluate(`${BAR}.scrollWidth <= ${BAR}.clientWidth && document.documentElement.scrollWidth === 375`), 'nothing overflows at 375 px');
    await clickOn(page, TRIGGER, 'the title');
    assert.ok(await page.waitFor(`document.querySelectorAll('[role=menuitem]').length === 3`, 5000));
    await new Promise(r => setTimeout(r, 200));
    await shots(page, 'snapshot-375-menu.png');
    await page.press('Escape');
    assert.ok(await page.waitFor(`!${POPUP}`, 5000));
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 720, deviceScaleFactor: 1, mobile: false });
    await page.colorScheme('dark');
    await new Promise(r => setTimeout(r, 300));
    await shots(page, 'snapshot-360-dark.png');
    await page.colorScheme('');
    await page.close();
  });

  it('in dark mode the bar is dark', T, async () => {
    const page = await open();
    await page.colorScheme('dark');
    const lightness = "(() => { const [r, g, b] = getComputedStyle(document.querySelector('header')).backgroundColor.match(/\\d+(\\.\\d+)?/g).map(Number); return (r + g + b) / 3; })()";
    assert.ok(await page.waitFor(`${lightness} < 80`, 5000), 'a dark bar');
    // The title button's colour eases over.
    const text = "(() => { const [r, g, b] = getComputedStyle(document.querySelector('[data-shell-title]')).color.match(/\\d+/g).map(Number); return (r + g + b) / 3; })()";
    assert.ok(await page.waitFor(`${text} > 180`, 5000), `light text on it (${await page.evaluate(text)})`);
    await shots(page, 'snapshot-dark.png');
    await page.colorScheme('');
    await page.close();
  });

  it('with nothing but the flag: the title as plain text and the read-only mark', T, async () => {
    const page = await open('?bare=1');
    const bare = await page.evaluate(`({
      title: (e => e && { tag: e.tagName, text: e.textContent.trim(), icon: !!e.querySelector('svg') })(${TITLE}),
      readOnly: document.querySelector('[data-shell-snapshot-readonly]')?.textContent,
      brand: !!document.querySelector('[data-shell-snapshot-brand]'),
      menu: !!${TRIGGER},
      updated: !!document.querySelector('[data-shell-snapshot-updated]'),
      main: !!${MAIN},
      controls: ${CONTROLS},
    })`);
    assert.deepEqual(bare, { title: { tag: 'SPAN', text: TITLE_TEXT, icon: false }, readOnly: 'Read-only', brand: false, menu: false, updated: false, main: false, controls: [] });
    await shots(page, 'snapshot-bare.png');
    await page.close();
  });

  it('a docs artifact keeps the shorter bar', T, async () => {
    const page = await open('?type=docs');
    assert.equal(await page.evaluate(`${BAR}.getBoundingClientRect().height`), 40);
    await page.close();
  });
});

// The build reads the Shell's sources from this checkout.
assert.ok(fs.existsSync(path.join(repoRoot, 'packages', 'shell', 'src', 'shell', 'App.tsx')));
