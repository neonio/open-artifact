// End-to-end test of a built-in editor asking the person's model (the editor runtime's `sample`), in Chrome: a real
// daemon (in this process, from source, in a temporary home) with one model source, a fake model server, and a Sheets
// artifact made the way an agent makes one.
//
// The whole path runs: the Sheets editor's `use("sample")`, the Shell's broker, the type server's `_api/sample`
// stream, the daemon's Type API (`runtime: 'editor'`), the model gateway, the fake. The person opens a cell's menu,
// types what they want, picks "Suggest tools", allows the source in the Shell's consent dialog, and the tool the
// model named is offered in the menu; the Shell's badge counts the call. The person takes it by Enter (the cell turns
// bold), then in a second cell asks again (no dialog now) and takes it by a click.
//
// OA_E2E_SHOTS=<folder> saves screenshots of the steps a person sees (01-menu-typed.png, 02-consent.png,
// 03-tools-suggested.png, 04-applied.png).
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { cli } from './lib/cli.mjs';
import { byText, clickOn } from './lib/host-page.mjs';
import { browserOff, install, removeTmp, repoRoot, tmpDir, typePath } from './lib/target.mjs';

const T = { timeout: 120000 };
const TYPE = 'sheets';
const KEY = 'sk-e2e-sheets-6c1f0a9e2d';
const WORDS = 'make the total stand out in heavy type';
const shots = screenshots();

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  if (!fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'shell', 'index.html'))) return 'the Shell is not built (npm run build)';
  return fs.existsSync(path.join(typePath(TYPE), 'scripts', 'editors', 'sheets', 'index.html')) ? false : `${TYPE} is not built (npm run build)`;
}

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

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 15000, what = 'a condition') {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

/** The text a model request asks with (every message's text, joined). */
const promptOf = body =>
  (body?.messages ?? [])
    .map(m => (typeof m.content === 'string' ? m.content : (m.content ?? []).map(p => p.text ?? '').join('')))
    .join('\n');

describe('a built-in editor asks a model (Sheets, sample)', { skip: skip() }, () => {
  const ctx = { grantAsks: [] };
  /** In the sheet page's own frame. */
  const IN_SHEET = "!!document.querySelector('[role=grid]')";
  const inSheet = async (page, expression) => (await page.evaluateAll(`(${IN_SHEET}) ? (${expression}) : undefined`).catch(() => [])).find(v => v !== undefined && v !== null);
  const STILL = "!document.querySelector('[data-starting-style], [data-ending-style]') && document.getAnimations().every(a => a.playState !== 'running')";
  const cellWith = text => `[...document.querySelectorAll('[role=gridcell]')].find(cell => cell.textContent === ${JSON.stringify(text)})`;
  const menuItem = label => `[...document.querySelectorAll('[role^=menuitem]')].find(item => item.textContent.trim() === ${JSON.stringify(label)})`;
  /** A row of the menu by the start of its text (a tool's row ends with its shortcut). */
  const menuItemStarting = label => `[...document.querySelectorAll('[role^=menuitem]')].find(item => item.getBoundingClientRect().width > 0 && item.textContent.trim().startsWith(${JSON.stringify(label)}))`;

  const fontWeightOf = text => `Number(getComputedStyle(${cellWith(text)}).fontWeight)`;
  /** Where an element of the sheet page is on the tab, without asking whether something covers it. */
  async function placeOf(page, selector) {
    const rects = await page.evaluateAll(`(() => {
      if (${IN_SHEET}) { const r = (${selector})?.getBoundingClientRect(); return { sheet: r?.width ? [r.x + r.width / 2, r.y + r.height / 2] : null }; }
      const f = document.querySelector('iframe'); if (!f) return undefined;
      const r = f.getBoundingClientRect(); return { frame: [r.x + f.clientLeft, r.y + f.clientTop] };
    })()`);
    const inner = rects.find(r => r && 'sheet' in r)?.sheet;
    return inner ? rects.filter(r => r?.frame).reduce(([x, y], f) => [x + f.frame[0], y + f.frame[1]], inner) : null;
  }
  /**
   * Where an element of the sheet page is on the tab: its centre in the sheet's frame, moved by each frame that holds
   * it (one iframe in each frame above it). Null while it is not there, is covered, or still moves.
   */
  async function pointOf(page, selector) {
    const rects = await page.evaluateAll(`(() => {
      if (${IN_SHEET}) {
        const el = ${selector}; const r = el?.getBoundingClientRect();
        if (!r?.width) return { sheet: null };
        const x = r.x + r.width / 2, y = r.y + r.height / 2, hit = document.elementFromPoint(x, y);
        return { sheet: hit && (hit === el || el.contains(hit)) ? [x, y] : null };
      }
      const f = document.querySelector('iframe'); if (!f) return undefined;
      const r = f.getBoundingClientRect(); return { frame: [r.x + f.clientLeft, r.y + f.clientTop] };
    })()`);
    const inner = rects.find(r => r && 'sheet' in r)?.sheet;
    if (!inner) return null;
    return rects.filter(r => r?.frame).reduce(([x, y], f) => [x + f.frame[0], y + f.frame[1]], inner);
  }
  /** Clicks an element of the sheet page with the real mouse, once it holds still and nothing covers it. */
  async function clickSheet(page, selector, { right = false } = {}) {
    let was = null;
    const at = await until(async () => {
      const now = await pointOf(page, selector);
      const steady = now && was && now[0] === was[0] && now[1] === was[1];
      was = now;
      return steady ? now : null;
    }, 10000, `${selector} to hold still`);
    if (right) await page.rightClick(...at);
    else await page.click(...at);
  }

  before(async () => {
    const tmp = tmpDir('sheets-sample');
    const workspace = path.join(tmp, 'workspace');
    fs.mkdirSync(workspace, { recursive: true });
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION']) delete process.env[name];
    Object.assign(process.env, {
      HOME: path.join(tmp, 'user-home'),
      OPEN_ARTIFACTS_HOME: path.join(tmp, 'home'),
      OPEN_ARTIFACTS_USER_TYPES: path.join(tmp, 'types'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmp, 'servers'),
      OPEN_ARTIFACTS_BROWSER: 'none',
    });
    const { startFakeModel } = await import('../packages/model-gateway/testing/fake-model.ts');
    ctx.fake = await startFakeModel();
    // The source the person set up before; `harnessCli` finds no agent apps, so it is the only one offered.
    const { modelsFile, writeModels } = await import('../packages/daemon/src/models/config.ts');
    writeModels({ default: 'fake', providers: { fake: { kind: 'openai', baseUrl: ctx.fake.baseUrls.openai, apiKey: KEY, models: { default: 'fake-default', quick: 'fake-quick' } } } }, modelsFile());
    const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
    ctx.daemon = await startDaemon({ port: await freePort(), idleMs: 0, quiet: true, browse: null, builtinTypesDir: path.dirname(typePath(TYPE)), harnessCli: async () => [] });
    const libraryEvent = ctx.daemon.libraryEvent.bind(ctx.daemon);
    ctx.daemon.libraryEvent = event => {
      if (event.type === 'grant/ask') ctx.grantAsks.push(event);
      return libraryEvent(event);
    };
    const caller = { harness: 'dsh', session: 'e2e-sheets-sample', workspace };
    const made = await ctx.daemon.tools.call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/sheets', title: 'Budget', open: 'never' }, caller);
    assert.equal(made.error, undefined, JSON.stringify(made.error));
    ctx.id = ctx.daemon.store.require(made.url).id;
    ctx.root = ctx.daemon.store.require(ctx.id).root;
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_USER: 'E2E' });
    const rows = [['Item', 'Cost'], ['Rent', 1200], ['Food', 300], ['Total', '=SUM(B2:B3)']];
    const out = await ctx.cli.json(['update', ctx.root, JSON.stringify({ kind: 'applyEdits', base: 1, edits: [{ kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows }] })]);
    assert.ok(out.revision >= 2, JSON.stringify(out));
    ctx.browser = await launch({ width: 1280, height: 800 });
  });

  after(async () => {
    await ctx.browser?.close();
    await ctx.daemon?.close();
    await ctx.fake?.close();
    removeTmp();
  });

  it('Suggest tools: the person allows their source, and takes the tool the model names by Enter and by click', T, async () => {
    const page = await ctx.browser.load(`${ctx.daemon.origin}/a/${ctx.id}`, { ready: `(${IN_SHEET}) && !!(${cellWith('Total')})`, settle: 500, ignore: [/favicon\.ico/] });
    await page.colorScheme('light');
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

    // The model answers with the id of the tool labelled Bold among those it is offered.
    ctx.fake.handle(request => {
      const prompt = promptOf(request.body);
      // The list itself is the last <commands> block (the instructions above it name the tag too).
      const commands = JSON.parse([...prompt.matchAll(/<commands>\n(\[[\s\S]*?\])\n<\/commands>/g)].at(-1)?.[1] ?? '[]');
      ctx.offered = commands;
      const bold = commands.find(c => c.label === 'Bold') ?? commands[0];
      return { text: JSON.stringify(bold ? [bold.id] : []) };
    });

    await clickSheet(page, cellWith('Total'));
    await clickSheet(page, cellWith('Total'), { right: true });
    await until(() => inSheet(page, "!!document.querySelector('[role=menu]')"), 5000, 'the cell menu to open');
    await until(() => inSheet(page, `document.activeElement?.matches('input, textarea')`), 5000, 'the menu’s field to have the focus');
    await page.type(WORDS);
    await until(() => inSheet(page, `!!(${menuItem('Suggest tools')})`), 10000, 'Suggest tools to be offered (sample is there)');
    assert.equal(ctx.grantAsks.length, 0, 'typing searches locally');
    await shots(page, '01-menu-typed.png');

    await clickSheet(page, menuItem('Suggest tools'));
    await page.cdp('Page.bringToFront', {});
    assert.ok(await page.waitFor(`window === window.top && document.querySelector('[data-grant-ask]') && ${STILL}`, 15000), 'the consent dialog opens in the Shell');
    assert.equal(ctx.grantAsks.length, 1);
    assert.equal(ctx.grantAsks[0].artifactId, ctx.id);
    assert.ok(ctx.grantAsks[0].choices.some(c => c.provider === 'fake'), JSON.stringify(ctx.grantAsks[0].choices));
    assert.match(await page.evaluate("document.querySelector('[role=dialog]').textContent"), /Budget wants to use an AI model/);
    // The configured source is the only one (no agent apps here), so it is picked already.
    const fakeRow = "[...document.querySelectorAll('[data-grant-ask] label')].find(l => l.textContent.trim().startsWith('OpenAI · 127.0.0.1'))";
    assert.ok(await page.waitFor(`window === window.top && ${STILL} && !!${fakeRow}?.querySelector('input:checked')`, 5000), 'the configured source is picked');
    await shots(page, '02-consent.png');

    await clickOn(page, byText('Allow this page'), 'Allow this page');
    assert.ok(await page.waitFor("window === window.top && !document.querySelector('[role=dialog]')", 10000), 'the consent dialog closes');
    await until(() => inSheet(page, `!!(${menuItemStarting('Bold')})`), 15000, 'the tool the model named to be offered');

    const request = ctx.fake.requests.findLast(r => r.protocol === 'openai');
    assert.equal(request.model, 'fake-quick', 'the quick model');
    assert.equal(request.headers.authorization, `Bearer ${KEY}`);
    assert.ok(promptOf(request.body).includes(WORDS), 'the words typed reach the model');
    assert.ok(ctx.offered.some(c => c.label === 'Bold'), 'Bold is among the tools offered');
    assert.ok(ctx.offered.every(c => Object.keys(c).sort().join() === 'id,label'), 'only built-in ids and labels are offered');
    assert.ok(await inSheet(page, `${fontWeightOf('Total')} < 700`), 'a reply alone does not change cells');

    // The Shell's badge counts the call: the source, and one call today.
    assert.ok(await page.waitFor("window === window.top && /OpenAI/.test(document.body.textContent) && /1 today/.test(document.body.textContent)", 5000), 'the Shell shows the call');
    await shots(page, '03-tools-suggested.png');

    // Enter takes the row Enter is on. The menu lets a fresh answer settle first (540 ms), so that an Enter already on
    // its way does not take a row the person has not seen; the focus is back in the menu's field after the dialog.
    assert.ok(await inSheet(page, `${menuItemStarting('Bold')}.classList.contains('sheet-row-under-enter')`), 'Enter is on Bold');
    await until(() => inSheet(page, "document.hasFocus() && document.activeElement?.matches('[role=menu] input')"), 5000, 'the menu’s field to regain focus');
    await sleep(700);
    await page.press('Enter');
    await until(() => inSheet(page, `${fontWeightOf('Total')} >= 700 && !document.querySelector('[role=menu]')`), 5000, 'Enter to make Total bold and close the menu');

    // A second cell, by the mouse: allowed now, so no dialog. A row that lands under a resting mouse waits for it to
    // move before it takes a click, and a click also waits for the answer to settle; the mouse moves onto the row the
    // way a person's does.
    await clickSheet(page, cellWith('Rent'));
    await clickSheet(page, cellWith('Rent'), { right: true });
    await until(() => inSheet(page, "!!document.querySelector('[role=menu]')"), 5000, 'the cell menu to open again');
    await until(() => inSheet(page, `document.activeElement?.matches('input, textarea')`), 5000, 'the menu’s field to have the focus');
    await page.type(WORDS);
    await until(() => inSheet(page, `!!(${menuItem('Suggest tools')})`), 10000, 'Suggest tools to be offered again');
    await clickSheet(page, menuItem('Suggest tools'));
    await until(() => inSheet(page, `!!(${menuItemStarting('Bold')})`), 15000, 'the tool the model named to be offered again');
    assert.equal(ctx.grantAsks.length, 1, 'no second consent dialog');
    const at = await until(() => placeOf(page, menuItemStarting('Bold')), 5000, 'the Bold row’s place');
    for (const dx of [-40, -20, 0]) await page.hover(at[0] + dx, at[1]);
    await sleep(700);
    await clickSheet(page, menuItemStarting('Bold'));
    await until(() => inSheet(page, `${fontWeightOf('Rent')} >= 700 && !document.querySelector('[role=menu]')`), 5000, 'the click to make Rent bold and close the menu');
    assert.ok(await page.waitFor("window === window.top && /2 today/.test(document.body.textContent)", 5000), 'the Shell counts both calls');
    await shots(page, '04-applied.png');

    // Allowed for this artifact now: what the editor reads before a background ask says so.
    const state = await (await fetch(`${ctx.daemon.origin}/api/open-artifacts.type.sample.state?id=${ctx.id}`, { headers: { authorization: `Bearer ${ctx.daemon.typeToken(TYPE)}` } })).json();
    assert.deepEqual(state, { state: 'granted' });
  });
});
