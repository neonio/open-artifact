// End-to-end test of what the frame does for the person viewing a page, in Chrome: a real daemon (in this process,
// from source, in a temporary home) with one `page` artifact the agent rewrites between the cases.
//
// - Translate: a page in French offers Translate in the bar. With a translator in the Shell, the page sends its text up
//   to it; without one, the page uses its own. Show original puts the page's words back. The browser's translator is a
//   stand-in here (Chrome downloads its language packs on demand). Translate is hidden for now: the bar offers nothing.
// - Print: Export > PDF lays the page out as on paper (its print rules on, its scroll boxes open) and the frame's
//   shell prints it at the page's full height; once printing ends the page is as it was.
// - A file change reloads the page where the person was: the window's scroll and a scrolled box's, the focused
//   draft and selection, and what they typed and pressed while it reloaded, with any fragment in the address.
//   Each version loads in a frame of its own, under the one shown, and leaves no step in the tab's history.
// - A page keeps its own state across that reload (`hot.snapshot`, `hot.ready`), or takes a change of one file without
//   reloading (`hot.accept`, `adopt`).
// - A page's `#name` view follows into the Shell's address and back, and opening the Shell with it opens that view.
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch } from './lib/browser.mjs';
import { clickOn } from './lib/host-page.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 90000 };
/** As `OFFER_TRANSLATE` in packages/shell/src/shell/translate.ts: Translate is hidden for now. */
const OFFER_TRANSLATE = false;
const TRANSLATE = { ...T, skip: !OFFER_TRANSLATE && 'Translate is hidden for now' };
/** The page's own frame (its shell's document holds `#stage`). */
const IN_PAGE = "location.hostname.endsWith('.frame.localhost') && !document.getElementById('stage')";
/** The frame's shell, which holds the page's frame in `#stage`. */
const IN_SHELL = "!!document.getElementById('stage') && !!document.querySelector('#stage iframe')";

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  return fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'shell', 'index.html')) ? false : 'the Shell is not built (npm run build)';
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

const FRENCH =
  '<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Recettes</title></head><body>' +
  '<h1 id="title">Les recettes de la semaine</h1>' +
  '<p id="first">Une soupe de légumes avec du pain frais et un peu de fromage.</p>' +
  '<p id="second">Un gâteau au chocolat pour le dessert du dimanche soir.</p>' +
  '<p id="kept" translate="no">Bonjour tout le monde</p>' +
  '</body></html>';

const PRINTED =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Report</title><style>' +
  'body{margin:0;font:16px/20px sans-serif}#box{height:100px;overflow:auto}#box div{height:900px}' +
  '@media print{#only-screen{display:none}}#next{break-before:page}</style></head><body>' +
  '<p id="only-screen">Shown on screen</p><div id="box"><div>A long list</div></div><section id="next"><h2>Next part</h2></section>' +
  '<script>window.__events=[];addEventListener("beforeprint",()=>__events.push("before"));' +
  'addEventListener("afterprint",(e)=>__events.push("after:"+e.detail))</script></body></html>';

const TALL = (word) =>
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Long</title><style>' +
  'body{margin:0;font:16px/20px sans-serif}.row{height:200px}#list{height:150px;overflow:auto}#list p{height:100px;margin:0}</style></head><body>' +
  `<h1>${word}</h1><div id="list">${Array.from({ length: 20 }, (_, i) => `<p>Item ${i}</p>`).join('')}</div>` +
  Array.from({ length: 30 }, (_, i) => `<div class="row" id="row-${i}">Row ${i}</div>`).join('') +
  '</body></html>';

const FORM =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Form</title><style>' +
  'body{margin:0;font:16px/20px sans-serif}input{display:block;margin:12px;width:240px;height:28px}</style></head><body>' +
  '<input id="name" placeholder="Name"><input id="agree" type="checkbox">' +
  '<input id="level" type="range" min="0" max="10" value="3"><input id="tint" type="color" value="#FF0000">' +
  '</body></html>';

/** The stand-in for the browser's translator: `mark` before each text it translates. */
const HOT = (word) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Counter</title></head><body><h1>${word}</h1><p id="count"></p><script>
var hot = window.openArtifacts && window.openArtifacts.hot;
var state = { count: 0 };
if (hot) hot.snapshot(function () { return state; });
function start(saved) { state = Object.assign({ count: 0 }, saved); document.getElementById('count').textContent = String(state.count); }
if (hot) hot.ready(start); else start({});
</script></body></html>`;

const ADOPTS =
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Scores</title></head><body><h1 id="word">…</h1><script>
function show() { fetch('scores.json').then(function (r) { return r.json(); }).then(function (d) { document.getElementById('word').textContent = d.word; }); }
window.openArtifacts.hot.accept(function (update) {
  if (update.changed && update.changed.length === 1 && update.changed[0] === 'scores.json') { update.adopt(); show(); } else update.restart();
});
show();
</script></body></html>`;

const VIEWS =
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Views</title></head><body><h1 id="view"></h1><script>
function show() { document.getElementById('view').textContent = location.hash.slice(1) || 'start'; }
addEventListener('hashchange', show);
show();
</script></body></html>`;

const translator = (mark) =>
  `({ availability: async () => 'available', create: async () => ({ translate: async (text) => ${JSON.stringify(mark)} + text, destroy() {} }) })`;

describe("the frame, for the person viewing a page", { skip: skip() }, () => {
  const ctx = {};
  const tool = async args => {
    const out = await ctx.daemon.tools.call('Artifact', args, ctx.caller);
    assert.equal(out.error, undefined, JSON.stringify(out.error));
    return out;
  };
  /** The page's own frame answers `expression`, or undefined. */
  const inPage = async expression => (await ctx.page.evaluateAll(`(${IN_PAGE}) ? (${expression}) : undefined`).catch(() => [])).find(v => v !== undefined);
  /** The frame's shell answers `expression`, or undefined. */
  const inShell = async expression => (await ctx.page.evaluateAll(`(${IN_SHELL}) ? (${expression}) : undefined`).catch(() => [])).find(v => v !== undefined);
  const write = html => tool({ action: 'publish', url: ctx.url, files: { 'index.html': html } });
  const until = async (expression, ms, where = inPage) => {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
      last = await where(expression);
      if (last) return last;
      await new Promise(r => setTimeout(r, 100));
    }
    return last;
  };

  /** Clicks with the real mouse the middle of what `selector` finds in the page, through the Shell's and the frame's frames. */
  const clickInPage = async selector => {
    const at = await inPage(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    const stage = await inShell("(() => { const r = document.querySelector('#stage iframe').getBoundingClientRect(); return [r.x, r.y]; })()");
    const outer = await ctx.page.evaluate("(() => { const r = [...document.querySelectorAll('iframe')].find(f => f.offsetWidth > 200).getBoundingClientRect(); return [r.x, r.y]; })()");
    await ctx.page.click(at[0] + stage[0] + outer[0], at[1] + stage[1] + outer[1]);
  };

  before(async () => {
    const tmp = tmpDir('page-viewer');
    const workspace = path.join(tmp, 'workspace');
    fs.mkdirSync(workspace, { recursive: true });
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION']) delete process.env[name];
    Object.assign(process.env, {
      OPEN_ARTIFACTS_HOME: path.join(tmp, 'home'),
      OPEN_ARTIFACTS_USER_TYPES: path.join(tmp, 'types'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmp, 'servers'),
    });
    const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
    ctx.daemon = await startDaemon({ port: await freePort(), idleMs: 0, quiet: true, browse: null });
    ctx.caller = { harness: 'dsh', session: 'e2e-page-viewer', workspace };
    const made = await tool({ action: 'publish', type_url: 'open-artifacts://type/page', title: 'Untitled page', open: 'never' });
    ctx.url = made.url;
    ctx.id = ctx.daemon.store.require(made.url).id;
    await write(FRENCH);
    ctx.browser = await launch({ width: 1100, height: 760, args: ['--lang=en-US'] });
    // The Share panel asks about sharing on the web, which this daemon has no service for.
    ctx.page = await ctx.browser.load(`${ctx.daemon.origin}/a/${ctx.id}`, { ready: `(${IN_PAGE}) && !!document.getElementById('first')`, ignore: [/favicon\.ico/, /open-artifacts\.artifact\.share/] });
    assert.deepEqual(ctx.page.problems, []);
  });

  after(async () => {
    await ctx.browser?.close();
    await ctx.daemon?.close();
    removeTmp();
  });

  const button = "document.querySelector('[data-translate-button]')";
  const label = `${button}?.textContent.trim()`;

  it('while Translate is hidden, offers nothing for a page in another language', { ...T, skip: OFFER_TRANSLATE && 'Translate is offered' }, async () => {
    await inPage(`(window.Translator = ${translator('[page] ')}, true)`);
    await ctx.page.evaluate(`(window.Translator = ${translator('[shell] ')}, true)`);
    // The Shell would have asked the page a few times by now.
    await new Promise(r => setTimeout(r, 4000));
    assert.equal(await ctx.page.evaluate(`${button} === null`), true, `the bar offers: ${await ctx.page.evaluate(label)}`);
  });

  it('offers Translate for a page in another language, translates it with the Shell\'s translator, and shows the original again', TRANSLATE, async () => {
    // The Shell asks the page what language it is in a few times after it loads: the stand-ins are there by then.
    await inPage(`(window.Translator = ${translator('[page] ')}, true)`);
    await ctx.page.evaluate(`(window.Translator = ${translator('[shell] ')}, true)`);
    assert.ok(await ctx.page.waitFor(`${label} === 'Translate'`, 20000), `no Translate in the bar: ${await ctx.page.evaluate(label)}`);
    assert.match(String(await ctx.page.evaluate(`${button}.getAttribute('aria-label')`)), /^Translate to /);
    const order = "[...document.querySelectorAll('header button')].map((b) => b.hasAttribute('data-translate-button') ? 'translate' : [b.textContent.trim(), b.getAttribute('aria-label')].includes('Share') ? 'share' : '').filter(Boolean).join(' ')";
    assert.equal(await ctx.page.evaluate(order), 'translate share', 'Translate comes before Share in the bar');
    await clickOn(ctx.page, button, 'Translate');
    assert.ok(await ctx.page.waitFor(`${label} === 'Show original'`, 20000), `not translated: ${await ctx.page.evaluate(label)}`);
    assert.equal(await inPage("document.getElementById('first').textContent"), '[shell] Une soupe de légumes avec du pain frais et un peu de fromage.');
    assert.equal(await inPage("document.getElementById('title').textContent"), '[shell] Les recettes de la semaine');
    assert.equal(await inPage("document.getElementById('kept').textContent"), 'Bonjour tout le monde', 'translate="no" is kept as written');
    assert.equal(await inPage('document.documentElement.lang'), 'en-US');
    await clickOn(ctx.page, button, 'Show original');
    assert.ok(await ctx.page.waitFor(`${label} === 'Translate'`, 10000), `still translated: ${await ctx.page.evaluate(label)}`);
    assert.equal(await inPage("document.getElementById('first').textContent"), 'Une soupe de légumes avec du pain frais et un peu de fromage.');
    assert.equal(await inPage('document.documentElement.lang'), 'fr');
  });

  it("translates with the page's own translator when the Shell has none", TRANSLATE, async () => {
    await ctx.page.evaluate('(delete window.Translator, true)');
    await clickOn(ctx.page, button, 'Translate');
    assert.ok(await ctx.page.waitFor(`${label} === 'Show original'`, 20000), `not translated: ${await ctx.page.evaluate(label)}`);
    assert.equal(await inPage("document.getElementById('second').textContent"), '[page] Un gâteau au chocolat pour le dessert du dimanche soir.');
    await clickOn(ctx.page, button, 'Show original');
    assert.ok(await ctx.page.waitFor(`${label} === 'Translate'`, 10000));
    assert.equal(await inPage("document.getElementById('second').textContent"), 'Un gâteau au chocolat pour le dessert du dimanche soir.');
  });

  it('offers nothing for a page in the viewer\'s language', T, async () => {
    await write(PRINTED);
    assert.ok(await until("document.getElementById('box') ? true : undefined", 20000), 'the new page did not load');
    await inPage(`(window.Translator = ${translator('[page] ')}, true)`);
    await new Promise(r => setTimeout(r, 3000));
    assert.equal(await ctx.page.evaluate(`${button} === null`), true, `the bar offers: ${await ctx.page.evaluate(label)}`);
  });

  it('Export > PDF lays the page out as on paper, prints the frame at its full height, then puts the page back', T, async () => {
    await inShell('(window.print = () => { window.__printed = `printed, marked: ${!!document.querySelector("#stage iframe[data-printing]")}`; }, true)');
    await ctx.page.evaluate(`document.querySelector('header button[aria-label="Share"]').click()`);
    const exportTab = `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Export')`;
    assert.ok(await ctx.page.waitFor(exportTab, 4000), await ctx.page.evaluate('document.body.innerText'));
    await ctx.page.evaluate(exportTab + '.click()');
    const row = `[...document.querySelectorAll('[data-export-row]')].find(el => el.dataset.exportRow === 'PDF')`;
    assert.ok(await ctx.page.waitFor(row, 8000), await ctx.page.evaluate('document.body.innerText'));
    await ctx.page.evaluate(row + '.click()');
    assert.equal(await until('window.__printed', 15000, inShell), 'printed, marked: true', 'the frame\'s shell printed the page\'s frame');
    assert.match(String(await inShell('[...document.querySelectorAll("style")].map(s => s.textContent).join("")')), /@media print\{[^]*iframe\[data-printing\]\{[^}]*height:\d+px!important/);
    // Laid out as on paper: its print rule holds, its scroll box shows everything, and its break starts a sheet.
    assert.deepEqual(await inPage(`({
      events: window.__events.join(),
      screenOnly: getComputedStyle(document.getElementById('only-screen')).display,
      box: document.getElementById('box').clientHeight,
      inert: document.body.inert,
    })`), { events: 'before', screenOnly: 'none', box: 900, inert: false });
    await inShell("(dispatchEvent(new Event('afterprint')), true)");
    assert.ok(await until("window.__events.join() === 'before,after:true' ? true : undefined", 10000), `afterprint: ${await inPage('window.__events.join()')}`);
    assert.deepEqual(await inPage(`({ screenOnly: getComputedStyle(document.getElementById('only-screen')).display, box: document.getElementById('box').clientHeight })`), { screenOnly: 'block', box: 100 });
    assert.equal(await inShell('!!document.querySelector("#stage iframe[data-printing]")'), false);
  });

  it('a file change reloads the page where the person was: the window and a scrolled box', T, async () => {
    await write(TALL('First'));
    assert.ok(await until("document.querySelector('h1')?.textContent === 'First' ? true : undefined", 20000), 'the long page did not load');
    await inPage("(document.getElementById('list').scrollTop = 420, window.scrollTo(0, 2000), true)");
    // The window's position is kept a moment after the scroll stops.
    await new Promise(r => setTimeout(r, 600));
    await write(TALL('Second'));
    assert.ok(await until("document.querySelector('h1')?.textContent === 'Second' ? true : undefined", 20000), 'the change did not show');
    assert.ok(await until('Math.round(scrollY) === 2000 ? true : undefined', 5000), `the window is at ${await inPage('scrollY')}`);
    assert.ok(await until("document.getElementById('list').scrollTop === 420 ? true : undefined", 5000), `the box is at ${await inPage("document.getElementById('list').scrollTop")}`);
    assert.deepEqual(ctx.page.problems, []);
  });

  it('a file change keeps a focused draft and selection, leaving values supplied by the new page alone', T, async () => {
    const form = (version, field = '', script = '') => FORM
      .replace('id="name"', `id="name" ${field}`)
      .replace('</body>', `<h1>${version}</h1><script>${script}</script></body>`);
    const next = async (version, field, script) => {
      await write(form(version, field, script));
      assert.ok(await until(`document.querySelector('h1')?.textContent === '${version}' && document.activeElement?.id === 'name' ? true : undefined`, 10000), 'the field should have focus after ' + version);
    };
    const name = "document.getElementById('name')";
    await write(form('Original'));
    assert.ok(await until("document.querySelector('h1')?.textContent === 'Original' ? true : undefined", 20000));
    await clickInPage('#name');
    await ctx.page.type('Ada Lovelace');
    await inPage(`(${name}.setSelectionRange(4, 12), true)`);
    await next('Unrelated edit');
    await next('Another edit');
    assert.deepEqual(await inPage(`[${name}.value, ${name}.selectionStart, ${name}.selectionEnd]`), ['Ada Lovelace', 4, 12]);
    await next('Script', '', `${name}.value = 'Saved on the page'`);
    assert.equal(await inPage(`${name}.value`), 'Saved on the page');
    await next('No script');
    assert.equal(await inPage(`${name}.value`), '', 'a value supplied only by the previous script is not a draft');
    await ctx.page.type('!');
    await next('Markup', 'value="Updated default"');
    assert.equal(await inPage(`${name}.value`), 'Updated default');
    assert.deepEqual(ctx.page.problems, []);
  });

  it('a background tab keeps the draft through file changes without taking focus', T, async () => {
    const form = version => FORM.replace('</body>', `<h1>${version}</h1></body>`);
    await write(form('Start'));
    assert.ok(await until("document.querySelector('h1')?.textContent === 'Start' ? true : undefined", 20000));
    await clickInPage('#name');
    await ctx.page.type('Hello');
    const other = await ctx.browser.load('data:text/html,<input id="other">', { ready: "!!document.getElementById('other')" });
    try {
      await other.cdp('Page.bringToFront');
      await other.click(15, 15);
      assert.ok(await until("document.hidden && !document.hasFocus() && document.activeElement?.id === 'name' ? true : undefined", 5000), 'the field is active in a background tab');
      for (const version of ['First update', 'Second update']) {
        await write(form(version));
        assert.ok(await until(`document.querySelector('h1')?.textContent === '${version}' && document.readyState === 'complete' ? true : undefined`, 20000));
        assert.ok(await until("document.getElementById('name')?.value === 'Hello' ? true : undefined", 5000), 'the draft survived ' + version);
        assert.equal(await inPage('document.hasFocus()'), false);
        assert.equal(await other.evaluate("document.hasFocus() && document.activeElement?.id === 'other'"), true);
      }
    } finally {
      await other.close();
      await ctx.page.cdp('Page.bringToFront');
    }
    assert.equal(await inPage("document.getElementById('name').value"), 'Hello');
    assert.deepEqual(ctx.page.problems, []);
  });

  it('a file change never copies a draft into a sensitive field or records its input', T, async () => {
    const name = "document.getElementById('name')";
    await write(FORM.replace('id="name"', 'id="name" class="draft"'));
    assert.ok(await until(`${name}?.className === 'draft' ? true : undefined`, 20000));
    await clickInPage('#name');
    await ctx.page.type('Personal draft');
    await write(FORM.replace('id="name"', 'id="name" autocomplete="off"'));
    assert.ok(await until(`${name}?.autocomplete === 'off' && document.readyState === 'complete' ? true : undefined`, 20000));
    await inPage('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
    assert.equal(await inPage(`${name}.value`), '');
    await clickInPage('#name');
    await ctx.page.type('Private');
    await inShell("(document.querySelector('#stage iframe').contentWindow.postMessage({ __frame_hot_capture: true, gen: 1 }, '*'), true)");
    assert.ok(await until("sessionStorage.getItem('open-artifacts:reload') ? true : undefined", 5000));
    await ctx.page.type(' text');
    assert.equal(await inPage(`${name}.value`), 'Private text');
    assert.equal(await inPage("!!JSON.parse(sessionStorage.getItem('open-artifacts:reload')).focus"), false);
    assert.equal(await inPage("sessionStorage.getItem('open-artifacts:reload-input')"), null);
    assert.deepEqual(ctx.page.problems, []);
  });

  it('what the person types and presses while a file change reloads the page is played into the new page', T, async () => {
    await write(FORM);
    assert.ok(await until("document.getElementById('name')?.autocomplete === '' ? true : undefined", 20000), 'the form did not load');
    await clickInPage('#name');
    assert.equal(await inPage('document.activeElement?.id'), 'name');
    await ctx.page.type('Ms ');
    // What the frame's shell asks just before it loads the page again for a file change.
    await inShell("(document.querySelector('#stage iframe').contentWindow.postMessage({ __frame_hot_capture: true, gen: 1 }, '*'), true)");
    assert.ok(await until("sessionStorage.getItem('open-artifacts:reload') ? true : undefined", 5000), 'the page kept nothing for the reload');
    await ctx.page.type('Ada');
    await clickInPage('#agree');
    assert.deepEqual(await inPage("({ name: document.getElementById('name').value, agree: document.getElementById('agree').checked })"), { name: 'Ms Ada', agree: true });
    await inPage('(window.__before = true, location.replace(location.href), true)');
    assert.ok(await until("!window.__before && document.readyState === 'complete' && document.getElementById('agree')?.checked ? true : undefined", 10000), 'the press was not played');
    assert.deepEqual(await inPage("({ name: document.getElementById('name').value, level: document.getElementById('level').value, tint: document.getElementById('tint').value })"), { name: 'Ms Ada', level: '3', tint: '#ff0000' });
    // A reload the shell did not ask for puts nothing back.
    await inPage('(window.__before = true, location.replace(location.href), true)');
    assert.ok(await until("!window.__before && document.readyState === 'complete' && document.getElementById('name') ? true : undefined", 10000), 'the page did not load again');
    await new Promise(r => setTimeout(r, 300));
    assert.deepEqual(await inPage("({ name: document.getElementById('name').value, agree: document.getElementById('agree').checked })"), { name: '', agree: false });
    assert.deepEqual(ctx.page.problems, []);
  });

  // 2026-12-05 (#129): with a bare '%' in the fragment, a file change lost the scrolled box, and a page that wrote such
  // a fragment while it loaded threw URIError, which the agent's check of the page reported as a script error.
  it("a fragment with a bare '%' keeps the place on a file change and throws nothing", T, async () => {
    await write(TALL('Third'));
    assert.ok(await until("document.querySelector('h1')?.textContent === 'Third' ? true : undefined", 20000), 'the long page did not load');
    await inPage("(document.getElementById('list').scrollTop = 420, location.hash = '100%', true)");
    await new Promise(r => setTimeout(r, 600));
    await write(TALL('Fourth'));
    assert.ok(await until("document.querySelector('h1')?.textContent === 'Fourth' ? true : undefined", 20000), 'the change did not show');
    assert.ok(await until("document.getElementById('list').scrollTop === 420 ? true : undefined", 5000), `the box is at ${await inPage("document.getElementById('list').scrollTop")}`);
    // A page that keeps its state in the fragment and writes it as it loads.
    await write(TALL('Fifth').replace('</body>', "<script>location.hash = 'zoom=100%'</script></body>"));
    assert.ok(await until("document.querySelector('h1')?.textContent === 'Fifth' && location.hash === '#zoom=100%' ? true : undefined", 20000), 'the page did not load');
    assert.ok(await until("document.getElementById('list').scrollTop === 420 ? true : undefined", 5000), `the box is at ${await inPage("document.getElementById('list').scrollTop")}`);
    await new Promise(r => setTimeout(r, 500));
    assert.deepEqual(ctx.page.problems, []);
  });

  // 2026-12-09: Safari sends a frame's next load with the referrer policy of the page in it, so a file change that gave
  // the page's frame a new address loaded with no Referer and frame-host refused it (403): the page stayed on its old
  // version. In every browser each change also left a step in the tab's history, which Back went through.
  it("a file change loads the page in a frame of its own and leaves no step in the tab's history", T, async () => {
    await write(TALL('Sixth'));
    assert.ok(await until("document.querySelector('h1')?.textContent === 'Sixth' ? true : undefined", 20000), 'the page did not load');
    assert.ok(await until("document.querySelectorAll('#stage iframe').length === 1 ? true : undefined", 5000, inShell), 'the last frame stayed');
    await inShell("(document.querySelector('#stage iframe').dataset.e2eShown = '', true)");
    const steps = await ctx.page.evaluate('history.length');
    await write(TALL('Seventh'));
    assert.ok(await until("document.querySelector('h1')?.textContent === 'Seventh' ? true : undefined", 20000), 'the change did not show');
    assert.ok(await until("document.querySelectorAll('#stage iframe').length === 1 ? true : undefined", 5000, inShell), 'the last frame stayed');
    assert.equal(await inShell("'e2eShown' in document.querySelector('#stage iframe').dataset"), false, 'the page loaded again in the same frame');
    assert.equal(await ctx.page.evaluate('history.length'), steps);
    assert.deepEqual(ctx.page.problems, []);
  });

  it("a page hands its own state to the view that replaces it: hot.snapshot, then hot.ready", T, async () => {
    await write(HOT('One'));
    assert.ok(await until("document.querySelector('h1')?.textContent === 'One' && document.getElementById('count').textContent === '0' ? true : undefined", 20000), 'the counter did not load');
    await inPage('(state.count = 7, true)');
    await write(HOT('Two'));
    assert.ok(await until("document.querySelector('h1')?.textContent === 'Two' ? true : undefined", 20000), 'the change did not show');
    assert.ok(await until("document.getElementById('count').textContent === '7' ? true : undefined", 5000), `the count is ${await inPage("document.getElementById('count').textContent")}`);
    // gen counts every handover in this tab, the earlier cases' reloads too.
    assert.deepEqual(await inPage('({ handoff: hot.from?.handoff, counted: hot.gen > 0, data: hot.data })'), { handoff: 'ok', counted: true, data: { count: 7 } });
    assert.deepEqual(ctx.page.problems, []);
  });

  it('a page that accepts a change of one file adopts it in place; a change of its page reloads it', T, async () => {
    await tool({ action: 'publish', url: ctx.url, files: { 'index.html': ADOPTS, 'scores.json': JSON.stringify({ word: 'Before' }) } });
    assert.ok(await until("document.getElementById('word')?.textContent === 'Before' ? true : undefined", 20000), 'the page did not load');
    const was = await inPage('(window.__kept = true, location.pathname)');
    await tool({ action: 'publish', url: ctx.url, files: { 'scores.json': JSON.stringify({ word: 'After' }) } });
    assert.ok(await until("document.getElementById('word')?.textContent === 'After' ? true : undefined", 20000), 'the new file was not read');
    assert.equal(await inPage('window.__kept === true'), true, 'the page reloaded');
    assert.notEqual(await inPage('location.pathname'), was, 'the address stayed on the old version');
    await write(ADOPTS.replace('…', '…!'));
    assert.ok(await until("!window.__kept && document.getElementById('word')?.textContent === 'After' ? true : undefined", 20000), 'a change of the page did not reload it');
    assert.deepEqual(ctx.page.problems, []);
  });

  it("a page's #name view follows into the Shell's address and back, and a link with it opens that view", T, async () => {
    await write(VIEWS);
    assert.ok(await until("document.getElementById('view')?.textContent === 'start' ? true : undefined", 20000), 'the page did not load');
    await inPage("(location.hash = 'costs', true)");
    const outerHash = async (want) => {
      const end = Date.now() + 5000;
      let hash;
      while (Date.now() < end) {
        hash = await ctx.page.evaluate('location.hash');
        if (hash === want) return hash;
        await new Promise(r => setTimeout(r, 100));
      }
      return hash;
    };
    assert.equal(await outerHash('#costs'), '#costs');
    await ctx.page.evaluate("(location.hash = '#team', true)");
    assert.ok(await until("document.getElementById('view')?.textContent === 'team' ? true : undefined", 5000), `the page shows ${await inPage("document.getElementById('view')?.textContent")}`);
    // A name the Shell keeps for itself is no view of the page: the address shows none.
    await inPage("(location.hash = 'settings', true)");
    assert.equal(await outerHash(''), '');
    const linked = await ctx.browser.load(`${ctx.daemon.origin}/a/${ctx.id}#budget`, { ready: `(${IN_PAGE}) && document.getElementById('view')?.textContent === 'budget'`, ignore: [/favicon\.ico/, /open-artifacts\.artifact\.share/] });
    assert.deepEqual(linked.problems, []);
    await linked.close();
    assert.deepEqual(ctx.page.problems, []);
  });
});
