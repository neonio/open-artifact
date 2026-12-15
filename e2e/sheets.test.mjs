// End-to-end tests of the sheets type: update and read on a folder with no server (a read there is refused, a
// first update makes the Sheet), refusals as JSON on stderr, check, export to Excel and CSV, then open: the page shows the workbook, an
// update sent while it is open reaches it at once, a chart made with batch is drawn in its frame, comments, and stop.
// In the page as a person uses it: an interactive tab's controls, its defaults kept and brought back, and the keys in and
// out of it; a link to cells and a walkthrough from the agent; a page opened again on an edited workbook, a copy, and a
// value cleared from a drawn row; columns of a table dragged and undone; a pivot table and its aggregate; saved views,
// kept over a reload, updated after their sort was left out; undo of a sort of one's own; and a connected table whose
// rows the agent fetches when the owner asks, and whose failed refresh tells its reason. Comment marks drawn on the
// cells with the shared annotation tools: what is stored and sent, and where the marks land at another zoom or scroll.
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { inflateSync } from 'node:zlib';
import { expectStatus, postJson, until } from './lib/http.mjs';
import { after, before, describe, it } from 'node:test';
import { launch, screenshots } from './lib/browser.mjs';
import { cli } from './lib/cli.mjs';
import { checkCanvasPinch, pinchOver, textIn } from './lib/editor.mjs';
import { browserOff, install, removeTmp, tmpDir, typePath } from './lib/target.mjs';
import { assertClearStart, assertMarkInHeader, drawnAt, pressLandsOn } from './lib/annotate-drawing.mjs';
import { walkAnnotateKeys } from './lib/annotate-keys.mjs';

const T = { timeout: 90000 };
const TYPE = 'sheets';

function skip() {
  const dir = typePath(TYPE);
  if (!fs.existsSync(path.join(dir, 'SKILL.md'))) return `${TYPE} is not in ${dir}`;
  const missing = ['scripts/cli.mjs', 'scripts/sheets.wasm', 'scripts/editors/sheets/index.html', 'scripts/editors/sheets/assets/chart-frame.txt', 'scripts/editors/sheets/assets/interactive-frame.txt'].filter(f => !fs.existsSync(path.join(dir, f)));
  return missing.length ? `${TYPE} is not built (npm run build): no ${missing.join(', ')}` : false;
}

const edits = (base, list) => JSON.stringify({ kind: 'applyEdits', base, edits: list });
const refusalOf = out => JSON.parse(out.stderr.trim().split('\n').pop()).data.refusal;
const formulaBar = `document.querySelector('textarea[aria-label="Formula bar"]')`;

describe(TYPE, { skip: skip() }, () => {
  const ctx = {};

  before(() => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, {
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('sheets-state'), 'state'),
      HOME: tmpDir('sheets-home'),
      OPEN_ARTIFACTS_USER: 'E2E',
    });
    ctx.root = path.join(tmpDir('sheets-root'), 'budget');
    fs.mkdirSync(ctx.root, { recursive: true });
  });

  after(async () => {
    await ctx.browserPromise?.then(b => b.close()).catch(() => {});
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('a read on a folder with no Sheet says to start it with an update', T, async () => {
    const out = await ctx.cli.run(['read', ctx.root]);
    assert.notEqual(out.code, 0);
    assert.match(out.stdout + out.stderr, /NOT_A_SHEET/);
    assert.ok(!fs.existsSync(path.join(ctx.root, 'sheet')));
  });

  it('a first update makes a Sheet of one blank sheet, Sheet1, and applies its edits to it', T, async () => {
    const out = await ctx.cli.json(['update', ctx.root, edits(1, [
      { kind: 'renameSheet', sheet: 'Sheet1', name: 'Budget' },
      { kind: 'writeCells', sheet: 'Budget', topLeft: 'A1', rows: [['Item', 'Cost'], ['Rent', 1200], ['Food', 300], ['Total', '=SUM(B2:B3)']] },
    ])]);
    assert.equal(out.revision, 2);
    assert.ok(fs.existsSync(path.join(ctx.root, 'sheet', 'sheet.json')));
    const info = await ctx.cli.json(['info', ctx.root, '--json']);
    assert.deepEqual([info.revision, info.title], [2, 'Untitled sheet']);
    const sheets = await ctx.cli.json(['read', ctx.root]);
    assert.deepEqual(sheets.sheets.map(s => s.name), ['Budget']);
  });

  it('read gives what cells hold: values, and formulas with what they work out to', T, async () => {
    const cells = await ctx.cli.json(['read', ctx.root, JSON.stringify({ kind: 'readCells', sheet: 'Budget', range: 'A1:B4' })]);
    assert.deepEqual(cells.rows['2'], ['Rent', 1200]);
    assert.deepEqual(cells.rows['4'], ['Total', { formula: '=SUM(B2:B3)', value: 1500 }]);
  });

  // openartifactsai/open-artifacts#17: the page shows a formula with many words of its own to the person before pasting it
  // (toBeShownFirst, and more than 50 such texts refuse); an agent's writeCells shows nothing first.
  it('writeCells takes formulas with many words of their own, in any script, and more than 50 of them at once', T, async () => {
    const root = path.join(tmpDir('sheets-long-texts'), 'orders');
    fs.mkdirSync(root, { recursive: true });
    const summary = '="数据区间 "&TEXT(MIN(A:A),"yyyy-mm-dd")&" 至 "&TEXT(MAX(A:A),"yyyy-mm-dd")&" · 共 "&C1&" 笔订单"';
    const cjk = '=IF(C1>=40,"高毛利核心产品线","常规需优化产品线")';
    const ascii = '=IF(C1>=40,"a high margin core product line","a regular line to optimize")';
    const many = Array.from({ length: 60 }, (_, i) => [`=IF(C1>=40,"第${i + 1}组高毛利核心产品线","常规需优化产品线")`]);
    const out = await ctx.cli.run(['update', root, edits(1, [
      { kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows: [[{ date: '2026-01-05' }, summary, 42], [{ date: '2026-03-31' }, cjk, null], [null, ascii, null]] },
      { kind: 'writeCells', sheet: 'Sheet1', topLeft: 'E1', rows: many },
    ])]);
    assert.equal(out.code, 0, out.stderr);
    assert.equal(JSON.parse(out.stdout).revision, 2);
    const cells = await ctx.cli.json(['read', root, JSON.stringify({ kind: 'readCells', sheet: 'Sheet1', range: 'B1:B3' })]);
    assert.deepEqual(cells.rows, {
      1: [{ formula: summary, value: '数据区间 2026-01-05 至 2026-03-31 · 共 42 笔订单' }],
      2: [{ formula: cjk, value: '高毛利核心产品线' }],
      3: [{ formula: ascii, value: 'a high margin core product line' }],
    });
    const last = await ctx.cli.json(['read', root, JSON.stringify({ kind: 'readCells', sheet: 'Sheet1', range: 'E60' })]);
    assert.deepEqual(last.rows, { 60: [{ formula: many[59][0], value: '第60组高毛利核心产品线' }] });
  });

  it('formats go in and read back as formatCells takes them', T, async () => {
    await ctx.cli.json(['update', ctx.root, edits(2, [{ kind: 'formatCells', sheet: 'Budget', ranges: ['B2:B4'], format: { numberFormat: { pattern: '$#,##0.00' } } }])]);
    const read = await ctx.cli.json(['read', ctx.root, JSON.stringify({ kind: 'readCellFormats', sheet: 'Budget', range: 'B2:B4' })]);
    assert.ok(read.formats.some(f => f.format.numberFormat?.pattern === '$#,##0.00'), JSON.stringify(read));
  });

  it('a stale base, an unknown edit and an unknown key are refused with JSON on stderr, writing nothing', T, async () => {
    const stale = await ctx.cli.run(['update', ctx.root, edits(1, [{ kind: 'addSheet', name: 'Late' }])]);
    assert.equal(stale.code, 1);
    assert.equal(refusalOf(stale), 'baseIsNotTheRevision');
    const unknown = await ctx.cli.run(['update', ctx.root, edits(3, [{ kind: 'paintCells', sheet: 'Budget' }])]);
    assert.equal(unknown.code, 1);
    assert.equal(refusalOf(unknown), 'unreadableEdit');
    const extra = await ctx.cli.run(['update', ctx.root, edits(3, [{ kind: 'addSheet', name: 'X', color: 'red' }])]);
    assert.equal(extra.code, 1);
    const info = await ctx.cli.json(['info', ctx.root, '--json']);
    assert.equal(info.revision, 3);
  });

  it('check passes the Sheet', T, async () => {
    const out = await ctx.cli.json(['check', ctx.root, '--json']);
    assert.equal(out.type, TYPE);
    assert.deepEqual(out.findings, []);
  });

  it('export writes an Excel file and a CSV of one sheet with the worked-out values', T, async () => {
    const xlsx = await ctx.cli.json(['export', ctx.root]);
    assert.match(xlsx.file, /\.xlsx$/);
    assert.equal(fs.readFileSync(xlsx.file).subarray(0, 2).toString(), 'PK');
    const csv = await ctx.cli.json(['export', ctx.root, '--csv', '--sheet', 'Budget']);
    assert.equal(fs.readFileSync(csv.file, 'utf8').trim().split(/\r?\n/).join('|'), 'Item,Cost|Rent,"$1,200.00"|Food,$300.00|Total,"$1,500.00"');
  });

  // Export of a Sheet with protection and defaults says in words what Excel loses, never the engine's codes; and a name
  // whose cells were deleted reads with no range (null), not "#REF!", in readSheets.
  it('export names what a protection and defaults lose in words, and a name of deleted cells has no range', T, async () => {
    const root = path.join(tmpDir('sheets-names'), 'prices');
    fs.mkdirSync(root, { recursive: true });
    await ctx.cli.json(['update', root, edits(1, [
      { kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows: [['Item', 'Price'], ['Tea', 4], ['Cake', 6]] },
      { kind: 'setNamedRange', name: 'Prices', range: 'Sheet1!B2:B3' },
      { kind: 'writeCells', sheet: 'Sheet1', topLeft: 'D1', rows: [['=SUM(Prices)']] },
      { kind: 'saveAsDefaults', sheet: 'Sheet1', ranges: ['B2:B3'] },
      { kind: 'setLimits', sheet: 'Sheet1', ranges: ['B2:B3'], minimum: 0, maximum: 50 },
      { kind: 'setProtection', sheet: 'Sheet1', protection: { range: 'A1:B1' } },
    ])]);
    const named = await ctx.cli.json(['read', root]);
    assert.deepEqual(named.namedRanges, [{ name: 'Prices', range: 'Sheet1!B2:B3' }]);
    const read = await ctx.cli.json(['read', root, JSON.stringify({ kind: 'readCells', sheet: 'Sheet1', range: 'B2:B3' })]);
    assert.deepEqual(read.defaults, [{ address: 'B2', default: 4 }, { address: 'B3', default: 6 }]);
    assert.deepEqual(read.limits, [{ ranges: ['B2:B3'], minimum: 0, maximum: 50 }]);
    const exported = await ctx.cli.json(['export', root]);
    assert.ok(exported.notCarriedOver.includes('Cells can’t be reset to their defaults.'), JSON.stringify(exported.notCarriedOver));
    assert.ok(exported.notCarriedOver.some(words => /anyone who opens the file can unlock them/.test(words)), JSON.stringify(exported.notCarriedOver));
    for (const words of exported.notCarriedOver) assert.match(words, /\s/, `an engine code reached the agent: ${words}`);
    const dropPrices = [{ kind: 'deleteColumns', sheet: 'Sheet1', columns: 'B' }];
    const guarded = await ctx.cli.run(['update', root, edits(2, dropPrices)]);
    assert.equal(guarded.code, 1);
    assert.equal(refusalOf(guarded), 'linesProtected');
    await ctx.cli.json(['update', root, JSON.stringify({ kind: 'applyEdits', base: 2, edits: dropPrices, changesProtectedCells: true })]);
    const sheets = await ctx.cli.json(['read', root]);
    assert.deepEqual(sheets.namedRanges, [{ name: 'Prices', range: null }]);
  });

  it('open serves the page, and an update while it is open reaches it at once', T, async () => {
    const opened = await ctx.cli.json(['open', ctx.root, '--json']);
    assert.equal(opened.type, TYPE);
    const again = await ctx.cli.json(['open', ctx.root, '--json']);
    assert.equal(again.url, opened.url, 'open again gave another address');
    const response = await fetch(opened.url);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /__OPEN_ARTIFACTS_BOOT__/);
    if (browserOff) return;
    ctx.browserPromise ??= launch();
    const page = await (await ctx.browserPromise).load(opened.url, { ready: `document.querySelector('[role=grid][aria-label="Budget"]') !== null && ${formulaBar}?.value === 'Item'`, settle: 800, ignore: [/\/favicon\.ico$/] });
    try {
      assert.ok(await page.waitFor(`${formulaBar}?.value === 'Item'`, 1000), 'the page does not show Budget with A1 selected');
      await ctx.cli.json(['update', ctx.root, edits(3, [{ kind: 'writeCells', sheet: 'Budget', topLeft: 'A1', rows: [['Line']] }])]);
      assert.ok(await page.waitFor(`${formulaBar}?.value === 'Line'`, 10000), 'the open page did not get the update');
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      assert.ok(await page.waitFor(`(() => {
        const picker = document.querySelector('[aria-label="All sheets"]')?.getBoundingClientRect();
        const tab = document.querySelector('[role="tab"]')?.getBoundingClientRect();
        return picker?.width === 52 && picker.height === 32 && tab?.height === 32;
      })()`), 'the sheet picker and tabs should use the touch layout');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('a chart made with batch is drawn in its sandboxed frame on the open page', T, async () => {
    const code = "export default () => <sheet.Visualize data-component='costs' sources={{rows:{kind:'ref', ref:'input/rows', adapter:{kind:'cells'}}, chartSize:{kind:'data', data:[{width:320, height:200}]}}}>{({rows, chartSize}) => { const {width, height} = chartSize.at(0); const body = rows.slice(1).filter(r => typeof r.at(1).value === 'number'); const most = Math.max(1, ...body.map(r => r.at(1).value)); const band = width / Math.max(1, body.length); return <svg width='320' height='200' viewBox={`0 0 ${width} ${height}`} role='img' aria-label='Costs'>{body.map((r, i) => <Tooltip key={i} content={r.at(0).text} detail={r.at(1).text}><rect x={i * band + 4} y={height - height * r.at(1).value / most} width={band - 8} height={height * r.at(1).value / most} fill='var(--chart-categorical-1)'/></Tooltip>)}</svg>; }}</sheet.Visualize>;";
    const file = path.join(tmpDir('sheets-chart'), 'chart.json');
    fs.writeFileSync(file, JSON.stringify([
      { $lid: 'w', verb: 'create', payload: { code } },
      { verb: 'update', payload: { kind: 'applyEdits', base: 4, edits: [{ kind: 'addChart', chart: { name: 'Costs', caption: '', widget: '$lid:w', inputs: [{ name: 'rows', cells: { sheet: 'Budget', range: 'A1:B3' } }], sheet: 'Budget', topLeft: 'D1', widthInPixels: 320, heightInPixels: 200 } }] } },
    ]));
    const out = await ctx.cli.json(['batch', ctx.root, file]);
    assert.equal(out.acks[0].outcome, 'published', JSON.stringify(out));
    assert.equal(out.acks[1].data.revision, 5);
    const charts = await ctx.cli.json(['read', ctx.root, JSON.stringify({ kind: 'readCharts', sheet: 'Budget' })]);
    assert.equal(charts.charts.length, 1);
    if (browserOff) return;
    const opened = await ctx.cli.json(['open', ctx.root, '--json']);
    ctx.browserPromise ??= launch();
    const page = await (await ctx.browserPromise).load(opened.url, { ready: `document.querySelector('[role=grid][aria-label="Budget"]') !== null`, settle: 800, ignore: [/\/favicon\.ico$/] });
    try {
      assert.ok(await page.waitFor(`document.querySelector('iframe.sheet-chart-frame[data-is-on-show="true"]') !== null`, 20000), 'the chart was not drawn');
      assert.equal((await page.evaluateAll(`document.querySelector('iframe.sheet-chart-frame')?.getAttribute('sandbox')`)).find(Boolean), 'allow-scripts');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('hands an Excel upload to a listening agent and removes a declined upload', T, async () => {
    const root = tmpDir('sheets-import');
    const opened = await ctx.cli.json(['open', root, '--type', 'sheets', '--json']);
    await ctx.cli.json(['update', root, edits(1, [{ kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows: [['Costs'], [24]] }])]);
    const exported = await ctx.cli.json(['export', root]);
    const bytes = fs.readFileSync(exported.file);
    const upload = async () => {
      const response = await fetch(new URL('_api/sheet/import?name=Costs.xlsx', opened.url), { method: 'POST', body: bytes });
      assert.equal(response.status, 200);
      return response.json();
    };
    const declined = await upload();
    assert.equal(declined.sentToAgent, false);
    assert.equal(fs.existsSync(path.join(root, declined.path)), false);
    const waiter = await ctx.cli.start(['wait', root, '--timeout', '12'], { firstLine: false });
    try {
      assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting'))));
      const reply = await upload();
      assert.equal(reply.sentToAgent, true);
      assert.deepEqual(fs.readFileSync(path.join(root, reply.path)), bytes);
      assert.equal((await waiter.exited).code, 0);
      assert.match(waiter.stdout(), /sheet\/imports\/Costs\.xlsx/);
    } finally { waiter.child.kill(); }
  });

  it('publishes the selected cell to the agent, and follows a guest editing over HTTP', {
    ...T, skip: browserOff || !Object.values(os.networkInterfaces()).flat().some(nic => nic?.family === 'IPv4' && !nic.internal),
  }, async () => {
    const root = path.join(tmpDir('sheets-coedit'), 'book');
    const opened = await ctx.cli.json(['open', root, '--type', 'sheets', '--json']);
    const browser = await (ctx.browserPromise ??= launch());
    const grid = "document.querySelector('[role=gridcell]')";
    const owner = await browser.load(opened.url, { ready: grid, ignore: [/\/favicon\.ico$/] });
    let guest;
    const frame = "document.querySelector('iframe[name=open-artifacts-shell]')";
    const click = async (page, expr, inSheet = true) => {
      assert.ok(await page.waitFor(expr, 8000), expr);
      const point = await page.evaluate(`(() => {
        const frame = ${frame};
        const element = (document => ${expr})(${inSheet ? 'frame.contentDocument' : 'document'});
        const box = element.getBoundingClientRect(), offset = frame.getBoundingClientRect();
        return [box.x + box.width/2 + ${inSheet ? 'offset.x' : '0'}, box.y + box.height/2 + ${inSheet ? 'offset.y' : '0'}];
      })()`);
      await page.click(...point);
    };
    try {
      await click(owner, "document.querySelector('button[aria-label=Share]')", false);
      await click(owner, "document.querySelector('[aria-label=\"General access\"]')", false);
      await click(owner, "[...document.querySelectorAll('[data-share-menu] [role^=menuitem]')].find(el => el.textContent.includes('Anyone on your network'))", false);
      assert.ok(await owner.waitFor("document.querySelector('[data-share-dot]')"));
      const { links } = await (await fetch(new URL('_api/frame/share', opened.url))).json();
      await owner.press('Escape');
      guest = await browser.load(links.editor.url, { ready: 'document.querySelector("form input[name=name]")', ignore: [/\/favicon\.ico$/] });
      await guest.evaluate(`(() => { const form = document.querySelector('form'); form.elements.name.value = 'Sheet guest'; form.submit() })()`);
      assert.ok(await guest.waitFor("document.querySelector('iframe[name=open-artifacts-shell]')"));
      assert.equal(await guest.evaluate("fetch('_api/frame/share').then(r => r.status)"), 403);
      await click(guest, grid);
      await guest.type('Guest edit');
      await guest.press('Enter');
      assert.ok(await until(async () => {
        const answer = await ctx.cli.json(['read', root, JSON.stringify({ kind: 'readCells', sheet: 'Sheet1', range: 'A1' })]);
        return answer.rows[1]?.[0] === 'Guest edit';
      }), 'guest edit was not saved');
      for (let i = 0; i < 64; i++) await guest.press('ArrowDown');
      await owner.press('Escape');
      await click(owner, grid);
      await owner.press('ArrowRight');
      assert.ok(await until(async () => (await ctx.cli.json(['context', root, '--json'])).context?.activeCell === 'B1'), 'owner selection was not published');
      const row66 = "[...document.querySelectorAll('[role=rowheader]')].some(el => el.textContent.trim() === '66')";
      assert.ok(!(await owner.evaluateAll(row66)).includes(true));
      await click(owner, `document.querySelector('.sheet-peers-overlay [aria-label^="People here"]')`);
      await click(owner, `document.querySelector('[aria-label="Follow Sheet guest"]:not(:disabled)')`);
      assert.ok(await owner.waitFor(row66, 5000), 'following did not scroll to the guest');
      const note = "document.querySelector('.sheet-peers-overlay [role=status]')";
      assert.ok(await owner.waitFor(note + "?.textContent.includes('Following Sheet guest')"));
      await owner.press('Escape');
      assert.ok(await owner.waitFor("document.querySelector('[role=grid]') && " + note + ' === null'));
      assert.deepEqual(owner.problems, []);
    } finally {
      await guest?.close();
      await owner.close();
      await ctx.cli.json(['share', root, '--off', '--json']);
    }
  });

  it('takes a snapshot after the workbook is visible without changing the active selection', { ...T, skip: browserOff }, async () => {
    const { createTypeServer } = await import('../packages/type-server/src/server.ts');
    const root = tmpDir('sheets-snapshot');
    await ctx.cli.json(['update', root, edits(1, [{ kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows: [['Snapshot cell']] }])]);
    const secret = 'sheet-camera-test';
    const server = createTypeServer({ assetsDir: path.join(typePath(TYPE), 'scripts'), types: [TYPE], secret, idleMs: 0, log: () => {} });
    try {
      await server.listen();
      const opened = await server.open({ root, type: TYPE });
      const context = path.join(root, '_agent', 'view-context.json');
      fs.mkdirSync(path.dirname(context), { recursive: true });
      const selection = JSON.stringify({ context: { activeCell: 'B2' } });
      fs.writeFileSync(context, selection);
      const response = await fetch(new URL('/__open-artifacts/actions/snapshot', opened.url), {
        method: 'POST', headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
        body: JSON.stringify({ id: opened.id, root, args: { width: 800, height: 600 } }),
      });
      const result = await response.json();
      assert.ok(response.ok, JSON.stringify(result));
      const png = fs.readFileSync(result.image);
      assert.equal(png.subarray(1, 4).toString(), 'PNG');
      assert.equal(png.readUInt32BE(16), 800);
      assert.equal(fs.readFileSync(context, 'utf8'), selection);
    } finally { await server.stop(); }
  });

  it('shares, downloads both formats and posts a cell comment through the global frame', { ...T, skip: browserOff }, async () => {
    const browser = await (ctx.browserPromise ??= launch());
    const overrides = {
      HOME: tmpDir('sheets-shell-home'),
      OPEN_ARTIFACTS_HOME: tmpDir('sheets-daemon'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('sheets-shell-state'),
      OPEN_ARTIFACTS_USER_TYPES: tmpDir('sheets-user-types'),
      OPEN_ARTIFACTS_BROWSER: 'none',
    };
    const previous = Object.fromEntries(Object.keys(overrides).map(key => [key, process.env[key]]));
    Object.assign(process.env, overrides);
    let daemon, shell;
    try {
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      const { api, readDaemon } = await import('../packages/daemon/src/client.ts');
      daemon = await startDaemon({ port: 0, quiet: true, idleMs: 0, builtinTypesDir: path.dirname(typePath(TYPE)) });
      const state = await readDaemon();
      const made = await api(state, 'tools.call', {
        name: 'Artifact', arguments: { action: 'publish', type_url: 'open-artifacts://type/sheets', title: 'Frame workbook' },
        caller: { harness: 'e2e', session: 'sheet-frame', workspace: tmpDir('sheets-workspace') },
      });
      assert.equal(made.error, undefined, JSON.stringify(made));
      const id = made.url.split('/').at(-1);
      const root = daemon.store.require(id).root;
      await ctx.cli.json(['update', root, edits(1, [{ kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows: [['Item', 'Price'], ['Book', 4]] }, { kind: 'addSheet', name: 'Archive' }])]);
      shell = await browser.load(state.url + '/a/' + id, { ready: "document.querySelector('[role=gridcell]')?.textContent === 'Item'" });
      const click = async expr => {
        assert.ok(await shell.waitFor(expr, 5000), expr + ' ' + await shell.evaluate('document.body.innerText'));
        const point = await shell.evaluate(`(() => { const r = (${expr}).getBoundingClientRect(); return [r.x+r.width/2, r.y+r.height/2] })()`);
        await shell.click(...point);
      };
      const share = "document.querySelector('button[aria-label=Share]')";
      const textButton = label => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
      await click(share);
      // The cards start closed: this network's is opened by its row.
      await click("document.querySelector('[data-share-card-toggle=local]')");
      await click("document.querySelector('[aria-label=\"General access\"]')");
      await click("[...document.querySelectorAll('[data-share-menu] [role^=menuitem]')].find(el => el.textContent.includes('Anyone on your network'))");
      assert.ok(await shell.waitFor("document.querySelector('[data-share-dot]')"), 'sharing was not enabled');
      await click("document.querySelector('[aria-label=\"General access\"]')");
      await click("[...document.querySelectorAll('[data-share-menu] [role^=menuitem]')].find(el => el.textContent.includes('Only this computer'))");
      assert.ok(await shell.waitFor("!document.querySelector('[data-share-dot]')"));
      // 2026-12-04: the Share tab grew taller than the room under the Share button, and the panel moved beside the
      // button over the sheet, then back under it when Export was picked: a click on an export row just after missed.
      const panelBox = `(() => { const panel = document.querySelector('[role=dialog][aria-label="Share this artifact"]'); const r = panel.getBoundingClientRect();
        return { side: panel.dataset.side, x: Math.round(r.x), y: Math.round(r.y), under: r.top >= (${share}).getBoundingClientRect().bottom }; })()`;
      const onShare = await shell.evaluate(panelBox);
      assert.deepEqual([onShare.side, onShare.under], ['bottom', true], 'the Share panel is not under its button: ' + JSON.stringify(onShare));
      await click(textButton('Export'));
      await new Promise(done => setTimeout(done, 200));
      const onExport = await shell.evaluate(panelBox);
      assert.deepEqual([onExport.x, onExport.y], [onShare.x, onShare.y], 'the Share panel moved when Export was picked');
      const downloads = path.join(overrides.HOME, 'Downloads');
      for (const [label, suffix] of [['Excel', '.xlsx'], ['CSV', '.csv']]) {
        if (label === 'CSV') await click(share);
        await click(textButton('Export'));
        await click(`document.querySelector('[data-export-row="${label}"]')`);
        const file = () => fs.existsSync(downloads) && fs.readdirSync(downloads).find(f => f.endsWith(suffix));
        assert.ok(await until(file), label + ' was not downloaded');
        const saved = path.join(downloads, file());
        if (label === 'CSV') assert.equal(fs.readFileSync(saved, 'utf8').trim(), 'Item,Price\r\nBook,4');
        else {
          const { execFileSync } = await import('node:child_process');
          const output = await ctx.cli.json(['export', root]);
          for (const part of ['xl/workbook.xml', 'xl/worksheets/sheet1.xml']) {
            const extract = file => execFileSync('unzip', ['-p', file, part], { encoding: 'utf8' });
            assert.equal(extract(saved), extract(output.file));
          }
        }
      }
      await click("document.querySelector('[data-comments-button] button[aria-label=\"Comment or mark\"]')");
      assert.ok(await shell.waitFor("document.documentElement.hasAttribute('data-comment-mode')"));
      const [offsetX, offsetY] = await shell.evaluate("(() => {const r = document.querySelector('iframe').getBoundingClientRect(); return [r.x, r.y]})()");
      const points = await shell.evaluateAll("(() => {const r = document.querySelector('[role=gridcell]')?.getBoundingClientRect(); return r && [r.x+r.width/2, r.y+r.height/2]})()");
      const [x, y] = points.find(Array.isArray);
      await shell.click(x + offsetX, y + offsetY);
      assert.ok(await shell.waitFor("[...document.querySelectorAll('[data-comments-layer]')].some(layer => layer.shadowRoot?.querySelector('[data-cds=CommentComposer] textarea'))", 5000));
      await shell.type('Check this price');
      await shell.press('Enter');
      assert.ok(await until(async () => (await ctx.cli.json(['comments', root, '--json'])).threads.some(thread =>
        thread.messages.some(m => m.text === 'Check this price') && thread.where.includes('A1'))), 'cell comment was not saved at A1');
      await shell.press('Escape');
      const nextTab = "[...document.querySelectorAll('[role=tab]')].find(tab => (tab.ariaLabel ?? '').includes('Archive') || tab.textContent.includes('Archive'))";
      assert.ok(await shell.waitFor(nextTab, 5000), JSON.stringify(await shell.evaluateAll("[...document.querySelectorAll('[role=tab]')].map(t => [t.textContent,t.ariaLabel])")));
      const originalHash = await shell.evaluate('location.hash');
      await shell.evaluateAll(nextTab + '?.click()');
      assert.ok(await until(async () => {
        const hash = await shell.evaluate('location.hash');
        return hash.startsWith('#page=') && hash !== originalHash;
      }), 'The frame address did not follow the selected sheet');
      const linked = await browser.load(await shell.evaluate('location.href'), { ready: "document.querySelector('[role=grid][aria-label=Archive]')" });
      try {
        assert.ok(await linked.waitFor("document.querySelector('[role=grid][aria-label=Archive]')"));
        assert.deepEqual(linked.problems, []);
      } finally { await linked.close(); }
      assert.deepEqual(shell.problems, []);
    } finally {
      await shell?.close();
      await daemon?.close();
      for (const [key, original] of Object.entries(previous)) {
        if (original === undefined) delete process.env[key];
        else process.env[key] = original;
      }
    }
  });

  // 2026-11-27: a comment begun on the cells is set aside on them while one on the whole workbook is written.
  it('writes a comment on the whole workbook from All comments, setting aside one begun on a cell until its mark is pressed', { ...T, skip: browserOff }, async () => {
    const browser = await (ctx.browserPromise ??= launch());
    const overrides = {
      HOME: tmpDir('sheets-whole-home'),
      OPEN_ARTIFACTS_HOME: tmpDir('sheets-whole-daemon'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('sheets-whole-state'),
      OPEN_ARTIFACTS_USER_TYPES: tmpDir('sheets-whole-types'),
      OPEN_ARTIFACTS_BROWSER: 'none',
    };
    const previous = Object.fromEntries(Object.keys(overrides).map(key => [key, process.env[key]]));
    Object.assign(process.env, overrides);
    let daemon, shell;
    try {
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      const { api, readDaemon } = await import('../packages/daemon/src/client.ts');
      daemon = await startDaemon({ port: 0, quiet: true, idleMs: 0, builtinTypesDir: path.dirname(typePath(TYPE)) });
      const state = await readDaemon();
      const made = await api(state, 'tools.call', {
        name: 'Artifact', arguments: { action: 'publish', type_url: 'open-artifacts://type/sheets', title: 'Whole workbook' },
        caller: { harness: 'e2e', session: 'sheet-whole', workspace: tmpDir('sheets-whole-workspace') },
      });
      assert.equal(made.error, undefined, JSON.stringify(made));
      const id = made.url.split('/').at(-1);
      const root = daemon.store.require(id).root;
      await ctx.cli.json(['update', root, edits(1, [{ kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows: [['Item', 'Price'], ['Book', 4]] }])]);
      shell = await browser.load(state.url + '/a/' + id, { ready: "document.querySelector('[role=gridcell]')?.textContent === 'Item'", ignore: [/\/favicon\.ico$/] });
      const click = async expr => {
        assert.ok(await shell.waitFor(expr, 5000), expr);
        const box = await shell.evaluate(`(${expr}).getBoundingClientRect().toJSON()`);
        await shell.click(box.x + box.width / 2, box.y + box.height / 2);
      };
      // In the sheet's frame: where something is, in the tab's pixels.
      const frameAt = async expr => {
        const [offsetX, offsetY] = await shell.evaluate("(() => {const r = document.querySelector('iframe').getBoundingClientRect(); return [r.x, r.y]})()");
        const [x, y] = (await shell.evaluateAll(`(() => { const r = (${expr})?.getBoundingClientRect(); return r && r.width ? [r.x + r.width / 2, r.y + r.height / 2] : null })()`)).find(Array.isArray);
        return [x + offsetX, y + offsetY];
      };
      const layers = selector => `[...document.querySelectorAll('[data-comments-layer]')].flatMap(layer => [...(layer.shadowRoot?.querySelectorAll(${JSON.stringify(selector)}) ?? [])])`;
      const panel = "document.querySelector('[data-comments-panel-layer]')?.shadowRoot?.querySelector('[data-comments-panel]')";
      const box = `${panel}?.querySelector('textarea[aria-label="Add a comment"]')`;
      const parked = "document.querySelector('[data-comment-corner=\"parked-draft\"]')";
      await click("document.querySelector('[data-comments-button] button[aria-label=\"Comment or mark\"]')");
      assert.ok(await shell.waitFor("document.documentElement.hasAttribute('data-comment-mode')"));
      await shell.click(...await frameAt("document.querySelector('[role=gridcell]')"));
      assert.ok(await shell.waitFor(`${layers('textarea')}.length === 1`, 5000), 'no composer on the cell');
      await shell.type('Check this price');
      // The panel's composer opens with nothing refused; the words wait on the cell's mark.
      await click("document.querySelector('button[aria-label=\"More comment options\"]')");
      await click("[...document.querySelectorAll('[role=menuitem]')].find(el => el.textContent.includes('Show all comments'))");
      assert.ok(await shell.waitFor(`${panel}?.querySelector('[data-comments-compose]')`, 5000), 'the panel has no Add comment');
      await shell.evaluateAll(`${panel}?.querySelector('[data-comments-compose]')?.click()`);
      assert.ok(await shell.waitFor(`${box} && ${box}.value === '' && ${parked} && ${layers('textarea')}.length === 0`, 5000), 'the comment on the cell was not set aside');
      assert.ok(!(await shell.evaluateAll(`!!${panel}?.querySelector('[data-comments-compose-refused]')`)).includes(true), 'the panel refused');
      assert.ok((await shell.evaluateAll(`${parked}?.getAttribute('title') ?? null`)).includes('Your draft comment'));
      // Set aside, it is not yet a comment the sheet's tab counts.
      const tabs = (await shell.evaluateAll("(tab => tab ? tab.getAttribute('aria-label') ?? '' : null)(document.querySelector('[data-sheet-tab]'))")).filter(label => label !== null);
      assert.ok(tabs.length > 0 && tabs.every(label => !/comment/i.test(label)), `the tab counts the comment set aside: ${tabs}`);
      await shell.evaluateAll(`${box}?.focus()`);
      await shell.type('The workbook adds up');
      await shell.press('Enter');
      const saved = async () => (await ctx.cli.json(['comments', root, '--json'])).threads.find(thread => thread.messages.some(m => m.text === 'The workbook adds up'));
      assert.ok(await until(saved, 10000), 'the comment on the whole workbook was not saved');
      const thread = JSON.parse(fs.readFileSync(path.join(root, 'comments.json'), 'utf8')).threads.find(t => t.messages.some(m => m.text === 'The workbook adds up'));
      assert.equal(thread.anchor, '');
      assert.equal(thread.label, 'Whole artifact');
      assert.ok(await shell.waitFor(`${panel}?.querySelector('[data-comment-whole-artifact]')?.textContent.includes('Whole artifact')`, 5000), 'the row does not say Whole artifact');
      // Its mark takes the comment up again, with its words, on the cell.
      await shell.click(...await frameAt(parked));
      assert.ok(await shell.waitFor(`${layers('textarea')}[0]?.value === 'Check this price' && !${parked}`, 5000), 'the comment set aside did not come back with its words');
      assert.deepEqual(shell.problems, []);
    } finally {
      await shell?.close();
      await daemon?.close();
      for (const [key, original] of Object.entries(previous)) {
        if (original === undefined) delete process.env[key];
        else process.env[key] = original;
      }
    }
  });

  // The cases below drive the page as a person does. `open` serves the Shell, and the sheet page runs in its frame.
  const SHELL = "document.querySelector('iframe[name=open-artifacts-shell]')";
  /** Statements run in the tab, with `shell` the Shell's frame and `document` the sheet page's own. */
  const inShellFrame = body => `((shell) => ((document) => { ${body} })(shell?.contentDocument))(${SHELL})`;
  /** `expression`, asked of the sheet page alone: the Shell around it has no cells, so a check that something is gone needs it. */
  const onGrid = expression => `(document.querySelector('[role=grid]') !== null && (${expression}))`;
  const cellWith = text => `[...document.querySelectorAll('[role=gridcell]')].find(cell => cell.textContent === ${JSON.stringify(text)})`;
  /** A cell of a table's heading row, which stands as a column header while the selection is in that table. */
  const headingWith = text => `[...document.querySelectorAll('[role=gridcell], [role=columnheader]')].find(cell => cell.textContent === ${JSON.stringify(text)})`;
  const tabNamed = name => `[...document.querySelectorAll('[role=tab]')].find(tab => tab.textContent.includes(${JSON.stringify(name)}))`;
  const menuItem = label => `[...document.querySelectorAll('[role^=menuitem]')].find(item => item.textContent.trim() === ${JSON.stringify(label)})`;
  const VIEWS_BUTTON = "[...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent.trim()).startsWith('Views'))";
  const SAVE_VIEW_BUTTON = "[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save view')";
  const commandKey = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
  const SALES = [['City', 'Amount'], ['Leeds', 10], ['Leeds', 25], ['York', 30], ['Bath', 20]];
  const linesOf = root => fs.readFileSync(path.join(root, 'sheet', 'edits.jsonl'), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  const opsOf = root => linesOf(root).flatMap(line => line.ops);
  /** The table of a Sheet's one sheet, as the log has it: {sheetId, cellTableId, cellTable}. */
  const tableOf = root => {
    const { sheetId, cellTables: [table] } = opsOf(root).findLast(op => op.kind === 'setCellTables');
    return { sheetId, ...table };
  };

  const openSheet = async (url, ready = "document.querySelector('[role=gridcell]')") =>
    (await (ctx.browserPromise ??= launch())).load(url, { ready, settle: 500, ignore: [/\/favicon\.ico$/] });

  /** Click `element` (an expression on the sheet page) with the real mouse, once it holds still and nothing covers it. */
  async function clickOnSheet(page, element, { right = false, shift = false, hover = false } = {}) {
    let at = null;
    const steady = async () => {
      const was = at;
      at = await page.evaluate(inShellFrame(`
        const el = document && (${element});
        const r = el?.getBoundingClientRect();
        if (!r?.width) return null;
        const x = r.x + r.width / 2, y = r.y + r.height / 2, hit = document.elementFromPoint(x, y);
        if (!hit || !(hit === el || el.contains(hit))) return null;
        const offset = shell.getBoundingClientRect();
        return [offset.x + x, offset.y + y];`));
      return at && was && at[0] === was[0] && at[1] === was[1];
    };
    assert.ok(await until(steady, 10000), `nothing to click: ${element}`);
    if (hover) await page.hover(...at);
    else if (right) await page.rightClick(...at);
    else await page.click(...at, { shift });
  }

  /** Pick `label` from the Filter submenu of the menu that is open. */
  async function pickFromFilterMenu(page, label) {
    await clickOnSheet(page, menuItem('Filter'), { hover: true });
    await clickOnSheet(page, menuItem(label));
  }

  /**
   * Pick a saved view: from the Views menu of the filter bar when the bar is up, else from the table's Filter card
   * (Filter, then Custom filter, in the menu of a cell of the table).
   */
  async function pickView(page, name) {
    const onBar = await page.evaluate(inShellFrame(`return document !== null && (${VIEWS_BUTTON}) !== undefined;`));
    if (onBar) {
      await clickOnSheet(page, VIEWS_BUTTON);
      await clickOnSheet(page, `[...document.querySelectorAll('[role=menuitemradio]')].find(item => item.textContent.trim() === ${JSON.stringify(name)})`);
      return;
    }
    await clickOnSheet(page, cellWith('Leeds'), { right: true });
    await pickFromFilterMenu(page, 'Custom filter');
    await clickOnSheet(page, `[...document.querySelectorAll('[role=option]')].find(option => option.textContent.trim() === ${JSON.stringify(name)})`);
  }

  /**
   * Save views of the table on `root`'s sheet the way a page does once a person has saved them: one edit of the page's
   * own, sent to the server. No call of the agent's makes a view. Returns the revision it made.
   */
  async function saveViews(root, url, views) {
    const { revision, newestFormatVersion: v } = await expectStatus(await postJson(new URL('_api/sheet/read', url).href, { kind: 'snapshot' }), 200);
    const { sheetId, cellTableId } = tableOf(root);
    const namedViews = views.map((namedView, n) => ({ namedViewId: `nvw_testviewsa.${n}`, namedView: { cellTableId, ...namedView } }));
    const response = await postJson(new URL('_api/sheet/send', url).href, { opId: `views-${revision}`, v, base: revision, ops: [{ kind: 'setNamedViews', sheetId, namedViews }] });
    const answer = await expectStatus(response, 200);
    assert.equal(answer.kind, 'saved', JSON.stringify(answer));
    return answer.revision;
  }

  it('an interactive tab writes its cells from its controls, and keeps or brings back their defaults', { ...T, skip: browserOff }, async () => {
    const dir = tmpDir('sheets-interactive');
    const root = path.join(dir, 'book');
    const opened = await ctx.cli.json(['open', root, '--type', 'sheets', '--json']);
    const { revision } = await ctx.cli.json(['update', root, edits(1, [
      { kind: 'renameSheet', sheet: 'Sheet1', name: 'Inputs' },
      { kind: 'writeCells', sheet: 'Inputs', topLeft: 'A1', rows: [[7]] },
      { kind: 'addSheet', name: 'Panel' },
    ])]);
    // `presses` counts every click the button hears, so a click the page refuses to write still shows.
    fs.writeFileSync(path.join(dir, 'stepper.jsx'), `export default () => <sheet.Visualize data-component='stepper' sources={{count:{kind:'ref', ref:'input/count', adapter:{kind:'cells'}}, interactive:{kind:'data', data:[]}}}>{({count, interactive}) => {
      const panel = interactive.at(0);
      const held = count.at(0)?.at(0)?.value;
      const n = typeof held === 'number' ? held : 0;
      const [presses, setPresses] = useState(0);
      return <div role='group' aria-label='Stepper'><button id='step' data-presses={presses} disabled={panel?.canWrite !== true} onClick={() => { setPresses(presses + 1); panel.setCells({count: n + 1}); }}>Count {n}</button></div>;
    }}</sheet.Visualize>;`);
    const inputs = [{ name: 'count', cells: { sheet: 'Inputs', range: 'A1' } }];
    const calls = path.join(dir, 'stepper.json');
    fs.writeFileSync(calls, JSON.stringify([
      { $lid: 'w', verb: 'create', payload: { codeFile: 'stepper.jsx' } },
      { verb: 'update', payload: { kind: 'applyEdits', base: revision, edits: [{ kind: 'addInteractive', interactive: { sheet: 'Panel', name: 'Stepper', caption: '', widget: '$lid:w', inputs, writable: ['count'] } }] } },
    ]));
    const made = await ctx.cli.json(['batch', root, calls]);
    assert.equal(made.acks[1].data.revision, revision + 1, JSON.stringify(made));
    const { interactive } = await ctx.cli.json(['read', root, JSON.stringify({ kind: 'readInteractive', sheet: 'Panel' })]);
    assert.deepEqual([interactive.widget, interactive.inputs, interactive.writable], [made.lids.w, inputs, ['count']]);

    const page = await openSheet(opened.url, tabNamed('Panel'));
    const countIs = async () => (await ctx.cli.json(['read', root, JSON.stringify({ kind: 'readCells', sheet: 'Inputs', range: 'A1' })])).rows['1']?.[0];
    const step = "document.querySelector('#step')";
    const shows = n => `${step}?.textContent === 'Count ${n}'`;
    // The changes of the sitting show in a bar above the panel: a chip for each changed cell, and the bar's buttons.
    const changesBar = "document.querySelector('fieldset.sheet-changes-bar')";
    const barButton = label => `[...(${changesBar}?.querySelectorAll('button') ?? [])].find(button => (button.getAttribute('aria-label') ?? button.textContent.trim()) === ${JSON.stringify(label)})`;
    const panelTab = "document.querySelector('.sheet-interactive')";
    const panelFrame = "document.querySelector('.sheet-interactive-frame')";
    const pressStep = async () => {
      const frame = await page.evaluate(inShellFrame(`
        const a = shell.getBoundingClientRect(), b = (${panelFrame}).getBoundingClientRect();
        return [a.x + b.x, a.y + b.y];`));
      const button = (await page.evaluateAll(`(() => { const r = ${step}?.getBoundingClientRect(); return r?.width ? [r.x + r.width / 2, r.y + r.height / 2] : null; })()`)).find(Array.isArray);
      assert.ok(button, 'the panel draws no button');
      await page.click(frame[0] + button[0], frame[1] + button[1]);
    };
    const expectCount = async n => {
      assert.ok(await page.waitFor(shows(n), 8000), `the panel does not show ${n}`);
      assert.ok(await until(async () => (await countIs()) === n, 8000), `Inputs!A1 is not ${n}`);
    };
    try {
      await clickOnSheet(page, tabNamed('Panel'));
      assert.ok(await page.waitFor(panelFrame, 15000), 'the interactive tab shows no panel');
      assert.ok(await page.waitFor(`${shows(7)} && !${step}.disabled`, 15000), 'the panel did not get its input');
      // A click made by a script in the panel, with no person behind it, writes nothing.
      await page.evaluateAll(`${step}?.click()`);
      assert.ok(await page.waitFor(`${step}?.dataset.presses === '1' && ${shows(7)}`, 8000), 'a scripted click was not taken back');
      assert.equal(await countIs(), 7);

      await pressStep();
      await expectCount(8);
      assert.ok(await page.waitFor(barButton('Save as default'), 8000), 'the change shows no bar to save it with');
      await clickOnSheet(page, barButton('Save as default'));
      // Saving the defaults ends the sitting: nothing left to save or undo, so the bar goes.
      assert.ok(await page.waitFor(`${panelFrame} !== null && ${changesBar} === null`, 8000), 'the bar stayed after saving the defaults');
      await pressStep();
      await expectCount(9);
      await clickOnSheet(page, barButton('Undo your changes'));
      await expectCount(8);
      // With the defaults back the bar has nothing left and goes too.
      assert.ok(await page.waitFor(`${panelFrame} !== null && ${changesBar} === null`, 8000), 'the bar stayed with the defaults back');

      // Enter on the panel's tab hands the keys to the panel, and Escape takes them back.
      await page.evaluate(inShellFrame(`${panelTab}.focus();`));
      assert.ok(await page.waitFor(`document.activeElement === ${panelTab}`, 5000), 'the panel\'s tab did not take focus');
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.activeElement === ${panelFrame}`, 5000), 'Enter did not go into the panel');
      await page.press('Escape');
      assert.ok(await page.waitFor(`document.activeElement === ${panelTab}`, 5000), 'Escape did not leave the panel');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('a link to cells selects them without editing, and a walkthrough the agent sends steps through its stops', { ...T, skip: browserOff }, async () => {
    const root = path.join(tmpDir('sheets-links'), 'book');
    await ctx.cli.json(['open', root, '--type', 'sheets', '--json']);
    await ctx.cli.json(['update', root, edits(1, [
      { kind: 'addSheet', name: 'Summary' },
      { kind: 'writeCells', sheet: 'Summary', topLeft: 'B10', rows: [['Profit', 420]] },
    ])]);
    const book = await ctx.cli.json(['read', root]);
    const [sheet1, summary] = book.sheets;
    const stops = [
      { at: `${summary.linkFragment}~B10-C10~E14`, say: 'The profit, worked out below.' },
      { at: `${sheet1.linkFragment}~A3`, say: 'The assumptions go here.' },
    ];
    const showGuide = () => ctx.cli.json(['read', root, JSON.stringify({ kind: 'showGuide', guide: { stops } })]);
    assert.deepEqual(await showGuide(), { shown: false }, 'a walkthrough with no page open was shown');
    const page = await openSheet(book.frame.artifactUrl + stops[0].at);
    const tabOnShow = "document.querySelector('[role=tab][aria-selected=true]')?.textContent";
    // A lit range is outlined, and the veil over the rest of the sheet has a hole for it.
    const marked = "document.querySelectorAll('.sheet-cells-lit-by-link path')";
    const holes = "document.querySelectorAll('.sheet-veil-round-cells-lit mask rect:not([fill=white])')";
    // The walkthrough is a strip of controls, and a card beside the lit cells with what the stop says.
    const controls = "document.querySelector('.sheet-guide-controls')";
    const words = "document.querySelector('[role=dialog][aria-label^=\"Walkthrough\"] p')?.textContent";
    const next = `[...(${controls}?.querySelectorAll('button') ?? [])].find(b => /^Next/.test(b.textContent.trim()))`;
    try {
      assert.ok(await page.waitFor(`${tabOnShow}?.includes('Summary') && ${marked}.length > 0 && ${holes}.length === 2`, 15000), 'the link did not light its two ranges on Summary');
      assert.ok(await page.waitFor(`${formulaBar}?.value === 'Profit'`, 5000), 'the link did not select B10');
      // The rest of the sheet is veiled, with a hole over each range the link names.
      assert.ok(await page.waitFor(`(() => {
        const veil = document.querySelector('.sheet-veil-round-cells-lit')?.getBoundingClientRect();
        const r = ${cellWith('Profit')}?.getBoundingClientRect();
        if (!veil || !r) return false;
        const [x, y] = [r.left + r.width / 2 - veil.left, r.top + r.height / 2 - veil.top];
        return [...${holes}].some(hole => { const b = hole.getBBox(); return x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height; });
      })()`, 5000), 'no lit range covers B10');
      // The keys go to the Shell until the person is in the sheet: a press on its own tab puts them there and leaves the
      // marks (a press on a cell would select it, and clear them).
      await clickOnSheet(page, tabNamed('Summary'));
      assert.equal((await page.evaluateAll(onGrid(`${marked}.length > 0`))).includes(true), true, 'a press on the tab on show cleared the marks');
      await page.press('Escape');
      assert.ok(await page.waitFor(onGrid(`${marked}.length === 0`), 5000), 'Escape did not clear the marks');

      assert.deepEqual(await showGuide(), { shown: true });
      assert.ok(await page.waitFor(`${words} === 'The profit, worked out below.'`, 10000), 'the walkthrough did not show its first stop');
      // With the person in the sheet, the stop waits for them: the card offers a way to its cells.
      await clickOnSheet(page, `[...document.querySelectorAll('[role=dialog][aria-label^="Walkthrough"] button')].find(b => b.textContent.trim() === 'Go to cells')`);
      assert.ok(await page.waitFor(`${marked}.length > 0`, 5000), 'Go to cells did not light the first stop');
      await clickOnSheet(page, next);
      assert.ok(await page.waitFor(`${words} === 'The assumptions go here.' && ${tabOnShow}?.includes('Sheet1')`, 10000), 'Next did not go to the stop on Sheet1');
      // On the last stop the close button says the walkthrough is done.
      await clickOnSheet(page, `${controls}?.querySelector('[aria-label="Done"]')`);
      assert.ok(await page.waitFor(onGrid(`!${controls} && ${marked}.length === 0`), 5000), 'closing the walkthrough did not clear the lit cells');
      assert.equal((await ctx.cli.json(['info', root, '--json'])).revision, book.revision, 'the link or the walkthrough edited the workbook');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('a page opened again on an edited workbook shows it, copies a cell, and clears a value from a drawn row', { ...T, skip: browserOff }, async () => {
    const root = path.join(tmpDir('sheets-reopen'), 'book');
    const opened = await ctx.cli.json(['open', root, '--type', 'sheets', '--json']);
    const label = 'Groceries 🧺';
    let { revision } = await ctx.cli.json(['update', root, edits(1, [{ kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows: [[label, 5, '=B1+7']] }])]);
    const rowOne = "Array.from(document.querySelectorAll('[role=gridcell]'), cell => cell.textContent).slice(0, 3)";
    const shows = values => `JSON.stringify(${rowOne}) === ${JSON.stringify(JSON.stringify(values))}`;
    const before = await openSheet(opened.url, shows([label, '5', '12']));
    assert.deepEqual(before.problems, []);
    await before.close();
    ({ revision } = await ctx.cli.json(['update', root, edits(revision, [{ kind: 'writeCells', sheet: 'Sheet1', topLeft: 'B1', rows: [[6]] }])]));
    const page = await openSheet(opened.url, shows([label, '6', '13']));
    try {
      assert.ok(await page.waitFor(shows([label, '6', '13']), 5000), 'the page opened again does not show the edit made while it was shut');
      await clickOnSheet(page, cellWith(label));
      assert.ok(await page.waitFor(`${formulaBar}?.value === ${JSON.stringify(label)}`, 5000), 'A1 is not selected');
      // Keep what the page puts on the clipboard when the copy key is pressed; a headless browser has no clipboard to read.
      await page.evaluateAll(`document.querySelector('[role=grid]') && window.addEventListener('copy', event => { window.__copiedText = event.clipboardData?.getData('text/plain'); })`);
      await page.press('c', { ...commandKey, commands: ['copy'] });
      assert.ok(await page.waitFor(`window.__copiedText === ${JSON.stringify(label)}`, 5000), `the copy key did not copy A1: ${JSON.stringify(await page.evaluateAll('window.__copiedText'))}`);
      await ctx.cli.json(['update', root, edits(revision, [{ kind: 'writeCells', sheet: 'Sheet1', topLeft: 'B1', rows: [[null]] }])]);
      assert.ok(await page.waitFor(shows([label, '', '7']), 10000), `B1 was not cleared on the page: ${JSON.stringify((await page.evaluateAll(rowOne)).find(Array.isArray))}`);
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  // 2026-12-05 (#128): an Enter an input method took while it composed saved the named range form: the field asked
  // React's event for isComposing, which it never has, so only key code 229 counted. Here the key keeps its own code.
  it('an Enter that an input method takes while it composes a name does not save the named range', { ...T, skip: browserOff }, async () => {
    const root = path.join(tmpDir('sheets-ime'), 'book');
    const opened = await ctx.cli.json(['open', root, '--type', 'sheets', '--json']);
    await ctx.cli.json(['update', root, edits(1, [{ kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows: [['Tea', 4]] }])]);
    const page = await openSheet(opened.url, cellWith('Tea'));
    const NAME = `document.querySelector('input[aria-label="Name"]')`;
    const shots = screenshots();
    const named = async () => (await ctx.cli.json(['read', root])).namedRanges ?? [];
    const enter = async () => {
      await page.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await page.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    };
    try {
      await clickOnSheet(page, cellWith('Tea'), { right: true });
      await clickOnSheet(page, menuItem('Named ranges'));
      await clickOnSheet(page, menuItem('Name this range'));
      assert.ok(await page.waitFor(`${NAME} === document.activeElement`, 10000), 'the name field takes focus');
      await page.cdp('Input.imeSetComposition', { text: 'Prices', selectionStart: 6, selectionEnd: 6 });
      assert.ok(await page.waitFor(`${NAME}?.value === 'Prices'`, 5000), 'the composed name shows');
      await enter();
      await new Promise(resolve => setTimeout(resolve, 1000));
      await shots(page, 'sheets-named-range-composing-enter.png');
      assert.deepEqual(await named(), [], 'the Enter the input method took saved the named range');
      assert.ok(await page.evaluate(inShellFrame(`return ${NAME} !== null`)), 'the form stays open while the name is composed');
      await page.cdp('Input.insertText', { text: 'Prices' });
      await enter();
      assert.ok(await until(async () => (await named()).some(range => range.name === 'Prices'), 10000), 'an Enter after the composition saves the named range');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('dragging columns of a table moves them, leaving cells outside the table in place, and undo puts them back', { ...T, skip: browserOff }, async () => {
    const headings = ['First', 'Second', 'Third'];
    const outside = ['Note A', 'Note B', 'Note C'];
    for (const withCellsAbove of [true, false]) {
      const root = path.join(tmpDir('sheets-column-drag'), 'book');
      const opened = await ctx.cli.json(['open', root, '--type', 'sheets', '--json']);
      const { revision } = await ctx.cli.json(['update', root, edits(1, [
        ...(withCellsAbove ? [{ kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows: [outside] }] : []),
        { kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A3', rows: [headings, [1, 2, 3], [4, 5, 6]] },
        { kind: 'setCellTable', sheet: 'Sheet1', cellTable: { columns: 'A:C', headerRows: '3', footerRows: null } },
      ])]);
      const columnGrips = "[...document.querySelectorAll('.sheet-grip-of-column')]";
      const order = `[...document.querySelectorAll('[role=gridcell]')].map(cell => cell.textContent).filter(text => ${JSON.stringify(headings)}.includes(text))`;
      const inOrder = names => `JSON.stringify(${order}) === ${JSON.stringify(JSON.stringify(names))}`;
      const page = await openSheet(opened.url, `${inOrder(headings)} && ${columnGrips}.length === 3`);
      try {
        const [from, to] = await page.evaluate(inShellFrame(`
          const at = shell.getBoundingClientRect(), grip = ${columnGrips}[0].getBoundingClientRect(), last = ${cellWith('Third')}.getBoundingClientRect();
          return [[at.x + grip.x + grip.width / 2, at.y + grip.y + grip.height / 2], [at.x + last.right - 8, at.y + grip.y + grip.height / 2]];`));
        await page.hover(...from);
        assert.ok(await page.waitFor("document.querySelector('.sheet-grip-of-column[data-is-called]')", 5000), 'the grip of the first column did not show under the pointer');
        await page.dragMouse(from, to);
        assert.ok(await page.waitFor(inOrder(['Second', 'Third', 'First']), 10000), `the columns did not move: ${JSON.stringify((await page.evaluateAll(order)).find(Array.isArray))}`);
        assert.ok(await until(async () => (await ctx.cli.json(['info', root, '--json'])).revision > revision, 10000), 'the move was not saved');
        const lastOps = JSON.parse(fs.readFileSync(path.join(root, 'sheet', 'edits.jsonl'), 'utf8').trimEnd().split('\n').at(-1)).ops;
        // With cells above the table, only the table's own cells move; with none, whole columns do.
        assert.ok(lastOps.some(op => op.kind === (withCellsAbove ? 'setCells' : 'moveColumns')), JSON.stringify(lastOps.map(op => op.kind)));
        const cells = await ctx.cli.json(['read', root, JSON.stringify({ kind: 'readCells', sheet: 'Sheet1', range: 'A1:C3' })]);
        assert.deepEqual(cells.rows['3'], ['Second', 'Third', 'First']);
        if (withCellsAbove) assert.deepEqual(cells.rows['1'], outside);
        await page.press('z', commandKey);
        assert.ok(await page.waitFor(inOrder(headings), 10000), 'undo did not put the columns back');
        assert.ok(await until(async () => (await ctx.cli.json(['read', root, JSON.stringify({ kind: 'readCells', sheet: 'Sheet1', range: 'A3:C3' })])).rows['3']?.join() === headings.join(), 10000), 'undo was not saved');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    }
  });

  it('a pivot table made from selected data lands on a sheet named Pivot table and follows its aggregate', { ...T, skip: browserOff }, async () => {
    const root = path.join(tmpDir('sheets-pivot'), 'book');
    const opened = await ctx.cli.json(['open', root, '--type', 'sheets', '--json']);
    await ctx.cli.json(['update', root, edits(1, [{ kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows: SALES }])]);
    const page = await openSheet(opened.url, cellWith('City'));
    try {
      await clickOnSheet(page, cellWith('City'));
      await clickOnSheet(page, cellWith('20'), { shift: true });
      await clickOnSheet(page, cellWith('City'), { right: true });
      await clickOnSheet(page, menuItem('Pivot table'));
      const summarize = `document.querySelector('button[aria-label="Summarize by, Amount: Sum"]')`;
      assert.ok(await page.waitFor(summarize, 10000), 'no pivot table pane came up with the sum');
      assert.ok(await page.waitFor(cellWith('35'), 10000), 'the pivot table does not sum Leeds');
      await clickOnSheet(page, summarize);
      await clickOnSheet(page, `[...document.querySelectorAll('[role=menuitemradio], [role=menuitem], [role=option]')].find(el => el.textContent.trim().startsWith('Average'))`);
      assert.ok(await page.waitFor(cellWith('17.5'), 10000), 'the pivot table does not show the average of Leeds');
      assert.ok(await page.waitFor(`document.querySelector('button[aria-label="Summarize by, Amount: Average"]')`, 5000));
      const { sheets } = await ctx.cli.json(['read', root]);
      assert.deepEqual(sheets.map(sheet => sheet.name), ['Sheet1', 'Pivot table']);
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('a saved view is kept with the workbook, and picking it after a reload filters the rows again', { ...T, skip: browserOff }, async () => {
    const root = path.join(tmpDir('sheets-views'), 'book');
    const opened = await ctx.cli.json(['open', root, '--type', 'sheets', '--json']);
    await ctx.cli.json(['update', root, edits(1, [
      { kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows: SALES },
      { kind: 'setCellTable', sheet: 'Sheet1', cellTable: { columns: 'A:B', headerRows: '1', footerRows: null } },
    ])]);
    const viewsSaved = () => opsOf(root).filter(op => op.kind === 'setNamedViews');
    let page = await openSheet(opened.url, cellWith('Leeds'));
    try {
      await clickOnSheet(page, cellWith('Leeds'), { right: true });
      await pickFromFilterMenu(page, 'Show only Leeds');
      assert.ok(await page.waitFor(onGrid(`!${cellWith('York')}`), 5000), 'the filter did not leave York out');
      await clickOnSheet(page, SAVE_VIEW_BUTTON);
      assert.ok(await page.waitFor("document.activeElement?.tagName === 'INPUT' && !document.activeElement.classList.contains('sheet-cell-editor')", 5000), 'the name of the new view has no field');
      await page.type('Leeds alone');
      await page.press('Enter');
      assert.ok(await page.waitFor(`${VIEWS_BUTTON}?.getAttribute('aria-label') === 'Views: Leeds alone'`, 10000), 'the new view is not the one on show');
      assert.ok(await until(() => viewsSaved().length === 1, 10000), 'the view was not saved to the workbook');
      await pickView(page, 'All rowsDefault');
      assert.ok(await page.waitFor(cellWith('York'), 5000), 'All rows did not bring York back');
      // The page keeps its own filters for the next opening after it paints: open it again once the cleared one is kept.
      assert.ok(
        await page.waitFor("!(localStorage.getItem('sheets-own-filters') ?? '').includes('Leeds')", 5000),
        'the cleared filter was not kept for the next opening',
      );
      await page.close();

      page = await openSheet(opened.url, cellWith('Leeds'));
      assert.ok(await page.waitFor(cellWith('York'), 5000), 'the filter that was cleared came back');
      await pickView(page, 'Leeds alone');
      assert.ok(await page.waitFor(onGrid(`!${cellWith('York')}`), 10000), 'the saved view did not filter the rows');
      assert.ok(await page.waitFor(cellWith('Leeds'), 5000));
      assert.equal(viewsSaved().length, 1, 'picking a view saved it again');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('updating a saved view whose sort the page could not use keeps that sort', { ...T, skip: browserOff }, async () => {
    const root = path.join(tmpDir('sheets-view-sort'), 'book');
    const opened = await ctx.cli.json(['open', root, '--type', 'sheets', '--json']);
    const { revision } = await ctx.cli.json(['update', root, edits(1, [
      { kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows: SALES },
      { kind: 'setCellTable', sheet: 'Sheet1', cellTable: { columns: 'A:B', headerRows: '1', footerRows: null } },
      // A merged range in the table's rows: the page can filter them, but not sort them.
      { kind: 'mergeCells', sheet: 'Sheet1', ranges: ['D2:D3'] },
    ])]);
    const { cellTable } = tableOf(root);
    const sortBy = [{ c: cellTable.lastColumn, direction: 'descending' }];
    // The view filters too: one with a sort alone would not stay on once its sort is left out.
    const filter = { allOf: [{ anyOf: [{ c: cellTable.firstColumn, asked: { kind: 'isOneOf', values: [{ kind: 'text', value: 'Leeds' }, { kind: 'text', value: 'York' }] } }] }] };
    assert.equal(await saveViews(root, opened.url, [{ name: 'Largest first', filter, sortBy }]), revision + 1);
    const views = () => opsOf(root).filter(op => op.kind === 'setNamedViews');
    const amountsShown = `[...document.querySelectorAll('[role=gridcell]')].map(cell => cell.textContent).filter(text => /^(10|20|25|30)$/.test(text))`;
    const amountsShownAre = list => `JSON.stringify(${amountsShown}) === ${JSON.stringify(JSON.stringify(list))}`;
    let page = await openSheet(opened.url, cellWith('Leeds'));
    try {
      await pickView(page, 'Largest first');
      assert.ok(await page.waitFor(textIn('but not its sort'), 5000), 'the page did not say it left the sort out');
      assert.ok(await page.waitFor(amountsShownAre(['10', '25', '30']), 5000), `the rows are not filtered and unsorted: ${JSON.stringify((await page.evaluateAll(amountsShown)).find(Array.isArray))}`);
      await clickOnSheet(page, cellWith('Leeds'), { right: true });
      await pickFromFilterMenu(page, 'Show only Leeds');
      assert.ok(await page.waitFor(amountsShownAre(['10', '25']), 5000), 'the filter did not leave York out');
      assert.ok(await page.waitFor(`/Largest first/.test(${VIEWS_BUTTON}?.getAttribute('aria-label') ?? '')`, 5000), 'the view went off when its filter changed');

      const { revision: now } = await ctx.cli.json(['info', root, '--json']);
      await ctx.cli.json(['update', root, edits(now, [
        { kind: 'unmergeCells', sheet: 'Sheet1', ranges: ['D2:D3'] },
        { kind: 'writeCells', sheet: 'Sheet1', topLeft: 'D2', rows: [['Split']] },
      ])]);
      assert.ok(await page.waitFor(cellWith('Split'), 10000), 'the page did not get the unmerge');
      assert.ok(await page.waitFor(amountsShownAre(['10', '25']), 5000), 'the unmerge changed the rows on show');
      await clickOnSheet(page, `document.querySelector('button[aria-label="Save to “Largest first”"]')`);
      assert.ok(await until(() => views().length === 2, 10000), 'the update of the view was not saved');
      const updated = views().at(-1).namedViews[0].namedView;
      assert.notDeepEqual(updated.filter, filter, 'the update did not take the filter on show');
      assert.deepEqual(updated.sortBy, sortBy, 'the update dropped the sort the page had left out');

      await pickView(page, 'All rowsDefault');
      await page.close();
      page = await openSheet(opened.url, cellWith('Leeds'));
      await pickView(page, 'Largest first');
      assert.ok(await page.waitFor(amountsShownAre(['25', '10']), 10000), 'the updated view does not filter and sort');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('undo after a sort of one\'s own brings back the sort before it and leaves the workbook as it was', { ...T, skip: browserOff }, async () => {
    const root = path.join(tmpDir('sheets-undo-sort'), 'book');
    const opened = await ctx.cli.json(['open', root, '--type', 'sheets', '--json']);
    await ctx.cli.json(['update', root, edits(1, [
      { kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows: SALES },
      { kind: 'setCellTable', sheet: 'Sheet1', cellTable: { columns: 'A:B', headerRows: '1', footerRows: null } },
    ])]);
    const { cellTable } = tableOf(root);
    const revision = await saveViews(root, opened.url, [
      { name: 'Cities Z to A', filter: null, sortBy: [{ c: cellTable.firstColumn, direction: 'descending' }] },
      { name: 'Largest first', filter: null, sortBy: [{ c: cellTable.lastColumn, direction: 'ascending' }] },
    ]);
    const regions = `[...document.querySelectorAll('[role=gridcell]')].map(cell => cell.textContent).filter(text => /^(Leeds|York|Bath)$/.test(text))`;
    const regionsAre = list => `JSON.stringify(${regions}) === ${JSON.stringify(JSON.stringify(list))}`;
    const page = await openSheet(opened.url, headingWith('City'));
    try {
      await pickView(page, 'Cities Z to A');
      assert.ok(await page.waitFor(regionsAre(['York', 'Leeds', 'Leeds', 'Bath']), 10000), 'the rows are not sorted by city');
      await pickView(page, 'Largest first');
      assert.ok(await page.waitFor(regionsAre(['Leeds', 'Bath', 'Leeds', 'York']), 10000), 'the rows are not sorted by amount');
      await clickOnSheet(page, headingWith('City'));
      await page.press('z', commandKey);
      assert.ok(await page.waitFor(regionsAre(['York', 'Leeds', 'Leeds', 'Bath']), 10000), `undo did not bring back the sort by city: ${JSON.stringify((await page.evaluateAll(regions)).find(Array.isArray))}`);
      // An edit the undo sent by mistake reaches the log a moment later, so watch it for a while.
      const edited = await until(async () => (await ctx.cli.json(['info', root, '--json'])).revision !== revision, 1500, 250);
      assert.ok(!edited, 'the sorts or the undo edited the workbook');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('a connected table is fetched by the agent when the owner presses Load data, and its reason shows when a refresh fails', { ...T, skip: browserOff }, async () => {
    const root = path.join(tmpDir('sheets-connected'), 'book');
    const opened = await ctx.cli.json(['open', root, '--type', 'sheets', '--json']);
    await ctx.cli.json(['update', root, edits(1, [{
      kind: 'addConnectedTable',
      name: 'Customers',
      call: { title: 'All customers', connector: 'Shop', tool: 'list_customers', arguments: { limit: 100 }, transform: '({ answer }) => ({ records: JSON.parse(answer.content[0].text).customers })' },
      columns: [{ name: 'Id', field: 'id' }, { name: 'Name', field: 'name' }],
    }])]);
    const book = await ctx.cli.json(['read', root]);
    const customers = book.sheets.find(sheet => sheet.name === 'Customers');
    assert.ok(customers?.isConnectedTable, JSON.stringify(book.sheets));
    const { callDigest } = await ctx.cli.json(['read', root, JSON.stringify({ kind: 'readConnectedTable', sheet: 'Customers' })]);
    const bar = "document.querySelector('.sheet-connected-table-bar')";
    const barButton = label => `[...(${bar}?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
    // Before any rows come, the table's own message under the bar offers Load data and says why a refresh failed.
    const emptyTable = "document.querySelector('.sheet-no-records')";
    const emptyTableButton = label => `[...(${emptyTable}?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
    /** The agent listening, until the page's request reaches it. */
    const listen = async () => {
      fs.rmSync(path.join(root, '_agent', 'waiting'), { force: true });
      const waiter = await ctx.cli.start(['wait', root, '--timeout', '30'], { firstLine: false });
      assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting'))), 'the agent did not start listening');
      return waiter;
    };
    let waiter = await listen();
    const page = await openSheet(`${opened.url}${customers.linkFragment}`, `Boolean(${emptyTableButton('Load data')})`);
    try {
      await clickOnSheet(page, emptyTableButton('Load data'));
      // The first refresh of a call shows the call, and runs once the person says so.
      const run = "[...document.querySelectorAll('[role=dialog] button, [role=alertdialog] button')].find(b => b.textContent.trim() === 'Run')";
      await clickOnSheet(page, run);
      assert.equal((await waiter.exited).code, 0, waiter.stdout());
      assert.match(waiter.stdout(), /Refresh/);
      assert.ok(waiter.stdout().includes(callDigest), waiter.stdout());
      const records = [{ id: 1, name: 'Ann' }, { id: 2, name: 'Bob' }, { id: 3, name: 'Ann' }];
      const sent = await ctx.cli.json(['refresh', root, JSON.stringify({ sheet: 'Customers', callDigest, records })]);
      assert.equal(sent.rowCount, 3);
      assert.ok(await page.waitFor(`${cellWith('Bob')} && [...document.querySelectorAll('.sheet-records [role=gridcell]')].filter(cell => cell.textContent === 'Ann').length === 2`, 10000), 'the rows the agent sent are not on the page');
      // The count of rows stands at the foot of the page, by the zoom.
      assert.ok(await page.waitFor(`document.querySelector('.sheet-count-of-records')?.textContent === '3 rows'`, 5000), 'the page does not count the rows');

      // A refresh that brings no rows: the agent says why, and the bar tells it.
      waiter = await listen();
      await clickOnSheet(page, barButton('Refresh'));
      assert.equal((await waiter.exited).code, 0, waiter.stdout());
      await ctx.cli.json(['refresh', root, JSON.stringify({ sheet: 'Customers', callDigest, failed: { why: 'toolError', toolSaid: 'Rate limited' } })]);
      assert.ok(await page.waitFor(`${bar}?.textContent.includes('Shop returned an error')`, 10000), `the bar does not tell why: ${(await page.evaluateAll(`${bar}?.textContent`)).find(Boolean)}`);
      assert.ok(await page.waitFor(cellWith('Bob'), 1000), 'the rows went away after the failed refresh');
      assert.deepEqual(page.problems, []);
    } finally {
      waiter.child.kill();
      await page.close();
    }
  });

  it('a refresh the agent took and never answered holds Refresh back for a minute only', { timeout: 150000, skip: browserOff }, async () => {
    const root = path.join(tmpDir('sheets-connected-silent'), 'book');
    const opened = await ctx.cli.json(['open', root, '--type', 'sheets', '--json']);
    await ctx.cli.json(['update', root, edits(1, [{
      kind: 'addConnectedTable',
      name: 'Orders',
      call: { title: 'All orders', connector: 'Shop', tool: 'list_orders', arguments: { limit: 10 }, transform: '({ answer }) => ({ records: JSON.parse(answer.content[0].text).orders })' },
      columns: [{ name: 'Id', field: 'id' }],
    }])]);
    const orders = (await ctx.cli.json(['read', root])).sheets.find(sheet => sheet.name === 'Orders');
    const { callDigest } = await ctx.cli.json(['read', root, JSON.stringify({ kind: 'readConnectedTable', sheet: 'Orders' })]);
    const bar = "document.querySelector('.sheet-connected-table-bar')";
    const barButton = label => `[...(${bar}?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
    // Before any rows come, the table's own message under the bar offers Load data and says why a refresh failed.
    const emptyTable = "document.querySelector('.sheet-no-records')";
    const emptyTableButton = label => `[...(${emptyTable}?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
    const run = "[...document.querySelectorAll('[role=dialog] button, [role=alertdialog] button')].find(b => b.textContent.trim() === 'Run')";
    const listen = async () => {
      fs.rmSync(path.join(root, '_agent', 'waiting'), { force: true });
      const waiter = await ctx.cli.start(['wait', root, '--timeout', '90'], { firstLine: false });
      assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting'))), 'the agent did not start listening');
      return waiter;
    };
    const url = `${opened.url}${orders.linkFragment}`;
    let waiter = await listen();
    const first = await openSheet(url, `Boolean(${emptyTableButton('Load data')})`);
    let second = null;
    try {
      await clickOnSheet(first, emptyTableButton('Load data'));
      await clickOnSheet(first, run);
      assert.equal((await waiter.exited).code, 0, waiter.stdout());
      assert.ok(waiter.stdout().includes(callDigest), waiter.stdout());
      const asked = Date.now();
      // The agent took the request and ends its turn with no records and no `failed`. Another tab's press is turned away.
      second = await openSheet(url, `Boolean(${emptyTableButton('Load data')})`);
      await clickOnSheet(second, emptyTableButton('Load data'));
      if (await second.waitFor(run, 2000)) await clickOnSheet(second, run);
      const tableWords = `(${bar}?.textContent ?? '') + (${emptyTable}?.textContent ?? '')`;
      assert.ok(await second.waitFor(`${tableWords}.includes('Couldn’t refresh right now')`, 10000), `a second press was not turned away: ${await second.evaluate(tableWords)}`);
      // A minute on, the press asks the agent again. Before, the server held it back for 15 minutes.
      await new Promise(resolve => setTimeout(resolve, Math.max(0, asked + 61_000 - Date.now())));
      waiter = await listen();
      const again = `${emptyTableButton('Load data')} ?? ${emptyTableButton('Try again')} ?? ${barButton('Try again')} ?? ${barButton('Refresh')}`;
      assert.ok(await second.waitFor(`Boolean(${again})`, 5000), `no button to press again: ${await second.evaluate(tableWords)}`);
      await clickOnSheet(second, again);
      if (await second.waitFor(run, 2000)) await clickOnSheet(second, run);
      assert.equal((await waiter.exited).code, 0, waiter.stdout());
      assert.ok(waiter.stdout().includes(callDigest), `the second press did not reach the agent: ${waiter.stdout()}`);
      assert.deepEqual(first.problems, []);
      assert.deepEqual(second.problems, []);
    } finally {
      waiter.child.kill();
      await first.close();
      await second?.close();
    }
  });

  /**
   * Drawing on the cells in comment mode with the shared annotation tools, with real pointer and key events: the
   * toolbar in the formatting bar's place, marks over a frozen header row and a merged cell, the composer, what is
   * stored (marks in sheet pixels naming ranges as `Sheet1!B2:D4`, the picture of the grid), the numbers, posted
   * marks drawn again and riding rows inserted above them, the picture once the range changed, leaving with marks, a
   * picture that cannot be taken, what the agent is sent, a plain comment, and marks drawn at 150% on a sharper screen
   * and scrolled. With OA_E2E_SHOTS set to a folder, it saves screenshots of what it sees there.
   */
  describe('sheets comment marks', { skip: browserOff }, () => {
    const FRAME = `document.querySelector('iframe')`;
    const DOC = `${FRAME}.contentDocument`;
    const TOOLS = `${DOC}.querySelector('[data-annotate-toolbar]')?.shadowRoot`;
    /** Everything matching a selector in the sheet's page, inside open shadow roots too. */
    const deep = sel => `((sel) => { const out = []; const walk = r => { for (const el of r.querySelectorAll('*')) { if (el.matches(sel)) out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(${DOC}); return out; })(${JSON.stringify(sel)})`;
    const named = label => `${deep('button')}.find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)})`;
    const toolNames = `[...(${TOOLS}?.querySelectorAll('button') ?? [])].map(b => b.getAttribute('aria-label') || b.textContent.trim())`;
    const toolPressed = `[...(${TOOLS}?.querySelectorAll('[data-annotate-tools] button[aria-pressed="true"]') ?? [])].map(b => (b.dataset.annotateMenu ? b.getAttribute('aria-description') : b.getAttribute('aria-label'))).join()`;
    const toolButton = label => `[...(${TOOLS}?.querySelectorAll('button') ?? [])].find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)})`;
    const commenting = `${DOC}.documentElement.hasAttribute('data-comment-mode')`;
    const formatting = `${DOC}.querySelector('[role=toolbar][aria-label=Formatting]')`;
    const composerField = `${deep('[data-comments-layer]')}.flatMap(l => [...(l.shadowRoot?.querySelectorAll('[data-cds=CommentComposer] textarea') ?? [])])[0]`;
    const markButton = `${deep('[data-comment-mark]')}[0]?.textContent.trim()`;
    const rows = [['Quarter', 'Revenue', 'Cost'], ['Q1', 100, 40], ['Q2', 120, 50], ['Q3 revenue', 140, 60], ['Q4', 160, 70], ['Total', 520, 220]];
    for (let n = 7; n <= 80; n++) rows.push([`Item ${n}`, n * 10, n]);
    let root, p, mac, shots, pageUrl;

    before(async () => {
      root = path.join(tmpDir('sheets-marks'), 'marks');
      fs.mkdirSync(root, { recursive: true });
      await ctx.cli.json(['update', root, edits(1, [{ kind: 'writeCells', sheet: 'Sheet1', topLeft: 'A1', rows }, { kind: 'writeCells', sheet: 'Sheet1', topLeft: 'E2', rows: [['Merged note']] }, { kind: 'mergeCells', sheet: 'Sheet1', ranges: ['E2:F3'] }, { kind: 'setSheetSettings', sheet: 'Sheet1', settings: { lastFrozenRow: 1 } }])]);
      const opened = await ctx.cli.json(['open', root, '--json']);
      pageUrl = opened.url;
      const browser = await (ctx.browserPromise ??= launch());
      p = await browser.load(opened.url, { ready: `!!${DOC}?.querySelector('[role=gridcell][aria-colindextext=A][aria-rowindextext="4"]')`, settle: 800, ignore: [/\/favicon\.ico$/] });
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
      mac = await p.evaluate("navigator.platform.includes('Mac')");
      const shoot = screenshots();
      shots = shoot.dir;
    });
    after(async () => {
      await p?.close();
    });

    const threads = () => {
      const file = path.join(root, 'comments.json');
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).threads : [];
    };
    const threadWith = text => threads().find(t => t.messages.some(m => m.text === text));
    const shot = async name => { if (shots) await p.screenshot(path.join(shots, name + '.png')); };
    /** A cell's box in the window (a merged cell's whole box). */
    const cellBox = address => {
      const [, col, row] = /^([A-Z]+)(\d+)$/.exec(address);
      // The cell, or where its row and column cross (a table's header cells are drawn apart while one of its cells is
      // selected).
      return p.evaluate(`(() => {
        const f = ${FRAME}.getBoundingClientRect();
        const el = ${DOC}.querySelector('[role=gridcell][aria-colindextext="${col}"][aria-rowindextext="${row}"]');
        const across = ${DOC}.querySelector('[role=rowheader][aria-rowindextext="${row}"]');
        const down = ${DOC}.querySelector('[role=columnheader][aria-colindextext="${col}"]');
        if (!el && !(across && down)) return null;
        const a = across?.getBoundingClientRect(), d = down?.getBoundingClientRect();
        const r = el ? el.getBoundingClientRect() : { left: d.left, right: d.right, top: a.top, bottom: a.bottom, width: d.width, height: a.height };
        return { left: f.left + r.left, top: f.top + r.top, right: f.left + r.right, bottom: f.top + r.bottom, width: r.width, height: r.height };
      })()`);
    };
    const at = async (address, fx = 0.5, fy = 0.5) => {
      const box = await cellBox(address);
      assert.ok(box, `${address} is not drawn`);
      return [Math.round(box.left + box.width * fx), Math.round(box.top + box.height * fy)];
    };
    const centre = el => p.evaluate(`(() => { const r = (${el}).getBoundingClientRect(); const f = (${el}).ownerDocument === document ? { left: 0, top: 0 } : ${FRAME}.getBoundingClientRect(); return [f.left + r.left + r.width / 2, f.top + r.top + r.height / 2]; })()`);
    const clickOn = async el => {
      assert.ok(await p.waitFor(`!!(${el})`, 4000), `nothing to click: ${el.slice(0, 160)}`);
      let where = await centre(el);
      for (let n = 0; n < 20; n++) {
        await new Promise(resolve => setTimeout(resolve, 50));
        const now = await centre(el);
        if (now[0] === where[0] && now[1] === where[1]) break;
        where = now;
      }
      await p.click(...where);
    };
    const drag = async (from, to) => {
      await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0], y: from[1] });
      await p.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: from[0], y: from[1], button: 'left', buttons: 1, clickCount: 1 });
      for (let n = 1; n <= 8; n++) await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0] + (to[0] - from[0]) * n / 8, y: from[1] + (to[1] - from[1]) * n / 8, button: 'left', buttons: 1 });
      await p.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to[0], y: to[1], button: 'left', buttons: 0, clickCount: 1 });
    };
    /** Where the rows sit: the row header across the grid's middle, and its top. */
    const rowsAt = `(() => {
      const g = ${DOC}.querySelector('.sheet-grid').getBoundingClientRect();
      const y = (g.top + g.bottom) / 2;
      const h = [...${DOC}.querySelectorAll('[role=rowheader][aria-rowindextext]')].find(el => { const r = el.getBoundingClientRect(); return r.top <= y && r.bottom > y; });
      return h ? h.getAttribute('aria-rowindextext') + '@' + h.getBoundingClientRect().top : '';
    })()`;
    /**
     * Scrolls the cells with the wheel, and waits until they have moved and come to rest. `must`: fails when they do not
     * move (a clean-up scroll back may find them where they are already).
     */
    const wheel = async (x, y, deltaY, must = true) => {
      const before = await p.evaluate(rowsAt);
      await p.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
      const moved = await p.waitFor(`${rowsAt} !== ${JSON.stringify(before)}`, 3000);
      if (!moved && !must) return;
      assert.ok(moved, `the cells did not scroll from ${before}`);
      for (let n = 0; n < 40; n++) {
        const now = await p.evaluate(rowsAt);
        if (!await p.waitFor(`${rowsAt} !== ${JSON.stringify(now)}`, 150)) return;
      }
      assert.fail('the cells kept scrolling');
    };
    /** Whether a canvas of the marks shows the mark colour (#e03131) within a few pixels of a window point. */
    const inkAt = ([cx, cy]) => p.evaluate(`(() => {
      const f = ${FRAME}.getBoundingClientRect();
      for (const canvas of ${deep('canvas')}) {
        if (!canvas.closest('[data-sheet-marks]')) continue;
        const r = canvas.getBoundingClientRect();
        const x = ${cx} - f.left, y = ${cy} - f.top;
        if (!r.width || x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
        const fx = canvas.width / r.width, fy = canvas.height / r.height;
        const px = Math.round((x - r.left) * fx), py = Math.round((y - r.top) * fy), reach = Math.ceil(4 * fx);
        const d = canvas.getContext('2d').getImageData(Math.max(0, px - reach), Math.max(0, py - reach), reach * 2 + 1, reach * 2 + 1).data;
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128 && d[i] > 180 && d[i + 1] < 110 && d[i + 2] < 110) return true;
      }
      return false;
    })()`);
    const key = (k, options) => p.press(k, options);
    const undo = () => key('z', { meta: mac, ctrl: !mac });
    const redo = () => key('z', { meta: mac, ctrl: !mac, shift: true });
    const near = (actual, expected, slack = 2) => assert.ok(Math.abs(actual - expected) <= slack, `${actual} is not within ${slack} of ${expected}`);
    /** Comment mode on with the Shell's Comments button, or off with the toolbar's Close. */
    const setComments = async (on, { dismiss = true } = {}) => {
      if ((await p.evaluate(commenting)) === on) return;
      if (on) await clickOn(`document.querySelector('[data-comments-button] button')`);
      else await clickOn(toolButton('Close'));
      assert.ok(await p.waitFor(on ? `${commenting} && !!${TOOLS}` : `!${commenting}`, 5000), `comment mode did not turn ${on ? 'on' : 'off'}`);
      if (!on) return;
      // The keys go where the person last pressed: on the tools, in the sheet's page. The hint about clicking a cell
      // goes, as it would sit over a card beside the top rows.
      await clickOn(toolButton('Comment'));
      const hint = `${deep('h2')}.find(h => h.textContent.includes('Click a cell to comment'))?.closest('[role]')?.querySelector('button')`;
      if (dismiss && await p.waitFor(`!!${hint}`, 1500)) {
        await clickOn(hint);
        assert.ok(await p.waitFor(`!${hint}`, 3000), 'the hint stayed');
      }
    };
    /** Closes the open comment card and goes back to the comment tool. */
    const closeCard = async () => {
      const close = `${deep('[data-comments-layer]')}.flatMap(l => [...(l.shadowRoot?.querySelectorAll('button[aria-label=Close]') ?? [])])[0]`;
      if (await p.evaluate(`!!${close}`)) await clickOn(close);
      assert.ok(await p.waitFor(`!${close}`, 3000), 'the card stayed open');
      await setComments(true);
      await clickOn(toolButton('Comment'));
    };
    const corner = id => `${DOC}.querySelector('[data-comment-corner="${id}"]')`;
    const pictureOf = message => readPng(fs.readFileSync(path.join(root, '_comments', message.id, message.annotation.picture.file)));
    const focusGrid = () => p.click(...[1100, 700]);

    it('pinching over the sheet bars and Marks zooms only the cells', T, async () => {
      // A zoom at the edge can leave the grid scrolled. Keep the drawing cases' view untouched.
      const browser = await ctx.browserPromise;
      const zoom = `${DOC}?.querySelector('button[aria-label$=", Zoom"]')`;
      const sheet = await browser.load(pageUrl, { ready: zoom });
      const camera = () => sheet.evaluate(`({ zoom: parseFloat(${zoom}.textContent) / 100 })`);
      try {
        await pinchOver(sheet, "document.querySelector('header')");
        assert.equal(await sheet.evaluate('visualViewport.scale'), 1);
        await checkCanvasPinch(sheet, zoom, camera);
        await checkCanvasPinch(sheet, `${DOC}.querySelector('.sheet-formula-row')`, camera);
        await checkCanvasPinch(sheet, `${formatting}.querySelector('button')`, camera);
        await sheet.evaluate("document.querySelector('[data-comments-button] button').click()");
        assert.ok(await sheet.waitFor(toolButton('Pen')));
        await sheet.evaluate(`${toolButton('Pen')}.click()`);
        await checkCanvasPinch(sheet, toolButton('Pen'), camera);
        await checkCanvasPinch(sheet, `${DOC}.querySelector('[data-sheet-marks]')`, camera);
      } finally { await sheet.close(); }
    });

    it('leaves pinches over the sheet tools to the browser when chosen', T, async () => {
      const browser = await ctx.browserPromise;
      const zoom = `${DOC}?.querySelector('button[aria-label$=", Zoom"]')`;
      const sheet = await browser.load(pageUrl, { ready: zoom });
      try {
        await sheet.evaluate(`${zoom}.click()`);
        const option = `[...${DOC}.querySelectorAll('[role="menuitemcheckbox"]')].find(el => el.textContent.includes('Zoom shortcuts enlarge everything'))`;
        assert.ok(await sheet.waitFor(option));
        await sheet.evaluate(`${option}.click()`);
        await sheet.press('Escape');
        await sheet.evaluate("document.querySelector('[data-comments-button] button').click()");
        await pinchOver(sheet, toolButton('Pen'));
        assert.ok(await sheet.waitFor('visualViewport.scale > 1.1'));
        assert.equal(await sheet.evaluate(`${zoom}.textContent`), '100%');
      } finally {
        await sheet.evaluate("localStorage.removeItem('sheets-zoom-left-to-page')");
        await sheet.close();
      }
    });

    it('takes the formatting bar\'s place, takes the tool keys, and leaves the cells to select and edit', T, async () => {
      await focusGrid();
      await setComments(true, { dismiss: false });
      assert.ok(await p.waitFor(`${formatting}?.checkVisibility({ visibilityProperty: true }) === false`, 3000), 'the formatting bar shows beside the annotation tools');
      const names = await p.evaluate(toolNames);
      for (const name of ['Comment', 'Pen', 'Shapes', 'Text', 'Close']) assert.ok(names.includes(name), `${name} missing from ${names}`);
      assert.equal(await p.evaluate(toolPressed), 'Comment');
      await shot('sheets-toolbar-resting-light');
      await key('p');
      assert.equal(await p.evaluate(toolPressed), 'Pen');
      await key('r');
      assert.equal(await p.evaluate(toolPressed), 'Rectangle');
      await key('v');
      assert.equal(await p.evaluate(toolPressed), 'Comment');
      // The keys went to the tools, not into a cell.
      assert.equal(await p.evaluate(`${DOC}.querySelector('[role=gridcell][aria-colindextext=A][aria-rowindextext="1"]').textContent`), 'Quarter');
      // With nothing drawn, Escape ends comment mode, and the formatting bar is back.
      await key('Escape');
      assert.ok(await p.waitFor(`!${commenting} && ${formatting}?.checkVisibility({ visibilityProperty: true })`, 4000), 'Escape left comment mode on');
      // The cells still select, move by key and edit.
      // The Shell hears that comment mode ended (its Comments button is no longer pressed) before the cells are pressed.
      assert.ok(await p.waitFor(`document.querySelector('[data-comments-button] button')?.getAttribute('aria-pressed') !== 'true'`, 3000), 'the Shell still shows comment mode');
      await new Promise(resolve => setTimeout(resolve, 300));
      await p.click(...await at('B3'));
      assert.ok(await p.waitFor(`${DOC}.querySelector('textarea[aria-label="Formula bar"]')?.value === '120'`, 3000), 'B3 is not selected');
      await key('ArrowDown');
      assert.ok(await p.waitFor(`${DOC}.querySelector('textarea[aria-label="Formula bar"]')?.value === '140'`, 3000), 'ArrowDown did not move to B4');
      // Comment mode turned on while the cells' field keeps the focus (the Shell's button pressed from the page, so
      // the focus stays): the tool keys go to the tools, not into B4.
      await p.evaluate(`document.querySelector('[data-comments-button] button').click(); 1`);
      assert.ok(await p.waitFor(`${commenting} && !!${TOOLS}`, 4000), 'the Comments button did not turn comment mode on');
      await key('r');
      assert.equal(await p.evaluate(toolPressed), 'Rectangle', 'R did not reach the tools from the cells');
      await key('v');
      assert.equal(await p.evaluate(`${DOC}.querySelector('[role=gridcell][aria-colindextext=B][aria-rowindextext="4"]').textContent`), '140');
      assert.equal(await p.evaluate(`!!${DOC}.querySelector('.sheet-cell-editor:not([data-is-waiting])')?.value`), false, 'a key was typed into a cell');
      await key('Escape');
      assert.ok(await p.waitFor(`!${commenting}`, 4000), 'Escape left comment mode on');
      // A narrow window: the toolbar fits above the sheet tabs.
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 420, height: 760, deviceScaleFactor: 1, mobile: false });
      try {
        await setComments(true);
        const fits = `(() => { const f = ${FRAME}.getBoundingClientRect(); const r = ${TOOLS}.querySelector('[data-annotate-tools]').getBoundingClientRect(); const tabs = ${DOC}.querySelector('[role=tablist]')?.getBoundingClientRect(); return r.left >= 0 && r.right <= f.width && r.top > f.height / 2 && (!tabs || r.bottom <= tabs.top); })()`;
        assert.ok(await p.waitFor(fits, 4000), 'the toolbar does not fit a narrow window');
        await shot('sheets-toolbar-narrow-light');
        await p.colorScheme('dark');
        // The cells fade to the new theme (0.12 s): the shot waits for them.
        await new Promise(resolve => setTimeout(resolve, 400));
        await shot('sheets-toolbar-narrow-dark');
        await p.colorScheme('light');
        await setComments(false);
      } finally {
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
      }
    });

    it('draws a box round cells and an arrow between two, selects, undoes, moves and resizes them', T, async () => {
      await setComments(true);
      await key('r');
      assert.equal(await p.evaluate(toolPressed), 'Rectangle');
      // Round B2:C4.
      const [x1, y1] = await at('B2', 0.1, 0.15);
      const [x2, y2] = await at('C4', 0.9, 0.85);
      await drag([x1, y1], [x2, y2]);
      assert.ok(await p.waitFor(`(${toolPressed}) === 'Comment'`, 4000), `the tool goes back to pick with the box selected: ${await p.evaluate(toolPressed)}`);
      const names = await p.evaluate(toolNames);
      for (const name of ['Undo', 'Redo', 'Clear all', 'Write comment']) assert.ok(names.includes(name), `${name} missing from ${names}`);
      assert.ok(await inkAt([x1, (y1 + y2) / 2]), 'no box drawn');
      await shot('sheets-mark-selected-light');
      await undo();
      assert.equal(await inkAt([x1, (y1 + y2) / 2]), false, 'undo left the box');
      await redo();
      assert.ok(await inkAt([x1, (y1 + y2) / 2]), 'redo did not bring the box back');
      // Move it by its left edge 10 left, then pull its bottom-right corner 10 right.
      await drag([x1, Math.round((y1 + y2) / 2)], [x1 - 10, Math.round((y1 + y2) / 2)]);
      assert.ok(await inkAt([x1 - 10, (y1 + y2) / 2]), 'the box did not move');
      await drag([x2 - 10, y2], [x2, y2]);
      assert.ok(await inkAt([x2, (y1 + y2) / 2]), 'the box did not grow');
      await key('Escape');
      assert.ok(await p.evaluate(commenting), 'Escape with a mark selected ended comment mode');
      // An arrow from A6 to C6.
      await key('a');
      await drag(await at('A6', 0.5), await at('C6', 0.5));
      assert.ok(await inkAt(await at('B6')), 'no arrow');
      // An ellipse round the frozen header's Revenue and one round the merged note.
      await key('o');
      await drag(await at('B1', 0.05, 0.1), await at('B1', 0.95, 0.9));
      await key('o');
      await drag(await at('E2', 0.05, 0.1), await at('E2', 0.95, 0.9));
    });

    it('types a text label and stamps a step', T, async () => {
      await key('t');
      await p.click(...await at('D8'));
      assert.ok(await p.waitFor(`${deep('[data-annotate-text-field]')}.length === 1`, 4000), 'no text field');
      await p.type('Check');
      await key('Enter', { meta: mac, ctrl: !mac });
      assert.ok(await p.waitFor(`${deep('[data-annotate-text-field]')}.length === 0`, 4000), 'the label was not committed');
      await clickOn(toolButton('Shapes'));
      await clickOn(`${deep('[role="menuitemcheckbox"]')}.find(item => item.textContent.includes('Step'))`);
      assert.ok(await p.waitFor(`!${deep('[role="menu"]')}.some(menu => menu.getBoundingClientRect().height > 0)`, 3000), 'the shapes menu stayed open');
      assert.equal(await p.evaluate(toolPressed), 'Step');
      await p.click(...await at('D10'));
      await key('v');
      await shot('sheets-marks-every-kind-light');
      await p.colorScheme('dark');
      // The cells fade to the new theme (0.12 s): the shot waits for them.
      await new Promise(resolve => setTimeout(resolve, 400));
      await shot('sheets-marks-every-kind-dark');
      await p.colorScheme('light');
    });

    let first;
    it('posts the marks with the words, in sheet pixels naming ranges, with the grid\'s picture', T, async () => {
      // The selected column's header colour, which the picture leaves out (once the cells are back from the dark theme).
      await new Promise(resolve => setTimeout(resolve, 400));
      const lit = await p.evaluate(`(() => { const c = ${DOC}.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d'); g.fillStyle = getComputedStyle(${DOC}.querySelector('.sheet-column-header.is-active')).backgroundColor; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)]; })()`);
      await clickOn(toolButton('Write comment'));
      assert.ok(await p.waitFor(`${markButton} === 'Marks · 6'`, 4000), `Mark button: ${await p.evaluate(markButton)}`);
      // The comment's cells are outlined with a light tint, not filled, so the marks read first.
      const wash = await p.evaluate(`(() => { const e = [...${DOC}.querySelectorAll('.sheet-comment-wash')].find(e => e.getAttribute('data-is-open') !== 'false'); const cs = getComputedStyle(e); return { alpha: Number(/\\/\\s*([\\d.]+)\\)$/.exec(cs.backgroundColor)?.[1] ?? 1), outline: cs.boxShadow }; })()`);
      assert.ok(wash.alpha <= 0.15 && wash.outline.includes('inset'), `the cells of a comment with marks are filled: ${JSON.stringify(wash)}`);
      // The composer sits beside the marks, not on them.
      const card = await p.evaluate(`(() => { const f = ${FRAME}.getBoundingClientRect(); const r = ${deep('[data-comment-card]')}[0]?.getBoundingClientRect(); return r && { left: f.left + r.left, top: f.top + r.top, right: f.left + r.right, bottom: f.top + r.bottom }; })()`);
      const b2 = await cellBox('B2');
      const c4 = await cellBox('C4');
      assert.ok(card && (card.left >= c4.right || card.right <= b2.left || card.top >= c4.bottom || card.bottom <= b2.top), `the composer covers the box: ${JSON.stringify({ card, b2, c4 })}`);
      await shot('sheets-composer-beside-marks-light');
      await p.colorScheme('dark');
      // The cells fade to the new theme (0.12 s): the shot waits for them.
      await new Promise(resolve => setTimeout(resolve, 400));
      await shot('sheets-composer-beside-marks-dark');
      await p.colorScheme('light');
      // Back from the dark theme before the picture is taken.
      await new Promise(resolve => setTimeout(resolve, 400));
      await p.type('These quarters');
      await key('Enter');
      assert.ok(await until(() => threadWith('These quarters'), 10000), 'not posted');
      first = threadWith('These quarters');
      const message = first.messages[0];
      const annotation = message.annotation;
      assert.ok(annotation, 'no annotation');
      assert.deepEqual(annotation.space.kind, 'sheet');
      assert.equal(annotation.space.unit, 'px');
      assert.deepEqual(annotation.space.at, { sheet: 'Sheet1' });
      assert.ok(annotation.frame.w > 0 && annotation.frame.h > 0);
      assert.deepEqual(annotation.marks.map(m => m.kind), ['rect', 'arrow', 'ellipse', 'ellipse', 'text', 'step']);
      assert.equal(annotation.marks[5].value, '1');
      const target = id => annotation.targets.findIndex(t => t.id === id);
      const [rect, arrow, header, merged] = annotation.marks;
      assert.ok(rect.covers?.includes(target('Sheet1!B2:C4')), JSON.stringify({ rect, targets: annotation.targets }));
      assert.equal(annotation.targets[target('Sheet1!B2:C4')].kind, 'range');
      assert.equal(annotation.targets[arrow.from]?.id, 'Sheet1!A6', JSON.stringify({ arrow, targets: annotation.targets }));
      assert.equal(annotation.targets[arrow.to]?.id, 'Sheet1!C6', JSON.stringify({ arrow, targets: annotation.targets }));
      assert.equal(annotation.targets[arrow.from].label, 'Total');
      // The frozen header row is named as the header, not the row scrolled under it; the merged cell as one cell.
      assert.deepEqual(header.covers?.map(i => annotation.targets[i].id), ['Sheet1!B1'], JSON.stringify({ header, targets: annotation.targets }));
      assert.equal(annotation.targets[header.covers[0]].label, 'Revenue');
      const note = annotation.targets[merged.covers?.[0]];
      assert.deepEqual([note?.id, note?.kind, note?.label], ['Sheet1!E2:F3', 'cell', 'Merged note'], JSON.stringify({ merged, targets: annotation.targets }));
      // Sheet pixels: the box's left edge on B2's, as the cells are drawn at 100%.
      const bounds = annotation.targets[target('Sheet1!B2:C4')].bounds;
      near(bounds[2], c4.right - b2.left, 1);
      near(bounds[3], c4.bottom - b2.top, 1);
      // Where the comment is, for the agent.
      assert.equal(first.location.space.kind, 'sheet');
      assert.deepEqual(first.location.space.at, { sheet: 'Sheet1' });
      assert.match(first.location.target.id, /^Sheet1!/);
      assert.ok(['cell', 'range'].includes(first.location.target.kind));
      // The picture: the cells and the marks, not the selection or the comment marks; and its thumbnail.
      const folder = path.join(root, '_comments', message.id);
      const png = pictureOf(message);
      assert.deepEqual([png.width, png.height], [annotation.picture.width, annotation.picture.height]);
      assert.ok(Math.max(png.width, png.height) <= 1600);
      const red = pixelsLike(png, [224, 49, 49]);
      assert.ok(red && red.n > 100, 'no marks in the picture');
      assert.equal(pixelsLike(png, lit, 6), null, `the picture lights the selected header (${lit})`);
      const dark = pixelsLike(png, [30, 30, 30], 120);
      assert.ok(dark && dark.n > 50, 'no text of the cells in the picture');
      assert.equal(fs.readFileSync(path.join(folder, 'thumb.webp')).subarray(0, 4).toString(), 'RIFF');
      if (shots) fs.copyFileSync(path.join(folder, annotation.picture.file), path.join(shots, 'sheets-stored-marked-1.png'));
    });

    it('numbers the comment, draws its marks again while it is open, and ends the marks with the card', T, async () => {
      assert.equal(first.n, 1);
      // The comment's mark on its last cell opens it.
      await clickOn(corner(first.id));
      const card = `${deep('*')}.find(el => el.textContent.trim().startsWith('E2E') && el.textContent.includes('#1'))`;
      assert.ok(await p.waitFor(`!!${card}`, 4000), 'the card does not say #1');
      const b2 = await at('B2', 0.1, 0.5);
      assert.ok(await until(() => inkAt([b2[0] - 10, b2[1]]), 4000), 'the open thread shows no marks');
      await shot('sheets-card-with-marks-light');
      await closeCard();
      assert.ok(await until(async () => !(await inkAt([b2[0] - 10, b2[1]])), 4000), 'the marks stayed after closing');
      // A plain comment on A14 (outside the first comment's range, whose cells open it), numbered next, with its place
      // for the agent.
      await p.click(...await at('A14'));
      assert.ok(await p.waitFor(`!!${composerField}`, 4000), 'no composer on A14');
      await p.type('Plain words');
      await key('Enter');
      assert.ok(await until(() => threadWith('Plain words'), 10000), 'not posted');
      const plain = threadWith('Plain words');
      assert.equal(plain.n, 2);
      assert.deepEqual(plain.location.target, { id: 'Sheet1!A14', kind: 'cell', label: 'Item 14', bounds: plain.location.target.bounds });
      assert.equal(plain.location.space.at.sheet, 'Sheet1');
      assert.equal(plain.messages[0].annotation, undefined);
      // The list says the numbers.
      const { threads: listed } = await ctx.cli.json(['comments', root, '--json']);
      assert.deepEqual(listed.map(t => t.n).sort(), [1, 2]);
      await closeCard();
      await shot('sheets-numbered-light');
    });

    let boxThread;
    it('keeps marks with their cells when rows go in above, and shows the picture once the range changed', T, async () => {
      await key('r');
      await drag(await at('B3', 0.05, 0.1), await at('C5', 0.95, 0.9));
      await clickOn(toolButton('Write comment'));
      assert.ok(await p.waitFor(`${markButton} === 'Marks · 1'`, 4000));
      await p.type('Ride along');
      await key('Enter');
      assert.ok(await until(() => threadWith('Ride along'), 10000), 'not posted');
      boxThread = threadWith('Ride along');
      assert.equal(boxThread.location.target.id, 'Sheet1!B3:C5', JSON.stringify(boxThread.location));
      await clickOn(corner(boxThread.id));
      // The card is open: two rows go in above, and the marks go down with B3:C5, now B5:C7.
      const before = await cellBox('B3');
      const info = await ctx.cli.json(['info', root, '--json']);
      await ctx.cli.json(['update', root, edits(info.revision, [{ kind: 'insertRows', sheet: 'Sheet1', besideRow: 2, side: 'above', count: 2 }])]);
      assert.ok(await p.waitFor(`${DOC}.querySelector('[role=gridcell][aria-colindextext=A][aria-rowindextext="4"]')?.textContent === 'Q1'`, 8000), 'the rows did not reach the page');
      const moved = await at('B5', 0.05, 0.5);
      assert.ok(await until(() => inkAt([moved[0] - 2, moved[1]]), 4000), 'the marks did not follow the cells');
      assert.ok(!(await inkAt([before.left + 2, before.top + before.height / 2])) || before.top + 2 * before.height < moved[1], 'the marks stayed where they were');
      await closeCard();
      // Rows inserted inside the range change its shape: the card shows the picture as it was posted, and says so.
      const again = await ctx.cli.json(['info', root, '--json']);
      await ctx.cli.json(['update', root, edits(again.revision, [{ kind: 'insertRows', sheet: 'Sheet1', besideRow: 6, side: 'above', count: 4 }])]);
      assert.ok(await p.waitFor(`${DOC}.querySelector('[role=gridcell][aria-colindextext=A][aria-rowindextext="10"]')?.textContent === 'Q3 revenue'`, 8000), 'the rows did not reach the page');
      await clickOn(corner(boxThread.id));
      assert.ok(await p.waitFor(`${deep('[data-annotation-picture] img')}.length === 1`, 6000), 'no picture in the card');
      assert.match(await p.evaluate(`${deep('[data-annotation-picture] figcaption')}[0].textContent`), /changed/);
      await shot('sheets-fallback-picture-light');
      await closeCard();
    });

    it('adds marks to a comment on a cell and keeps the cell as its place', T, async () => {
      await p.click(...await at('H12'));
      assert.ok(await p.waitFor(`${markButton} === 'Add marks'`, 4000), `no Add marks button: ${await p.evaluate(markButton)}`);
      // A comment without marks keeps its cells filled.
      const fill = `Number(/\\/\\s*([\\d.]+)\\)$/.exec(getComputedStyle([...${DOC}.querySelectorAll('.sheet-comment-wash')].find(e => e.getAttribute('data-is-open') !== 'false')).backgroundColor)?.[1] ?? 1)`;
      assert.ok(await p.waitFor(`${fill} >= 0.3`, 3000), `the plain comment's cell is not filled: ${await p.evaluate(fill)}`);
      await shot('sheets-plain-cell-composer-light');
      await assertMarkInHeader({ run: expr => p.evaluate(expr), deep: deep });
      await clickOn(named('Add marks'));
      await key('o');
      await drag(await at('H12', 0.05, 0.1), await at('H12', 0.95, 0.9));
      await clickOn(toolButton('Write comment'));
      assert.ok(await p.waitFor(`${markButton} === 'Marks · 1'`, 4000));
      await p.type('About the cell');
      await key('Enter');
      assert.ok(await until(() => threadWith('About the cell'), 10000));
      const thread = threadWith('About the cell');
      assert.equal(thread.location.target.id, 'Sheet1!H12');
      assert.equal(thread.messages[0].annotation.marks[0].kind, 'ellipse');
      await closeCard();
    });

    it('draws with one finger while a second rests, keeps a cancelled touch, adds a shape with Enter, and keeps the toolbar\'s arrows', T, async () => {
      await key('p');
      const one = ([x, y]) => ({ x, y, id: 1, radiusX: 2, radiusY: 2, force: 1 });
      const rest = { ...one(await at('D20')), id: 2 };
      const [ax, ay] = await at('H8', 0.2);
      const [bx] = await at('K8', 0.8);
      await p.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [one([ax, ay])] });
      await p.cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [one([ax + (bx - ax) / 4, ay])] });
      await p.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [one([ax + (bx - ax) / 4, ay]), rest] });
      for (let n = 2; n <= 8; n++) await p.cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [one([ax + (bx - ax) * n / 8, ay]), rest] });
      await p.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [one([bx, ay])] });
      await p.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      assert.ok(await until(() => inkAt([Math.round((ax + bx) / 2), ay]), 3000), 'the stroke went with the second finger');
      assert.equal(await inkAt(await at('D20')), false, 'the resting finger drew');
      // A touch the browser cancels keeps what was drawn.
      const [cx, cy] = await at('H10', 0.2);
      const [dx] = await at('K10', 0.8);
      await p.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [one([cx, cy])] });
      for (let n = 1; n <= 8; n++) await p.cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [one([cx + (dx - cx) * n / 8, cy])] });
      await p.cdp('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      assert.ok(await until(() => inkAt([Math.round((cx + dx) / 2), cy]), 3000), 'a cancelled touch lost its stroke');
      // Enter with the rectangle adds one over the middle of the cells shown, selected, with the pick in hand.
      const ink = `(() => { let sum = 0; for (const canvas of ${deep('canvas')}) { if (!canvas.closest('[data-sheet-marks]') || !canvas.width) continue; const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128 && d[i] > 180 && d[i + 1] < 110) sum += i; } return sum; })()`;
      const strokes = await p.evaluate(ink);
      await key('r');
      // From the cells (the toolbar's own Enter presses its focused button).
      await p.evaluate(`${DOC}.querySelector('.sheet-cell-editor').focus(); 1`);
      await key('Enter');
      assert.ok(await p.waitFor(`(${toolPressed}) === 'Comment'`, 4000), `Enter left the rectangle tool in hand: ${await p.evaluate(toolPressed)}`);
      assert.ok(await until(async () => (await p.evaluate(ink)) !== strokes, 3000), 'Enter added no rectangle');
      // The toolbar is one Tab stop whose arrows move between its controls, not the selected mark.
      const drawn = await p.evaluate(ink);
      const focused = `${TOOLS}.activeElement?.getAttribute('aria-label') ?? ${TOOLS}.activeElement?.textContent.trim()`;
      await clickOn(toolButton('Comment'));
      assert.equal(await p.evaluate(`[...${TOOLS}.querySelectorAll('[data-annotate-tools] button')].filter(b => b.tabIndex === 0).length`), 1, 'more than one Tab stop');
      await key('ArrowRight');
      assert.equal(await p.evaluate(focused), 'Pen');
      await key('End');
      assert.equal(await p.evaluate(focused), 'Close');
      assert.equal(await p.evaluate(ink), drawn, 'an arrow in the toolbar moved the selected mark');
      // Enter there presses the focused button rather than adding a mark.
      await key('Home');
      await key('ArrowRight');
      await key('Enter');
      assert.ok(await p.waitFor(`(${toolPressed}) === 'Pen'`, 3000), `Enter on the toolbar's Pen: ${await p.evaluate(toolPressed)}`);
      // Done here: drop these marks.
      await clickOn(toolButton('Close'));
      await clickOn(named('Discard'));
      assert.ok(await p.waitFor(`!${commenting}`, 4000), 'Discard left comment mode on');
      await setComments(true);
    });

    it('asks before leaving with marks that are not posted, from Close and from Escape', T, async () => {
      await key('r');
      await drag(await at('H14'), await at('I16'));
      const question = `${deep('[data-annotate-discard]')}[0]`;
      await clickOn(toolButton('Close'));
      assert.ok(await p.waitFor(`!!${question}`, 4000), 'no question');
      await clickOn(named('Keep editing'));
      assert.ok(await p.waitFor(`!${question} && ${commenting}`, 4000));
      assert.ok(await inkAt(await at('H15')), 'Keep editing lost the marks');
      // The Shell's Comments button asks too.
      await clickOn(`document.querySelector('[data-comments-button] button')`);
      assert.ok(await p.waitFor(`!!${question}`, 4000), 'no question from the Comments button');
      await clickOn(named('Discard'));
      assert.ok(await p.waitFor(`!${commenting}`, 4000), 'Discard left comment mode on');
      await setComments(true);
      assert.equal(await inkAt(await at('H15')), false, 'the marks came back');
    });

    it('offers to try again or post without a picture when the picture cannot be taken', T, async () => {
      const encode = `${FRAME}.contentWindow.HTMLCanvasElement.prototype`;
      await p.evaluate(`${encode}.__toBlob = ${encode}.toBlob; ${encode}.toBlob = function (done) { setTimeout(() => done(null)); }; 1`);
      try {
        await key('r');
        await drag(await at('H18'), await at('I20'));
        await clickOn(toolButton('Write comment'));
        await p.type('Picture refused');
        await key('Enter');
        assert.ok(await p.waitFor(`!!${named('Try again')}`, 8000), 'no Try again');
        await shot('sheets-picture-failed-light');
        await p.evaluate(`${encode}.toBlob = ${encode}.__toBlob; 1`);
        await clickOn(named('Try again'));
        assert.ok(await until(() => threadWith('Picture refused')?.messages[0].annotation?.picture, 10000), 'Try again did not post the picture');
        await p.evaluate(`${encode}.toBlob = function () {}; 1`);
        await closeCard();
        await key('r');
        await drag(await at('J18'), await at('K20'));
        await clickOn(toolButton('Write comment'));
        await p.type('Picture stuck');
        await key('Enter');
        assert.ok(await p.waitFor(`!!${named('Post without picture')}`, 10000), 'no Post without picture after the wait');
        await clickOn(named('Post without picture'));
        assert.ok(await until(() => threadWith('Picture stuck'), 10000));
        const stuck = threadWith('Picture stuck').messages[0];
        assert.equal(stuck.annotation?.marks.length, 1);
        assert.equal(stuck.annotation.picture, undefined);
      } finally {
        await p.evaluate(`${encode}.toBlob = ${encode}.__toBlob ?? ${encode}.toBlob; 1`);
      }
      await closeCard();
    });

    it('sends the agent the number, the box, the marks naming the cells and the picture', { timeout: 60000 }, async () => {
      const waiter = await ctx.cli.start(['wait', root, '--timeout', '60'], { firstLine: false });
      try {
        assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting')), 10000), 'the agent is not waiting');
        await key('r');
        await drag(await at('J12', 0.05, 0.1), await at('K14', 0.95, 0.9));
        await clickOn(toolButton('Write comment'));
        const box = `${deep('[role="checkbox"]')}[0]`;
        assert.ok(await p.waitFor(`!!${box}`, 6000), 'no Send to Agent');
        if ((await p.evaluate(`${box}.getAttribute('aria-checked')`)) !== 'true') await clickOn(box);
        await p.type('Say it louder');
        await key('Enter');
        const { code } = await Promise.race([waiter.exited, new Promise(resolve => setTimeout(() => resolve({ code: 'timeout' }), 20000))]);
        const text = waiter.stdout();
        assert.equal(code, 0, text + waiter.stderr());
        const thread = threadWith('Say it louder');
        assert.match(text, new RegExp(`Comment: #${thread.n}\\b`));
        assert.match(text, /Where: J12:K14 \(sheet Sheet1;/);
        assert.match(text, /Target box: x [-\d.]+, y [-\d.]+, w [\d.]+, h [\d.]+, in sheet pixels/);
        assert.match(text, /Marks \(1\)[^\n]*\n {2}1\. [^\n]*box[^\n]*around[^\n]*Sheet1!J12:K14/);
        const file = /Picture: (.+)/.exec(text)?.[1]?.trim();
        assert.ok(file && fs.existsSync(file), `no picture file: ${file}`);
        if (shots) fs.copyFileSync(file, path.join(shots, 'sheets-stored-marked-2.png'));
      } finally {
        waiter.child.kill();
      }
      await closeCard();
    });

    it('takes no picture over a chart, posts the marks without one naming the chart, and tells the agent the chart', { timeout: 90000 }, async () => {
      // A chart over H2 (in its own sandboxed frame, which a picture of the page cannot take).
      const code = "export default () => <sheet.Visualize data-component='costs' sources={{rows:{kind:'ref', ref:'input/rows', adapter:{kind:'cells'}}, chartSize:{kind:'data', data:[{width:320, height:200}]}}}>{({rows, chartSize}) => { const {width, height} = chartSize.at(0); const body = rows.slice(1).filter(r => typeof r.at(1).value === 'number'); const most = Math.max(1, ...body.map(r => r.at(1).value)); const band = width / Math.max(1, body.length); return <svg width='320' height='200' viewBox={`0 0 ${width} ${height}`} role='img' aria-label='Costs'>{body.map((r, i) => <rect key={i} x={i * band + 4} y={height - height * r.at(1).value / most} width={band - 8} height={height * r.at(1).value / most} fill='var(--chart-categorical-1)'/>)}</svg>; }}</sheet.Visualize>;";
      const info = await ctx.cli.json(['info', root, '--json']);
      const file = path.join(tmpDir('sheets-marks-chart'), 'chart.json');
      fs.writeFileSync(file, JSON.stringify([
        { $lid: 'w', verb: 'create', payload: { code } },
        { verb: 'update', payload: { kind: 'applyEdits', base: info.revision, edits: [{ kind: 'addChart', chart: { name: 'Quarterly costs', caption: '', widget: '$lid:w', inputs: [{ name: 'rows', cells: { sheet: 'Sheet1', range: 'A4:B7' } }], sheet: 'Sheet1', topLeft: 'H2', widthInPixels: 320, heightInPixels: 200 } }] } },
      ]));
      const out = await ctx.cli.json(['batch', root, file]);
      assert.equal(out.acks[0].outcome, 'published', JSON.stringify(out));
      const { charts } = await ctx.cli.json(['read', root, JSON.stringify({ kind: 'readCharts', sheet: 'Sheet1' })]);
      const chartId = charts[0].chartId;
      const chartFrame = `${DOC}.querySelector('iframe.sheet-chart-frame[data-is-on-show="true"]')`;
      assert.ok(await p.waitFor(`!!${chartFrame}`, 20000), 'the chart was not drawn');
      const box = await p.evaluate(`(() => { const f = ${FRAME}.getBoundingClientRect(); const r = ${chartFrame}.getBoundingClientRect(); return { left: f.left + r.left, top: f.top + r.top, width: r.width, height: r.height }; })()`);
      const onChart = (fx, fy) => [Math.round(box.left + box.width * fx), Math.round(box.top + box.height * fy)];
      const waiter = await ctx.cli.start(['wait', root, '--timeout', '60'], { firstLine: false });
      try {
        assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting')), 10000), 'the agent is not waiting');
        await setComments(true);
        // A box round the chart, drawn on it alone.
        await key('r');
        await drag(onChart(0.04, 0.06), onChart(0.96, 0.94));
        await clickOn(toolButton('Write comment'));
        const check = `${deep('[role="checkbox"]')}[0]`;
        assert.ok(await p.waitFor(`!!${check}`, 6000), 'no Send to Agent');
        if ((await p.evaluate(`${check}.getAttribute('aria-checked')`)) !== 'true') await clickOn(check);
        await p.type('Fix this chart');
        await key('Enter');
        // The picture cannot be taken over the chart: the card says so and offers both ways on.
        assert.ok(await p.waitFor(`!!${named('Try again')} && !!${named('Post without picture')}`, 10000), 'no Try again or Post without picture over the chart');
        await shot('sheets-chart-picture-failed-light');
        assert.equal(threadWith('Fix this chart'), undefined, 'posted before the person chose');
        await clickOn(named('Post without picture'));
        assert.ok(await until(() => threadWith('Fix this chart'), 10000), 'not posted');
        const thread = threadWith('Fix this chart');
        const annotation = thread.messages[0].annotation;
        assert.equal(annotation?.marks.length, 1);
        assert.equal(annotation.picture, undefined);
        // The marks and the place name the chart, by the id the files use and its title, not the cells it hides.
        assert.deepEqual(annotation.targets.map(t => [t.kind, t.id, t.label]), [['chart', chartId, 'Quarterly costs']], JSON.stringify(annotation.targets));
        assert.deepEqual(annotation.marks[0].covers, [0]);
        assert.deepEqual([thread.location.target.kind, thread.location.target.id, thread.location.target.label], ['chart', chartId, 'Quarterly costs'], JSON.stringify(thread.location));
        assert.equal(thread.label, 'Quarterly costs');
        // What the agent is sent: the chart, and no picture.
        const { code: exit } = await Promise.race([waiter.exited, new Promise(resolve => setTimeout(() => resolve({ code: 'timeout' }), 20000))]);
        const text = waiter.stdout();
        assert.equal(exit, 0, text + waiter.stderr());
        assert.match(text, /Where: Quarterly costs \(sheet Sheet1; chart /, text);
        assert.ok(text.includes(chartId), text);
        assert.match(text, /Marks \(1\)[^\n]*\n {2}1\. [^\n]*box[^\n]*around[^\n]*chart[^\n]*Quarterly costs/, text);
        assert.doesNotMatch(text, /Picture: /, text);
      } finally {
        waiter.child.kill();
      }
      await closeCard();
      // The chart goes, so it is not under the marks drawn next.
      const now = await ctx.cli.json(['info', root, '--json']);
      await ctx.cli.json(['update', root, edits(now.revision, [{ kind: 'deleteChart', chartId }])]);
      assert.ok(await p.waitFor(`!${chartFrame}`, 8000), 'the chart stayed');
    });

    for (const [zoom, ratio, scroll] of [[1, 1, 0], [1.5, 2, 0], [1, 2, 600]]) {
      it(`keeps a box drawn at ${zoom * 100}% (${ratio}× pixels, scrolled ${scroll}) on the cells under the pointer, and its picture in line`, T, async () => {
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: ratio, mobile: false });
        try {
          assert.ok(await p.waitFor(`devicePixelRatio === ${ratio}`, 3000), `the window is not at ${ratio}×`);
          await setComments(true);
          // No card open and no marks left by a case before.
          await closeCard();
          if (await p.evaluate(`(${toolButton('Write comment')})?.getAttribute('aria-disabled') === null`)) {
            await shot('fail-marks-left');
            assert.fail('marks from an earlier case are still drawn and not posted');
          }
          if (zoom !== 1) {
            // The Zoom menu's Zoom in steps the cells' zoom: 125%, then 150%.
            await clickOn(`${DOC}.querySelector('button[aria-label$=", Zoom"]')`);
            for (let n = 0; n < 2; n++) await clickOn(`${DOC}.querySelector('[role=menuitem][aria-label="Zoom in"]')`);
            await key('Escape');
            assert.ok(await p.waitFor(`!${DOC}.querySelector('[role=menuitem][aria-label="Zoom in"]')`, 3000), 'the Zoom menu stayed open');
            assert.ok(await p.evaluate(commenting), 'the Zoom menu ended comment mode');
            await clickOn(toolButton('Comment'));
            assert.ok(await p.waitFor(`${DOC}.querySelector('button[aria-label="${zoom * 100}%, Zoom"]')`, 4000), `the zoom did not change: ${await p.evaluate(`${DOC}.querySelector('button[aria-label$=", Zoom"]')?.getAttribute('aria-label')`)}`);
          }
          if (scroll) await wheel(...await at('D20'), scroll);
          // Cells well in view (the zoom keeps the middle of the view where it was): the third and fourth columns
          // shown, the fifth to seventh rows under the frozen one.
          const shown = await p.evaluate(`(() => {
            const g = ${DOC}.querySelector('.sheet-grid').getBoundingClientRect();
            const inside = r => r.left >= g.left && r.right <= g.right && r.top >= g.top && r.bottom <= g.bottom - 40;
            const columns = [...${DOC}.querySelectorAll('[role=columnheader][aria-colindextext]')].filter(el => inside(el.getBoundingClientRect())).map(el => el.getAttribute('aria-colindextext'));
            const rows = [...${DOC}.querySelectorAll('[role=rowheader][aria-rowindextext]')].filter(el => inside(el.getBoundingClientRect())).map(el => el.getAttribute('aria-rowindextext')).filter(n => n !== '1');
            return { columns, rows };
          })()`);
          const top = shown.columns[2] + shown.rows[4];
          const bottom = shown.columns[3] + shown.rows[6];
          assert.ok(await cellBox(top), `${top} is not in view`);
          await key('r');
          assert.ok(await p.waitFor(`${toolPressed} === 'Rectangle'`, 3000), `R took ${await p.evaluate(toolPressed)}, not the box`);
          const from = await at(top, 0.1, 0.1);
          const to = await at(bottom, 0.9, 0.9);
          // A press on a pin (an earlier case's thread) opens that thread rather than drawing.
          await assertClearStart(p, from);
          await drag(from, to);
          await drawnAt(p, deep('[data-sheet-marks] canvas'), ratio, async () => {
            await shot(`fail-no-box-${zoom}-${ratio}-${scroll}`);
            return `tool ${await p.evaluate(toolPressed)}, cards ${await p.evaluate(`${deep('[data-comment-card]')}.length`)}, at the start ${await pressLandsOn(p, from)}`;
          });
          await clickOn(toolButton('Write comment'));
          const words = `Drawn at ${zoom} ${ratio} ${scroll}`;
          await p.type(words);
          await key('Enter');
          assert.ok(await until(() => threadWith(words), 10000), 'not posted');
          const thread = threadWith(words);
          const annotation = thread.messages[0].annotation;
          assert.ok(annotation, `posted without marks: ${JSON.stringify(thread)}`);
          const [rect] = annotation.marks;
          // The corners where the cells were pressed, a tenth in from their edges, as the targets measure the cells.
          const [range] = (annotation.targets ?? []).filter(t => t.kind === 'range');
          assert.equal(range?.id, `Sheet1!${top}:${bottom}`, JSON.stringify(annotation));
          const [bx, by, bw, bh] = range.bounds;
          const cell = await cellBox(top);
          const cw = cell.width / zoom, ch = cell.height / zoom;
          // Whole window pixels are pressed: a corner is within one of them (in sheet pixels, 1 / zoom) and a rounding.
          const slack = 0.5 / zoom + 1;
          near(rect.x1, bx + cw * 0.1, slack);
          near(rect.y1, by + ch * 0.1, slack);
          near(rect.x2, bx + bw - cw * 0.1, slack);
          near(rect.y2, by + bh - ch * 0.1, slack);
          // The picture: at most 1600 on its longest side, as sharp as the screen, showing the grid in view (headers too,
          // what the person saw) with the box where the marks put it.
          const png = pictureOf(thread.messages[0]);
          assert.ok(Math.max(png.width, png.height) <= 1600, `picture ${png.width}×${png.height}`);
          const red = pixelsLike(png, [224, 49, 49]);
          assert.ok(red, 'no marks in the picture');
          const half = rect.width / 2;
          // The grid's top left corner in the window: the row headers' left edge, the column headers' top.
          const grid = await p.evaluate(`(() => {
            const f = ${FRAME}.getBoundingClientRect();
            const across = ${DOC}.querySelector('[role=rowheader]').getBoundingClientRect();
            const down = ${DOC}.querySelector('[role=columnheader]').getBoundingClientRect();
            const layer = ${DOC}.querySelector('[data-sheet-marks]').getBoundingClientRect();
            return [f.left + across.left, f.top + down.top, f.left + layer.right];
          })()`);
          // Picture pixels per window pixel: the screen's, or less where the longest side would pass 1600.
          const k = png.width / (grid[2] - grid[0]);
          assert.ok(k <= ratio + 0.01 && (k > ratio - 0.01 || Math.max(png.width, png.height) === 1600), `picture ${png.width}×${png.height} at ${k} pixels a window pixel`);
          near(red.x1, (from[0] - grid[0]) * k - half * zoom * k, 3 + ratio);
          near(red.y1, (from[1] - grid[1]) * k - half * zoom * k, 3 + ratio);
          near(red.x2 - red.x1 + 1, (rect.x2 - rect.x1 + rect.width) * zoom * k, 4);
          // Inside the box, the cells' own text and lines, not ink.
          const inside = png.pixel(Math.round((red.x1 + red.x2) / 2), Math.round((red.y1 + red.y2) / 2));
          assert.ok(!(inside[0] > 180 && inside[1] < 110), `ink inside the box in the picture: ${inside}`);
          if (shots) fs.copyFileSync(path.join(root, '_comments', thread.messages[0].id, annotation.picture.file), path.join(shots, `sheets-stored-${zoom * 100}-${ratio}x-${scroll}.png`));
          // The sheet opens no card after a post: the composer goes, and the next case finds nothing open.
          assert.ok(await p.waitFor(`!${composerField}`, 6000), 'the composer stayed after the post');
          await closeCard();
        } finally {
          if (zoom !== 1) {
            await clickOn(`${DOC}.querySelector('button[aria-label$=", Zoom"]')`);
            await clickOn(`${DOC}.querySelector('[role=menuitemradio]')`);
            assert.ok(await p.waitFor(`${DOC}.querySelector('button[aria-label="100%, Zoom"]')`, 4000), 'the zoom did not go back');
          }
          if (scroll) await wheel(...await at(scroll ? 'D33' : 'D20'), -scroll * 2, false);
          await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        }
      });
    }

    it('shows each comment\'s number in its open card, its hover and the list, with a thumbnail for marks', T, async () => {
      // Threads 7, 42 (resolved), 128 (with a reply since) and 1024, by different people, on cells of their own, with
      // the comment with marks posted above.
      const real = threadWith('These quarters');
      const plain = threadWith('Plain words');
      const on = (row, col) => plain.anchor.replace(/row_([^./]+)\.\d+/, `row_$1.${row}`).replace(/col_([^./]+)\.\d+$/, `col_$1.${col}`);
      const at = '2026-12-01T09:00:00.000Z';
      const seed = (n, row, author, extra = {}, replies = []) => ({
        id: `c_seed${n}`, n, anchor: on(row, 6), label: `G${n}`, status: 'open', createdAt: at, updatedAt: at,
        messages: [{ id: `m_seed${n}`, author, text: `Thread ${n}`, at }, ...replies],
        ...extra,
      });
      const file = path.join(root, 'comments.json');
      const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
      fs.writeFileSync(file, JSON.stringify({ ...stored, next: 1025, threads: [
        real,
        seed(7, 7, { kind: 'user', name: 'You' }),
        seed(42, 9, { kind: 'agent', name: 'Agent' }, { status: 'resolved' }),
        seed(128, 11, { kind: 'user', name: 'Ada' }, { updatedAt: '2026-12-02T10:00:00.000Z' }, [{ id: 'm_seed128b', author: { kind: 'agent', name: 'Agent' }, text: 'Done', at: '2026-12-02T10:00:00.000Z' }]),
        seed(1024, 13, { kind: 'user', name: 'Grace' }),
      ] }));
      await setComments(false);
      await p.evaluate('location.reload(); 1');
      assert.ok(await p.waitFor(`!!${DOC}?.querySelector('[data-comment-corner="c_seed1024"]')`, 15000), 'the seeded comments are not on the cells');
      // The open card's header: its number.
      await clickOn(corner('c_seed1024'));
      const header = `${deep('*')}.find(el => el.children.length === 0 && /^#1024 · /.test(el.textContent.trim()))`;
      assert.ok(await p.waitFor(`!!${header}`, 4000), 'the open card does not say #1024');
      await shot('sheets-numbered-card-light');
      await closeCard();
      await setComments(false);
      // The hover over a commented cell: its number with who wrote it.
      await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...(([x, y]) => ({ x, y }))(await centre(corner('c_seed128'))) });
      const peek = `${deep('*')}.find(el => el.children.length === 0 && /^#128\\b/.test(el.textContent.trim()))`;
      assert.ok(await p.waitFor(`!!${peek}`, 4000), 'the hover does not say #128');
      await shot('sheets-numbered-hover-light');
      // The list of every comment, by number, the comment with marks with its thumbnail.
      await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 200, y: 700 });
      assert.ok(await p.waitFor(`!${peek}`, 4000), 'the hover card stayed');
      await clickOn(`document.querySelector('button[aria-label="More comment options"]')`);
      await clickOn(`[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Show all comments'))`);
      const rows = `${deep('[data-comment-number]')}.map(el => el.textContent.trim())`;
      // The menu that opened the list has faded.
      await new Promise(resolve => setTimeout(resolve, 400));
      await shot('sheets-numbered-list-light');
      assert.ok(await p.waitFor(`['#7', '#128', '#1024', '#${real.n}'].every(n => ${rows}.some(text => text.startsWith(n + ' ')))`, 6000), `rows: ${JSON.stringify(await p.evaluate(rows))}`);
      assert.ok(await p.waitFor(`${deep('[data-annotation-thumb] img')}.some(img => img.complete && img.naturalWidth > 16)`, 6000), 'no thumbnail in the list');
      // The resolved one, with "Show resolved" ticked.
      await clickOn(`${deep('button[aria-label=Filter]')}[0]`);
      await clickOn(`${deep('[role=menuitemcheckbox]')}.find(item => item.textContent.includes('Show resolved'))`);
      assert.ok(await p.waitFor(`${rows}.some(text => text.startsWith('#42 '))`, 4000), `no #42 with Show resolved: ${JSON.stringify(await p.evaluate(rows))}`);
      await key('Escape');
    });

    it('ends with no problems in the page', T, async () => {
      await setComments(false);
      assert.deepEqual(p.problems, []);
    });
    it('reaches the annotation tools, Write comment and the comment field with the keyboard, and goes back', T, async () => {
      await setComments(true);
      const doc = `document.querySelector('iframe').contentDocument`;
      const seen = await walkAnnotateKeys(p, { doc, frame: `document.querySelector('iframe')`, artifact: `${doc}.querySelector('[role=grid]')` });
      if (process.env.E2E_ANNOTATE_KEYS) console.log('annotate keys', JSON.stringify(seen));
    });
  });

  it('comments lists no threads on a new Sheet, and stop stops the server', T, async () => {
    const comments = await ctx.cli.json(['comments', ctx.root, '--json']);
    assert.deepEqual(comments.threads, []);
    const stop = await ctx.cli.run(['stop']);
    assert.equal(stop.code, 0, stop.stderr);
    assert.match(stop.stdout, /Stopped the server/);
  });
});

/** A PNG's size and pixels (8-bit RGB or RGBA, not interlaced, as a canvas encodes it). */
function readPng(bytes) {
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'not a PNG');
  let at = 8, width = 0, height = 0, channels = 0;
  const data = [];
  while (at < bytes.length) {
    const length = bytes.readUInt32BE(at);
    const kind = bytes.toString('latin1', at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (kind === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      assert.equal(body[8], 8, 'bit depth');
      assert.equal(body[12], 0, 'interlaced');
      channels = { 2: 3, 6: 4 }[body[9]];
      assert.ok(channels, `colour type ${body[9]}`);
    } else if (kind === 'IDAT') data.push(body);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x];
      const a = x >= channels ? out[y * stride + x - channels] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      out[y * stride + x] = (value + [0, a, b, (a + b) >> 1, paeth][filter]) & 255;
    }
  }
  return { width, height, pixel: (x, y) => [...out.subarray(y * stride + x * channels, y * stride + x * channels + 3)] };
}

/** The box of the pixels in a PNG close to a colour (null when there are none). */
function pixelsLike(png, [r, g, b], within = 40) {
  let box = null;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const [pr, pg, pb] = png.pixel(x, y);
      if (Math.abs(pr - r) + Math.abs(pg - g) + Math.abs(pb - b) > within) continue;
      box = box ? { x1: Math.min(box.x1, x), y1: Math.min(box.y1, y), x2: Math.max(box.x2, x), y2: Math.max(box.y2, y), n: box.n + 1 } : { x1: x, y1: y, x2: x, y2: y, n: 1 };
    }
  }
  return box;
}
