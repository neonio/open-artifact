// Exercise the installed Slides editor and its global Shell and the files the Shell exports.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import { after, before, describe, it } from 'node:test';
import { crashes, findChrome, launch } from './lib/browser.mjs';
import { cli } from './lib/cli.mjs';
import { browserOff, install, removeTmp, skipFor, tmpDir, typePath } from './lib/target.mjs';
import { png, until } from './lib/http.mjs';
import { checkCanvasPinch, checkFoldCard, safariPinch } from './lib/editor.mjs';
import { assertCardPicture, assertClearStart, assertMarkInHeader, drawnAt, pressLandsOn } from './lib/annotate-drawing.mjs';
import { walkAnnotateKeys } from './lib/annotate-keys.mjs';

const rail = '[data-open-artifacts-thumbs] [data-slide-index]';
const fileNames = ['cover', 'plan', 'end'];
const browserSkip = browserOff || !findChrome();
const inlineSlide = id => `document.querySelector('[data-open-artifacts-inline-view] [data-open-artifacts-slide="${id}"]')`;
const inlinePager = `document.querySelector('nav[aria-label="Slide navigation"]')`;
const stageNode = at => `document.querySelector('[data-open-artifacts-mode="edit"] [data-open-artifacts-path="${at}"]')`;
/** What the editor last read out to screen readers. */
const announced = `document.querySelector('[role="status"][aria-atomic="true"]')?.textContent`;
/** How many elements the stage shows selected (one frame each). */
const selectedCount = `[...(document.querySelector('[data-open-artifacts-overlay]')?.children ?? [])].filter(el => el.classList.contains('border-accent')).length`;
const resizeHandles = `document.querySelectorAll('[data-open-artifacts-overlay] [style*="resize"]').length`;
const propertySections = `[...document.querySelectorAll('[data-open-artifacts-properties] h3')].map(h => h.textContent)`;
const menuItem = label => `[...document.querySelectorAll('[role="menuitem"]')].find(el => el.textContent.trim().startsWith(${JSON.stringify(label)}))`;
const middle = (page, element) => page.evaluate(`(() => { const r = (${element}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);

/**
 * Press a key with modifiers as a keyboard sends it: `code` is the key's place, `key` what it types in the current
 * layout. `mod` is Command on a Mac and Control elsewhere; `held` more presses come as the key repeating.
 */
async function chord(page, key, code, keyCode, { mod = false, alt = false, shift = false, ctrl = false, mac = true, held = 0 } = {}) {
  const modifiers = (alt ? 1 : 0) | (ctrl || (mod && !mac) ? 2 : 0) | (mod && mac ? 4 : 0) | (shift ? 8 : 0);
  const down = { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers };
  await page.cdp('Input.dispatchKeyEvent', down);
  for (let n = 0; n < held; n++) await page.cdp('Input.dispatchKeyEvent', { ...down, autoRepeat: true });
  await page.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers });
}

/** A page on an origin of its own that frames `src` (as a chat or a doc embeds a deck), running `script` beside it. */
async function framing(src, script = '') {
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><script>${script}</script><iframe id="framed" src="${src}" style="width:800px;height:520px;border:0"></iframe>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }),
  };
}

describe('slides', { skip: skipFor('slides') }, () => {
  let run, root, downloads, url, publicUrl, browser, page, wrapped;
  before(async () => {
    const { dir } = install(typePath('slides'));
    const home = tmpDir('slides-home');
    downloads = path.join(home, 'Downloads');
    run = cli(dir, { HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('slides-state') });
    root = tmpDir('slides-deck');
    const project = path.join(root, 'project');
    fs.mkdirSync(path.join(project, 'slides'), { recursive: true });
    const brand = 'project/ds/fixture';
    fs.mkdirSync(path.join(root, brand), { recursive: true });
    fs.writeFileSync(path.join(root, brand, 'photo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#1870e0"/></svg>');
    fs.writeFileSync(path.join(project, 'deck.json'), JSON.stringify({
      v: 5, lists: 'css', size: '4:3', title: 'Quarterly review', order: fileNames, cover: 'cover',
      format: { v: 1, shared: ['project/deck.css'] }, createdOnFiles: { v: 1, at: '2026-11-15T00:00:00Z' },
      sections: {}, faces: {}, designSystems: [],
    }));
    fs.writeFileSync(path.join(project, 'deck.css'), 'section { background: #ffffff; padding: 128px; } h1 { color: #123456; } ' +
      '@property --total { syntax: "<number>"; inherits: false; initial-value: 0; } ' +
      '@keyframes count { from { --total: 0; } to { --total: 100; } } .metric { animation: count 2s ease-out both; } .gaps li { margin: 12px 0; } ' +
      ':root { --cut: 12px; } .chamfer { position:absolute; top:650px; height:160px; clip-path:polygon(0 0, calc(100% - var(--cut)) 0, 100% var(--cut), 100% 100%, 0 100%); } ' +
      '.polygon { position:absolute; top:850px; width:160px; height:160px; background:#2670a0; }');
    const contents = [
      '<h1>季度回顾</h1><div><p class="fragment">Details after a click</p></div><aside>Opening notes</aside>' +
        '<x-embed style="position:absolute;left:800px;top:600px;width:400px;height:200px"><canvas width="40" height="40"></canvas><script>document.body.style.background="#18aa44";const ctx=document.querySelector("canvas").getContext("2d");ctx.fillStyle="#1122ee";ctx.fillRect(0,0,40,40)</script></x-embed>',
      '<h1>Plan</h1><p class="metric">100%</p><p>Read through the shared sheet.</p>' +
        '<div class="chamfer" style="left:128px;width:160px;background:#2670a0"></div><div class="chamfer" style="left:320px;width:280px;background:#2670a0"></div>' +
        `<img class="chamfer" src="${brand}/photo.svg" alt="Clipped photo" style="left:632px;width:160px;object-fit:cover">` +
        '<div class="chamfer" style="left:824px;width:240px;background:#f3f1eb"><p style="font-size:24px">Clipped group</p></div>' +
        '<div class="polygon" style="left:128px;clip-path:polygon(50% 0, 100% 100%, 0 100%)"></div>' +
        '<div class="polygon" style="left:320px;clip-path:polygon(0 25%, 65% 25%, 65% 0, 100% 50%, 65% 100%, 65% 75%, 0 75%)"></div>',
      '<h1>Close</h1><ul class="gaps"><li>First step</li><li>Second step</li></ul>',
    ];
    for (const [i, id] of fileNames.entries()) fs.writeFileSync(path.join(project, 'slides', id + '.html'), `<section id="${id}">${contents[i]}</section>`);
    ({ url: publicUrl } = await run.json(['open', root, '--json']));
    url = new URL('index.html', publicUrl).href;
    if (!browserSkip) {
      browser = await launch();
      // Large files are written by the browser instead of the host.
      await browser.downloadsTo(downloads);
      page = await browser.load(url, { ready: `document.querySelectorAll('${rail}').length === 3` });
    }
  });
  after(async () => {
    await browser?.close();
    await run?.run(['stop', root]);
    removeTmp();
  });

  it('checks a shared-CSS 4:3 deck with a live embed and an in-flow build', async () => {
    const checked = await run.run(['check', root]);
    assert.equal(checked.code, 0, checked.stdout);
  });

  // #156: a live thumbnail and an offscreen snapshot both render in thumb mode. Only the live one can wait.
  it('defers pictures in live thumbnails and loads the current slide directly', { skip: browserSkip }, async () => {
    const tab = await browser.load(url + '#slide-~plan', { ready: `document.querySelector('[data-open-artifacts-mode="edit"] img[alt="Clipped photo"]')?.naturalWidth > 0` });
    try {
      const live = `document.querySelector('[data-open-artifacts-thumb="live"] img[alt="Clipped photo"]')`;
      assert.ok(await tab.waitFor(`${live}?.naturalWidth > 0`), 'the visible thumbnail shows the picture');
      assert.equal(await tab.evaluate(`${live}.loading`), 'lazy');
      assert.notEqual(await tab.evaluate(`document.querySelector('[data-open-artifacts-mode="edit"] img[alt="Clipped photo"]').loading`), 'lazy');
      assert.deepEqual(tab.problems, []);
    } finally {
      await tab.close();
    }
  });

  it('takes thumbnail snapshots without downloading the same pictures again', { skip: browserSkip }, async () => {
    const deck = tmpDir('slides-snapshots');
    const order = Array.from({ length: 24 }, (_, i) => 'photo' + i);
    fs.mkdirSync(path.join(deck, 'project/slides'), { recursive: true });
    fs.mkdirSync(path.join(deck, '_blobs'));
    fs.writeFileSync(path.join(deck, 'project/deck.json'), JSON.stringify({
      v: 5, lists: 'css', title: 'Pictures', order, cover: order[0], sections: {}, faces: {}, designSystems: [],
      createdOnFiles: { v: 1, at: '2026-11-15T00:00:00Z' },
    }));
    const upload = (rgb) => {
      const bytes = png(rgb, { width: 1200, height: 720 });
      const id = createHash('sha256').update(bytes).digest('hex').slice(0, 32);
      fs.writeFileSync(path.join(deck, '_blobs', id + '.png'), bytes);
      return '/_blob/' + id;
    };
    const picture = upload([186, 23, 35]);
    const background = upload([18, 46, 218]);
    for (const id of order) {
      const body = id === order.at(-1)
        ? `<img src="${background}" alt="Blue" style="position:absolute;left:0;top:0;width:1920px;height:1080px"><img src="${picture}" alt="Red" style="position:absolute;left:0;top:0;width:960px;height:1080px">`
        : '<p>Notes</p>';
      fs.writeFileSync(path.join(deck, 'project/slides', id + '.html'), `<section id="${id}">${body}</section>`);
    }
    const opened = await run.json(['open', deck, '--json']);
    const tab = await browser.load(new URL('index.html', opened.url).href, { cache: false, ready: 'window.__openArtifactsLive', settle: 0 });
    try {
      const still = `document.querySelector('[data-slide-index="23"] [data-open-artifacts-thumb="snapshot"] img')`;
      assert.ok(await tab.waitFor(`${still}?.complete && ${still}.naturalWidth > 0`, 15000), 'last thumbnail appeared');
      const counts = await tab.evaluate(`${JSON.stringify([picture, background])}.map(path =>
        performance.getEntriesByName(new URL(path, location.href).href, 'resource').filter(entry => entry.transferSize > 0).length)`);
      assert.deepEqual(counts, [1, 1], 'one transfer each for the picture and the background');
      assert.ok(await tab.evaluate(`(() => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        ctx.drawImage(${still}, 0, 0, 100, 60);
        const left = ctx.getImageData(25, 30, 1, 1).data;
        const right = ctx.getImageData(75, 30, 1, 1).data;
        return left[0] > 150 && left[2] < 80 && right[0] < 80 && right[2] > 180;
      })()`), 'the snapshot shows the red picture on the left and the blue background on the right');
      assert.deepEqual(tab.problems, []);
    } finally {
      await tab.close();
    }
  });

  it('reports the initial slide, preserves links across reordering, and follows historical page numbers', { skip: browserSkip }, async () => {
    assert.match(await page.evaluate('location.hash'), /^#slide-.+/);
    const count = await page.evaluate('history.length');
    const go = async hash => page.evaluate(`location.hash = ${JSON.stringify(hash)}`);
    const showing = id => page.waitFor(`document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="${id}"]')`);
    const point = await page.evaluate(`(() => {
      const box = document.querySelectorAll('${rail}')[1].getBoundingClientRect();
      return [box.x + box.width / 2, box.y + box.height / 2];
    })()`);
    await page.click(...point);
    assert.ok(await showing('plan'));
    assert.equal(await page.evaluate('history.length'), count);
    const link = await page.evaluate('location.hash');
    const index = path.join(root, 'project/deck.json');
    const original = fs.readFileSync(index, 'utf8');
    try {
      fs.writeFileSync(index, JSON.stringify({ ...JSON.parse(original), order: ['end', 'cover', 'plan'] }));
      // Open the link in a fresh tab after the order changed on disk.
      const reopened = await browser.load(url + link, { ready: 'document.querySelector(\'[data-open-artifacts-mode="edit"][data-open-artifacts-slide="plan"]\')' });
      try { assert.deepEqual(reopened.problems, []); } finally { await reopened.close(); }
    } finally {
      fs.writeFileSync(index, original);
    }
    await page.cdp('Page.reload', { ignoreCache: true });
    assert.ok(await page.waitFor(`document.querySelectorAll('${rail}').length === 3`));
    await go('#slide-2');
    assert.ok(await showing('plan'));
    await go('#slide-1');
    assert.ok(await showing('cover'));
  });

  it('remembers the last slide and follows an external link while presenting', { skip: browserSkip }, async () => {
    const mac = await page.evaluate("navigator.platform.includes('Mac')");
    await page.press('Enter', { meta: mac, ctrl: !mac });
    assert.ok(await page.waitFor(`document.querySelector('[aria-label="Presentation"]')`));
    await page.press('ArrowRight');
    await page.press('ArrowRight');
    assert.ok(await page.waitFor("location.hash === '#slide-~plan'"));
    await page.evaluate("location.hash = '#slide-~end'");
    assert.ok(await page.waitFor(`!document.querySelector('[aria-label="Presentation"]') && document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="end"]')`));
    const reopened = await browser.load(url, { ready: `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="end"]')` });
    try { assert.deepEqual(reopened.problems, []); } finally { await reopened.close(); }
    await page.evaluate("location.hash = '#slide-1'");
    assert.ok(await page.waitFor(`document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="cover"]')`));
  });

  it('opens one slide on its own from a .only link, pages whole slides, and returns to the editor', { skip: browserSkip }, async () => {
    const only = `document.querySelector('[data-presenter-only]')`;
    const alone = id => `${only}?.querySelector('[data-open-artifacts-slide="${id}"]')`;
    const editing = id => `!${only} && document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="${id}"]')`;
    const viewer = await browser.load(url + '#slide-~cover.only', { ready: alone('cover') });
    try {
      assert.ok(await viewer.waitFor(`location.hash === '#slide-~cover.only.1.3' && /^Slide 1 of 3/.test(${only}.getAttribute('aria-label')) && ${only}.getAttribute('role') === 'group'`));
      assert.equal(await viewer.evaluate(`Boolean(document.querySelector('[data-presenter-controls]'))`), false);
      // Every build is shown at once.
      assert.ok(await viewer.waitFor(`[...${alone('cover')}.querySelectorAll('p')].some(p => p.textContent === 'Details after a click' && getComputedStyle(p).opacity === '1' && getComputedStyle(p).visibility === 'visible')`));
      await viewer.press('ArrowRight');
      assert.ok(await viewer.waitFor(`${alone('plan')} && location.hash === '#slide-~plan.only.2.3'`));
      await viewer.type('f');
      assert.ok(await viewer.waitFor(`!document.fullscreenElement && ${alone('plan')}`));
      await viewer.evaluate(`location.hash = '#slide-~end.only'`);
      assert.ok(await viewer.waitFor(`${alone('end')} && location.hash === '#slide-~end.only.3.3'`));
      await viewer.evaluate(`location.hash = '#slide-~plan'`);
      assert.ok(await viewer.waitFor(editing('plan')));
      // Back returns to the slide on its own.
      await viewer.evaluate('history.back()');
      assert.ok(await viewer.waitFor(`${alone('end')} && location.hash === '#slide-~end.only.3.3'`));
      await viewer.evaluate(`location.hash = '#slide-~gone.only'`);
      assert.ok(await viewer.waitFor(`${alone('end')} && location.hash === '#slide-~end.only.3.3'`));
      await viewer.press('Escape');
      assert.ok(await viewer.waitFor(`${editing('end')} && location.hash === '#slide-~end'`));
      assert.deepEqual(viewer.problems, []);
    } finally {
      await viewer.close();
    }
  });

  /** Picks `item` from the Share menu's Export tab of `shell` (the deck in the global frame by default). */
  async function chooseExport(item, shell) {
    shell ??= wrapped ??= await browser.load(publicUrl + '#slide-~cover', { ready: `document.querySelector('[data-comments-button]')` });
    const share = 'header button[aria-label="Share"]';
    await shell.evaluate(`document.querySelector('${share}').click()`);
    const exportTab = `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Export')`;
    assert.ok(await shell.waitFor(exportTab, 4000), await shell.evaluate('document.body.innerText'));
    await shell.evaluate(exportTab + '.click()');
    const choice = `[...document.querySelectorAll('[data-export-row]')].find(el => el.dataset.exportRow.includes(${JSON.stringify(item)}))`;
    assert.ok(await shell.waitFor(choice, 4000), await shell.evaluate('document.body.innerText'));
    await shell.evaluate(choice + '.click()');
  }

  /** Downloads `item`; with `dialog`, through its options dialog, which `inspect` may look at first. */
  async function download(item, ext, dialog = false, inspect = async () => {}) {
    const previous = new Set(fs.existsSync(downloads) ? fs.readdirSync(downloads) : []);
    await chooseExport(item);
    if (dialog) {
      const submit = `[...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === 'Download')`;
      assert.ok(await wrapped.waitFor(submit));
      await inspect();
      if (dialog === 'notes') await wrapped.evaluateAll(`document.querySelector('[aria-label="Include speaker notes"]')?.click()`);
      await wrapped.evaluateAll(submit + '?.click()');
    }
    const file = () => fs.existsSync(downloads) && fs.readdirSync(downloads).find(name => name.endsWith(ext) && !previous.has(name));
    assert.ok(await until(file, 30000), await page.evaluate('document.body.innerText'));
    const saved = path.join(downloads, file());
    // Some formats explain which elements were converted.
    await wrapped.evaluateAll(`[...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === 'OK')?.click()`);
    return saved;
  }

  it('downloads the current slide as PNG from the editor toolbar', { skip: browserSkip }, async () => {
    const tab = await browser.load(url + '#slide-~plan', { ready: `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="plan"]')` });
    try {
      const before = new Set(fs.existsSync(downloads) ? fs.readdirSync(downloads) : []);
      await tab.click(...await middle(tab, `document.querySelector('button[aria-label="Download"]')`));
      const png = menuItem('Current slide as image');
      assert.ok(await tab.waitFor(png), 'the toolbar did not offer a PNG download');
      await tab.click(...await middle(tab, png));
      const saved = () => fs.existsSync(downloads) && fs.readdirSync(downloads).find(name => !before.has(name) && name.endsWith('.png'));
      assert.ok(await until(saved, 30000), 'the selected PNG did not download');
      assert.equal(fs.readFileSync(path.join(downloads, saved())).subarray(1, 4).toString(), 'PNG');
    } finally {
      await tab.close();
    }
  });

  // 2026-12-07 (#134): Share → Export read "PowerPoint · PowerPoint, current fonts", and every PowerPoint row said
  // "Editable slides", slides as pictures too.
  it('names each PowerPoint once in Share → Export, with its own line, and in full in the Download menu', { skip: browserSkip }, async () => {
    const shell = await browser.load(publicUrl + '#slide-~cover', { ready: `document.querySelector('[data-comments-button]')` });
    const tab = await browser.load(url + '#slide-~cover', { ready: `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="cover"]')` });
    try {
      await shell.evaluate(`document.querySelector('header button[aria-label="Share"]').click()`);
      const exportTab = `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Export')`;
      assert.ok(await shell.waitFor(exportTab, 4000), await shell.evaluate('document.body.innerText'));
      await shell.evaluate(exportTab + '.click()');
      const rows = `[...document.querySelectorAll('[data-export-row^="PowerPoint"]')].map(el => [el.dataset.exportRow, el.querySelector('.text-xs')?.textContent ?? ''])`;
      assert.ok(await shell.waitFor(`(${rows}).length === 3`, 4000), await shell.evaluate('document.body.innerText'));
      assert.deepEqual(await shell.evaluate(rows), [
        ['PowerPoint · Current fonts', 'Editable; uses the deck’s fonts'],
        ['PowerPoint · Basic fonts', 'Editable; fonts every computer has'],
        ['PowerPoint · Slides as pictures', 'Each slide as one picture; text can’t be edited'],
      ]);
      await tab.click(...await middle(tab, `document.querySelector('button[aria-label="Download"]')`));
      const items = `[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map(el => el.textContent.trim()).filter(text => text.startsWith('PowerPoint'))`;
      assert.ok(await tab.waitFor(`(${items}).length === 3`, 4000), 'the Download menu did not open');
      assert.deepEqual(await tab.evaluate(items), ['PowerPoint, current fonts', 'PowerPoint, basic fonts', 'PowerPoint, slides as pictures']);
    } finally {
      await shell.close();
      await tab.close();
    }
  });

  it('leaves focus in the editor after export and opens the conversion notes on demand', { skip: browserSkip }, async () => {
    const tab = await browser.load(url + '#slide-~plan', { ready: `document.querySelector('button[aria-label="Download"]')` });
    const open = `document.querySelector('button[aria-label="Download"]')`;
    const details = `[...document.querySelectorAll('[data-toast] button')].find(b => b.textContent.trim() === 'Details')`;
    try {
      await tab.click(...await middle(tab, open));
      const pptx = menuItem('PowerPoint, basic fonts');
      assert.ok(await tab.waitFor(pptx, 3000));
      await tab.click(...await middle(tab, pptx));
      assert.ok(await tab.waitFor(details, 8000), await tab.evaluate('document.body.innerText'));
      assert.equal(await tab.evaluate(`!!document.querySelector('[role="dialog"]:not([data-toast])')`), false);
      await tab.evaluate(`${details}.focus()`);
      await tab.press('Enter');
      const dialog = `document.querySelector('[role="dialog"]:not([data-toast])')`;
      assert.ok(await tab.waitFor(`${dialog}?.textContent.includes('Build animations')`, 4000));
      await tab.press('Escape');
      assert.ok(await tab.waitFor(`!${dialog} && document.activeElement !== document.body && !document.activeElement.closest('[data-toast]')`, 3500));
      assert.deepEqual(tab.problems, []);
    } finally { await tab.close(); }
  });

  it('returns cancellation to the global export menu for both option dialogs', { skip: browserSkip }, async () => {
    for (const item of ['PDF', 'Web page']) {
      await chooseExport(item);
      await wrapped.evaluate(`window.lastExport = null; window.addEventListener('message', e => {
        if (e.data?.openArtifacts === 'chrome_export') window.lastExport = e.data.state;
      }, { signal: AbortSignal.timeout(5000) })`);
      const cancel = `[...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === 'Cancel')`;
      assert.ok(await wrapped.waitFor(cancel));
      await wrapped.evaluateAll(cancel + '?.click()');
      assert.ok(await wrapped.waitFor("window.lastExport === 'declined'", 4000));
    }
  });

  it('exports a navigable HTML deck with the same build order', { skip: browserSkip }, async () => {
    const file = await download('Web page', '.html', true);
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /Opening notes/, 'notes travel only when requested');
    const player = await browser.load(pathToFileURL(file).href, { ready: 'document.querySelector(".open-artifacts-on")' });
    try {
      // The page names no language: neither its root nor anything on the slides.
      assert.equal(await player.evaluate(`document.querySelectorAll('[lang]').length`), 0);
      const visible = `getComputedStyle([...document.querySelectorAll('p')].find(p => p.textContent === 'Details after a click')).visibility`;
      assert.equal(await player.evaluate(visible), 'hidden');
      await player.press('ArrowRight');
      assert.equal(await player.evaluate(visible), 'visible');
      assert.equal(await player.evaluate('document.querySelector(".open-artifacts-on").getAttribute("aria-label")'), 'Slide 1');
      await player.press('ArrowRight');
      assert.equal(await player.evaluate('location.hash'), '#2');
      assert.ok(await player.waitFor("Number.parseFloat(document.querySelector('[data-count]')?.textContent) < 100"));
      assert.ok(await player.waitFor("document.querySelector('[data-count]')?.textContent === '100%'"));
      assert.match(await player.evaluate(`getComputedStyle(document.querySelector('[aria-label="Clipped photo"]')).clipPath`), /calc\(100% - 12px\)/);
      await player.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
      assert.ok(await player.waitFor("document.documentElement.classList.contains('open-artifacts-reader')"));
      assert.equal(await player.evaluate(visible), 'visible');
      const rectangles = await player.evaluate("Array.from(document.querySelectorAll('.open-artifacts-frame'), el => { const r = el.getBoundingClientRect(); return [r.top, r.height, r.width]; })");
      assert.ok(rectangles.every(([, height, width]) => Math.abs(height - width * 3 / 4) < 1), JSON.stringify(rectangles));
      assert.ok(rectangles[2][0] > rectangles[1][0] && rectangles[1][0] > rectangles[0][0]);
      await player.cdp('Emulation.clearDeviceMetricsOverride');
      assert.ok(await player.waitFor("!document.documentElement.classList.contains('open-artifacts-reader')"));
      assert.deepEqual(player.problems, []);
    } finally { await player.close(); }
  });

  async function sampleVideo() {
    const maker = await browser.load('about:blank');
    const base64 = await maker.evaluate(`(async () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
      const g = canvas.getContext('2d');
      const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm;codecs=vp8' });
      const parts = [];
      recorder.ondataavailable = (e) => parts.push(e.data);
      let frame = 0;
      const draw = setInterval(() => { g.fillStyle = 'hsl(' + (frame++ * 7) % 360 + ' 60% 50%)'; g.fillRect(0, 0, 160, 90); }, 33);
      recorder.start();
      await new Promise((done) => setTimeout(done, 2000));
      const stopped = new Promise((done) => { recorder.onstop = done; });
      recorder.stop();
      await stopped;
      clearInterval(draw);
      const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    })()`, { timeout: 20_000 });
    await maker.close();
    return Buffer.from(base64, 'base64');
  }

  it('plays a shared video offline, accepts media keys and releases it on navigation', { skip: browserSkip }, async () => {
    const slide = path.join(root, 'project/slides/end.html');
    const saved = fs.readFileSync(slide);
    const dir = tmpDir('slides-offline-clip');
    const src = path.join(dir, 'coast.webm');
    await wrapped?.close();
    wrapped = null;
    try {
      fs.writeFileSync(src, await sampleVideo());
      const uploaded = await run.run(['upload', root, src]);
      assert.equal(uploaded.code, 0, uploaded.stdout + uploaded.stderr);
      const key = uploaded.stdout.trim().split('\t')[0];
      const clip = left => `<img data-video="${key}" data-video-start="click" src="project/ds/fixture/photo.svg" alt="The coast" style="position:absolute;left:${left}px;top:250px;width:550px;height:310px">`;
      fs.writeFileSync(slide, `<section id="end">${clip(100)}${clip(830)}<p>File index data:,open-artifacts-file-5000</p></section>`);
      const file = await download('Web page', '.html', true);
      const html = fs.readFileSync(file, 'utf8');
      assert.equal(html.match(/data:video\/webm;base64,/g)?.length, 1);
      assert.doesNotMatch(html, /127\.0\.0\.1|\/_blob\//);
      const player = await browser.load(pathToFileURL(file).href + '#3', { ready: 'document.querySelector(".open-artifacts-on video")' });
      const clipAt = i => `document.querySelectorAll('video')[${i}]`;
      try {
        assert.equal(await player.evaluate(`${clipAt(0)}.paused && ${clipAt(1)}.paused`), true);
        await player.press('ArrowRight');
        assert.ok(await player.waitFor(`!${clipAt(0)}.paused && ${clipAt(0)}.currentTime > 0`, 5000));
        await player.press('k');
        assert.equal(await player.evaluate(`${clipAt(0)}.paused`), true);
        await player.press('m');
        assert.equal(await player.evaluate(`${clipAt(0)}.muted`), false);
        await player.press('ArrowRight');
        assert.ok(await player.waitFor(`!${clipAt(1)}.paused && ${clipAt(1)}.currentTime > 0`, 5000));
        assert.equal(await player.evaluate(`${clipAt(0)}.currentSrc === ${clipAt(1)}.currentSrc`), true);
        await player.press('ArrowLeft');
        assert.ok(await player.waitFor(`location.hash === '#2' && ${clipAt(1)}.paused && !${clipAt(1)}.hasAttribute('src')`, 3000));
        assert.deepEqual(player.problems, []);
      } finally { await player.close(); }
    } finally {
      await wrapped?.close();
      wrapped = null;
      fs.writeFileSync(slide, saved);
    }
  });

  it('offers optional speaker notes and single-key controls in an offline web page', { skip: browserSkip }, async () => {
    const file = await download('Web page', '.html', 'notes', async () => {
      const choice = `document.querySelector('[role="dialog"] [aria-label="Include speaker notes"]')`;
      assert.ok(await wrapped.waitFor(`${choice}?.getAttribute('aria-checked') === 'false'`, 3000));
    });
    const player = await browser.load(pathToFileURL(file).href, { ready: 'document.querySelector(".open-artifacts-on")' });
    try {
      await player.evaluate(`(() => {
        const open = window.open;
        window.open = function (...args) { return window.notesWindow = open.apply(window, args); };
      })()`);
      // A key owned by the input method must not advance the deck.
      assert.equal(await player.evaluate(`document.body.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowRight', keyCode: 229, bubbles: true, cancelable: true
      }))`), true);
      await player.press('n');
      const note = `window.notesWindow?.document.body.innerText`;
      assert.ok(await player.waitFor(`${note}?.includes('Opening notes')`, 3000), 'notes missing from the speaker window');
      const fromSpeaker = key => player.evaluate(`window.notesWindow.dispatchEvent(new window.notesWindow.KeyboardEvent('keydown', { key:'${key}' }))`);
      await fromSpeaker('3');
      assert.ok(await player.waitFor(`location.hash === '#3' && !${note}.includes('Opening notes')`, 3000));
      await fromSpeaker('ArrowLeft');
      assert.ok(await player.waitFor(`location.hash === '#2'`, 3000));
      await fromSpeaker('Escape');
      assert.ok(await player.waitFor('window.notesWindow.closed', 3000));
      const summary = `document.querySelector('summary[aria-label="More"]')`;
      await player.click(...await middle(player, summary));
      const toggle = `document.querySelector('[role="switch"]')`;
      await player.click(...await middle(player, toggle));
      assert.equal(await player.evaluate(`${toggle}.getAttribute('aria-checked')`), 'false');
      await player.press('Escape');
      assert.equal(await player.evaluate(`document.activeElement === ${summary} && !${summary}.parentElement.open`), true);
      await chord(player, '1', 'Digit1', 49);
      assert.equal(await player.evaluate('location.hash'), '#2');
      await player.evaluate('document.activeElement.blur()');
      await chord(player, ' ', 'Space', 32, { shift: true });
      assert.ok(await player.waitFor(`location.hash === '#1'`, 3000));
      await player.click(...await middle(player, summary));
      await player.click(...await middle(player, toggle));
      await player.press('Escape');
      await chord(player, '3', 'Digit3', 51);
      assert.ok(await player.waitFor(`location.hash === '#3'`, 3000));
      assert.deepEqual(player.problems, []);
    } finally {
      await player.evaluate('window.notesWindow?.close()').catch(() => {});
      await player.close();
    }
  });

  it('keeps picture text legible and deck links local in a standalone web page', { skip: browserSkip }, async () => {
    const file = path.join(root, 'project/slides/end.html');
    const saved = fs.readFileSync(file);
    const broken = path.join(root, 'project/ds/fixture/faded.png');
    const closeShell = async () => {
      await wrapped?.close();
      wrapped = null;
    };
    await closeShell();
    try {
      fs.writeFileSync(broken, 'unreadable');
      const paint = (name) => `background:url(project/ds/fixture/${name}) center / cover;background-clip:text;-webkit-text-fill-color:transparent;color:#287344`;
      fs.writeFileSync(file, `<section id="end"><h1 style="${paint('photo.svg')}">Landscape</h1><p style="${paint('faded.png')}">Legible</p><p><a href="${url}#slide-~cover">Go back</a></p></section>`);
      const output = await download('Web page', '.html', true);
      const player = await browser.load(pathToFileURL(output).href + '#3', { ready: 'document.querySelector(".open-artifacts-on")' });
      try {
        const words = (label) => `[...document.querySelectorAll('p,h1')].find(x => x.textContent === '${label}')`;
        assert.ok(await player.waitFor(`${words('Landscape')}?.closest('.open-artifacts-on')`, 3500));
        assert.match(await player.evaluate(`getComputedStyle(${words('Landscape')}).backgroundImage`), /^url\("data:image\/svg/);
        assert.equal(await player.evaluate(`getComputedStyle(${words('Legible')}).webkitTextFillColor`), 'rgb(40, 115, 68)');
        const jump = `document.querySelector('.open-artifacts-on a[href="#1"]')`;
        await player.click(...await middle(player, jump));
        assert.ok(await player.waitFor("location.hash === '#1'", 3000));
        assert.deepEqual(player.problems, []);
      } finally {
        await player.close();
      }
    } finally {
      await closeShell();
      fs.writeFileSync(file, saved);
      fs.rmSync(broken, { force: true });
    }
  });

  it('exports the rendered embed into the 4:3 PNG', { skip: browserSkip }, async () => {
    const file = await download('Current slide as image', '.png');
    const data = fs.readFileSync(file);
    assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], [1440, 1080]);
    const pixels = await page.evaluate(`(async () => {
      const image = new Image(); image.src = 'data:image/png;base64,${data.toString('base64')}'; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
      const ctx = canvas.getContext('2d'); return [[900,650],[820,620]].map(([x,y]) => {
        ctx.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data];
      });
    })()`);
    assert.deepEqual(pixels, [[24, 170, 68, 255], [17, 34, 238, 255]], await page.evaluate('document.body.innerText'));
  });
  async function exportLastSlide(source, option = 'Current fonts') {
    const slide = path.join(root, 'project/slides/end.html');
    const original = fs.readFileSync(slide);
    await wrapped?.close();
    wrapped = null;
    try {
      fs.writeFileSync(slide, source);
      const file = await download('PowerPoint \u00b7 ' + option, '.pptx');
      const xml = name => execFileSync('unzip', ['-p', file, name], { encoding: 'utf8' });
      return { file, xml, last: xml('ppt/slides/slide3.xml') };
    } finally {
      await wrapped?.close();
      wrapped = null;
      fs.writeFileSync(slide, original);
    }
  }

  it('preserves list levels, counters, marker colors and proofing languages in editable text', { skip: browserSkip }, async () => {
    const { xml, last } = await exportLastSlide(`<section id="end" lang="fr">
      <ol start="4" data-marker-color="#194374" style="list-style-type:lower-roman;font-size:32px">
        <li><span style="color:#B8314C">D\u00e9part</span><ul style="list-style-type:square"><li>Nord</li></ul></li>
        <li>Arriv\u00e9e</li>
      </ol>
      <ol reversed start="6" style="list-style-type:upper-alpha"><li>Six</li><li>Cinq</li></ol>
      <ol start="0" style="list-style-position:inside"><li>Z\u00e9ro</li><li>Un</li></ol>
      <p lang="pt-BR">Roteiro</p>
      <aside>\u4e2d\u6587\u5907\u6ce8</aside>
    </section>`);
    const paragraphs = Array.from(last.matchAll(/<a:p>[^]*?<\/a:p>/g), m => m[0]);
    const part = text => paragraphs.find(p => p.includes(`<a:t>${text}</a:t>`)) ?? '';
    assert.match(part('D\u00e9part'), /<a:buAutoNum type="romanLcPeriod" startAt="4"\/>/);
    assert.match(part('D\u00e9part'), /<a:buClr><a:srgbClr val="194374"/);
    assert.match(part('D\u00e9part'), /<a:rPr lang="fr-FR"[^]*?val="B8314C"/);
    assert.match(part('Nord'), /lvl="1"[^]*?<a:buChar char="\u25aa"/);
    assert.match(part('Arriv\u00e9e'), /<a:buAutoNum type="romanLcPeriod"\/>/);
    assert.match(part('Six'), /<a:buNone\/>[^]*?<a:t>F\.\t<\/a:t>/);
    assert.match(part('Cinq'), /<a:t>E\.\t<\/a:t>/);
    assert.match(part('Z\u00e9ro'), /<a:t>0\. <\/a:t>/);
    assert.match(part('Un'), /<a:t>1\. <\/a:t>/);
    assert.match(part('Roteiro'), /lang="pt-BR"/);
    assert.match(xml('ppt/notesSlides/notesSlide3.xml'), /lang="zh-CN"[^]*?\u4e2d\u6587\u5907\u6ce8/);
  });

  it('lays out RTL table columns in reading order with a real header, rich text and layered cell fills', { skip: browserSkip }, async () => {
    const { xml, last } = await exportLastSlide(`<section id="end" lang="ar" dir="rtl">
      <table style="width:960px;font-size:32px">
        <thead style="background:#c0dcff"><tr><th style="width:30%;text-align:right;padding:12px 16px">\u0627\u0644\u062d\u0627\u0644\u0629</th><th>\u0627\u0644\u0645\u0633\u0627\u0631</th></tr></thead>
        <tr style="background:#0000ff;color:#ffffff"><td style="background:rgba(255,0,0,0.5)"><b>\u062c\u0627\u0647\u0632</b></td>
        <td><a href="https://example.org/course"><i>\u0627\u0628\u062f\u0623</i></a> <span style="color:#ffee44">\u0647\u0646\u0627</span></td></tr>
      </table>
    </section>`);
    const table = last.match(/<a:tbl>[^]*?<\/a:tbl>/)?.[0] ?? '';
    assert.match(table, /<a:tblPr firstRow="1"/);
    const cols = [...table.matchAll(/<a:gridCol w="(\d+)"/g)].map(m => Number(m[1]));
    assert.equal(cols.length, 2);
    assert.ok(Math.abs(cols[1] / (cols[0] + cols[1]) - 0.3) < 0.005);
    const cells = [...table.matchAll(/<a:tc>[^]*?<\/a:tc>/g)].map(m => m[0]);
    assert.deepEqual(cells.map(cell => cell.match(/<a:t>([^<]+)/)?.[1]), ['\u0627\u0644\u0645\u0633\u0627\u0631', '\u0627\u0644\u062d\u0627\u0644\u0629', '\u0627\u0628\u062f\u0623', '\u062c\u0627\u0647\u0632']);
    for (const cell of cells) {
      assert.match(cell, /<a:pPr[^>]*rtl="1"/);
      assert.match(cell, /<a:rPr lang="ar-EG"/);
      assert.match(cell, /<a:tcPr marL="101600" marR="101600" marT="76200" marB="76200"/);
      for (const edge of ['L', 'R', 'T', 'B']) assert.ok(cell.includes(`<a:ln${edge} w="6350"`), cell);
    }
    assert.ok(cells.slice(0, 2).every(cell => cell.includes('val="C0DCFF"')));
    assert.match(cells[2], /i="1"[^]*?<a:hlinkClick[^]*?val="FFEE44"/);
    assert.match(xml('ppt/slides/_rels/slide3.xml.rels'), /Target="https:\/\/example.org\/course"/);
    assert.match(cells[3], /algn="r"[^]*? b="1"[^]*?val="800080"/);
  });

  it('keeps a labeled shape editable, reuses media and keeps slide jumps and descriptions offline', { skip: browserSkip }, async () => {
    const { xml, last } = await exportLastSlide(`<section id="end">
      <p><a href="${url}#slide-~cover">Back to the first page</a></p>
      <img src="project/ds/fixture/photo.svg" alt="Blue and green panels" style="position:absolute;left:128px;top:260px;width:300px;height:180px">
      <img src="project/ds/fixture/photo.svg" alt="" data-alt="decorative" data-alt-kept="Do not announce this" style="position:absolute;left:460px;top:260px;width:300px;height:180px">
      <svg aria-label="Blue circle" viewBox="0 0 10 10" style="position:absolute;left:840px;top:260px;width:180px;height:180px"><circle cx="5" cy="5" r="4" fill="#1870e0"/></svg>
      <x-shape kind="diamond" style="position:absolute;left:180px;top:550px;width:400px;height:340px;background:#115874"><p>Review</p></x-shape>
      <x-connector x1="610" y1="720" x2="860" y2="720" bend="0.5 -0.38" head="arrow" style="border-width:5px"></x-connector>
      <x-shape kind="rounded" style="position:absolute;left:900px;top:610px;width:440px;height:220px;background:#184932"><p>Publish</p></x-shape>
    </section>`);
    const pics = Array.from(last.matchAll(/<p:pic>[^]*?<\/p:pic>/g), m => m[0]);
    assert.equal(pics.length, 3);
    assert.match(pics[0], /descr="Blue and green panels"/);
    assert.match(pics[1], /<adec:decorative [^>]*val="1"/);
    assert.doesNotMatch(pics[1], /descr=|Do not announce/);
    assert.match(pics[2], /descr="Blue circle"/);
    const rel = pic => pic.match(/r:embed="([^"]+)/)?.[1];
    assert.ok(rel(pics[0]));
    assert.equal(rel(pics[0]), rel(pics[1]));
    const shapes = Array.from(last.matchAll(/<p:sp>[^]*?<\/p:sp>/g), m => m[0]);
    assert.match(shapes.find(s => s.includes('>Review<')) ?? '', /<a:custGeom>[^]*?val="115874"/);
    assert.match(shapes.find(s => s.includes('>Publish<')) ?? '', /prst="roundRect"[^]*?val="184932"/);
    assert.match(last, /<a:quadBezTo>/);
    assert.match(last, /action="ppaction:\/\/hlinksldjump"/);
    const rels = xml('ppt/slides/_rels/slide3.xml.rels');
    assert.match(rels, /\/slide" Target="slide1.xml"/);
    assert.doesNotMatch(rels, /127\.0\.0\.1|localhost/);
  });

  it('carries the usable WOFF2 face inside the editable deck, only with Current fonts', { skip: browserSkip }, async () => {
    const slide = path.join(root, 'project/slides/end.html');
    const index = path.join(root, 'project/deck.json');
    const saved = fs.readFileSync(slide);
    const original = fs.readFileSync(index);
    const src = 'project/ds/fixture/math.woff2';
    const font = path.join(root, src);
    const reset = async () => {
      await wrapped?.close();
      wrapped = null;
    };
    await reset();
    try {
      const bytes = fs.readFileSync(new URL('../node_modules/katex/dist/fonts/KaTeX_Main-Regular.woff2', import.meta.url));
      fs.writeFileSync(font, bytes);
      fs.writeFileSync(slide, '<section id="end"><p style="font-family: KaTeX_Main">Math 101</p></section>');
      fs.writeFileSync(index, JSON.stringify({ ...JSON.parse(original), faces: { main: { family: 'KaTeX_Main', src } } }));
      for (const option of ['Current fonts', 'Basic fonts']) {
        const file = await download('PowerPoint \u00b7 ' + option, '.pptx');
        const members = execFileSync('unzip', ['-Z1', file], { encoding: 'utf8' }).split('\n').filter(x => x.endsWith('.fntdata'));
        if (option === 'Basic fonts') {
          assert.deepEqual(members, []);
          continue;
        }
        const xml = name => execFileSync('unzip', ['-p', file, name], { encoding: 'utf8' });
        assert.match(xml('ppt/slides/slide3.xml'), /typeface="KaTeX_Main"/);
        assert.equal(members.length, 1, await wrapped.evaluate('document.body.innerText'));
        assert.match(xml('ppt/presentation.xml'), /<p:embeddedFont>[^]*?typeface="KaTeX_Main"[^]*?<p:regular /);
        const eot = execFileSync('unzip', ['-p', file, members[0]]);
        assert.equal(eot.readUInt32LE(0), eot.length);
        assert.equal(eot.readUInt32LE(4), bytes.readUInt32BE(16));
        assert.equal(eot.readUInt32BE(eot.length - eot.readUInt32LE(4)), 0x10000);
      }
    } finally {
      await reset();
      fs.writeFileSync(slide, saved);
      fs.writeFileSync(index, original);
      fs.rmSync(font, { force: true });
    }
  });

  it('downloads editable PowerPoint with East Asian text, notes and a 4:3 picture deck', { skip: browserSkip }, async () => {
    const xml = (file, name) => execFileSync('unzip', ['-p', file, name], { encoding: 'utf8' });
    for (const option of ['current fonts', 'basic fonts', 'slides as pictures']) {
      // Share → Export's row: `PowerPoint · Current fonts`.
      const file = await download('PowerPoint · ' + option[0].toUpperCase() + option.slice(1), '.pptx');
      const first = xml(file, 'ppt/slides/slide1.xml');
      assert.match(first, /<p:pic>/);
      if (option !== 'slides as pictures') {
        assert.match(first, /<a:t>季度回顾<\/a:t>/);
        assert.match(first, /<a:ea typeface="Microsoft YaHei"/);
        // 12px between the items, and the 12px above the first and below the last inside the list's box.
        const list = [1, 2, 3].map(n => xml(file, `ppt/slides/slide${n}.xml`)).join('').match(/<p:sp>(?:(?!<\/p:sp>)[^])*?<a:t>Second step<\/a:t>[^]*?<\/p:sp>/)?.[0] ?? '';
        assert.match(list, /tIns="76200"[^>]*bIns="76200"/);
        assert.match(list, /<a:spcAft><a:spcPts val="600"\/><\/a:spcAft>[^]*?<a:t>First step/);
        const plan = xml(file, 'ppt/slides/slide2.xml');
        // Polygon clips: plain panels become custom shapes, the photo a picture cut to the polygon.
        const custom = [...plan.matchAll(/<p:sp>[^]*?<\/p:sp>/g)].map(([shape]) => shape).filter(shape => shape.includes('<a:custGeom>'));
        const vertices = shape => [...shape.matchAll(/<a:pt x="(-?\d+)" y="(-?\d+)"\/>/g)].map(([, x, y]) => [Number(x), Number(y)]);
        const cut = 12 * 6350;
        const widths = custom.map(shape => Number(/<a:path w="(\d+)"/.exec(shape)[1]))
          .filter((width, i) => custom[i].includes(`<a:lnTo><a:pt x="${width - cut}" y="0"/></a:lnTo>`) && custom[i].includes(`<a:pt x="${width}" y="${cut}"/>`));
        assert.deepEqual(widths.sort((a, b) => a - b), [160 * 6350, 280 * 6350]); // the same 12px cut on both widths
        const outlines = custom.map(shape => JSON.stringify(vertices(shape)));
        assert.ok(outlines.includes(JSON.stringify([[508000, 0], [1016000, 1016000], [0, 1016000]])), 'the triangle');
        assert.ok(outlines.includes(JSON.stringify([[0, 254000], [660400, 254000], [660400, 0], [1016000, 508000], [660400, 1016000], [660400, 762000], [0, 762000]])), 'the concave arrow');
        const pictures = [...plan.matchAll(/<p:pic>[^]*?<\/p:pic>/g)].map(([picture]) => picture);
        const photo = pictures.find(picture => picture.includes('descr="Clipped photo"')) ?? '';
        assert.match(photo, /<a:srcRect l="25000" t="0" r="25000" b="0"\/>/);
        assert.match(photo, new RegExp(`<a:custGeom>[^]*?<a:pt x="1016000" y="${cut}"`));
        assert.ok(pictures.some(picture => picture.includes('name="Clipped element 1"')));
        assert.doesNotMatch(plan, /<a:t>Clipped group<\/a:t>/);
      }
      assert.match(xml(file, 'ppt/notesSlides/notesSlide1.xml'), /Opening notes/);
      const size = /<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(xml(file, 'ppt/presentation.xml'));
      assert.equal(Number(size[1]) / Number(size[2]), 4 / 3);
    }
  });

  it('prints the loaded page size with no editor controls or leftover print surface', { skip: browserSkip }, async () => {
    const tab = await browser.load(url + '#slide-~cover', { ready: `document.querySelector('[data-open-artifacts-mode="edit"]')` });
    try {
      // Use the browser's PDF printer while the native dialog is intercepted.
      await tab.evaluate("window.print = () => { window.printCalls = (window.printCalls || 0) + 1; }");
      await tab.click(...await middle(tab, "document.querySelector('[aria-label=Download]')"));
      assert.ok(await tab.waitFor(menuItem('Print'), 3000));
      await tab.evaluate(`${menuItem('Print')}.click()`);
      assert.ok(await tab.waitFor('window.printCalls === 1', 8000));
      assert.equal(await tab.evaluate('document.querySelectorAll("[data-print-slide]").length'), 3);
      const { data } = await tab.cdp('Page.printToPDF', { preferCSSPageSize: true, printBackground: true });
      const pdf = Buffer.from(data, 'base64').toString('latin1');
      const sizes = [...pdf.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)].map(m => m[1].trim().split(/\s+/).map(Number));
      assert.deepEqual(sizes, Array(3).fill([0, 0, 1080, 810]));
      assert.ok(await tab.waitFor("!document.querySelector('[data-print-slide]')", 2500));
      assert.deepEqual(tab.problems, []);
    } finally { await tab.close(); }
  });
  it('downloads a 4:3 PDF with a separate notes page', { skip: browserSkip }, async () => {
    const file = await download('PDF', '.pdf', 'notes');
    const pdf = fs.readFileSync(file).toString('latin1');
    assert.match(pdf, /^%PDF/);
    assert.match(pdf, /\/Count\s+4\b/);
    const boxes = [...pdf.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)].map(match => match[1].trim().split(/\s+/).map(Number));
    assert.deepEqual(boxes, Array(4).fill([0, 0, 720, 540]));
  });

  it('writes every picture of a web page into it, and says when Best would shrink them', { skip: browserSkip }, async () => {
    const file = await download('Web page', '.html', true, async () => {
      assert.ok(await wrapped.waitFor(`document.querySelector('[role="dialog"]')?.textContent.includes('200 MB')`), 'the Best quality help does not give the limit');
    });
    const html = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(html, /data:,open-artifacts-file-/);
    const sources = [...html.matchAll(/<img\b[^>]*?\ssrc="([^"]*)"/g)].map(match => match[1]);
    assert.ok(sources.length > 0, 'no picture in the page');
    assert.ok(sources.every(src => src.startsWith('data:image/')), sources.map(src => src.slice(0, 60)).join('\n'));
  });

  it('previews a historical slide and restores that slide from the editor', { skip: browserSkip }, async () => {
    const file = path.join(root, 'project/slides/cover.html');
    const original = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, original.replace('季度回顾', 'Updated cover'));
    const showing = text => `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="cover"]')?.textContent.includes(${JSON.stringify(text)})`;
    assert.ok(await page.waitFor(showing('Updated cover')));
    await page.evaluate(`document.querySelector('button[aria-label="Version history"]').click()`);
    const versions = '[role="dialog"] button[aria-expanded]';
    assert.ok(await page.waitFor(`document.querySelectorAll('${versions}').length > 1`));
    // The original version holds every file in the deck.
    await page.evaluate(`[...document.querySelectorAll('${versions}')].at(-1).click()`);
    const button = label => `[...document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
    assert.ok(await page.waitFor(button('Preview')));
    await page.evaluate(button('Preview') + '.click()');
    assert.ok(await page.waitFor(`document.querySelector('[aria-label="Read-only slide preview"]')?.innerText.includes('季度回顾')`));
    const restore = `document.querySelector('[aria-label^="Restore "][aria-label*="cover"]')`;
    assert.ok(await page.waitFor(restore));
    await page.evaluate(restore + '.click()');
    assert.ok(await page.waitFor(button('Restore')));
    await page.evaluate(button('Restore') + '.click()');
    assert.ok(await until(() => fs.readFileSync(file, 'utf8') === original));
    await page.press('Escape');
    assert.ok(await page.waitFor(showing('季度回顾')));
  });

  it('edits source text on the stage, saves the same HTML and undoes the change', { skip: browserSkip }, async () => {
    const file = path.join(root, 'project/slides/plan.html');
    const original = fs.readFileSync(file, 'utf8');
    await page.evaluate("location.hash = '#slide-2'");
    const heading = '[data-open-artifacts-mode="edit"][data-open-artifacts-slide="plan"] h1';
    assert.ok(await page.waitFor(`document.querySelector('${heading}')`));
    const point = await page.evaluate(`(() => {
      const box = document.querySelector('${heading}').getBoundingClientRect();
      return [box.x + 24, box.y + box.height / 2];
    })()`);
    await page.clickTimes(...point, 2);
    assert.ok(await page.waitFor(`document.activeElement?.isContentEditable`));
    const mac = await page.evaluate("navigator.platform.includes('Mac')");
    await page.press('a', { meta: mac, ctrl: !mac, commands: ['selectAll'] });
    await page.type('Revised plan');
    await page.press('Escape');
    assert.ok(await until(() => fs.readFileSync(file, 'utf8') === original.replace('>Plan<', '>Revised plan<')));
    await page.press('z', { meta: mac, ctrl: !mac });
    assert.ok(await until(() => fs.readFileSync(file, 'utf8') === original), fs.readFileSync(file, 'utf8'));
  });

  it('asks the agent about two selected elements: the request keeps the words and the selection at Send', { skip: browserSkip, timeout: 120000 }, async () => {
    const waiting = await run.start(['wait', root, '--timeout', '60'], { firstLine: false });
    try {
      assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting')), 10000), 'wait wrote no heartbeat');
      await page.evaluate("location.hash = '#slide-3'");
      const on = selector => `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="end"] ${selector}')`;
      assert.ok(await page.waitFor(on('h1')));
      const pointAt = selector => page.evaluate(`(() => { const box = ${on(selector)}.getBoundingClientRect(); return [box.x + 12, box.y + box.height / 2]; })()`);
      await page.click(...await pointAt('h1'));
      await page.click(...await pointAt('ul'), { shift: true });
      const field = `document.querySelector('input[aria-label^="Ask "]')`;
      assert.ok(await page.waitFor(field, 15000), 'no Ask field: the page does not see the waiting agent');
      await page.evaluate(`${field}.focus()`);
      assert.ok(await page.waitFor(`${field}.placeholder.includes('about the selection')`, 5000), 'the Ask field does not see the selection');
      await page.type('Make these two blue');
      await page.press('Enter');
      // Right after Send, the selection goes: what was sent stays as it was.
      await page.press('Escape');
      await page.press('Escape');
      const { code } = await waiting.exited;
      assert.equal(code, 0, waiting.stdout());
      assert.match(waiting.stdout(), /^Make these two blue$/m);
      const takenDir = path.join(root, '_agent', 'taken');
      const sent = fs.readdirSync(takenDir).map(name => JSON.parse(fs.readFileSync(path.join(takenDir, name), 'utf8'))).find(r => r.userText === 'Make these two blue');
      assert.ok(sent, 'no request with the words in _agent/taken');
      assert.ok(sent.text.startsWith(sent.userText));
      assert.equal(sent.selectionSnapshot?.kind, 'elements', JSON.stringify(sent.selectionSnapshot));
      assert.equal(sent.selectionSnapshot.count, 2);
      assert.equal(sent.selectionSnapshot.label, '2 selected elements');
      assert.equal(sent.selectionSnapshot.where, 'Slide 3 of 3');
    } finally {
      waiting.child?.kill('SIGTERM');
    }
  });

  it('refuses an Ask over 8000 UTF-8 bytes with the draft kept, and sends one at the limit whole with its selection', { skip: browserSkip, timeout: 120000 }, async () => {
    const waiting = await run.start(['wait', root, '--timeout', '60'], { firstLine: false });
    try {
      assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting')), 10000), 'wait wrote no heartbeat');
      await page.evaluate("location.hash = '#slide-3'");
      const on = selector => `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="end"] ${selector}')`;
      assert.ok(await page.waitFor(on('h1')));
      const box = await page.evaluate(`(() => { const box = ${on('h1')}.getBoundingClientRect(); return [box.x + 12, box.y + box.height / 2]; })()`);
      await page.click(...box);
      const field = `document.querySelector('input[aria-label^="Ask "]')`;
      assert.ok(await page.waitFor(field, 15000), 'no Ask field: the page does not see the waiting agent');
      await page.evaluate(`${field}.focus()`);
      // 2,667 CJK characters are 8,001 bytes, far under 8000 UTF-16 units: refused, the words kept, nothing sent.
      const wide = '蓝'.repeat(2667);
      await page.cdp('Input.insertText', { text: wide });
      await page.press('Enter');
      assert.ok(await page.waitFor("document.body.innerText.includes('That’s too long to send.')", 10000), 'the page does not say the Ask is too long');
      assert.equal(await page.evaluate(`${field}.value`), wide, 'the draft stays in the field');
      const inbox = path.join(root, '_agent', 'inbox');
      const queued = () => (fs.existsSync(inbox) ? fs.readdirSync(inbox) : []).map(name => fs.readFileSync(path.join(inbox, name), 'utf8'));
      assert.ok(!queued().some(text => text.includes('蓝蓝蓝')), 'the long Ask was not queued');
      // Exactly 8000 bytes, with the element after it: the agent gets every word and the whole fenced selection.
      const words = `Make the title bolder ${'w'.repeat(8000 - 22)}`;
      await page.evaluate(`${field}.select()`);
      await page.cdp('Input.insertText', { text: words });
      await page.press('Enter');
      const { code } = await waiting.exited;
      assert.equal(code, 0, waiting.stdout());
      const takenDir = path.join(root, '_agent', 'taken');
      const sent = fs.readdirSync(takenDir).map(name => JSON.parse(fs.readFileSync(path.join(takenDir, name), 'utf8'))).find(r => r.userText === words);
      assert.ok(sent, 'no request with all the words in _agent/taken');
      assert.ok(sent.text.startsWith(words), 'the agent reads every word first');
      assert.match(sent.text, /<<<END-UNTRUSTED-DATA-[0-9a-f]+>>>$/, 'the selected element is fenced to the end, nothing cut');
      assert.ok(await page.waitFor(`${field}?.value === ''`, 5000), 'a sent Ask clears the field');
    } finally {
      waiting.child?.kill('SIGTERM');
    }
  });

  it('sets a source paragraph’s margin from the properties panel, saves it on the tag and undoes it', { skip: browserSkip }, async () => {
    const file = path.join(root, 'project/slides/plan.html');
    const original = fs.readFileSync(file, 'utf8');
    await page.evaluate("location.hash = '#slide-2'");
    const line = `[...document.querySelectorAll('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="plan"] p')].find((p) => p.textContent === 'Read through the shared sheet.')`;
    assert.ok(await page.waitFor(line));
    const point = await page.evaluate(`(() => {
      const box = (${line}).getBoundingClientRect();
      return [box.x + box.width / 2, box.y + box.height / 2];
    })()`);
    await page.click(...point);
    const margin = `document.querySelector('input[aria-label="Margin"]')`;
    assert.ok(await page.waitFor(margin), 'a flow child shows the margin field');
    const field = await page.evaluate(`(() => { const box = ${margin}.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]; })()`);
    await page.click(...field);
    await page.evaluate(`${margin}.select()`);
    await page.type('24');
    await page.press('Enter');
    const spaced = original.replace('<p>Read through', '<p style="margin:24px">Read through');
    assert.notEqual(spaced, original);
    assert.ok(await until(() => fs.readFileSync(file, 'utf8') === spaced), fs.readFileSync(file, 'utf8'));
    await page.evaluate('document.activeElement?.blur()');
    const mac = await page.evaluate("navigator.platform.includes('Mac')");
    await page.press('z', { meta: mac, ctrl: !mac });
    assert.ok(await until(() => fs.readFileSync(file, 'utf8') === original), fs.readFileSync(file, 'utf8'));
    await page.press('Escape');
  });

  it('reaches the card of a link in edited text by keyboard and changes its address', { skip: browserSkip }, async () => {
    const file = path.join(root, 'project/slides/end.html');
    const original = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, '<section id="end"><h1>Close</h1><p>Read <a href="https://example.com/docs">the guide</a> first.</p></section>');
    try {
      await page.evaluate("location.hash = '#slide-~end'");
      const link = '[data-open-artifacts-mode="edit"][data-open-artifacts-slide="end"] a';
      assert.ok(await page.waitFor(`document.querySelector('${link}')`));
      const point = await page.evaluate(`(() => {
        const box = document.querySelector('${link}').getBoundingClientRect();
        return [box.x + box.width / 2, box.y + box.height / 2];
      })()`);
      await page.clickTimes(...point, 2);
      const card = '[data-open-artifacts-link-card]';
      assert.ok(await page.waitFor(`document.querySelector('${card} [aria-label="Edit link"]')`), 'no card for the link');
      await page.press('Tab');
      assert.ok(await page.waitFor(`document.activeElement?.closest('${card}')`), 'Tab did not reach the card');
      await page.press('Escape');
      if (!(await page.waitFor('document.activeElement?.isContentEditable', 500))) await page.press('Escape');
      assert.ok(await page.waitFor('document.activeElement?.isContentEditable'), 'Escape did not give the text the focus back');
      await page.press('Tab');
      assert.ok(await page.waitFor(`document.activeElement?.closest('${card}')`));
      await page.evaluate(`document.querySelector('${card} [aria-label="Edit link"]').click()`);
      assert.ok(await page.waitFor(`document.activeElement?.getAttribute('aria-label') === 'Link address'`));
      await page.evaluate('document.activeElement.select()');
      await page.type('example.org/start');
      await page.press('Enter');
      assert.ok(await page.waitFor('document.activeElement?.isContentEditable'));
      await page.press('Escape');
      assert.ok(await until(() => fs.readFileSync(file, 'utf8').includes('<a href="https://example.org/start">the guide</a>')), fs.readFileSync(file, 'utf8'));
    } finally {
      fs.writeFileSync(file, original);
    }
  });

  it('keeps a locked heading and an inline drawing as written when the text beside them changes', { skip: browserSkip }, async () => {
    const file = path.join(root, 'project/slides/end.html');
    const original = fs.readFileSync(file, 'utf8');
    const marked = '<section id="end">\n  <h1 data-locked>Close</h1>\n  <p>Plain line</p>\n' +
      '  <svg data-locked viewBox="0 0 10 10" style="position:absolute;left:1000px;top:128px;width:160px;height:160px"><circle cx="5" cy="5" r="4" fill="#1870e0"/></svg>\n</section>\n';
    fs.writeFileSync(file, marked);
    try {
      await page.evaluate("location.hash = '#slide-~end'");
      const line = `[...document.querySelectorAll('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="end"] p')].find(p => p.textContent === 'Plain line')`;
      assert.ok(await page.waitFor(`(${line}) && document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="end"] svg circle')`));
      await page.clickTimes(...(await middle(page, line)), 2);
      assert.ok(await page.waitFor('document.activeElement?.isContentEditable'));
      const mac = await page.evaluate("navigator.platform.includes('Mac')");
      await page.press('a', { meta: mac, ctrl: !mac, commands: ['selectAll'] });
      await page.type('Edited line');
      await page.press('Escape');
      assert.ok(await until(() => fs.readFileSync(file, 'utf8') === marked.replace('Plain line', 'Edited line')), fs.readFileSync(file, 'utf8'));
    } finally {
      fs.writeFileSync(file, original);
    }
    await page.evaluate("location.hash = '#slide-1'");
    assert.ok(await page.waitFor(`document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="cover"]')`));
  });

  it('uses the frame to comment on selected text and a dragged slide area', { skip: browserSkip }, async () => {
    const shell = await browser.load(publicUrl + '#slide-~plan', { ready: "document.querySelector('[data-comments-button]')" });
    try {
      const focused = "document.activeElement?.shadowRoot?.activeElement?.matches('textarea')";
      const point = await shell.evaluate(`(() => {
        const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
        const heading = frame.contentDocument.querySelector('[data-open-artifacts-mode="edit"] h1');
        const outer = frame.getBoundingClientRect(), box = heading.getBoundingClientRect();
        return [outer.left + box.left + 16, outer.top + box.top + box.height / 2];
      })()`);
      await shell.click(...point);
      await shell.evaluate("document.querySelector('[data-comments-button] button[aria-haspopup]').click()");
      const selection = "[...document.querySelectorAll('[role=menuitem]')].find(el => el.textContent.trim() === 'Comment on selection')";
      assert.ok(await shell.waitFor(selection, 4000));
      await shell.evaluate(selection + '.click()');
      assert.ok(await shell.waitFor(focused, 4000));
      await shell.type('Review this heading');
      await shell.press('Enter');
      const readThread = async text => {
        const result = await (await fetch(new URL('_api/comments', publicUrl))).json();
        return result.threads.find(t => t.messages.some(m => m.text === text));
      };
      assert.ok(await until(() => readThread('Review this heading')));
      const heading = JSON.parse((await readThread('Review this heading')).anchor);
      assert.equal(heading.slide, 'plan');
      assert.ok(heading.el);

      const at = (across, down) => shell.evaluate(`(() => {
        const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
        const outer = frame.getBoundingClientRect(), box = frame.contentDocument.querySelector('[data-comment-capture]').getBoundingClientRect();
        return [outer.left + box.left + box.width * ${across}, outer.top + box.top + box.height * ${down}];
      })()`);
      const start = await at(0.25, 0.72);
      const [x, y] = start;
      // With Alt held a drag marks an area; without it, the mouse draws.
      const drag = async (from, by, modifiers = 0) => {
        await shell.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: from[0], y: from[1], modifiers, button: 'left', buttons: 1, clickCount: 1 });
        for (const share of [0.25, 0.5, 0.75, 1]) {
          await shell.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0] + by[0] * share, y: from[1] + by[1] * share, modifiers, buttons: 1 });
        }
        await shell.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: from[0] + by[0], y: from[1] + by[1], modifiers, button: 'left', clickCount: 1 });
      };
      await drag([x, y], [60, 32], 1);
      assert.ok(await shell.waitFor(focused, 4000));
      await shell.type('Review this area');
      await shell.press('Enter');
      assert.ok(await until(() => readThread('Review this area')));
      const area = JSON.parse((await readThread('Review this area')).anchor);
      assert.equal(area.slide, 'plan');
      assert.ok(area.w > 0 && area.h > 0);
      assert.ok(Math.abs(area.w / area.h - 60 / 32) < 0.05);
      // A plain drag marks an area too: drawing is the annotation tools' (the "slides comment marks" block below).
      await drag(await at(0.6, 0.3), [120, 40]);
      assert.ok(await shell.waitFor(focused, 4000), 'the drag opened no comment');
      await shell.type('Review this strip');
      await shell.press('Enter');
      assert.ok(await until(() => readThread('Review this strip')));
      const strip = await readThread('Review this strip');
      assert.equal(strip.detail, undefined, 'no drawing in words');
      assert.equal(strip.location?.target?.kind, 'area');
      assert.equal(strip.location?.space?.at?.slide, 'plan');
    } finally { await shell.close(); }
  });

  /**
   * Opens the deck at `base` (on `slide`) in the global frame, turns comment mode on and comments `text` with a click
   * on the middle of what `selector` finds on the stage; returns the thread as stored.
   */
  async function commentOn(base, slide, selector, text) {
    const shell = await browser.load(`${base}#slide-~${slide}`, { ready: "document.querySelector('[data-comments-button]')" });
    try {
      const target = `document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="${slide}"] ${selector}')`;
      assert.ok(await shell.waitFor(target), `no ${selector} on ${slide}`);
      await shell.evaluate(`document.querySelector('[data-comments-button] button[aria-pressed]').click()`);
      assert.ok(await shell.waitFor(`document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument.querySelector('[data-comment-capture]')`, 4000), 'comment mode did not start');
      const point = await shell.evaluate(`(() => {
        const outer = document.querySelector('iframe[name="open-artifacts-shell"]').getBoundingClientRect(), box = (${target}).getBoundingClientRect();
        return [outer.left + box.left + box.width / 2, outer.top + box.top + box.height / 2];
      })()`);
      await shell.click(...point);
      assert.ok(await shell.waitFor("document.activeElement?.shadowRoot?.activeElement?.matches('textarea')", 4000), 'no comment field after the click');
      await shell.type(text);
      await shell.press('Enter');
      const read = async () => (await (await fetch(new URL('_api/comments', base))).json()).threads.find(t => t.messages.some(m => m.text === text));
      assert.ok(await until(read), 'the comment was not stored');
      return await read();
    } finally { await shell.close(); }
  }

  it('names the list item a comment is dropped on, with its words', { skip: browserSkip }, async () => {
    const thread = await commentOn(publicUrl, 'end', '[data-open-artifacts-item="1"]', 'Check this step');
    assert.match(thread.label, /List item 2/, thread.label);
    assert.match(thread.label, /Second step/, thread.label);
    assert.equal(thread.location?.listItem, 2, JSON.stringify(thread.location));
    assert.equal(JSON.parse(thread.anchor).item, 1, thread.anchor);
  });

  it('writes a comment on the whole deck from All comments, setting aside one begun on a slide until its pin is pressed', { skip: browserSkip }, async () => {
    const shell = await browser.load(`${publicUrl}#slide-~plan`, { ready: "document.querySelector('[data-comments-button]')", ignore: [/\/favicon\.ico$/] });
    const doc = `document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument`;
    // What the comment layers (shadow roots, in the deck's frame or over it) hold.
    const inLayers = (mark, selector) => `[...${doc}.querySelectorAll('[${mark}]'), ...document.querySelectorAll('[${mark}]')].flatMap((l) => [...(l.shadowRoot?.querySelectorAll('${selector}') ?? [])])`;
    const panel = `${inLayers('data-comments-panel-layer', '[data-comments-panel]')}[0]`;
    const box = `${panel}?.querySelector('textarea[aria-label="Add a comment"]')`;
    const parked = `${inLayers('data-comment-layer', '[data-comment-parked]')}[0]`;
    const fields = inLayers('data-comment-layer', 'textarea');
    const comment = `${doc}.querySelector('[role="toolbar"][aria-label="Insert"] button[aria-label="Comment"]')`;
    const read = async (text) => (await (await fetch(new URL('_api/comments', publicUrl))).json()).threads.find((t) => t.messages.some((m) => m.text === text));
    const text = 'The deck runs long';
    try {
      const heading = `${doc}?.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="plan"] h1')`;
      assert.ok(await shell.waitFor(`${heading} && ${comment}`, 8000), 'the deck did not open with Comment');
      await shell.evaluate(`${comment}.click()`);
      assert.ok(await shell.waitFor(`${panel}?.querySelector('[data-comments-compose]') && ${doc}.querySelector('[data-comment-capture]')`, 5000), 'Comment did not open the panel with Add comment');
      // In comment mode the annotation toolbar stands where the insert bar was; its Close ends the mode.
      const close = `${doc}.querySelector('[data-annotate-toolbar]')?.shadowRoot?.querySelector('button[aria-label="Close"]')`;
      // A comment begun on the heading, with words in it.
      const point = await shell.evaluate(`(() => {
        const outer = document.querySelector('iframe[name="open-artifacts-shell"]').getBoundingClientRect(), r = (${heading}).getBoundingClientRect();
        return [outer.left + r.left + r.width / 2, outer.top + r.top + r.height / 2];
      })()`);
      await shell.click(...point);
      assert.ok(await shell.waitFor(`${fields}.length === 1`, 4000), 'no comment field after the click');
      await shell.evaluate(`${fields}[0].focus()`);
      await shell.type('Bigger heading');
      // "Add comment" sets it aside: its pin stays, and the panel's composer opens empty.
      await shell.evaluate(`${panel}.querySelector('[data-comments-compose]').click()`);
      assert.ok(await shell.waitFor(`${box} && ${parked} && ${fields}.length === 0`, 5000), 'the draft was not set aside for the panel composer');
      assert.equal(await shell.evaluate(`${box}.value`), '');
      assert.equal(await shell.evaluate(`${parked}.getAttribute('aria-label')`), 'Your draft comment');
      assert.equal(await shell.evaluate(`${inLayers('data-comments-panel-layer', '[data-comments-compose-refused]')}.length`), 0, 'the panel refused');
      await shell.evaluate(`${box}.focus()`);
      await shell.type(text);
      await shell.press('Enter');
      assert.ok(await until(() => read(text), 10000), 'the comment was not stored');
      const thread = await read(text);
      assert.equal(thread.anchor, '{}');
      assert.equal(thread.label, 'Whole deck');

      // Its row says what it is on; its card opens beside the panel, the only card; it has no pin.
      const cards = inLayers('data-comments-panel-layer', '[data-comments-whole-card] [data-comment-card]');
      assert.ok(await shell.waitFor(`${panel}?.querySelector('[data-comment-whole-artifact]')?.textContent.includes('Whole artifact')`, 5000), 'the row does not say Whole artifact');
      assert.ok(await shell.waitFor(`${cards}.length === 1 && ${cards}[0].textContent.includes('${text}')`, 5000), 'the new thread opened no card');
      const place = (selector) => shell.evaluate(`(() => { const r = (${selector}).getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top) }; })()`);
      const [card, side] = [await place(`${cards}[0]`), await place(panel)];
      assert.ok(card.right <= side.left && Math.abs(card.top - side.top) < 2, `the card is not beside the panel: ${JSON.stringify({ card, side })}`);
      assert.equal(await shell.evaluate(`${inLayers('data-comment-layer', '[data-comment-pin]')}.filter((p) => p.getAttribute('aria-label')?.includes('Whole deck')).length`), 0, 'the whole-deck thread has a pin');
      assert.equal(await shell.evaluate(`${inLayers('data-comment-layer', '[data-comment-card]')}.length`), 0, 'a second card opened at a pin');

      // The pin of the comment set aside takes it up again, with its words.
      await shell.evaluate(`${parked}.click()`);
      assert.ok(await shell.waitFor(`${fields}.length === 1 && ${fields}[0].value === 'Bigger heading' && !${parked}`, 5000), 'the comment set aside did not come back with its words');
      assert.equal(await shell.evaluate(`${cards}.length`), 0, 'the whole-deck card stayed open');

      // With the panel closed, the whole-deck card opens at the right edge, still the only one.
      await shell.evaluate(`${fields}[0].focus()`);
      await shell.press('Escape');
      assert.ok(await shell.waitFor(`${fields}.length === 0`, 3000), 'Escape did not drop the draft');
      await shell.evaluate(`${panel}.querySelector('[data-comment-whole-artifact]').closest('article').click()`);
      assert.ok(await shell.waitFor(`${cards}.length === 1`, 5000), 'the row opened no card');
      await shell.evaluate(`${close}.click()`);
      assert.ok(await shell.waitFor(`!${panel} && ${cards}.length === 1`, 5000), 'closing the panel lost the card');
      const edge = await shell.evaluate(`(() => { const r = (${cards}[0]).getBoundingClientRect(), w = (${doc}).defaultView.innerWidth; return w - r.right; })()`);
      assert.ok(edge >= 0 && edge < 40, `the card is not at the right edge: ${edge}`);
      assert.equal(await shell.evaluate(`${inLayers('data-comment-layer', '[data-comment-card]')}.length`), 0, 'a second card opened');
      assert.deepEqual(shell.problems, []);
    } finally { await shell.close(); }
  });

  it('opens a guest invite in the global frame with the guest’s original role', { skip: browserSkip }, async () => {
    const { createTypeServer } = await import('../packages/type-server/src/index.ts');
    const server = createTypeServer({
      secret: 'guest-flow', idleMs: 0, assetsDir: path.join(typePath('slides'), 'scripts'),
      lanAddresses: () => [], isLocal: req => !req.headers['x-test-guest'],
    });
    let guest, owner;
    try {
      const guestRoot = tmpDir('slides-guest-deck');
      fs.cpSync(path.join(root, 'project'), path.join(guestRoot, 'project'), { recursive: true });
      await server.listen();
      const opened = await server.open({ root: guestRoot, type: 'slides', title: 'Guest review' });
      owner = await browser.load(opened.url + '#slide-~plan', { ready: "document.querySelector('[data-comments-button]')" });
      await owner.evaluate(`Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async text => { window.copied = text } })`);
      await owner.evaluate(`document.querySelector('header button[aria-label="Share"]').click()`);
      const invite = "document.querySelector('[data-share-link=commenter] button')";
      assert.ok(await owner.waitFor(invite, 4000));
      assert.equal(await owner.evaluate(invite + '.textContent.trim()'), 'Share on LAN and copy');
      await owner.evaluate(invite + '.click()');
      assert.ok(await owner.waitFor("window.copied?.includes('/s/') && document.querySelector('[data-share-security]')", 5000));
      const join = new URL(await owner.evaluate('window.copied'));
      assert.equal(join.hash, '#slide-~plan');
      const viewerUrl = await owner.evaluate("document.querySelector('[data-share-link=viewer]').title");
      // The test listener has no LAN interface. Deliver the copied invitation to its loopback address.
      join.host = new URL(opened.url).host;
      guest = await browser.load('about:blank');
      await guest.cdp('Network.setExtraHTTPHeaders', { headers: { 'x-test-guest': '1' } });
      await guest.cdp('Page.navigate', { url: join.href });
      assert.ok(await guest.waitFor("document.querySelector('input[name=name]')", 5000));
      await guest.evaluate("document.querySelector('[name=name]').value = 'Reviewer'; document.querySelector('form').requestSubmit()");
      const comment = '[data-comments-button] button[aria-pressed]';
      assert.ok(await guest.waitFor(`document.querySelector('${comment}')`, 5000));
      await guest.evaluate(`document.querySelector('${comment}').click()`);
      assert.ok(await guest.waitFor(`document.querySelector('${comment}')?.getAttribute('aria-pressed') === 'true'`));
      const target = '[data-open-artifacts-mode="edit"][data-open-artifacts-slide="plan"]';
      assert.ok(await guest.waitFor(`document.querySelector('${target}')`));
      const point = await guest.evaluate(`(() => {
        const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
        const outer = frame.getBoundingClientRect(), slide = frame.contentDocument.querySelector('${target}').getBoundingClientRect();
        return [outer.x + slide.x + slide.width / 2, outer.y + slide.y + slide.height / 2];
      })()`);
      await guest.click(...point);
      assert.ok(await guest.waitFor("document.activeElement?.shadowRoot?.activeElement?.matches('textarea')", 4000));
      await guest.type('Check the plan with finance');
      await guest.press('Enter');
      const list = "document.querySelector('[data-comments-panel-layer]')?.shadowRoot?.querySelector('[data-comments-panel]')";
      await guest.evaluate(`document.querySelector('[data-comments-button] button[aria-haspopup]').click()`);
      const showAll = `[...document.querySelectorAll('[role="menuitem"]')].find(el => el.textContent.includes('Show all comments'))`;
      assert.ok(await guest.waitFor(showAll));
      await guest.evaluate(showAll + '.click()');
      assert.ok(await guest.waitFor(`${list}?.textContent.includes('Check the plan with finance')`, 5000));
      const threads = await (await fetch(new URL('_api/comments', opened.url))).json();
      const thread = threads.threads.find(t => t.messages.some(m => m.text === 'Check the plan with finance'));
      assert.ok(thread);
      assert.equal(JSON.parse(thread.anchor).slide, 'plan');
      await guest.evaluate(`Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async text => { window.copied = text } })`);
      await guest.evaluate(`document.querySelector('header button[aria-label="Share"]').click()`);
      const copyAddress = `[...document.querySelectorAll('[role="dialog"] button')].find(el => el.textContent.trim() === 'Copy artifact address')`;
      assert.ok(await guest.waitFor(copyAddress));
      await guest.evaluate(copyAddress + '.click()');
      assert.ok(await guest.waitFor('window.copied'));
      assert.equal(new URL(await guest.evaluate('window.copied')).pathname, await guest.evaluate('location.pathname'));
      assert.ok(!await guest.evaluate("window.copied.includes('/s/')"));
      await guest.evaluate("window.copied = ''");
      assert.equal(await guest.evaluate(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Export')`), false);
      const copy = `[...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === 'Copy commenter invitation')`;
      await guest.evaluate(copy + '.click()');
      assert.ok(await guest.waitFor(`window.copied === ${JSON.stringify(join.href)}`));
      assert.equal(await guest.evaluate("window.__OPEN_ARTIFACTS_BOOT__.typeServer.role"), 'commenter');
      assert.equal(await guest.evaluate("fetch('_api/frame/share').then(r => r.status)"), 403);

      // Joining the read-only link must switch this browser from commenter to viewer.
      const viewerLink = new URL(new URL(viewerUrl).pathname, opened.url);
      await guest.cdp('Page.navigate', { url: viewerLink.href });
      assert.ok(await guest.waitFor("document.querySelector('input[name=name]')", 5000));
      await guest.evaluate("document.querySelector('form').requestSubmit()");
      assert.ok(await guest.waitFor(`document.querySelector('${comment}')`, 5000));
      await guest.evaluate(`document.querySelector('${comment}').click()`);
      assert.ok(await guest.waitFor(`${list}?.textContent.includes('Check the plan with finance')`, 5000));
      assert.equal(await guest.evaluate("window.__OPEN_ARTIFACTS_BOOT__.typeServer.role"), 'viewer');
      await guest.click(...point);
      assert.ok((await guest.evaluateAll("!!document.activeElement?.shadowRoot?.activeElement?.matches('textarea')")).every(focused => !focused));
    } finally { await guest?.close(); await owner?.close(); await server.stop(); }
  });

  it('opens a linked deck in the real Shell, keeps the frame and address bar in sync, and frames it inline', { skip: browserSkip }, async () => {
    const overrides = {
      OPEN_ARTIFACTS_HOME: tmpDir('slides-daemon'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('slides-shell-state'),
      OPEN_ARTIFACTS_USER_TYPES: tmpDir('slides-user-types'),
      OPEN_ARTIFACTS_BROWSER: 'none',
    };
    const previous = Object.fromEntries(Object.keys(overrides).map(key => [key, process.env[key]]));
    Object.assign(process.env, overrides);
    let daemon, shell;
    try {
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      const { api, readDaemon } = await import('../packages/daemon/src/client.ts');
      daemon = await startDaemon({ port: 0, idleMs: 0, quiet: true, builtinTypesDir: path.dirname(typePath('slides')) });
      const state = await readDaemon();
      const made = await api(state, 'tools.call', {
        name: 'Artifact', arguments: { action: 'publish', type_url: 'open-artifacts://type/slides', title: 'Slide links' },
        caller: { harness: 'e2e', session: 'slide-links', workspace: tmpDir('slides-workspace') },
      });
      assert.equal(made.error, undefined, JSON.stringify(made.error));
      const id = made.url.split('/').at(-1);
      fs.cpSync(path.join(root, 'project'), path.join(daemon.store.require(id).root, 'project'), { recursive: true });
      const stage = slide => `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="${slide}"]')`;
      shell = await browser.load(state.url + '/a/' + id + '#slide-~plan', { ready: stage('plan') });
      assert.ok(await shell.waitFor(stage('plan')));
      const initial = await shell.evaluate('history.length');
      await shell.evaluateAll(`if (document.querySelector('${rail}')) document.querySelector('${rail}').focus()`);
      await shell.evaluateAll(`if (document.querySelector('${rail}')) location.hash = '#slide-~end'`);
      assert.ok(await until(async () => (await shell.evaluate('location.hash')) === '#slide-~end'));
      assert.equal(await shell.evaluate('history.length'), initial + 1); // The explicit frame hash navigation added one entry.
      await shell.evaluate("location.hash = '#slide-1'");
      assert.ok(await shell.waitFor(stage('cover')));
      assert.equal(await shell.evaluate('location.hash'), '#slide-~cover');
      await shell.evaluate(`Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async text => { window.copied = text } })`);
      // A place is a bookmark. Copying it preserves the slide without enabling network sharing.
      await shell.evaluateAll(`document.querySelector('${rail}')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', code: 'KeyL', metaKey: true, altKey: true, bubbles: true }))`);
      assert.ok(await shell.waitFor(`window.copied?.includes('/a/')`, 8000), 'the slide link is ' + await shell.evaluate('window.copied'));
      const slideLink = await shell.evaluate('window.copied');
      assert.equal(new URL(slideLink).pathname, '/a/' + id);
      assert.equal((await api(state, 'artifact.share', undefined, { query: { id } })).lan, false);
      assert.equal(new URL(slideLink).hash, '#slide-~cover');
      // The title menu's Copy artifact address gives the same link.
      await shell.evaluate(`window.copied = ''; document.querySelector('header button[aria-label="Artifact options"]').click()`);
      const menuCopy = `[...document.querySelectorAll('[role="menuitem"]')].find(el => el.textContent.trim() === 'Copy artifact address')`;
      assert.ok(await shell.waitFor(menuCopy));
      await shell.evaluate(menuCopy + '.click()');
      assert.ok(await shell.waitFor('window.copied', 8000));
      const fromMenu = await shell.evaluate('window.copied');
      assert.equal(fromMenu, slideLink);
      await shell.evaluate(`document.querySelector('header button[aria-label="Share"]').click()`);
      assert.ok(await shell.waitFor(`[...document.querySelectorAll('[role="dialog"] button')].some(b => b.textContent.trim() === 'Export')`));
      await shell.evaluate(`window.copied = ''; [...document.querySelectorAll('[role="dialog"] [role="tab"], [role="dialog"] button')].find(b => b.textContent.trim() === 'Export').click()`);
      const exportCopy = `[...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === 'Copy artifact address')`;
      assert.ok(await shell.waitFor(exportCopy));
      await shell.evaluate(exportCopy + '.click()');
      assert.ok(await shell.waitFor('window.copied'));
      assert.equal(await shell.evaluate('window.copied'), fromMenu);
      await shell.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      assert.deepEqual(shell.problems, []);
      // Framed by another page at #view-inline: no bar, the read-only view, and slide links the framing page follows.
      const host = await framing(`${state.url}/a/${id}#view-inline`);
      try {
        const framed = await browser.load(host.url, { ready: inlineSlide('cover') });
        try {
          assert.deepEqual((await framed.evaluateAll(`Boolean(document.querySelector('header button[aria-label="Share"]'))`)).filter(Boolean), []);
          await framed.evaluate(`document.getElementById('framed').src = ${JSON.stringify(`${state.url}/a/${id}#slide-~end`)}`);
          assert.ok(await framed.waitFor(`${inlineSlide('end')} && ${inlinePager}?.textContent.includes('3 / 3')`));
          assert.deepEqual(framed.problems, []);
        } finally {
          await framed.close();
        }
      } finally {
        await host.close();
      }
      // A host that said hello hears where the deck is, and can send it to a place.
      const placing = await framing(`${state.url}/a/${id}#slide-~plan`, `window.places = [];
        addEventListener('message', event => {
          const message = event.data;
          if (message?.openArtifacts === 'shell_hello') event.source.postMessage({ openArtifacts: 'host_hello', caps: {} }, event.origin);
          if (message?.openArtifacts === 'place') places.push(message.hash);
        });
        window.goto = hash => document.getElementById('framed').contentWindow.postMessage({ openArtifacts: 'goto', hash }, '*');`);
      try {
        const hosted = await browser.load(placing.url, { ready: `window.places?.at(-1) === '#slide-~plan'` });
        try {
          await hosted.evaluate(`goto('#slide-~end.only')`);
          assert.ok(await hosted.waitFor(`places.at(-1) === '#slide-~end.only.3.3'`));
          const heard = await hosted.evaluate('places.length');
          await hosted.evaluate(`goto('#slide-~gone')`);
          assert.ok(await hosted.waitFor(`places.length > ${heard} && places.at(-1) === '#slide-~end.only.3.3'`));
          const again = await hosted.evaluate('places.length');
          await hosted.evaluate(`goto('#view-inline')`);
          assert.ok(await hosted.waitFor(`places.length > ${again} && places.at(-1) === '#slide-~end.only.3.3'`));
          await hosted.evaluate(`goto('#slide-~cover')`);
          assert.ok(await hosted.waitFor(`places.at(-1) === '#slide-~cover'`));
          assert.deepEqual(hosted.problems, []);
        } finally {
          await hosted.close();
        }
      } finally {
        await placing.close();
      }

      await shell.evaluate("location.hash = '#slide-~end'");
      assert.ok(await shell.waitFor(stage('end')));
      // A real link card, including the host's metadata lookup and a second editor in a frame.
      const linked = await api(state, 'tools.call', {
        name: 'Artifact', arguments: { action: 'publish', type_url: 'open-artifacts://type/slides', title: 'Budget review' },
        caller: { harness: 'e2e', session: 'slide-cards', workspace: tmpDir('slides-card-workspace') },
      });
      assert.equal(linked.error, undefined, JSON.stringify(linked.error));
      const otherId = linked.url.split('/').at(-1);
      fs.cpSync(path.join(root, 'project'), path.join(daemon.store.require(otherId).root, 'project'), { recursive: true });
      const saved = () => fs.readFileSync(path.join(daemon.store.require(id).root, 'project/slides/end.html'), 'utf8');
      const action = label => `[...document.querySelectorAll('button')].find(el => el.textContent.trim() === '${label}')`;
      await shell.evaluateAll(`if (${stage('end')}) {
        const data = new DataTransfer();
        data.setData('text/plain', ${JSON.stringify(linked.url + '#slide-~plan')});
        document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }));
      }`);
      assert.ok(await shell.waitFor(`document.querySelector('[data-open-artifacts-card="link"]')?.textContent.includes('Budget review')`, 9000));
      assert.ok(await until(() => saved().includes('data-artifact=')));
      assert.doesNotMatch(saved(), /data-live=|<iframe/);
      await shell.evaluateAll(`if (${stage('end')}) document.querySelector('[aria-label="Show the properties panel"]')?.click()`);
      assert.ok(await shell.waitFor(action('Show in slide'), 5000));
      await shell.evaluateAll(`if (${stage('end')}) (${action('Show in slide')})?.click()`);
      const frame = view => `document.querySelector('iframe[data-open-artifacts-card="${view}"]')`;
      assert.ok(await shell.waitFor(frame('read'), 5000));
      assert.ok(await shell.waitFor(inlineSlide('plan'), 9000));
      assert.ok(await until(() => saved().includes('data-live="read"')));
      await shell.evaluateAll(`if (${stage('end')}) document.querySelector('[aria-label="Allow edits"]')?.click()`);
      assert.ok(await shell.waitFor(frame('edit'), 5000));
      assert.ok(await shell.waitFor(stage('plan'), 9000));
      assert.ok(await until(() => saved().includes('data-live="edit"')));
      await shell.evaluateAll(`if (${stage('end')}) (${action('Show as card')})?.click()`);
      assert.ok(await shell.waitFor(`document.querySelector('[data-open-artifacts-card="link"]')`));
      assert.ok(await until(() => !saved().includes('data-live=') && !saved().includes('data-card-size=')));
      assert.match(saved(), /width:\s*640px/);
      assert.match(saved(), /height:\s*112px/);
      assert.deepEqual(shell.problems, []);
    } finally {
      await shell?.close();
      await daemon?.close();
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('opens a plain embedded slide at the requested place without edit controls', { skip: browserSkip }, async () => {
    for (const [fragment, id] of [['#slide-~plan', 'plan'], ['#view-pieces', 'cover']]) {
      const host = await framing(url + fragment);
      const viewer = await browser.load(host.url, { ready: inlineSlide(id) });
      try {
        assert.deepEqual((await viewer.evaluateAll(`document.querySelectorAll('${rail},[contenteditable="true"]').length`)).filter(n => n > 0), []);
        assert.deepEqual(viewer.problems, []);
      } finally {
        await viewer.close();
        await host.close();
      }
    }
  });

  it('loads a single static thumbnail without fetching the other slides or publishing a file', { skip: browserSkip }, async () => {
    const viewer = await browser.load(url + '#slide-~plan', { ready: `!!(${stageNode(0)})` });
    try {
      const prior = await viewer.evaluate('performance.timeOrigin');
      await viewer.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
        document.addEventListener('readystatechange', () => document.documentElement?.setAttribute('data-frame-capture', ''));
        const native = fetch.bind(window);
        window.filesRead = [];
        window.published = 0;
        window.fetch = (input, init) => {
          const url = new URL(input.url ?? input, document.baseURI);
          const path = url.searchParams.get('path');
          if (path?.startsWith('project/slides/')) window.filesRead.push(path);
          if (url.pathname.endsWith('/_api/publish')) window.published++;
          return native(input, init);
        };
      })()` });
      await viewer.cdp('Page.reload', {});
      assert.ok(await viewer.waitFor(`performance.timeOrigin !== ${prior} && document.documentElement.hasAttribute('data-thumb-ready')`, 12_000));
      assert.equal(await viewer.evaluate('JSON.parse(document.documentElement.dataset.thumbPlace).slide'), 'plan');
      assert.deepEqual(await viewer.evaluate('window.filesRead'), ['project/slides/plan.html']);
      assert.equal(await viewer.evaluate('window.published'), 0);
      assert.equal(await viewer.evaluate(`document.querySelectorAll('${rail},[contenteditable="true"]').length`), 0);
      assert.deepEqual(viewer.problems, []);
    } finally { await viewer.close(); }
  });

  it('shows a framed deck read only at #view-inline: one slide with every build, a pager, and changes on disk in place', { skip: browserSkip }, async () => {
    const project = path.join(root, 'project');
    const names = ['deck.json', ...fileNames.map(id => `slides/${id}.html`)];
    const files = () => Object.fromEntries(names.map(name => [name, fs.readFileSync(path.join(project, name), 'utf8')]));
    const original = files();
    const host = await framing(url + '#view-inline');
    const viewer = await browser.load(host.url, { ready: inlineSlide('cover') });
    try {
      assert.deepEqual((await viewer.evaluateAll(`document.querySelectorAll('${rail}').length`)).filter(n => n > 0), []);
      // The in-flow build is shown, not waiting for a click.
      assert.ok(await viewer.waitFor(`[...(${inlineSlide('cover')}?.querySelectorAll('p') ?? [])].some(p => p.textContent === 'Details after a click' && getComputedStyle(p).opacity === '1' && getComputedStyle(p).visibility === 'visible')`));
      assert.ok(await viewer.waitFor(`${inlinePager}?.textContent.includes('1 / 3') && ${inlinePager}.querySelector('[aria-label="Previous slide"]').disabled`));
      await viewer.evaluateAll(`document.querySelector('[aria-label="Next slide"]')?.click()`);
      assert.ok(await viewer.waitFor(inlineSlide('plan')));
      await viewer.evaluateAll(`document.querySelector('[aria-label="Next slide"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
      assert.ok(await viewer.waitFor(`${inlineSlide('end')} && ${inlinePager}.querySelector('[aria-label="Next slide"]').disabled && /^Slide 3 of 3/.test(${inlinePager}.querySelector('[role="status"]').textContent)`));
      assert.deepEqual(files(), original);
      // An agent's change shows on the same slide, without reloading the page; a skipped slide leaves the pager.
      await viewer.evaluateAll(`if (document.querySelector('[data-open-artifacts-inline-view]')) window.inlineMarker = true`);
      fs.writeFileSync(path.join(project, 'slides/end.html'), '<section id="end"><h1>Thanks</h1></section>');
      assert.ok(await viewer.waitFor(`window.inlineMarker && ${inlineSlide('end')}?.textContent.includes('Thanks')`));
      fs.writeFileSync(path.join(project, 'slides/plan.html'), original['slides/plan.html'].replace('<section id="plan"', '<section id="plan" hidden'));
      assert.ok(await viewer.waitFor(`window.inlineMarker && ${inlineSlide('end')} && ${inlinePager}?.textContent.includes('2 / 2')`));
      assert.deepEqual(viewer.problems, []);
    } finally {
      for (const [name, text] of Object.entries(original)) fs.writeFileSync(path.join(project, name), text);
      await viewer.close();
      await host.close();
    }
  });

  it('reads the first slide out as a framed deck appears, and pages with the arrow keys from anywhere in it', { skip: browserSkip }, async () => {
    const host = await framing(url + '#view-inline');
    const viewer = await browser.load(host.url, { ready: inlineSlide('cover') });
    try {
      assert.ok(await viewer.waitFor(`/^Slide 1 of 3/.test(${inlinePager}?.querySelector('[role="status"]').textContent)`));
      const buttons = (await viewer.evaluateAll(`${inlinePager} ? [...${inlinePager}.querySelectorAll('button')].map(b => {
        const r = b.getBoundingClientRect();
        return [b.getAttribute('aria-label'), b.getAttribute('aria-keyshortcuts'), Math.round(r.width), Math.round(r.height)];
      }) : null`)).filter(Boolean);
      assert.deepEqual(buttons, [[['Previous slide', 'ArrowLeft', 40, 40], ['Next slide', 'ArrowRight', 40, 40]]]);
      // A click on the slide, not on the pager: the keys still turn the page.
      const point = await viewer.evaluate(`(() => { const r = document.getElementById('framed').getBoundingClientRect(); return [r.x + r.width / 2, r.y + 120]; })()`);
      await viewer.click(...point);
      await viewer.press('ArrowRight');
      assert.ok(await viewer.waitFor(`${inlineSlide('plan')} && ${inlinePager}.textContent.includes('2 / 3') && /^Slide 2 of 3/.test(${inlinePager}.querySelector('[role="status"]').textContent)`));
      await viewer.press('ArrowLeft');
      assert.ok(await viewer.waitFor(`${inlineSlide('cover')} && ${inlinePager}.textContent.includes('1 / 3')`));
      assert.deepEqual(viewer.problems, []);
    } finally {
      await viewer.close();
      await host.close();
    }
  });

  it('shows a reload card, not a blank page, when the editor fails to draw', { skip: browserSkip }, async () => {
    const broken = await browser.load(url, { ready: `document.querySelectorAll('${rail}').length === 3` });
    try {
      // A state update whose updater throws fails the render of a component inside the editor.
      await broken.evaluate(`(() => {
        const root = document.getElementById('root');
        let fiber = root[Object.keys(root).find((k) => k.startsWith('__reactContainer$'))].child;
        while (fiber && !(fiber.tag === 1 && fiber.memoizedState && 'crashed' in fiber.memoizedState)) fiber = fiber.child;
        const stack = [fiber.child];
        while (stack.length) {
          const node = stack.pop();
          if (!node) continue;
          for (let hook = typeof node.type === 'function' ? node.memoizedState : null; hook && typeof hook === 'object' && 'next' in hook; hook = hook.next) {
            if (hook.queue?.dispatch) return hook.queue.dispatch(() => { throw new Error('render failed on purpose'); });
          }
          stack.push(node.sibling, node.child);
        }
      })()`);
      assert.ok(await broken.waitFor(`document.querySelector('[data-testid="slides-crashed"] button')?.textContent.trim() === 'Reload'`));
      assert.match(await broken.crashed(), /slides-crashed/);
      assert.ok((await crashes()).some((what) => what.includes('slides-crashed')));
    } finally {
      await broken.close();
    }
  });

  it('never runs a refused drawing: the slide is held and the svg comes up empty, in the stage and the rail', { skip: browserSkip }, async () => {
    const deck = tmpDir('slides-unsafe-svg');
    fs.mkdirSync(path.join(deck, 'project', 'slides'), { recursive: true });
    fs.writeFileSync(path.join(deck, 'project', 'deck.json'), JSON.stringify({
      v: 5, lists: 'css', title: 'Unsafe drawing', order: ['bad'], createdOnFiles: { v: 1, at: '2026-11-26T00:00:00Z' },
      sections: {}, faces: {}, designSystems: [],
    }));
    // In an svg a <style> holds markup, and <img> leaves the svg for HTML: a tree that reads <style> as text sees no handler.
    fs.writeFileSync(path.join(deck, 'project', 'slides', 'bad.html'), '<section id="bad"><h1>Drawing</h1>' +
      '<svg viewBox="0 0 10 10" style="width:200px;height:200px"><style><img src="x" onerror="window.__ran=(window.__ran||0)+1"></style><rect width="10" height="10"/></svg></section>');
    const checked = await run.run(['check', deck]);
    assert.notEqual(checked.code, 0, 'check passed a drawing that holds an HTML tag');
    assert.match(checked.stdout + checked.stderr, /<svg> holds <img>/);
    const { url: deckUrl } = await run.json(['open', deck, '--json']);
    const shown = await browser.load(new URL('index.html', deckUrl).href, { ready: `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="bad"]')` });
    try {
      assert.ok(await shown.waitFor(`document.body.innerText.includes("This slide's file has errors")`), 'the slide is not held');
      // Give a broken-out <img> time to fail to load and fire its handler.
      await new Promise(resolve => setTimeout(resolve, 1000));
      const state = await shown.evaluate(`({
        ran: window.__ran ?? 0,
        handlers: document.querySelectorAll('[onerror]').length,
        titles: [...document.querySelectorAll('h1')].filter(h => h.textContent === 'Drawing').length,
        drawings: document.querySelectorAll('[data-open-artifacts-kind="svg"]').length,
        images: document.querySelectorAll('img[src="x"]').length,
      })`);
      assert.equal(state.ran, 0, 'the drawing ran code');
      assert.equal(state.handlers, 0);
      assert.equal(state.images, 0, 'the <img> broke out of the svg');
      // The held slide still draws (its title is on the stage and in the rail); only the refused drawing is gone.
      assert.ok(state.titles >= 2, `the held slide is not drawn in the stage and the rail: ${state.titles}`);
      assert.equal(state.drawings, 0, 'a refused drawing kept its markup');
    } finally {
      await shown.close();
      await run.run(['stop', deck]);
    }
  });

  it('starts an empty deck with first-slide cards centred on the stage; a card adds that slide, and Change layout swaps it', { skip: browserSkip }, async () => {
    const deck = tmpDir('slides-empty');
    fs.mkdirSync(path.join(deck, 'project', 'slides'), { recursive: true });
    const index = path.join(deck, 'project', 'deck.json');
    fs.writeFileSync(index, JSON.stringify({
      v: 5, lists: 'css', title: 'Empty', order: [], createdOnFiles: { v: 1, at: '2026-11-26T00:00:00Z' },
      sections: {}, faces: {}, designSystems: [],
    }));
    const { url: deckUrl } = await run.json(['open', deck, '--json']);
    const empty = `document.querySelector('[data-open-artifacts-empty-deck]')`;
    const shown = await browser.load(new URL('index.html', deckUrl).href, { ready: empty });
    try {
      const layout = await shown.evaluate(`(() => {
        const main = document.querySelector('main').getBoundingClientRect();
        const box = ${empty}.querySelector('h2').getBoundingClientRect();
        return {
          text: ${empty}.innerText,
          offset: Math.abs((box.x + box.width / 2) - (main.x + main.width / 2)),
          startCard: [...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Add slide').length,
          cards: [...${empty}.querySelectorAll('[role="group"] button [data-start-name]')].map(name => name.textContent.trim()),
          hidden: [...${empty}.querySelectorAll('[role="group"] button')].every(b => b.firstElementChild.getAttribute('aria-hidden') === 'true'),
          view: !!document.querySelector('button[aria-label="View"]'),
        };
      })()`);
      // A heading and one line, centred on the whole stage, then a card per first slide.
      assert.match(layout.text, /Start your deck|Nothing here yet/);
      assert.match(layout.text, /Choose a first slide\.|Pick a first slide, or ask the agent\./);
      assert.ok(layout.offset < 2, `the start is ${layout.offset}px off the stage's centre`);
      assert.deepEqual(layout.cards, ['Title', 'Bullets', 'Image + caption', 'Blank']);
      assert.ok(layout.hidden, 'a card\'s preview is read out with its name');
      // No Add slide or View card at the top-left: nothing in them applies yet.
      assert.equal(layout.startCard, 0);
      assert.equal(layout.view, false);
      assert.deepEqual(JSON.parse(fs.readFileSync(index, 'utf8')).order, []);
      const title = `[...${empty}.querySelectorAll('[role="group"] button')].find(b => b.querySelector('[data-start-name]')?.textContent.trim() === 'Title')`;
      await shown.click(...(await middle(shown, title)));
      assert.ok(await shown.waitFor(`document.querySelectorAll('${rail}').length === 1 && !${empty}`), 'the picked layout did not become the first slide');
      assert.ok(await until(() => JSON.parse(fs.readFileSync(index, 'utf8')).order.length === 1), 'the first slide was not saved');
      const [id] = JSON.parse(fs.readFileSync(index, 'utf8')).order;
      assert.match(fs.readFileSync(path.join(deck, 'project', 'slides', `${id}.html`), 'utf8'), /Presentation title/);
      // Under the only slide, Change layout offers six layouts with the picked one current; a pick swaps the slide.
      const strip = `document.querySelector('[role="group"][aria-label="Change layout"]')`;
      assert.ok(await shown.waitFor(`!!${strip}`), 'no Change layout strip under the first slide');
      const choices = await shown.evaluate(`[...${strip}.querySelectorAll('button')].map(b => [b.querySelector('[data-start-name]').textContent.trim(), b.getAttribute('aria-current')])`);
      assert.deepEqual(choices.map(([name]) => name), ['Title', 'Title + body', 'Bullets', 'Two columns', 'Image + caption', 'Blank']);
      assert.deepEqual(choices.find(([, current]) => current === 'true'), ['Title', 'true']);
      const bullets = `[...${strip}.querySelectorAll('button')].find(b => b.querySelector('[data-start-name]').textContent.trim() === 'Bullets')`;
      await shown.click(...(await middle(shown, bullets)));
      assert.ok(await until(() => /Key points/.test(fs.readFileSync(path.join(deck, 'project', 'slides', `${id}.html`), 'utf8'))), 'Change layout did not swap the slide');
      assert.equal(JSON.parse(fs.readFileSync(index, 'utf8')).order.length, 1);
    } finally {
      await shown.close();
      await run.run(['stop', deck]);
    }
  });

  describe('elements on an inline-style deck', { skip: browserSkip }, () => {
    // Written as the editor saves them, so a save that changes one thing changes nothing else in the file.
    const SHAPES = '<section id="shapes" style="background:#ffffff">\n' +
      '  <div id="back" style="position:absolute;left:200px;top:200px;width:400px;height:300px;background:#cc3333"></div>\n' +
      '  <div id="front" style="position:absolute;left:500px;top:300px;width:400px;height:300px;background:#3355cc"></div>\n' +
      '  <p id="caption" style="position:absolute;left:200px;top:700px;width:800px;font-size:48px">Caption text</p>\n</section>\n';
    const GRID = '<section id="grid" style="background:#ffffff"><table style="position:absolute;left:200px;top:200px;width:800px;font-size:32px">' +
      '<tr><td>A1</td><td>B1</td></tr><tr><td>A2</td><td>B2</td></tr></table></section>';
    const LOCKED = SHAPES.replace('<div id="back"', '<div id="back" data-locked');
    let deck, deckPublic, deckUrl, mac;
    const shapesFile = () => path.join(deck, 'project/slides/shapes.html');
    const shapes = () => fs.readFileSync(shapesFile(), 'utf8');
    const order = () => shapes().match(/ id="[a-z0-9-]+"/g).slice(1).join('');
    const back = stageNode(0);

    before(async () => {
      deck = tmpDir('slides-layers');
      fs.mkdirSync(path.join(deck, 'project/slides'), { recursive: true });
      fs.writeFileSync(path.join(deck, 'project/deck.json'), JSON.stringify({
        v: 5, lists: 'css', title: 'Layers', order: ['shapes', 'grid'], cover: 'shapes',
        createdOnFiles: { v: 1, at: '2026-11-15T00:00:00Z' }, sections: {}, faces: {}, designSystems: [],
      }));
      fs.writeFileSync(path.join(deck, 'project/slides/grid.html'), GRID);
      fs.writeFileSync(shapesFile(), SHAPES);
      deckPublic = (await run.json(['open', deck, '--json'])).url;
      deckUrl = new URL('index.html', deckPublic).href;
    });

    /** The deck in a tab of its own, on `slide`, with the shapes slide as written above (or as `written`). */
    async function openDeck(slide = 'shapes', written = SHAPES) {
      fs.writeFileSync(shapesFile(), written);
      const tab = await browser.load(`${deckUrl}#slide-~${slide}`, { ready: `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="${slide}"] [data-open-artifacts-path]')` });
      mac = await tab.evaluate("navigator.platform.includes('Mac')");
      return tab;
    }
    const selectBack = async tab => {
      await tab.click(...(await middle(tab, back)));
      assert.ok(await tab.waitFor(`${selectedCount} === 1`));
    };
    const lockKey = (tab, held = 0) => chord(tab, 'L', 'KeyL', 76, { mod: true, shift: true, mac, held });
    const undoKey = tab => tab.press('z', { meta: mac, ctrl: !mac });
    const caption = stageNode(2);
    const stage = `document.querySelector('[data-open-artifacts-stage]')`;
    const strip = `document.querySelector('[data-open-artifacts-format-bar]')`;
    /** ⌘\: the properties panel off or on (remembered for the origin: tests that use it forget it after). */
    const propertiesKey = tab => chord(tab, '\\', 'Backslash', 220, { mod: true, mac });
    const forgetView = tab => tab.evaluate(`localStorage.removeItem('open-artifacts-slides:view')`).catch(() => {});
    /** The Space bar pressed down or let go, as a keyboard sends it (a press types a space where typing goes). */
    const space = (tab, down) => tab.cdp('Input.dispatchKeyEvent', down
      ? { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' }
      : { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    /** Alt (Option) pressed down or let go. */
    const alt = (tab, down) => tab.cdp('Input.dispatchKeyEvent', { type: down ? 'rawKeyDown' : 'keyUp', key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18, modifiers: down ? 1 : 0 });
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    /** ⌘= a step at a time until the slide is 300px wider than the stage; false (with the scale it got to) if it never is. */
    const zoomIn = async tab => {
      const wide = `${stage}.scrollWidth > ${stage}.clientWidth + 300`;
      for (let n = 0; n < 8 && !(await tab.evaluate(wide)); n++) {
        await chord(tab, '=', 'Equal', 187, { mod: true, mac });
        await tab.waitFor(wide, 1000);
      }
      return (await tab.evaluate(wide)) || tab.evaluate(`JSON.stringify([${stage}.scrollWidth, ${stage}.clientWidth, document.activeElement?.outerHTML.slice(0, 80)])`);
    };

    it('preserves mixed list levels, marker colors and descending numbers through typing', async () => {
      const source = '<section id="shapes"><ol reversed start="7" data-marker-color="#223377" style="font-size:52px;color:#5a1624">' +
        '<li>Autumn<ul data-marker-color="#008877" style="list-style-type:square;font-size:30px;color:#635214"><li>Leaf</li></ul></li><li>Winter</li></ol></section>';
      const tab = await openDeck('shapes', source);
      try {
        const rows = `[...${back}.querySelectorAll('li')]`;
        const colors = `${rows}.map(el => getComputedStyle(el, '::marker').color)`;
        const expected = ['rgb(34, 51, 119)', 'rgb(0, 136, 119)', 'rgb(34, 51, 119)'];
        assert.deepEqual(await tab.evaluate(colors), expected);
        await tab.clickTimes(...(await middle(tab, `${rows}[1]`)), 2);
        assert.ok(await tab.waitFor(`${back}.isContentEditable`, 4000));
        assert.deepEqual(await tab.evaluate(colors), expected);
        assert.deepEqual(await tab.evaluate(`${rows}.map(el => el.value)`), [7, 0, 6]);
        assert.equal(await tab.evaluate(`getComputedStyle(${rows}[1]).listStyleType`), 'square');
        await tab.evaluate(`(() => { const range = document.createRange(); range.selectNodeContents(${rows}[1]); const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); document.execCommand('insertText', false, 'Snow'); })()`);
        await tab.press('Escape');
        assert.ok(await until(() => fs.readFileSync(shapesFile(), 'utf8').includes('Snow')));
        const saved = fs.readFileSync(shapesFile(), 'utf8');
        assert.match(saved, /<ol[^>]+reversed/);
        assert.match(saved, /<ul[^>]*font-size:30px[^>]*data-marker-color="#008877"/);
        assert.deepEqual(await tab.evaluate(colors), expected);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('bends a connector, snaps it to a shape and follows the shape through save and reopen', async () => {
      const file = () => fs.readFileSync(shapesFile(), 'utf8');
      const deck = '<section id="shapes">' +
        '<x-connector x1="15%" y1="640" x2="960" y2="640" style="border-width:9px"></x-connector>' +
        '<x-shape kind="diamond" style="position:absolute;left:1230px;top:470px;width:340px;height:340px;background:#446699"></x-shape></section>';
      let tab = await openDeck('shapes', deck);
      const handle = `document.querySelector('[data-bend-handle]')`;
      const end = `document.querySelector('[data-connector-end="1"]')`;
      const hit = `${back}.querySelector("path")`;
      const d = `${hit}.getAttribute("d")`;
      const tip = `(() => { const p = ${hit}; const t = p.getPointAtLength(p.getTotalLength()); return [t.x, t.y] })()`;
      const left = `(() => { const r = ${stageNode(1)}.getBoundingClientRect(); return [r.x, r.y + r.height / 2] })()`;
      try {
        assert.ok(await tab.waitFor(`${hit}?.getAttribute("d")?.includes("288.00")`));
        await tab.click(...await middle(tab, hit));
        assert.ok(await tab.waitFor(`!!${handle}`), 'no middle handle');
        const [x, y] = await middle(tab, handle);
        await tab.dragMouse([x, y], [x - 12, y - 50]);
        assert.ok(await tab.waitFor(`${d}.includes("Q")`), 'the hit path stayed straight');
        assert.ok(await until(() => /bend="/.test(file())));
        const curve = file().match(/bend="[^"]+"/)[0];
        await tab.dragMouse(await middle(tab, end), await tab.evaluate(left));
        const target = () => file().match(/<x-shape\b[^>]*\bid="([\w-]+)"/)?.[1];
        assert.ok(await until(() => target() && file().includes(`to="${target()} left"`)), 'no target on disk');
        const link = `to="${target()} left"`;
        assert.match(file(), /x1="15%"/);
        assert.ok(file().includes(curve), 'moving an endpoint lost the curve');
        assert.ok(await tab.waitFor(`Math.abs(${tip}[0] - 1230) < 1`));
        const [cx, cy] = await middle(tab, stageNode(1));
        await tab.dragMouse([cx, cy], [cx + 32, cy - 61]);
        assert.ok(await until(() => !file().includes('top:470px') && file().includes(link)));
        assert.ok(await tab.waitFor(`${tip}[1] < 600`), 'the curve did not follow the shape');
        const saved = file();
        const moved = await tab.evaluate(tip);
        assert.deepEqual(tab.problems, []);
        await tab.close();
        tab = await openDeck('shapes', saved);
        assert.ok(await tab.waitFor(`${hit} && Math.abs(${tip}[1] - ${moved[1]}) < 1`), 'the connection moved on reopen');
        const nearStart = await tab.evaluate(`(() => { const p = ${hit}; const t = p.getPointAtLength(60).matrixTransform(p.getScreenCTM()); return [t.x, t.y] })()`);
        await tab.click(...nearStart);
        assert.ok(await tab.waitFor(`!!${handle}`));
        await tab.clickTimes(...await middle(tab, handle), 2);
        assert.ok(await until(() => !file().includes('bend="')), 'double-click did not straighten');
        const free = await middle(tab, end);
        await tab.dragMouse(free, [free[0] - 75, free[1] + 18]);
        assert.ok(await until(() => !file().includes(' to="')), 'dragging away kept the target');
        await undoKey(tab);
        assert.ok(await until(() => file().includes(' to="')));
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('turns a line into a curve and back without losing its stroke', async () => {
      const tab = await openDeck('shapes', '<section id="shapes"><x-shape kind="line" style="position:absolute;left:450px;top:620px;width:900px;height:12px;border:12px dashed #345678"></x-shape></section>');
      const handle = `document.querySelector('[data-bend-handle]')`;
      const file = () => fs.readFileSync(shapesFile(), 'utf8');
      try {
        await selectBack(tab);
        assert.ok(await tab.waitFor(`!!${handle}`));
        const [x, y] = await middle(tab, handle);
        await tab.dragMouse([x, y], [x, y - 60]);
        assert.ok(await until(() => file().includes('was="line"')));
        assert.match(file(), /bend="/);
        await tab.clickTimes(...await middle(tab, handle), 2);
        assert.ok(await until(() => file().includes('kind="line"')));
        assert.match(file(), /12px dashed #345678/);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('accepts IME typing inside a selected shape, preserves rich labels and keeps empty shapes empty', async () => {
      const file = () => fs.readFileSync(shapesFile(), 'utf8');
      const doc = '<section id="shapes">' +
        '<x-shape kind="ellipse" style="position:absolute;left:300px;top:320px;width:560px;height:320px;background:#132f46"></x-shape>' +
        '<x-shape kind="diamond" style="position:absolute;left:1130px;top:280px;width:450px;height:420px;background:#ffc544"><p style="color:#8c3d21"><b>Success</b>?</p></x-shape></section>';
      let tab = await openDeck('shapes', doc);
      const label = `${back}.querySelector('[data-shape-label] > p')`;
      const other = `${stageNode(1)}.querySelector('[data-shape-label] > p')`;
      try {
        await tab.clickTimes(...await middle(tab, back), 2);
        assert.ok(await tab.waitFor(`${label}?.isContentEditable`));
        await tab.press('Escape');
        assert.ok(await tab.waitFor(`!${label}`));
        assert.equal(file(), doc);
        await tab.click(...await middle(tab, back));
        await tab.typeIme('\u786e\u8ba4');
        assert.ok(await tab.waitFor(`${label}?.textContent === '\u786e\u8ba4'`));
        await tab.press('Escape');
        assert.ok(await until(() => /data-ink[^>]*>\u786e\u8ba4/.test(file())), 'no label saved');
        const saved = file();
        assert.match(saved, /<b>Success<\/b>\?/);
        assert.deepEqual(tab.problems, []);
        await tab.close();
        tab = await openDeck('shapes', saved);
        assert.ok(await tab.waitFor(`${label}?.textContent === '\u786e\u8ba4'`));
        assert.equal(await tab.evaluate(`getComputedStyle(${label}).color`), 'rgb(255, 255, 255)');
        assert.equal(await tab.evaluate(`getComputedStyle(${other}).color`), 'rgb(140, 61, 33)');
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('commits composed text once in a blank cell and never saves unfinished syllables', async () => {
      const deck = '<section id="shapes"><table style="position:absolute;left:210px;top:360px;width:1500px"><tr><td></td><td>West</td></tr><tr><td>South</td><td>North</td></tr></table></section>';
      const tab = await openDeck('shapes', deck);
      const cell = `document.querySelector('[data-open-artifacts-mode="edit"] [data-open-artifacts-cell="0:0"]')`;
      const file = () => fs.readFileSync(shapesFile(), 'utf8');
      try {
        await tab.clickTimes(...await middle(tab, cell), 2);
        assert.ok(await tab.waitFor(`${cell}?.isContentEditable`));
        for (const text of ['d', 'dong']) await tab.cdp('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
        assert.equal(await tab.evaluate(`${cell}.textContent`), 'dong');
        await new Promise((done) => setTimeout(done, 1200));
        assert.equal(file(), deck);
        await tab.cdp('Input.insertText', { text: '\u4e1c' });
        await tab.press('Tab');
        assert.ok(await until(() => file().includes('\u4e1c')));
        assert.doesNotMatch(file(), /d\u4e1c|dong/);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('checks measured text on each slide and selects the object named in a layout finding', async () => {
      const source = [
        '<section id="shapes" style="background:#ffffff">',
        '<p style="position:absolute;left:2px;top:160px;width:400px">Margin</p>',
        '<p style="position:absolute;left:128px;top:330px;width:400px;color:#efefef">Faint label</p>',
        '<p style="position:absolute;left:128px;top:520px;width:500px">First overlap</p>',
        '<p style="position:absolute;left:132px;top:522px;width:500px">Second overlap</p>',
        '<p style="position:absolute;left:1050px;top:420px;width:600px">Hidden caption</p>',
        '<x-shape kind="rect" style="position:absolute;left:1020px;top:400px;width:620px;height:130px;background:#135799"></x-shape>',
        '<p style="position:absolute;left:120px;top:730px;width:550px">Read this before sending</p>',
        '<x-connector x1="120" y1="752" x2="660" y2="752" head="none"></x-connector>',
        '<p style="position:absolute;left:1170px;top:740px;width:380px">Correct label</p>',
        '</section>',
      ].join('\n');
      const tab = await openDeck('shapes', source);
      try {
        await tab.click(...await middle(tab, `document.querySelector('button[aria-label="Zoom"]')`));
        assert.ok(await tab.waitFor(menuItem('Check layout'), 4000));
        await tab.click(...await middle(tab, menuItem('Check layout')));
        assert.ok(await tab.waitFor('!!document.querySelector("[data-layout-done]")', 12000));
        const items = await tab.evaluate(`[...document.querySelectorAll('[data-layout-finding]')].map(e => [e.dataset.layoutFinding, e.textContent])`);
        for (const code of ['edge', 'contrast', 'collision', 'covered', 'crossed']) {
          assert.ok(items.some(([k]) => k === code), JSON.stringify(items));
        }
        assert.ok(items.some(([code, text]) => code === 'contrast' && text.includes('line 3')));
        assert.ok(!items.some(([, text]) => text.includes('Correct')));
        await tab.click(...await middle(tab, `document.querySelector('[data-layout-finding="edge"]')`));
        assert.ok(await tab.waitFor(`${selectedCount} === 1 && !document.querySelector('[data-layout-done]')`));
        assert.equal(fs.readFileSync(shapesFile(), 'utf8'), source);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('finds across styles and replaces in cells and notes as one undoable action', async () => {
      const original = '<section id="shapes"><p><b>A</b><i>1 words</i> a1 \u00c11</p><aside>Note A1</aside></section>\n';
      const gridFile = path.join(deck, 'project/slides/grid.html');
      const grid = () => fs.readFileSync(gridFile, 'utf8');
      const tab = await openDeck('shapes', original);
      const bar = `document.querySelector('[role="search"]')`;
      const status = `${bar}?.querySelector('[aria-live]')?.textContent`;
      const button = (name) => `[...${bar}.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === '${name}')`;
      const press = async (name) => tab.click(...await middle(tab, button(name)));
      const choose = (scope) => tab.evaluate(`{ const s = ${bar}.querySelector('select'); s.value = '${scope}'; s.dispatchEvent(new Event('change', { bubbles: true })); }`);
      const expect = async (n) => assert.ok(await tab.waitFor(`${status}?.endsWith('of ${n}')`, 2500), await tab.evaluate(status));
      try {
        await chord(tab, 'f', 'KeyF', 70, { mod: true, mac });
        assert.ok(await tab.waitFor(`document.activeElement === ${bar}?.querySelector('input')`));
        await tab.cdp('Input.insertText', { text: 'A1' });
        await expect(5);
        assert.ok(await tab.waitFor(`[...(CSS.highlights.get('open-artifacts-find-current') ?? [])][0]?.toString() === 'A1'`, 3000));
        await choose('slide');
        await expect(4);
        await press('Match case');
        await expect(2);
        await press('Next match');
        assert.ok(await tab.waitFor(`document.querySelector('[data-speaker-notes]')?.selectionStart === 5`, 3000));
        await press('Notes');
        await expect(1);
        await press('Notes');
        await press('Match case');
        await choose('deck');
        await expect(5);
        await chord(tab, 'h', 'KeyH', 72, { mod: true, mac, shift: mac });
        await expect(4);
        const replace = `${bar}.querySelector('input[aria-label="Replace with"]')`;
        await tab.click(...await middle(tab, replace));
        await tab.cdp('Input.insertText', { text: '\u4e00' });
        await press('Replace all');
        assert.ok(await until(() => shapes().includes('<b>\u4e00</b><i> words</i> \u4e00 \u00c11') && shapes().includes('Note \u4e00') && grid().includes('<td>\u4e00</td>')), shapes());
        await tab.press('Escape');
        await undoKey(tab);
        assert.ok(await until(() => shapes().includes('<b>A</b><i>1 words</i> a1 \u00c11') && shapes().includes('Note A1') && grid().includes('<td>A1</td>')), shapes());
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
        fs.writeFileSync(gridFile, GRID);
      }
    });

    it('continues after a replacement containing its own query and waits for notes composition', async () => {
      const tab = await openDeck('shapes', '<section id="shapes"><p>wind</p><aside>wind</aside></section>');
      const field = `document.querySelector('[data-speaker-notes]')`;
      try {
        await chord(tab, 'h', 'KeyH', 72, { mod: true, shift: mac, mac });
        const replacement = `document.querySelector('input[aria-label="Replace with"]')`;
        assert.ok(await tab.waitFor(replacement, 3000));
        await tab.type('wind');
        await tab.click(...await middle(tab, replacement));
        await tab.type('windy');
        await tab.press('Enter');
        assert.ok(await tab.waitFor(`${field}?.selectionEnd === 4 && document.querySelector('[data-open-artifacts-notes] mark')?.textContent === 'wind'`, 3000));
        await tab.press('Escape');
        assert.ok(await until(() => shapes().includes('windy') && /<aside>\s*wind\s*<\/aside>/.test(shapes())), shapes());
        await tab.evaluate(`{ const field = ${field}; field.focus(); field.select(); }`);
        await tab.cdp('Input.imeSetComposition', { text: 'feng', selectionStart: 4, selectionEnd: 4 });
        await new Promise((done) => setTimeout(done, 1200));
        assert.ok(!shapes().includes('feng'));
        await tab.cdp('Input.insertText', { text: '\u98ce' });
        assert.ok(await until(() => /<aside>\s*\u98ce\s*<\/aside>/.test(shapes())), shapes());
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('opens a jump in this deck from a link, the caret and a running show', async () => {
      const href = deckUrl + '#slide-~grid';
      const tab = await openDeck('shapes', `<section id="shapes"><p style="font-size:48px">See <a href="${href}">the table</a> next</p></section>`);
      const editLink = `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="shapes"] a')`;
      const playing = (id) => `document.querySelector('[data-open-artifacts-mode="present"][data-open-artifacts-slide="${id}"]')`;
      const goBack = async () => {
        assert.ok(await tab.waitFor(`location.hash === '#slide-~grid'`, 3000));
        await tab.evaluate(`location.hash = '#slide-~shapes'`);
        assert.ok(await tab.waitFor(editLink, 3000));
      };
      try {
        await tab.evaluate('window.__out = []; window.open = (url) => { window.__out.push(url); return null; };');
        await tab.hover(...await middle(tab, editLink));
        assert.ok(await tab.waitFor(`document.querySelector('[data-slide-link-preview]')`, 3000));
        await tab.press('Escape');
        assert.ok(await tab.waitFor(`!document.querySelector('[data-slide-link-preview]')`));
        await tab.click(...await middle(tab, editLink), { meta: mac, ctrl: !mac });
        await goBack();
        await tab.clickTimes(...await middle(tab, editLink), 2);
        const card = `document.querySelector('[data-open-artifacts-link-card]')`;
        assert.ok(await tab.waitFor(card, 3000));
        await tab.press('Escape');
        assert.ok(await tab.waitFor(`!${card} && document.activeElement.isContentEditable`, 2000));
        await chord(tab, 'k', 'KeyK', 75, { mod: true, mac });
        assert.ok(await tab.waitFor(`document.activeElement?.getAttribute('aria-label') === 'Link address'`, 2000));
        await tab.press('Escape');
        assert.ok(await tab.waitFor('document.activeElement.isContentEditable', 2000));
        await tab.press('Enter', { alt: true });
        await goBack();
        await tab.press('Enter', { meta: mac, ctrl: !mac });
        assert.ok(await tab.waitFor(playing('shapes'), 3500));
        const liveLink = `${playing('shapes')}.querySelector('a')`;
        assert.ok(await tab.waitFor(`(() => {
          const link = ${liveLink}, r = link.getBoundingClientRect();
          return r.width > 1 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('a') === link;
        })()`, 3000));
        await tab.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
        await tab.click(...await middle(tab, liveLink));
        assert.ok(await tab.waitFor(playing('grid'), 3000));
        assert.deepEqual(await tab.evaluate('window.__out'), []);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('previews and undoes theme letter spacing in text and shape labels together', async () => {
      const tab = await openDeck('shapes', '<section id="shapes"><p>Plan</p><x-shape kind="rounded" style="width:500px;height:280px"><p>Delivery</p></x-shape></section>');
      const panel = `document.querySelector('[data-open-artifacts-properties]')`;
      const button = (label) => `[...${panel}.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('${label}'))`;
      const input = `${panel}.querySelector('[data-text-style] input[aria-label="Letter spacing"]')`;
      const tabPreference = 'open-artifacts-slides:properties-tab';
      const previous = await tab.evaluate(`localStorage.getItem('${tabPreference}')`);
      try {
        if (!(await tab.evaluate(`Boolean(${panel})`))) await propertiesKey(tab);
        assert.ok(await tab.waitFor(panel));
        await tab.evaluate(`${button('Theme')}.click()`);
        assert.ok(await tab.waitFor(button('Text styles'), 2500));
        await tab.evaluate(`${button('Text styles')}.click()`);
        const title = `${panel}.querySelector('[data-text-style] h4 button')`;
        assert.ok(await tab.waitFor(title, 2500));
        await tab.evaluate(`${title}.click()`);
        assert.ok(await tab.waitFor(input, 2500));
        for (const value of [-24, 32]) {
          await tab.evaluate(`{ const el = ${input}; el.focus(); el.select(); }`);
          await tab.cdp('Input.insertText', { text: String(value) });
          await tab.press('Enter');
          assert.ok(await until(() => shapes().split(`letter-spacing:${value}px`).length === 3), shapes());
          assert.ok(await tab.waitFor(`${title}.querySelector('[aria-hidden]').style.letterSpacing.endsWith('em')`, 2500));
        }
        await tab.evaluate('document.activeElement.blur()');
        await undoKey(tab);
        assert.ok(await until(() => shapes().split('letter-spacing:-24px').length === 3), shapes());
        await tab.press('z', { meta: mac, ctrl: !mac, shift: true });
        assert.ok(await until(() => shapes().split('letter-spacing:32px').length === 3), shapes());
        assert.deepEqual(tab.problems, []);
      } finally {
        // The theme tab has its own preference, separate from the panel's visibility.
        await tab.evaluate(previous === null
          ? `localStorage.removeItem('${tabPreference}')`
          : `localStorage.setItem('${tabPreference}', ${JSON.stringify(previous)})`);
        await forgetView(tab);
        await tab.close();
      }
    });

    it('edits a link with two type styles as one address', async () => {
      const original = SHAPES.replace('Caption text', '<a href="https://example.org/"><b>Welcome</b> home</a>');
      const tab = await openDeck('shapes', original);
      try {
        const single = `${caption}.querySelectorAll('a').length === 1 && ${caption}.querySelector('a').textContent === 'Welcome home'`;
        assert.ok(await tab.evaluate(single), await tab.evaluate(`${caption}.innerHTML`));
        await tab.clickTimes(...await middle(tab, caption), 2);
        assert.ok(await tab.waitFor('document.activeElement.isContentEditable', 3000));
        assert.ok(await tab.evaluate(single), await tab.evaluate(`${caption}.innerHTML`));
        await tab.press('Escape');
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('copies a style onto selected words without resizing the paragraph or losing its link', async () => {
      const original = '<section id="shapes"><p style="position:absolute;left:80px;top:80px;width:820px;font-size:52px;color:#ab2255">Guide</p>' +
        '<p style="position:absolute;left:400px;top:560px;width:820px;font-size:28px">Visit <a href="https://example.org">the lake</a> first</p></section>';
      const tab = await openDeck('shapes', original);
      try {
        await tab.click(...await middle(tab, back));
        await chord(tab, 'c', 'KeyC', 67, { mod: true, alt: true, mac });
        const second = stageNode(1);
        await tab.clickTimes(...await middle(tab, second), 2);
        assert.ok(await tab.waitFor(`${second}?.isContentEditable`, 2500));
        await tab.evaluate(`{ const range = document.createRange(); range.selectNodeContents(${second}.querySelector('a')); document.getSelection().removeAllRanges(); document.getSelection().addRange(range); }`);
        await chord(tab, 'v', 'KeyV', 86, { mod: true, alt: true, mac });
        assert.ok(await tab.waitFor(`${second}.querySelector('[data-words]')?.textContent === 'the lake'`, 2000), await tab.evaluate(`${second}.innerHTML`));
        assert.equal(await tab.evaluate('document.getSelection().toString()'), 'the lake');
        await chord(tab, '>', 'Period', 190, { mod: true, shift: true, mac });
        assert.equal(await tab.evaluate(`getComputedStyle(${second}).fontSize`), '28px');
        assert.ok(await tab.evaluate(`parseFloat(getComputedStyle(${second}.querySelector('[data-words]')).fontSize)>52`), await tab.evaluate(`${second}.innerHTML`));
        await tab.press('Escape');
        if (await tab.evaluate('document.activeElement.isContentEditable')) await tab.press('Escape');
        assert.ok(await until(() => shapes().includes('data-words') && shapes().includes('href="https://example.org"')), shapes());
        assert.match(shapes(), /left:400px/);
        assert.equal(shapes().match(/#ab2255|rgb\(171, 34, 85\)/g)?.length, 2, shapes());
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('indents a branch of a styled list, undoes it and outdents at the start of an item', async () => {
      const source = '<section id="shapes"><ol style="font-size:44px" start="6"><li>One</li><li>Two<ul data-marker-color="#326466"><li>Child</li></ul></li><li>Three</li></ol></section>';
      const tab = await openDeck('shapes', source);
      try {
        await tab.clickTimes(...await middle(tab, `${back}.children[0]`), 2);
        assert.ok(await tab.waitFor(`${back}.isContentEditable`, 3000));
        const setCaret = (index) => tab.evaluate(`document.getSelection().collapse(${back}.children[${index}].firstChild,0)`);
        const levels = () => tab.evaluate(`Array.from(${back}.children,li=>Number(li.dataset.level || 0))`);
        await setCaret(0);
        await tab.press('Tab');
        assert.deepEqual(await levels(), [0, 0, 1, 0]);
        await setCaret(1);
        await tab.press('Tab');
        assert.deepEqual(await levels(), [0, 1, 2, 0]);
        assert.equal(await tab.evaluate(`getComputedStyle(${back}.children[1],'::marker').color`), 'rgb(50, 100, 102)');
        await undoKey(tab);
        assert.deepEqual(await levels(), [0, 0, 1, 0]);
        await tab.press('z', { meta: mac, ctrl: !mac, shift: true });
        assert.deepEqual(await levels(), [0, 1, 2, 0]);
        await tab.press('Backspace');
        assert.deepEqual(await levels(), [0, 0, 1, 0]);
        assert.equal(await tab.evaluate(`${back}.children[1].textContent`), 'Two');
        await tab.press('Tab');
        await tab.press('Escape');
        assert.ok(await until(() => shapes().includes('start="6"') && /<li>One\s*<ul/.test(shapes())), shapes());
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    function cropPage(style, name = 'blue.png') {
      const dir = path.join(deck, 'project/ds/fixture');
      fs.mkdirSync(dir, { recursive: true });
      const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
      fs.writeFileSync(path.join(dir, name), dot);
      return `<section id="shapes"><img src="project/ds/fixture/${name}" alt="Lake" style="${style}width:600px;height:360px"></section>`;
    }
    const panArea = `document.querySelector('[data-crop-pan]')`;
    const picture = `${back}.querySelector('img')`;
    const cropEdge = edge => `document.querySelector('[data-crop-edge="${edge}"]')`;
    const cropStyle = 'position:absolute;left:640px;top:360px;';
    const startCrop = async tab => {
      assert.ok(await tab.waitFor(`${picture}?.naturalWidth > 0`, 4000));
      await tab.clickTimes(...await middle(tab, back), 2);
      assert.ok(await tab.waitFor(`${panArea} && document.activeElement === ${panArea}`, 4000));
    };
    const enlarge = tab => chord(tab, '=', 'Equal', 187, { mac });

    it('keeps all crop adjustments local until done and reverses them with one undo', async () => {
      const original = cropPage(cropStyle + 'transform:rotate(15deg);');
      const tab = await openDeck('shapes', original);
      try {
        await startCrop(tab);
        await enlarge(tab);
        await tab.press('ArrowDown', { shift: true });
        assert.ok(await tab.waitFor(`parseFloat(${picture}.style.width) > 109`, 2500));
        assert.equal(shapes(), original);
        await undoKey(tab);
        assert.ok(await tab.waitFor(`!${panArea} && parseFloat(${picture}.style.width) === 100`, 2500));
        assert.equal(shapes(), original);
        await startCrop(tab);
        await enlarge(tab);
        const [x, y] = await middle(tab, cropEdge('w'));
        await tab.dragMouse([x, y], [x + 38, y + 10]);
        assert.ok(await tab.waitFor(`${back}.offsetWidth < 580`, 2500));
        await tab.evaluate(`${cropEdge('s')}.focus()`);
        await tab.press('ArrowUp', { shift: true });
        assert.ok(await tab.waitFor(`${back}.offsetHeight < 355`, 2500));
        assert.equal(shapes(), original);
        await tab.press('Enter');
        assert.ok(await until(() => shapes().includes('data-crop=')), shapes());
        assert.match(shapes(), /rotate\(15deg\)/);
        assert.doesNotMatch(shapes(), /width:600px|height:360px/);
        await undoKey(tab);
        assert.ok(await until(() => !shapes().includes('data-crop=') && shapes().includes('width:600px') && shapes().includes('height:360px')), shapes());
      } finally { await tab.close(); }
    });

    it('limits flow crop handles and discards the preview if the picture changes on disk', async () => {
      const original = cropPage('');
      const tab = await openDeck('shapes', original);
      try {
        await startCrop(tab);
        assert.deepEqual(await tab.evaluate(`[...document.querySelectorAll('[data-crop-edge][aria-disabled=false]')].map(n => n.dataset.cropEdge).sort()`), ['e', 's', 'se']);
        await enlarge(tab);
        assert.ok(await tab.waitFor(`parseFloat(${picture}.style.width) > 109`, 2500));
        const replacement = cropPage('', 'grey.png');
        fs.writeFileSync(shapesFile(), replacement);
        assert.ok(await tab.waitFor(`!${panArea} && ${picture}?.src.includes('grey.png')`, 15000));
        assert.equal(shapes(), replacement);
      } finally { await tab.close(); }
    });

    it('adds a dropped photo, replaces only with Alt and removes GPS before upload', async () => {
      const tab = await openDeck('shapes', cropPage(cropStyle));
      try {
        const drop = alt => tab.evaluate(`(async () => {
          const canvas = document.createElement('canvas');
          canvas.width = 240; canvas.height = 160;
          const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg'));
          const packet = new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\\x00<rdf:Description dc:title="Terrace" exif:GPSLatitude="GPS-CANARY"/>');
          const f = new File([image.slice(0,2), Uint8Array.of(255,225,0,packet.length+2), packet, image.slice(2)], 'terrace.jpg', { type: 'image/jpeg' });
          const transfer = new DataTransfer();
          transfer.items.add(f);
          const el = ${back};
          const r = el.getBoundingClientRect();
          const send = type => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer,
            clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, altKey: ${alt} }));
          send('dragover');
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
          const hint = document.querySelector('[data-media-drop]')?.dataset.mediaDrop;
          send('drop');
          return hint;
        })()`);
        assert.equal(await drop(false), 'hint');
        assert.ok(await until(() => (shapes().match(/<img/g) || []).length === 2), shapes());
        assert.match(shapes(), /blue\.png/);
        await undoKey(tab);
        assert.ok(await until(() => (shapes().match(/<img/g) || []).length === 1), shapes());
        assert.equal(await drop(true), 'target');
        assert.ok(await until(() => !shapes().includes('blue.png') && shapes().includes('/_blob/')), shapes());
        assert.equal(shapes().match(/<img/g)?.length, 1);
        assert.match(shapes(), /width:600px/);
        assert.match(shapes(), /alt="Lake"/);
        assert.ok(await tab.waitFor(`${picture}.naturalWidth === 240`, 4000));
        const stored = await tab.evaluate(`fetch(${picture}.src).then(res => res.text()).then(bytes => [bytes.includes('Terrace'),bytes.includes('GPS-CANARY')])`);
        assert.deepEqual(stored, [true, false]);
        await undoKey(tab);
        assert.ok(await until(() => shapes().includes('blue.png')), shapes());
      } finally { await tab.close(); }
    });

    it('recovers a failed face once on reconnect and retires it when removed from the deck', async () => {
      const index = path.join(deck, 'project/deck.json');
      const original = fs.readFileSync(index, 'utf8');
      const src = 'project/ds/fixture/returning.woff2';
      const file = path.join(deck, src);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'not a font');
      fs.writeFileSync(shapesFile(), '<section id="shapes"><p style="font-family:Returning">Return to the city</p></section>');
      fs.writeFileSync(index, JSON.stringify({ ...JSON.parse(original), faces: { returning: { family: 'Returning', src } } }));
      const statuses = `Array.from(document.fonts).filter(f => f.family.includes('Returning')).map(f => f.status)`;
      let page;
      try {
        page = await browser.load(`${deckUrl}#slide-~shapes`, { ready: `${statuses}.includes('error')`, ignore: [/returning\.woff2|OTS parsing error/i] });
        assert.ok(await page.waitFor(`${statuses}.includes('error')`, 3500), 'initial load fails');
        await page.evaluate(`(() => {
          window.retries = 0;
          const native = window.fetch.bind(window);
          window.fetch = async (url, ...options) => {
            if (String(url).endsWith('returning.woff2')) { ++window.retries; await new Promise(resolve => setTimeout(resolve, 200)); }
            return native(url, ...options);
          };
        })()`);
        fs.copyFileSync(new URL('../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', import.meta.url), file);
        await page.evaluate(`[0, 70, 140].forEach(delay => setTimeout(() => dispatchEvent(new Event('online')), delay))`);
        assert.ok(await page.waitFor(`${statuses}.includes('loaded')`, 6000), 'a fresh face is usable');
        assert.equal(await page.evaluate('window.retries'), 1);
        assert.equal(await page.evaluate(`${statuses}.filter(s => s === 'loaded').length`), 1);
        // When the regular face loads, it takes over from the temporary one.
        await page.evaluate(`(async () => {
          const bytes = await (await fetch('${src}')).arrayBuffer();
          const font = await new FontFace('Returning', bytes).load();
          document.fonts.add(font);
          document.fonts.dispatchEvent(new FontFaceSetLoadEvent('loadingdone', { fontfaces: [font] }));
          window.originalFace = font;
        })()`);
        assert.ok(await page.waitFor(`${statuses}.filter(s => s === 'loaded').length === 1 && document.fonts.has(window.originalFace)`, 3000));
        await page.evaluate('document.fonts.delete(window.originalFace)');
        fs.writeFileSync(index, original);
        assert.ok(await page.waitFor(`${statuses}.length === 0`, 12000), 'no stale face after removing it from the deck');
      } finally {
        await page?.close();
        fs.writeFileSync(index, original);
        fs.rmSync(file, { force: true });
      }
    });

    it('keeps composed words and a concurrent change in another cell of the same row', async () => {
      const deck = '<section id="shapes"><table style="position:absolute;left:210px;top:360px;width:1500px"><tr><td></td><td>West</td></tr><tr><td>South</td><td>North</td></tr></table></section>';
      const tab = await openDeck('shapes', deck);
      const cell = i => `document.querySelector('[data-open-artifacts-mode="edit"] [data-open-artifacts-cell="0:${i}"]')`;
      const file = () => fs.readFileSync(shapesFile(), 'utf8');
      try {
        await tab.clickTimes(...await middle(tab, cell(0)), 2);
        assert.ok(await tab.waitFor(`${cell(0)}?.isContentEditable`));
        await tab.cdp('Input.imeSetComposition', { text: 'dong', selectionStart: 4, selectionEnd: 4 });
        const other = deck.replace('West', 'Revised');
        fs.writeFileSync(shapesFile(), other);
        await new Promise(done => setTimeout(done, 1300));
        assert.equal(file(), other);
        assert.equal(await tab.evaluate(`${cell(0)}.textContent`), 'dong');
        await tab.cdp('Input.insertText', { text: '\u4e1c' });
        assert.ok(await tab.waitFor(`${cell(1)}?.textContent === 'Revised'`, 8000));
        assert.ok(await tab.evaluate(`document.activeElement === ${cell(0)} && ${cell(0)}.textContent === '\u4e1c'`));
        assert.ok(await until(() => file().includes('\u4e1c') && file().includes('Revised')));
        assert.doesNotMatch(file(), /dong|West/);
        await tab.cdp('Input.insertText', { text: '\u4eac' });
        await tab.press('Escape');
        assert.ok(await until(() => file().includes('\u4e1c\u4eac') && file().includes('Revised')));
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('refreshes a focused word when a newer version arrives without copying stale text back', async () => {
      const deck = '<section id="shapes"><p id="caption" style="position:absolute;left:160px;top:370px;font-size:52px">Early text</p></section>';
      const tab = await openDeck('shapes', deck);
      try {
        await tab.clickTimes(...await middle(tab, back), 2);
        assert.ok(await tab.waitFor(`${back}?.isContentEditable`));
        await tab.press('End');
        fs.writeFileSync(shapesFile(), deck.replace('Early', 'Later'));
        assert.ok(await tab.waitFor(`${back}?.isContentEditable && ${back}?.textContent === 'Later text'`, 8000));
        assert.ok(await tab.evaluate(`document.activeElement === ${back}`));
        await tab.cdp('Input.insertText', { text: '!' });
        await tab.press('Escape');
        assert.ok(await until(() => fs.readFileSync(shapesFile(), 'utf8').includes('Later text!')));
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('shows a second editor\u2019s selection on the exact table cell and clears it when they leave', async () => {
      const tab = await openDeck('grid');
      const other = await browser.load(`${deckUrl}#slide-~grid`, { ready: `!!(${back})` });
      const cell = `document.querySelector('[data-open-artifacts-mode="edit"] [data-open-artifacts-cell="1:0"]')`;
      const ring = `document.querySelector('[data-peer-selection]')?.parentElement`;
      try {
        await other.clickTimes(...await middle(other, cell), 2);
        assert.ok(await other.waitFor(`${cell}?.isContentEditable`));
        assert.ok(await tab.waitFor(`!!(${ring})`, 6000));
        assert.ok(await tab.waitFor(`(() => {
          const r = (${ring})?.getBoundingClientRect(), c = ${cell}.getBoundingClientRect();
          return r && Math.abs(r.left - c.left) < 3 && Math.abs(r.top - c.top) < 3 && Math.abs(r.width - c.width) < 3;
        })()`, 4000));
        assert.equal(await other.evaluate(`!!(${ring})`), false);
        await other.press('Escape');
        await other.press('Escape');
        assert.ok(await tab.waitFor(`!(${ring})`, 5000));
        assert.deepEqual([...tab.problems, ...other.problems], []);
      } finally {
        await other.close();
        await tab.close();
      }
    });

    it('distinguishes Alt-click to comment, Alt-drag to duplicate and dragging the pin to move its thread', async () => {
      fs.writeFileSync(shapesFile(), SHAPES);
      const shell = await browser.load(`${deckPublic}#slide-~shapes`, { ready: "document.querySelector('[data-comments-button]')" });
      const frame = `document.querySelector('iframe[name="open-artifacts-shell"]')`;
      const doc = `${frame}.contentDocument`;
      const shape = `${doc}.querySelector('[data-open-artifacts-mode="edit"] [data-open-artifacts-path="0"]')`;
      const marked = (el) => shell.evaluate(`(() => {
        const target = ${el}, rect = target.getBoundingClientRect();
        const offset = target.ownerDocument === document ? {left:0,top:0} : ${frame}.getBoundingClientRect();
        return [offset.left + rect.x + rect.width / 2, offset.top + rect.y + rect.height / 2];
      })()`);
      const move = async ([x, y], dx = 0, dy = 0) => {
        const send = (type, t, buttons) => shell.cdp('Input.dispatchMouseEvent', { type, x: x + dx * t, y: y + dy * t, modifiers: 1, button: 'left', buttons, clickCount: 1 });
        await send('mousePressed', 0, 1);
        if (dx || dy) for (const t of [0.25, 0.5, 0.75, 1]) await send('mouseMoved', t, 1);
        await send('mouseReleased', 1, 0);
      };
      const read = async () => (await (await fetch(new URL('_api/comments', deckPublic))).json()).threads.find(t => t.messages.some(m => m.text === 'Move this pin'));
      try {
        assert.ok(await shell.waitFor(shape, 5000));
        const xy = await marked(shape);
        await move(xy, 160, 0);
        assert.ok(await until(() => shapes().split('<div').length === 4), 'no copy');
        assert.equal(await shell.evaluate(`Boolean(${doc}.querySelector('[data-comment-capture]'))`), false);
        await move(await marked(shape));
        assert.ok(await shell.waitFor("document.activeElement?.shadowRoot?.activeElement?.matches('textarea')", 4000), 'no composer');
        await shell.type('Move this pin');
        await shell.press('Enter');
        assert.ok(await until(read), 'no thread');
        const thread = await read();
        const old = JSON.parse(thread.anchor);
        assert.equal(old.slide, 'shapes');
        assert.ok(old.el && Math.abs(old.x - 400) < 3, thread.anchor);
        const pin = `[...${doc}.querySelectorAll('[data-comment-layer]'), ...document.querySelectorAll('[data-comment-layer]')].map(l => l.shadowRoot?.querySelector('[data-comment-pin="${thread.id}"]')).find(Boolean)`;
        assert.ok(await shell.waitFor(pin, 4000), 'no pin');
        await move(await marked(pin), 40, 70);
        assert.ok(await until(async () => JSON.parse((await read()).anchor).y > old.y + 70), 'pin did not move');
        const updated = await read();
        assert.equal(updated.id, thread.id);
        assert.equal(JSON.parse(updated.anchor).slide, old.slide);
      } finally { await shell.close(); }
    });

    it('localizes the editor without translating or rewriting slide content', async () => {
      const original = SHAPES.replace('Caption text', 'Download &amp; Text {1}');
      fs.writeFileSync(shapesFile(), original);
      const tab = await browser.load(`${deckUrl}?lang=zh-CN#slide-~shapes`, { ready: caption });
      try {
        const platform = await tab.evaluate("navigator.platform.includes('Mac')");
        assert.equal(await tab.evaluate('document.documentElement.lang'), 'zh-Hans');
        assert.equal(await tab.evaluate(`${caption}.textContent`), 'Download & Text {1}');
        const panel = `document.querySelector('[data-open-artifacts-properties]')`;
        const toggle = `document.querySelector('[data-properties-toggle]')`;
        assert.equal(await tab.evaluate(`${toggle}.getAttribute('aria-label')`), '\u5c5e\u6027');
        assert.equal(await tab.evaluate(`!!document.querySelector('button[aria-label="\u653e\u6620"]')`), true);
        await tab.click(...await middle(tab, caption));
        if (!await tab.evaluate(`!!${panel}`)) await tab.click(...await middle(tab, toggle));
        assert.ok(await tab.waitFor(`${panel}?.textContent.includes('\u4e3b\u9898')`, 3000));
        await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 393, height: 852, deviceScaleFactor: 1, mobile: false });
        assert.ok(await tab.waitFor(`!${panel}`, 3000));
        await tab.click(...await middle(tab, toggle));
        const close = `document.querySelector('[aria-label="\u5173\u95ed\u5c5e\u6027"]')`;
        assert.ok(await tab.waitFor(close, 3000));
        await tab.click(...await middle(tab, close));
        assert.ok(await tab.waitFor(`!${panel} && document.activeElement === ${toggle}`, 3000));
        await chord(tab, 'f', 'KeyF', 70, { mod: true, mac: platform });
        assert.ok(await tab.waitFor(`document.activeElement?.getAttribute('aria-label') === '\u5728\u6f14\u793a\u6587\u7a3f\u4e2d\u67e5\u627e'`, 3000));
        await tab.press('Escape');
        assert.equal(shapes(), original);
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('uses the page language from the host before formatting any tools', async () => {
      const tab = await openDeck();
      try {
        await tab.cdp('Page.addScriptToEvaluateOnNewDocument', {
          source: `window.openArtifactsSlidesLanguage = { lang: "it", words: new Promise(resolve => setTimeout(() => resolve({ Properties: "Pannello", "Rounded rectangle": "Rettangolo arrotondato" }), 90)) };`,
        });
        await tab.cdp('Page.navigate', { url: `${deckUrl}?lang=fr#slide-~shapes` });
        assert.ok(await tab.waitFor(`document.documentElement.lang === 'it' && document.querySelector('[aria-label="Pannello"]')`, 4500));
        assert.equal(await tab.evaluate(`!!document.querySelector('button[aria-label="Present"]')`), true);
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('positions text from the far edges and draws the declared border on a curved path', async () => {
      const tab = await openDeck('shapes', '<section id="shapes">' +
        '<p style="position:absolute;right:calc(10% + 30px);bottom:calc(5% - 10px);width:320px">Departure</p>' +
        '<x-connector x1="120" y1="526" x2="840" y2="526" bend="0.5 0.25" style="border:9px dashed #1e7368"></x-connector></section>');
      try {
        assert.ok(await tab.waitFor(`${back}?.offsetLeft === 1378 && ${back}.offsetTop + ${back}.offsetHeight === 1036`));
        const arc = `${stageNode(1)}.querySelector('path[stroke="#1e7368"]')`;
        assert.ok(await tab.waitFor(`${arc}?.getAttribute('d').includes('Q') && ${arc}.getAttribute('stroke-width') === '9' && ${arc}.hasAttribute('stroke-dasharray')`));
        await tab.click(...await middle(tab, back));
        await tab.press('ArrowUp');
        assert.ok(await until(() => shapes().includes('border-width:9px')), 'the painted stroke did not survive a save');
        assert.equal(await tab.evaluate(`${back}.offsetLeft`), 1378);
        assert.match(shapes(), /bottom:calc\(5% - 9px\)/);
        assert.equal(await tab.evaluate(`${back}.offsetTop + ${back}.offsetHeight`), 1035);
        await tab.press('ArrowRight', { shift: true });
        assert.ok(await until(() => shapes().includes('right:calc(10% + 20px)')));
        assert.equal(await tab.evaluate(`${back}.offsetLeft`), 1388);
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('locks an element from its menu: the file gains a bare data-locked, and the element holds still until it is unlocked', async () => {
      const tab = await openDeck();
      try {
        await selectBack(tab);
        assert.ok(await tab.waitFor(`${resizeHandles} > 0 && ${propertySections}.includes('Size')`));
        await tab.rightClick(...(await middle(tab, back)));
        assert.ok(await tab.waitFor(`${menuItem('Lock')}?.textContent.trim().startsWith('Lock')`));
        await tab.evaluate(`${menuItem('Lock')}.click()`);
        assert.ok(await until(() => shapes() === LOCKED), shapes());
        assert.ok(await tab.waitFor(`${announced} === 'Element locked'`));
        // No handles and no size fields for a locked element.
        assert.ok(await tab.waitFor(`${resizeHandles} === 0 && !${propertySections}.includes('Size') && ${propertySections}.includes('Appearance')`));

        // Delete, held down: the element stays, and one notice says why.
        await chord(tab, 'Delete', 'Delete', 46, { held: 2 });
        const notices = `[...document.querySelectorAll('[data-toast]')].filter(t => /unlock/i.test(t.textContent)).length`;
        assert.ok(await tab.waitFor(`${notices} === 1`));
        assert.equal(await tab.evaluate(`document.querySelectorAll('[data-open-artifacts-mode="edit"] [data-open-artifacts-path]').length`), 3);
        assert.equal(await tab.evaluate(notices), 1);

        // A drag that starts on it draws a selection box and leaves it where it is.
        const before = await tab.evaluate(`${back}.getAttribute('style')`);
        const corner = await tab.evaluate(`(() => { const r = ${back}.getBoundingClientRect(); return [r.x + 6, r.y + 6]; })()`);
        await tab.dragMouse(corner, [corner[0] + 80, corner[1] + 80]);
        assert.equal(await tab.evaluate(`${back}.getAttribute('style')`), before);

        // Select all passes over it.
        await tab.press('Escape');
        await tab.press('a', { meta: mac, ctrl: !mac });
        assert.ok(await tab.waitFor(`${selectedCount} === 2`));
        await tab.press('Escape');

        // ⇧⌘L held down unlocks once; the file is as it was before the lock.
        await selectBack(tab);
        await lockKey(tab, 3);
        assert.ok(await tab.waitFor(`${announced} === 'Element unlocked'`));
        assert.ok(await until(() => shapes() === SHAPES), shapes());
        assert.ok(await tab.waitFor(`${resizeHandles} > 0 && ${propertySections}.includes('Size')`));
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('duplicates, copies and pastes a locked element as unlocked copies, and undoes back to the written file', async () => {
      const tab = await openDeck();
      try {
        await selectBack(tab);
        await lockKey(tab);
        assert.ok(await until(() => shapes() === LOCKED), shapes());
        await tab.press('d', { meta: mac, ctrl: !mac });
        assert.ok(await until(() => shapes().includes('<div id="back-2" style=')), shapes());
        assert.equal(shapes().match(/data-locked/g).length, 1);
        // The copy sits over most of the original: pick the original by its uncovered corner.
        await tab.press('Escape');
        const corner = await tab.evaluate(`(() => { const r = ${back}.getBoundingClientRect(); return [r.x + 4, r.y + 4]; })()`);
        await tab.click(...corner);
        assert.ok(await tab.waitFor(`${selectedCount} === 1 && ${resizeHandles} === 0`));
        await tab.press('c', { meta: mac, ctrl: !mac, commands: ['copy'] });
        await tab.press('v', { meta: mac, ctrl: !mac, commands: ['paste'] });
        assert.ok(await until(() => shapes().includes('<div id="back-3" style=')), shapes());
        assert.equal(shapes().match(/data-locked/g).length, 1);
        await tab.press('Escape');
        for (const step of [s => !s.includes('back-3'), s => s === LOCKED, s => s === SHAPES]) {
          await undoKey(tab);
          assert.ok(await until(() => step(shapes())), shapes());
        }
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('restacks with ⌘] and ⌥⌘] by the key’s place, undoes on another layout, and leaves ⌥⌘D and ⌘[ in text alone', async () => {
      const tab = await openDeck();
      try {
        assert.equal(order(), ' id="back" id="front" id="caption"');
        await selectBack(tab);
        await chord(tab, ']', 'BracketRight', 221, { mod: true, mac });
        assert.ok(await tab.waitFor(`${announced} === 'Element moved up one layer'`));
        assert.ok(await until(() => order() === ' id="front" id="back" id="caption"'), shapes());
        // To the front: ⌥⌘] on a Mac, where the key types ‘ (Ctrl+Shift+] elsewhere).
        if (mac) await chord(tab, '‘', 'BracketRight', 221, { mod: true, alt: true, mac });
        else await chord(tab, '}', 'BracketRight', 221, { ctrl: true, shift: true, mac });
        assert.ok(await tab.waitFor(`${announced} === 'Element moved to the front'`));
        assert.ok(await until(() => order() === ' id="front" id="caption" id="back"'), shapes());
        // ⌘Z where the Z key types я.
        await chord(tab, 'я', 'KeyZ', 90, { mod: true, mac });
        assert.ok(await until(() => order() === ' id="front" id="back" id="caption"'), shapes());
        await chord(tab, 'я', 'KeyZ', 90, { mod: true, mac });
        assert.ok(await until(() => shapes() === SHAPES), shapes());

        if (mac) {
          // ⌥⌘D duplicates neither the element nor the slide; the ⌘] after it is the only change saved.
          await selectBack(tab);
          await chord(tab, '∂', 'KeyD', 68, { mod: true, alt: true, mac });
          await chord(tab, ']', 'BracketRight', 221, { mod: true, mac });
          assert.ok(await tab.waitFor(`${announced} === 'Element moved up one layer'`));
          assert.ok(await until(() => order() === ' id="front" id="back" id="caption"'), shapes());
          assert.equal(shapes(), SHAPES.replace(/(  <div id="back".*\n)(  <div id="front".*\n)/, '$2$1'));
          assert.deepEqual(JSON.parse(fs.readFileSync(path.join(deck, 'project/deck.json'), 'utf8')).order, ['shapes', 'grid']);
          assert.equal(await tab.evaluate(`document.querySelectorAll('${rail}').length`), 2);
          await undoKey(tab);
          assert.ok(await until(() => shapes() === SHAPES), shapes());
        }

        // ⌘[ while typing in the caption: still typing, the page stays, the layers stay.
        await tab.press('Escape');
        await tab.clickTimes(...(await middle(tab, stageNode(2))), 2);
        assert.ok(await tab.waitFor('document.activeElement?.isContentEditable'));
        const hash = await tab.evaluate('location.hash');
        await chord(tab, '[', 'BracketLeft', 219, { mod: true, mac });
        await tab.press('End');
        await tab.type('!');
        await tab.press('Escape');
        assert.ok(await until(() => shapes() === SHAPES.replace('Caption text<', 'Caption text!<')), shapes());
        assert.equal(await tab.evaluate('location.hash'), hash);
        await undoKey(tab);
        assert.ok(await until(() => shapes() === SHAPES), shapes());
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('outlines the table cell its menu acts on while the menu is open', async () => {
      const tab = await openDeck('grid');
      try {
        const cell = `document.querySelector('[data-open-artifacts-mode="edit"] [data-open-artifacts-cell="1:0"]')`;
        const outline = `document.querySelector('[data-open-artifacts-menu-cell]')`;
        await tab.clickTimes(...(await middle(tab, cell)), 2);
        assert.ok(await tab.waitFor(`${cell}.isContentEditable`));
        assert.equal(await tab.evaluate(`Boolean(${outline})`), false);
        await tab.rightClick(...(await middle(tab, cell)));
        assert.ok(await tab.waitFor(`${menuItem('Insert')} && ${outline}?.getAttribute('data-open-artifacts-menu-cell') === '1:0'`));
        const gap = await tab.evaluate(`(() => {
          const a = ${outline}.firstElementChild.getBoundingClientRect(), b = ${cell}.getBoundingClientRect();
          return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height));
        })()`);
        assert.ok(gap < 2, `the outline is ${gap}px off the cell`);
        // Escape closes the menu once the menu has the focus.
        assert.ok(await tab.waitFor(`document.activeElement?.closest('[role="menu"]')`));
        await tab.press('Escape');
        assert.ok(await tab.waitFor(`!document.querySelector('[role="menu"]') && !${outline}`));
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('accepts arithmetic with the field unit and rejects other units without an intermediate change', async () => {
      const tab = await openDeck();
      try {
        await selectBack(tab);
        const field = `document.querySelector('input[aria-label="Opacity"]')`;
        assert.ok(await tab.waitFor(field));
        const commit = async (value) => {
          await tab.evaluate(`${field}.focus(), ${field}.select()`);
          await tab.type(value);
          await tab.press('Enter');
        };
        await commit('(\u0664\u06f0 + \uff12\uff10) \u00f7 2%');
        assert.ok(await until(() => shapes().includes('opacity:0.3')), shapes());
        await commit('40px');
        assert.ok(await tab.waitFor(`${field}.value === '30'`, 2000), await tab.evaluate(`${field}.value`));
        await commit('85-5');
        assert.ok(await until(() => shapes().includes('opacity:0.8')), shapes());
        await commit('10/0');
        assert.ok(await tab.waitFor(`${field}.value === '80'`, 2000));
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('says why the opacity field turns down a minus sign and a value past 100', async () => {
      const tab = await openDeck();
      try {
        await selectBack(tab);
        const field = `document.querySelector('input[aria-label="Opacity"]')`;
        assert.ok(await tab.waitFor(field));
        await tab.click(...(await middle(tab, field)));
        await tab.evaluate(`${field}.select()`);
        await tab.type('-');
        assert.ok(await tab.waitFor(`${announced} === "Minus sign ignored. Opacity doesn’t take negative numbers."`));
        assert.equal(await tab.evaluate(`${field}.value`), '100');
        await tab.evaluate(`${field}.select()`);
        await tab.type('50');
        await tab.press('Enter');
        assert.ok(await until(() => shapes().includes('opacity:0.5')), shapes());
        await tab.evaluate(`${field}.select()`);
        await tab.type('250');
        await tab.press('Tab');
        assert.ok(await tab.waitFor(`${announced} === 'Changed to 100 %. Opacity can’t go higher.' && ${field}.value === '100'`));
        assert.ok(await until(() => shapes() === SHAPES), shapes());
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('steps the properties panel through its widths from the keyboard', async () => {
      const tab = await openDeck();
      const handle = `document.querySelector('[role="separator"][aria-label="Resize the properties panel"]')`;
      const width = `Number(${handle}.getAttribute('aria-valuenow'))`;
      try {
        assert.ok(await tab.waitFor(`${width} === 304`));
        const [min, max] = await tab.evaluate(`[${handle}.getAttribute('aria-valuemin'), ${handle}.getAttribute('aria-valuemax')].map(Number)`);
        assert.ok(min < 304 && max > 304, `${min}–${max}`);
        await tab.evaluate(`${handle}.focus()`);
        for (const [key, expected] of [['Enter', max], ['Enter', min], ['Enter', 304], ['Home', min], ['End', max]]) {
          await tab.press(key);
          assert.ok(await tab.waitFor(`${width} === ${expected}`), `${key} gave ${await tab.evaluate(width)}, not ${expected}`);
        }
        assert.ok(await tab.waitFor(`Math.round(document.querySelector('[data-open-artifacts-properties]').getBoundingClientRect().width) >= ${max - 2}`));
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.evaluate(`localStorage.removeItem('open-artifacts-slides:properties-width')`).catch(() => {});
        await tab.close();
      }
    });

    it('uses a single Tab stop on each toolbar, skipping hidden tools and focus guards in both directions', async () => {
      const tab = await openDeck();
      try {
        const tools = `document.querySelector('[data-open-artifacts-toolbar]')`;
        const label = `document.activeElement?.getAttribute('aria-label')`;
        const move = async (key, target) => {
          await tab.press(key);
          assert.equal(await tab.evaluate(label), target, key);
        };
        assert.ok(await tab.waitFor(`${tools} && document.querySelector('[data-open-artifacts-thumbs]')`));
        assert.equal(await tab.evaluate(`[...${tools}.querySelectorAll('button')].filter(b => b.tabIndex === 0).length`), 1);
        await tab.evaluate(`(() => {
          const group = ${tools};
          group.querySelector('[aria-label="Media"]').style.visibility = 'hidden';
          for (const flag of ['data-focus-guard', 'data-base-ui-focus-guard']) {
            const guard = document.createElement('button');
            guard.setAttribute(flag, '');
            group.lastElementChild.before(guard);
          }
          group.querySelector('[aria-label="Text"]').focus();
        })()`);
        await move('ArrowRight', 'Table');
        await move('End', 'Shapes');
        await move('ArrowRight', 'Text');
        await move('ArrowLeft', 'Shapes');
        await move('Home', 'Text');
        await tab.evaluate(`${tools}.dir = 'rtl'`);
        await move('ArrowRight', 'Shapes');
        await move('ArrowLeft', 'Text');
        await tab.evaluate(`${tools}.querySelector('[aria-label="Text"]').disabled = true`);
        assert.ok(await tab.waitFor(`${tools}.querySelector('[aria-label="Table"]').tabIndex === 0`, 2000));
        assert.ok(await tab.evaluate(`document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="shapes"]') !== null`));
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('makes room for wrapped controls and temporary properties below the slide on a touch screen', async () => {
      const tab = await openDeck();
      try {
        const panel = "document.querySelector('[data-open-artifacts-properties]')";
        const slide = "document.querySelector('[data-open-artifacts-mode=edit]')";
        const show = "document.querySelector('[data-open-artifacts-end-row] [aria-label=Properties]')";
        const normal = await tab.evaluate(`Boolean(${panel})`);
        const resize = (width) => tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: 852, deviceScaleFactor: 1, mobile: false });
        await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        await resize(393);
        assert.ok(await tab.waitFor(`!${panel} && ${slide}.getBoundingClientRect().width > 330`, 3000));
        await tab.click(...await middle(tab, show));
        assert.ok(await tab.waitFor(`(() => {
          const p = ${panel}?.getBoundingClientRect(), s = ${slide}.getBoundingClientRect();
          const a = document.querySelector('[data-open-artifacts-start-card]').getBoundingClientRect();
          const b = document.querySelector('[data-open-artifacts-end-row]').getBoundingClientRect();
          return p && p.width >= 390 && p.top > s.bottom && a.bottom < b.top && b.right <= 393 && b.bottom < s.top && s.width > 330;
        })()`, 4000));
        await tab.click(...await middle(tab, `${panel}.querySelector('[aria-label="Close properties"]')`));
        assert.ok(await tab.waitFor(`!${panel} && document.activeElement === ${show}`, 3000));
        await resize(1400);
        assert.ok(await tab.waitFor(`!!${panel} === ${normal} && document.querySelector('[data-open-artifacts-thumbs]')`, 3000));
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('keeps the focus where it was when a toolbar tooltip is pressed', async () => {
      const tab = await openDeck();
      try {
        await selectBack(tab);
        const field = `document.querySelector('input[aria-label="Opacity"]')`;
        await tab.click(...(await middle(tab, field)));
        assert.ok(await tab.waitFor(`document.activeElement === ${field}`));
        const [x, y] = await middle(tab, `document.querySelector('[role="toolbar"][aria-label="Insert"] button[aria-label="Text"]')`);
        await tab.hover(x, y);
        const tip = `[...document.querySelectorAll('[data-side]')].filter(el => el.textContent.startsWith('Text')).at(-1)`;
        assert.ok(await tab.waitFor(tip, 4000), 'no tooltip on the Text button');
        const [tx, ty] = await middle(tab, tip);
        await tab.hover(tx, ty);
        assert.ok(await tab.evaluate(`Boolean((${tip})?.contains(document.elementFromPoint(${tx}, ${ty})))`), 'the press would miss the tooltip');
        await tab.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: tx, y: ty, button: 'left', buttons: 1, clickCount: 1 });
        assert.equal(await tab.evaluate(`document.activeElement === ${field}`), true);
        await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tx, y: ty, button: 'left', buttons: 0, clickCount: 1 });
        assert.equal(await tab.evaluate(`document.activeElement === ${field}`), true);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('keeps the bottom toolbar on a deck without slides: inserting waits for a slide, asking the agent works', async () => {
      const blank = tmpDir('slides-blank');
      const opened = await run.json(['open', blank, '--type', 'slides', '--title', 'Blank start', '--json']);
      const waiting = await run.start(['wait', blank, '--timeout', '60'], { firstLine: false });
      const tab = await browser.load(new URL('index.html', opened.url).href, { ready: `document.querySelector('[role="toolbar"][aria-label="Insert"]')` });
      try {
        const tools = `[...document.querySelectorAll('[role="toolbar"][aria-label="Insert"] button')].filter(b => !b.closest('form')).map(b => [b.getAttribute('aria-label'), b.getAttribute('aria-disabled') === 'true'])`;
        assert.deepEqual(await tab.evaluate(tools), [['Text', true], ['Media', true], ['Table', true], ['Shapes', true]]);
        const ask = `document.querySelector('[role="toolbar"] input[aria-label^="Ask "]')`;
        assert.ok(await tab.waitFor(`${ask} && !${ask}.disabled`), 'no Ask field while the agent waits');
        assert.equal(await tab.evaluate(`!!document.querySelector('[data-open-artifacts-presence]')`), false, 'a waiting agent alone showed People here');
        await tab.evaluate(`${ask}.focus()`);
        await tab.type('Make three slides');
        await tab.press('Enter');
        assert.ok(await until(() => waiting.stdout().includes('Make three slides'), 15000), waiting.stdout() + waiting.stderr());
        assert.deepEqual(tab.problems, []);
      } finally {
        waiting.child.kill();
        await tab.close();
      }
    });

    it('tells why the insert tools wait on a deck without slides, by hover and by keyboard', async () => {
      const blank = tmpDir('slides-blank-tip');
      const opened = await run.json(['open', blank, '--type', 'slides', '--title', 'Blank tips', '--json']);
      const tab = await browser.load(new URL('index.html', opened.url).href, { ready: `document.querySelector('[role="toolbar"][aria-label="Insert"]')` });
      try {
        const [x, y] = await middle(tab, `document.querySelector('[role="toolbar"][aria-label="Insert"] button[aria-label="Text"]')`);
        await tab.hover(x, y);
        assert.ok(await tab.waitFor(`[...document.querySelectorAll('[data-side]')].some(el => el.textContent.includes('Add a slide first'))`, 4000));
        const text = `document.querySelector('[role="toolbar"][aria-label="Insert"] button[aria-label="Text"]')`;
        assert.equal(await tab.evaluate(`document.getElementById(${text}.getAttribute('aria-describedby'))?.textContent`), 'Add a slide first');
        await tab.evaluate(`${text}.click()`);
        assert.equal(await tab.evaluate(`${text}.getAttribute('aria-pressed')`), null, 'the text tool armed on a deck without slides');
        await tab.hover(1, 1);
        await tab.evaluate(`${text}.focus()`);
        await tab.press('ArrowRight');
        assert.ok(await tab.waitFor(`document.activeElement?.getAttribute('aria-label') === 'Media'`), 'the arrow keys skip the unavailable insert tools');
        assert.ok(await tab.waitFor(`[...document.querySelectorAll('[data-side]')].some(el => el.textContent.includes('Media. Add a slide first'))`, 4000), 'no tip on the focused insert tool');
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('centers the format strip over the selected text, and keeps it 8px inside the stage', async () => {
      const tab = await openDeck();
      try {
        await tab.click(...(await middle(tab, caption)));
        assert.ok(await tab.waitFor(`${selectedCount} === 1`));
        assert.equal(await tab.evaluate(`Boolean(${strip})`), false, 'a format strip beside the properties panel');
        await propertiesKey(tab);
        assert.ok(await tab.waitFor(`!document.querySelector('[data-open-artifacts-properties]')`), '⌘\\ left the properties panel open');
        assert.ok(await tab.waitFor(strip), 'no format strip over the caption');
        const across = `(() => {
          const s = ${strip}.getBoundingClientRect(), c = (${caption}).getBoundingClientRect(), band = ${stage}.getBoundingClientRect();
          return { off: s.left + s.width / 2 - (c.left + c.width / 2), left: s.left - band.left, right: band.right - s.right };
        })()`;
        // The stage widens as the panel goes: the strip follows the caption there.
        await tab.waitFor(`Math.abs(${across}.off) <= 1`, 4000);
        const centered = await tab.evaluate(across);
        assert.ok(Math.abs(centered.off) <= 1, `the strip is ${centered.off}px off the caption's middle`);
        assert.ok(centered.left >= 8 && centered.right >= 8, JSON.stringify(centered));
        // Zoomed in, with the caption's middle 20px inside the stage's left edge: the strip stops 8px inside it.
        assert.equal(await zoomIn(tab), true, 'zooming in left nothing to scroll');
        await tab.evaluate(`(() => {
          const c = (${caption}).getBoundingClientRect(), band = ${stage}.getBoundingClientRect();
          ${stage}.scrollLeft += c.left + c.width / 2 - (band.left + 20);
        })()`);
        assert.ok(await tab.waitFor(`(() => { const c = (${caption}).getBoundingClientRect(); return Math.abs(c.left + c.width / 2 - ${stage}.getBoundingClientRect().left - 20) <= 1; })()`), 'the stage did not scroll there');
        assert.ok(await tab.waitFor(`${strip} && Math.abs(${strip}.getBoundingClientRect().left - ${stage}.getBoundingClientRect().left - 8) <= 1`), JSON.stringify(await tab.evaluate(across)));
        assert.deepEqual(tab.problems, []);
      } finally {
        await forgetView(tab);
        await tab.close();
      }
    });

    it('folds the format strip into More tools in a narrow view: the keyboard opens the card, Escape closes it and keeps the selection', async () => {
      const tab = await openDeck();
      try {
        await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 720, deviceScaleFactor: 1, mobile: false });
        assert.ok(await tab.waitFor('innerWidth === 360'));
        await tab.click(...(await middle(tab, caption)));
        assert.ok(await tab.waitFor(`${selectedCount} === 1`));
        if (await tab.evaluate(`Boolean(document.querySelector('[data-open-artifacts-properties]'))`)) await propertiesKey(tab);
        assert.ok(await tab.waitFor(strip), 'no format strip over the caption');
        await checkFoldCard(tab, `${strip}?.querySelector('[role=toolbar]')`);
        assert.equal(await tab.evaluate(selectedCount), 1, 'Escape from the card kept the selection');
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.cdp('Emulation.clearDeviceMetricsOverride').catch(() => {});
        await forgetView(tab);
        await tab.close();
      }
    });

    it('drags the zoomed stage while Space is held, without touching the selection, and leaves Space to a field', async () => {
      const tab = await openDeck();
      try {
        await selectBack(tab);
        assert.equal(await zoomIn(tab), true, 'zooming in left nothing to scroll');
        const scroll = () => tab.evaluate(`[${stage}.scrollLeft, ${stage}.scrollTop]`);
        const frame = `[...document.querySelector('[data-open-artifacts-overlay]').children].find(el => el.classList.contains('border-accent'))`;
        const offBack = `(() => { const f = (${frame}).getBoundingClientRect(), b = (${back}).getBoundingClientRect(); return Math.max(Math.abs(f.left - b.left), Math.abs(f.top - b.top)); })()`;
        assert.ok(await tab.evaluate(`${offBack} < 3`));
        await space(tab, true);
        assert.ok(await tab.waitFor(`${stage}.getAttribute('data-open-artifacts-pan') === 'ready'`), 'Space held did not ready the stage for a drag');
        // Pressed on another element: the drag scrolls the stage toward where it has room (across, and down when it can).
        const [left, top] = await scroll();
        const room = await tab.evaluate(`${stage}.scrollHeight - ${stage}.clientHeight`);
        const dx = left > 150 ? 120 : -120, dy = room < 60 ? 0 : top > 50 ? 40 : -40;
        const from = await middle(tab, stageNode(1));
        await tab.dragMouse(from, [from[0] + dx, from[1] + dy]);
        const [afterLeft, afterTop] = await scroll();
        assert.ok(Math.abs(afterLeft - (left - dx)) <= 2 && Math.abs(afterTop - (top - dy)) <= 2, `scrolled from ${[left, top]} to ${[afterLeft, afterTop]} by ${[dx, dy]}`);
        assert.ok(await tab.waitFor(`${selectedCount} === 1 && ${offBack} < 3`), 'the drag changed the selection');
        assert.equal(shapes(), SHAPES);
        assert.equal(await tab.evaluate(`${stage}.getAttribute('data-open-artifacts-pan')`), 'ready');
        await space(tab, false);
        assert.ok(await tab.waitFor(`!${stage}.hasAttribute('data-open-artifacts-pan')`), 'letting go of Space left the stage ready to drag');

        // In a field Space types a space.
        await chord(tab, 'f', 'KeyF', 70, { mod: true, mac });
        const find = `document.querySelector('input[aria-label="Find in presentation"]')`;
        assert.ok(await tab.waitFor(`document.activeElement === ${find}`));
        await tab.type('Caption');
        await space(tab, true);
        assert.equal(await tab.evaluate(`${stage}.hasAttribute('data-open-artifacts-pan')`), false);
        await space(tab, false);
        await tab.type('text');
        assert.equal(await tab.evaluate(`${find}.value`), 'Caption text');
        await tab.press('Escape');
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('drags the zoomed stage with the middle button, keeping the selection and opening no menu', async () => {
      const tab = await openDeck();
      try {
        await selectBack(tab);
        assert.equal(await zoomIn(tab), true, 'zooming in left nothing to scroll');
        const frame = `[...document.querySelector('[data-open-artifacts-overlay]').children].find(el => el.classList.contains('border-accent'))`;
        const offBack = `(() => { const f = (${frame}).getBoundingClientRect(), b = (${back}).getBoundingClientRect(); return Math.max(Math.abs(f.left - b.left), Math.abs(f.top - b.top)); })()`;
        const left = await tab.evaluate(`${stage}.scrollLeft`);
        const dx = left > 150 ? 120 : -120;
        // Pressed on another element, with no key held.
        const [x, y] = await middle(tab, stageNode(1));
        const mouse = (type, at, buttons) => tab.cdp('Input.dispatchMouseEvent', { type, x: at, y, button: 'middle', buttons, clickCount: 1 });
        await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await mouse('mousePressed', x, 4);
        assert.ok(await tab.waitFor(`${stage}.getAttribute('data-open-artifacts-pan') === 'drag'`), 'the middle button did not start a drag of the stage');
        for (let n = 1; n <= 10; n++) {
          await mouse('mouseMoved', x + (dx * n) / 10, 4);
          await pause(16);
        }
        await mouse('mouseReleased', x + dx, 0);
        const after = await tab.evaluate(`${stage}.scrollLeft`);
        assert.ok(Math.abs(after - (left - dx)) <= 2, `scrolled from ${left} to ${after} by ${dx}`);
        assert.ok(await tab.waitFor(`!${stage}.hasAttribute('data-open-artifacts-pan')`), 'the stage stayed in a drag after the button was let go');
        assert.ok(await tab.waitFor(`${selectedCount} === 1 && ${offBack} < 3`), 'the drag changed the selection');
        assert.equal(await tab.evaluate(`Boolean(document.querySelector('[role="menu"]'))`), false, 'a menu opened');
        assert.equal(shapes(), SHAPES);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('zooms the stage with Ctrl and the wheel (a pinch), once the slide has loaded', async () => {
      const tab = await openDeck();
      try {
        const width = () => tab.evaluate(`${stage}.scrollWidth`);
        const before = await width();
        const [x, y] = await middle(tab, back);
        for (let n = 0; n < 6; n++) await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: -40, modifiers: 2 });
        assert.ok(await tab.waitFor(`${stage}.scrollWidth > ${stage}.clientWidth + 100`, 3000), `the stage did not zoom: ${before} → ${await width()}`);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('pinching the floating controls in Slides zooms only the slide on stage', async () => {
      const tab = await openDeck();
      try {
        const camera = () => tab.evaluate(`({ zoom: ${back}.getBoundingClientRect().width / ${back}.offsetWidth })`);
        await checkCanvasPinch(tab, `document.querySelector('[data-open-artifacts-end-row] button[aria-label="Zoom"]')`, camera);
        await checkCanvasPinch(tab, `document.querySelector('[data-open-artifacts-foot-row] button')`, camera);
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('pinching the floating Marks toolbar in Slides zooms only the slide on stage', async () => {
      const comment = `document.querySelector('[data-comments-button] button:not(:disabled)')`;
      const shell = await browser.load(`${deckPublic}#slide-~shapes`, { ready: comment });
      const frame = `document.querySelector('iframe[name="open-artifacts-shell"]')`;
      const doc = `${frame}.contentDocument`;
      const tools = `${doc}.querySelector('[data-annotate-toolbar]')?.shadowRoot`;
      const pen = `${tools}?.querySelector('button[aria-label="Pen"]')`;
      const slide = `${doc}.querySelector('[data-open-artifacts-stage] [data-open-artifacts-slide="shapes"]')`;
      try {
        await shell.evaluate(`${comment}.click()`);
        assert.ok(await shell.waitFor(`${pen} && ${slide}`), 'no marking tools over the slide');
        await shell.evaluate(`${pen}.click()`);
        assert.ok(await shell.waitFor(`${tools}?.querySelector('[data-annotate-menu="color"]')`));
        const camera = () => shell.evaluate(`({ zoom: ${slide}.getBoundingClientRect().width / ${slide}.offsetWidth })`);
        await checkCanvasPinch(shell, pen, camera);
        assert.equal(await shell.evaluate(`${pen}.getAttribute('aria-pressed')`), 'true');
        assert.deepEqual(shell.problems, []);
      } finally { await shell.close(); }
    });

    it('lays the stage out: Add slide and View head the white rail, Download / Present / Properties / Zoom share the top-right card, Video beside Image', async () => {
      const tab = await openDeck();
      try {
        const box = sel => `(() => { const r = (${sel}).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`;
        const aside = `document.querySelector('aside[aria-label="Slides"]')`;
        const rail = await tab.evaluate(box(aside));
        // The rail is a panel of its own, not the stage's ground.
        const ground = await tab.evaluate(`[getComputedStyle(${aside}).backgroundColor, getComputedStyle(document.querySelector('main')).backgroundColor]`);
        assert.notEqual(ground[0], ground[1], 'the rail is on the stage ground');
        assert.notEqual(await tab.evaluate(`getComputedStyle(${aside}).borderRightWidth`), '0px', 'the rail has no edge');
        assert.equal(await tab.evaluate(`getComputedStyle(${aside}.firstElementChild).borderBottomWidth`), '1px', 'the thumbnail rail header has no divider');
        // Its header: a bare "+" (Add slide) at the start, View at the end.
        const add = await tab.evaluate(box(`${aside}.querySelector('button[aria-label="Add slide"]')`));
        const view = await tab.evaluate(box(`${aside}.querySelector('button[aria-label="View"]')`));
        assert.equal(await tab.evaluate(`${aside}.querySelector('button[aria-label="Add slide"]').textContent.trim()`), '');
        assert.ok(add.left < rail.left + 16 && view.right > rail.right - 16 && Math.abs(add.top - view.top) < 2 && add.top < rail.top + 24, `the rail header is off: ${JSON.stringify({ add, view, rail })}`);
        assert.equal(await tab.evaluate(`[...document.querySelectorAll('button')].filter(b => b.getAttribute('aria-label') === 'Add slide' || b.textContent.trim() === 'Add slide').length`), 1);
        await tab.click(...(await middle(tab, `${aside}.querySelector('button[aria-label="Add slide"]')`)));
        assert.ok(await tab.waitFor(`document.querySelector('[role="dialog"] [role="listbox"][aria-label="Layouts"]')`), 'Add slide in the rail did not open the layout picker');
        await tab.press('Escape');
        assert.ok(await tab.waitFor(`!document.querySelector('[role="dialog"]')`), 'the layout picker did not close');
        // The download button sits before Present, Properties and Zoom.
        const row = `document.querySelector('[data-open-artifacts-end-row]')`;
        assert.deepEqual(await tab.evaluate(`[...${row}.querySelectorAll('button')].map(b => b.getAttribute('aria-label')).filter(l => ['Download', 'Present', 'Properties', 'Zoom'].includes(l))`), ['Download', 'Present', 'Properties', 'Zoom']);
        assert.notEqual(await tab.evaluate(`getComputedStyle(${row}).boxShadow`), 'none', 'the top-right controls are not on a card');
        const card = await tab.evaluate(box(row));
        const main = await tab.evaluate(box(`document.querySelector('main')`));
        assert.ok(main.right - card.right < 16 && card.top - main.top < 16, `the card is not at the top-right: ${JSON.stringify({ card, main })}`);
        // Previous slide, the page and Next slide sit before Zoom; on the first slide the back arrow stays, greyed.
        assert.deepEqual(await tab.evaluate(`[...${row}.querySelectorAll('button')].map(b => b.getAttribute('aria-label')).filter(l => ['Previous slide', 'Next slide', 'Zoom'].includes(l))`), ['Previous slide', 'Next slide', 'Zoom']);
        assert.equal(await tab.evaluate(`${row}.querySelector('button[aria-label="Previous slide"]').getAttribute('aria-disabled')`), 'true', 'the first slide offers a previous slide');
        // The zoom menu opens downward from the card.
        await tab.click(...(await middle(tab, `${row}.querySelector('button[aria-label="Zoom"]')`)));
        assert.ok(await tab.waitFor(menuItem('Fit the slide')), 'the Zoom menu did not open');
        assert.ok(await tab.evaluate(`${menuItem('Fit the slide')}.getBoundingClientRect().top > ${card.bottom}`), 'the Zoom menu opened upward');
        await tab.press('Escape');
        // Media has a menu: an image or a video from this computer, or a video link (which opens the video link dialog).
        await tab.click(...(await middle(tab, `document.querySelector('[role="toolbar"] button[aria-label="Media"]')`)));
        assert.ok(await tab.waitFor(menuItem('Embed a video link')), 'the Media menu did not open');
        assert.ok(await tab.evaluate(`!!${menuItem('Image')} && !!${menuItem('Video')}`));
        await tab.evaluate(`${menuItem('Embed a video link')}.click()`);
        assert.ok(await tab.waitFor(`document.querySelector('[role="dialog"]')`), 'Embed a video link opened no dialog');
        await tab.press('Escape');
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('shows People here in a floating card only while another viewer is present', async () => {
      const other = await openDeck();
      const tab = await browser.load(`${deckUrl}#slide-~shapes`, { ready: `document.querySelector('[data-open-artifacts-mode="edit"]')` });
      try {
        const people = `document.querySelector('[data-open-artifacts-presence]')`;
        assert.ok(await tab.waitFor(`${people}?.querySelector('button[aria-label="People here and following"]')`, 8000), 'the second viewer did not show up');
        const toolbar = `document.querySelector('[data-open-artifacts-end-row]')`;
        const appearance = selector => tab.evaluate(`(() => {
          const el = ${selector}, style = getComputedStyle(el), box = el.getBoundingClientRect();
          return [style.backgroundColor, style.boxShadow, style.borderRadius, box.top, box.height];
        })()`);
        assert.deepEqual(await appearance(people), await appearance(toolbar));
        const trigger = `${people}.querySelector('button')`;
        await tab.click(...await middle(tab, trigger));
        assert.ok(await tab.waitFor(menuItem('Follow me'), 5000), await tab.evaluate('document.body.innerText'));
        await tab.press('Escape');
        assert.ok(await tab.waitFor(`document.activeElement === ${trigger} && ${trigger}.getAttribute('aria-expanded') === 'false'`));
        await other.cdp('Page.navigate', { url: 'about:blank' });
        assert.ok(await tab.waitFor(`!${people}`, 8000), 'People here stayed after the other viewer left');
        assert.deepEqual(tab.problems, []);
      } finally {
        await other.close();
        await tab.close();
      }
    });

    it('fits a narrow window: the rail hides, Add slide and View move to a card over the stage, and Comment opens All comments beside the stage', async () => {
      const shell = await browser.load(`${deckPublic}#slide-~shapes`, { ready: "document.querySelector('[data-comments-button]')" });
      const doc = `document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument`;
      const box = sel => `(() => { const r = (${sel}).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`;
      const rail = `${doc}.querySelector('aside[aria-label="Slides"]')`;
      const start = `${doc}.querySelector('[data-open-artifacts-start-card]')`;
      const toolbar = `${doc}.querySelector('[role="toolbar"][aria-label="Insert"]')`;
      const comment = `${toolbar}.querySelector('button[aria-label="Comment"]')`;
      const panel = `(${doc}.querySelector('[data-comments-panel-layer]') ?? document.querySelector('[data-comments-panel-layer]'))?.shadowRoot?.querySelector('[data-comments-panel]')`;
      const size = width => shell.cdp('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
      try {
        await size(1400);
        assert.ok(await shell.waitFor(`${doc}?.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="shapes"]') && ${rail} && ${comment}`, 8000), 'the deck did not open with the rail and Comment');
        assert.equal(await shell.evaluate(`!!${start}`), false, 'the top-left card shows beside the rail');
        // Comment turns comment mode on and opens the All comments panel; the stage narrows beside it.
        await shell.evaluate(`${comment}.click()`);
        // The annotation toolbar takes the insert bar's place, its Comment tool pressed; its Close ends comment mode.
        const tools = `${doc}.querySelector('[data-annotate-toolbar]')?.shadowRoot`;
        assert.ok(await shell.waitFor(`${tools}?.querySelector('button[aria-label="Comment"][aria-pressed="true"]') && !${toolbar} && ${panel}`, 5000), 'Comment did not open All comments');
        const room = `${doc}.querySelector('[data-open-artifacts-comments-room]')`;
        assert.ok(await shell.waitFor(`${room} && ${room}.getBoundingClientRect().width > 250 && ${doc}.querySelector('main').getBoundingClientRect().right <= ${room}.getBoundingClientRect().left + 1`), 'the stage did not make room for the panel');
        assert.equal(await shell.evaluate(`!!${doc}.querySelector('[data-open-artifacts-properties]')`), false, 'the properties panel stayed under All comments');
        await shell.evaluate(`${tools}.querySelector('button[aria-label="Close"]').click()`);
        assert.ok(await shell.waitFor(`${comment} && ${comment}.getAttribute('aria-pressed') !== 'true' && !${panel}`, 5000), 'Close did not close All comments');
        // Narrower than 1008px: the rail hides, and Add slide and View move to a card at the top-left of the stage.
        await size(900);
        assert.ok(await shell.waitFor(`!${rail}`), 'the rail did not hide in a narrow window');
        assert.ok(await shell.waitFor(`${start}`), 'the top-left card did not show');
        assert.deepEqual(await shell.evaluate(`[...${start}.querySelectorAll('button')].map(b => b.getAttribute('aria-label') ?? b.textContent.trim())`), ['Add slide', 'View']);
        const card = await shell.evaluate(box(start));
        const stage = await shell.evaluate(box(`${doc}.querySelector('main')`));
        assert.ok(card.left - stage.left < 16 && card.top - stage.top < 16, `the card is not at the top-left: ${JSON.stringify({ card, stage })}`);
        // View › Slide thumbnails still shows the rail for now; a wide window again shows it as remembered.
        await shell.evaluate(`${doc}.querySelector('button[aria-label="View"]').click()`);
        const thumbs = `[...${doc}.querySelectorAll('[role="menuitemcheckbox"], [role="menuitem"]')].find(el => el.textContent.trim() === 'Slide thumbnails')`;
        assert.ok(await shell.waitFor(thumbs), 'the View menu did not open');
        await shell.evaluate(`${thumbs}.click()`);
        assert.ok(await shell.waitFor(`${rail}`), 'Slide thumbnails did not show the rail');
        await size(1400);
        assert.ok(await shell.waitFor(`${rail} && !${start}`), 'a wide window did not bring the rail back');
      } finally {
        await shell.cdp('Emulation.clearDeviceMetricsOverride', {});
        await shell.close();
      }
    });

    it('resizes thumbnails along either edge and remembers the bottom strip when reopened', async () => {
      let tab = await openDeck();
      const handle = `document.querySelector('[aria-label="Resize slide thumbnails"]')`;
      const rail = `document.querySelector('[data-rail-position]')`;
      const width = `Number(${handle}?.getAttribute('aria-valuenow'))`;
      const current = `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="shapes"]')`;
      try {
        assert.ok(await tab.waitFor(`${handle} && ${rail}.dataset.railPosition === 'side'`));
        await tab.evaluate(`${handle}.focus()`);
        await tab.press('ArrowRight');
        assert.equal(await tab.evaluate(width), 143);
        await tab.press('ArrowLeft', { shift: true });
        assert.equal(await tab.evaluate(width), 124);
        assert.ok(await tab.evaluate(`!!${current}`));
        await tab.click(...await middle(tab, "document.querySelector('[aria-label=View]')"));
        const item = `[...document.querySelectorAll('[role^="menuitem"]')].find(el => el.textContent.trim() === 'Thumbnails at the bottom')`;
        assert.ok(await tab.waitFor(item, 2500));
        await tab.evaluate(`${item}.click()`);
        assert.ok(await tab.waitFor(`${rail}?.dataset.railPosition === 'bottom' && !document.querySelector('[role=menu]')`, 2500));
        await tab.evaluate(`${handle}.focus()`);
        await tab.press('ArrowUp');
        assert.equal(await tab.evaluate(width), 132);
        await tab.press('ArrowDown');
        assert.equal(await tab.evaluate(width), 124);
        const [x,y] = await middle(tab, handle);
        await tab.dragMouse([x,y], [x,y-45]);
        assert.ok(await tab.waitFor(`${width} > 180`, 2500), 'the strip did not grow');
        const saved = await tab.evaluate(width);
        await tab.close();
        tab = await openDeck();
        assert.ok(await tab.waitFor(`${rail}?.dataset.railPosition === 'bottom' && ${width} === ${saved}`, 3000));
        const box = (key) => `document.querySelector('[data-slide-id="${key}"]').getBoundingClientRect()`;
        assert.ok(await tab.evaluate(`${box('grid')}.x > ${box('shapes')}.right && ${box('grid')}.y === ${box('shapes')}.y`));
        const xy = await tab.evaluate(`[${box('shapes')}.x - 25, ${box('shapes')}.y + 15]`);
        await tab.dragMouse(xy, await middle(tab, "document.querySelector('[data-slide-id=grid]')"));
        assert.ok(await tab.waitFor(`document.querySelectorAll('[data-slide-index][aria-selected=true]').length === 2`, 3000));
        assert.deepEqual(tab.problems, []);
      } finally {
        await forgetView(tab);
        await tab.close();
      }
    });

    it('sweeps the rail and grid, extends in reverse, cancels a drag and files a selection under one new section', async () => {
      const root = tmpDir('slides-range');
      const dir = path.join(root, 'project/slides');
      fs.mkdirSync(dir, { recursive: true });
      const index = path.join(root, 'project/deck.json');
      const read = () => JSON.parse(fs.readFileSync(index, 'utf8'));
      const order = ['a','b','c','d','e','f','g','h','i'];
      fs.writeFileSync(index, JSON.stringify({ v: 5, lists: 'css', title: 'Picking pages', order, cover: 'a', createdOnFiles: { v: 1, at: '2026-11-15T00:00:00Z' }, sections: {}, faces: {}, designSystems: [] }));
      for (const id of order) fs.writeFileSync(path.join(dir, id + '.html'), `<section id="${id}"><h1>Page ${id}</h1></section>`);
      const opened = await run.json(['open', root, '--json']);
      const thumb = id => `document.querySelector('[data-slide-id="${id}"][data-slide-index]')`;
      const tab = await browser.load(new URL('index.html', opened.url).href, { ready: 'document.querySelector("[data-open-artifacts-stage]")' });
      const selected = `[...document.querySelectorAll('[data-slide-index][aria-selected=true]')].map(e=>e.dataset.slideId).join('')`;
      const expect = async value => assert.ok(await tab.waitFor(`${selected} === '${value}'`, 2600), `wanted ${value}, got ${await tab.evaluate(selected)}`);
      const point = async (id, edge) => tab.evaluate(`(() => { const box = ${thumb(id)}.getBoundingClientRect(); return [${edge ?? 'box.x + box.width / 2'}, box.y + box.height / 2]; })()`);
      const send = ([x, y], type, modifiers = 0) => tab.cdp('Input.dispatchMouseEvent', { type: 'mouse' + type, x, y, modifiers, button:'left', buttons: type === 'Released' ? 0 : 1, clickCount:1 });
      const toggle = async (id, modifiers) => {
        const xy = await point(id);
        await send(xy, 'Pressed', modifiers);
        await send(xy, 'Released', modifiers);
      };
      try {
        await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 1300, height: 850, deviceScaleFactor: 1, mobile: false });
        assert.ok(await tab.waitFor(thumb('e')));
        await tab.dragMouse(await point('d','5'), await point('b','8'));
        await expect('bcd');
        assert.ok(await tab.waitFor(`document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="b"]')`, 2500));
        await tab.press('ArrowDown', {shift:true});
        await expect('cd');
        await toggle('c', 1);
        await expect('d');
        await toggle('b', 8);
        await expect('bcd');
        await tab.press('Escape');
        await expect('b');
        await tab.click(...await middle(tab, `document.querySelector('[aria-label="View"]')`));
        assert.ok(await tab.waitFor(menuItem('Grid')));
        await tab.evaluate(`${menuItem('Grid')}.click()`);
        assert.ok(await tab.waitFor(`document.querySelector('[data-open-artifacts-grid-columns]')`));
        await tab.dragMouse(await point('a', '15'), await point('c'));
        await expect('abc');
        await tab.press('End', { shift: true });
        await expect(order.join(''));
        assert.ok(await tab.waitFor(`${announced} === 'All 9 slides selected'`, 3000));
        await tab.press('Home');
        await expect('a');
        await toggle('c', 1);
        await expect('ac');
        const last = await point('e');
        await send(await point('a'), 'Pressed');
        await send(last, 'Moved');
        await tab.press('Escape');
        await send(last, 'Released');
        await expect('ac');
        assert.deepEqual(read().order, order);
        await tab.rightClick(...await point('c'));
        assert.ok(await tab.waitFor(menuItem('Move to new section'), 3000));
        await tab.evaluate(`${menuItem('Move to new section')}.click()`);
        assert.ok(await until(() => Object.values(read().sections).some(s => s.start === 'a')), JSON.stringify(read()));
        assert.deepEqual(read().order.slice(0, 3), ['a','c','b']);
        await tab.press('z', await tab.evaluate("navigator.platform.includes('Mac')") ? { meta: true } : { ctrl: true });
        assert.ok(await until(() => !Object.keys(read().sections).length), JSON.stringify(read()));
        assert.deepEqual(read().order, order);
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('keeps zoom commands issued while the canvas is starting', async () => {
      const tab = await openDeck();
      try {
        const mac = await tab.evaluate("navigator.platform.includes('Mac')");
        const view = `document.querySelector('[aria-label="View"]')`;
        const level = `document.querySelector('[aria-label="Canvas zoom options"]')`;
        await tab.evaluate(`(() => {
          const compile = WebAssembly.compile;
          WebAssembly.compile = async (...args) => {
            WebAssembly.compile = compile;
            await new Promise(resolve => { window.resumeCanvas = resolve; });
            return compile(...args);
          };
        })()`);
        await tab.click(...await middle(tab, view));
        assert.ok(await tab.waitFor(menuItem('Canvas')));
        await tab.evaluate(`${menuItem('Canvas')}.click()`);
        assert.ok(await tab.waitFor(`!document.querySelector('[role=menu]') && ${level} && !!window.resumeCanvas`, 6000));
        await chord(tab, ')', 'Digit0', 48, { shift: true, mac });
        await chord(tab, '=', 'Equal', 187, { mod: true, mac });
        await tab.evaluate('window.resumeCanvas()');
        assert.ok(await tab.waitFor(`parseInt(${level}?.textContent, 10) === 125`, 5000), 'lost startup zoom');
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    for (const mode of ['engine','dom']) {
      it(`zooms the ${mode} canvas by key and frames the selected slide without changing the editor scale`, async () => {
        fs.writeFileSync(shapesFile(), SHAPES);
        const tab = await browser.load(`${deckUrl}${mode === 'dom' ? '?open_artifacts_engine=off' : ''}#slide-~shapes`, { ready: back });
        const mac = await tab.evaluate("navigator.platform.includes('Mac')");
        const view = `document.querySelector('[aria-label="View"]')`;
        const reading = `document.querySelector('[aria-label="Canvas zoom options"]')`;
        const level = `parseInt(${reading}?.textContent, 10)`;
        const regular = `document.querySelector('[aria-label="Zoom"]')?.textContent`;
        try {
          assert.ok(await tab.waitFor(`parseInt(${regular}, 10) > 5`));
          const normal = await tab.evaluate(regular);
          await tab.click(...await middle(tab, view));
          assert.ok(await tab.waitFor(menuItem('Canvas')));
          await tab.evaluate(`${menuItem('Canvas')}.click()`);
          assert.ok(await tab.waitFor(`!document.querySelector('[role=menu]') && ${level} > 0`, 6000));
          assert.equal(await tab.evaluate('!!document.querySelector("[data-open-artifacts-canvas-engine]")'), mode === 'engine');
          await chord(tab, ')', 'Digit0', 48, { shift: true, mac });
          assert.ok(await tab.waitFor(`${level} === 100`, 3000), 'actual size');
          await chord(tab, '=', 'Equal', 187, { mod: true, mac });
          assert.ok(await tab.waitFor(`${level} > 100`, 3000), 'zoom in');
          await chord(tab, '0', 'Digit0', 48, { mod: true, mac });
          assert.ok(await tab.waitFor(`${level} <= 100`, 3000), 'fit');
          await pause(400);
          const all = await tab.evaluate(level);
          await chord(tab, '@', 'Digit2', 50, { shift: true, mac });
          assert.ok(await tab.waitFor(`${level} > ${all}`, 3000), 'selection');
          await pause(350);
          await tab.click(...await middle(tab, reading));
          assert.ok(await tab.waitFor(menuItem('Fit all slides'), 3000));
          await tab.evaluate(`${menuItem('Fit all slides')}.click()`);
          assert.ok(await tab.waitFor(`${level} === ${all} && !document.querySelector('[role=menu]')`, 3000));
          await chord(tab, ')', 'Digit0', 48, { shift: true, mod: true, mac });
          assert.ok(await tab.waitFor(`${regular} === ${JSON.stringify(normal)}`, 4000));
          await chord(tab, '/', 'Slash', 191, { mod: true, mac });
          assert.ok(await tab.waitFor(`document.querySelector('[role=dialog]')?.textContent.includes('Find and replace')`, 4000));
          assert.deepEqual(tab.problems, []);
        } finally { await tab.close(); }
      });
    }

    it('pans the Canvas view with a right-button drag, opening no menu', async () => {
      const tab = await openDeck();
      try {
        await tab.click(...(await middle(tab, `document.querySelector('[aria-label="View"]')`)));
        assert.ok(await tab.waitFor(menuItem('Canvas')));
        await tab.evaluate(`${menuItem('Canvas')}.click()`);
        const board = `document.querySelector('[data-open-artifacts-canvas-engine]')`;
        assert.ok(await tab.waitFor(`${board} && window.__openArtifactsCanvasEngine?.().tiles > 0`, 10000), 'the Canvas view did not come up');
        await pause(300);
        const camera = () => tab.evaluate('window.__openArtifactsCanvasEngine().camera');
        const start = await camera();
        const [x, y] = await middle(tab, board);
        await tab.dragMouse([x, y], [x + 100, y + 50], { button: 'right' });
        // The camera is the board point at the view's corner: the board follows the pointer, so it goes the other way.
        assert.ok(await tab.waitFor(`(c => Math.abs(c.x - ${start.x - 100 / start.zoom}) <= 2 && Math.abs(c.y - ${start.y - 50 / start.zoom}) <= 2)(window.__openArtifactsCanvasEngine().camera)`, 5000),
          `the camera went from ${JSON.stringify(start)} to ${JSON.stringify(await camera())}`);
        await pause(300);
        assert.equal(await tab.evaluate(`Boolean(document.querySelector('[role="menu"]'))`), false, 'a menu opened');
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    // 2026-12-01: "Scroll to zoom" (issue #83) makes a plain wheel zoom the Canvas view, one notch at most 1.25×; off, the wheel pans.
    it('with Scroll to zoom on, a plain wheel zooms the Canvas view; off, it pans', async () => {
      const tab = await openDeck();
      const item = `[...document.querySelectorAll('[role^=menuitem]')].find(e => e.textContent.trim().startsWith('Scroll to zoom'))`;
      // A menu's backdrop takes the wheel until the menu has gone. Asked of the page only: waitFor is true in any frame.
      const closed = async () => {
        for (let i = 0; i < 15 && await tab.evaluate(`Boolean(document.querySelector('[data-base-ui-inert], [role="menu"]'))`); i++) await pause(200);
        assert.equal(await tab.evaluate(`Boolean(document.querySelector('[data-base-ui-inert], [role="menu"]'))`), false, 'the menu stayed open');
      };
      const toggle = async () => {
        await tab.click(...(await middle(tab, `document.querySelector('[aria-label="View"]')`)));
        assert.ok(await tab.waitFor(`${item} && ${item}.getAttribute('aria-disabled') !== 'true'`), 'Scroll to zoom is missing or disabled');
        await pause(400);
        await tab.evaluate(`${item}.click()`);
        await tab.press('Escape');
        await closed();
      };
      try {
        await tab.click(...(await middle(tab, `document.querySelector('[aria-label="View"]')`)));
        assert.ok(await tab.waitFor(menuItem('Canvas')));
        await tab.evaluate(`${menuItem('Canvas')}.click()`);
        const board = `document.querySelector('[data-open-artifacts-canvas-engine]')`;
        assert.ok(await tab.waitFor(`${board} && window.__openArtifactsCanvasEngine?.().tiles > 0`, 10000), 'the Canvas view did not come up');
        await closed();
        await pause(300);
        const camera = () => tab.evaluate('window.__openArtifactsCanvasEngine().camera');
        const [x, y] = await middle(tab, board);
        const wheel = deltaY => tab.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
        const pans = async () => {
          const before = await camera();
          await wheel(100);
          assert.ok(await tab.waitFor(`(c => Math.abs(c.y - ${before.y}) > 1 && c.zoom === ${before.zoom})(window.__openArtifactsCanvasEngine().camera)`, 5000),
            `the wheel did not pan: ${JSON.stringify(before)} to ${JSON.stringify(await camera())}`);
        };
        await pans();
        await toggle();
        assert.equal(await tab.evaluate(`localStorage.getItem('open-artifacts-canvas-wheel-zoom')`), '1');
        const before = await camera();
        await wheel(-100);
        assert.ok(await tab.waitFor(`window.__openArtifactsCanvasEngine().camera.zoom > ${before.zoom} + 0.01`, 5000), `the wheel did not zoom in: ${JSON.stringify(await camera())}`);
        const ratio = (await camera()).zoom / before.zoom;
        assert.ok(ratio <= 1.25 + 1e-6, `one notch zoomed by ${ratio}`);
        await toggle();
        await pans();
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.evaluate(`localStorage.removeItem('open-artifacts-canvas-wheel-zoom')`).catch(() => {});
        await tab.close();
      }
    });

    for (const renderer of ['engine', 'dom']) {
      it(`pinching the floating controls in Slides zooms only the Canvas view at the pointer (${renderer})`, async () => {
        const address = new URL(deckUrl);
        if (renderer === 'dom') address.searchParams.set('open_artifacts_engine', 'off');
        const view = `document.querySelector('button[aria-label="View"]')`;
        const tab = await browser.load(address.href, { ready: view });
        try {
          await tab.click(...await middle(tab, view));
          assert.ok(await tab.waitFor(menuItem('Canvas')));
          await tab.evaluate(`${menuItem('Canvas')}.click()`);
          const rows = `document.querySelector('[aria-label="Canvas"] [data-section-rows]')`;
          assert.ok(await tab.waitFor(`${rows}?.style.transform && !document.querySelector('[data-base-ui-inert], [role="menu"]')`));
          if (renderer === 'engine') assert.ok(await tab.waitFor('window.__openArtifactsCanvasEngine?.().tiles > 0', 10000), 'the canvas engine did not start');
          else assert.equal(await tab.evaluate('!!document.querySelector("[data-open-artifacts-canvas-engine]")'), false);
          const camera = () => tab.evaluate(`(() => {
            const { x, y, width } = ${rows}.getBoundingClientRect();
            return { x, y, zoom: width / ${rows}.offsetWidth };
          })()`);
          for (const control of [view, `document.querySelector('[data-open-artifacts-end-row] button')`, `document.querySelector('[aria-label="Canvas zoom options"]')`]) {
            const { x, y, before, after } = await checkCanvasPinch(tab, control, camera);
            assert.ok(Math.abs(after.x - x - (before.x - x) * 1.2) < 1 && Math.abs(after.y - y - (before.y - y) * 1.2) < 1, `pointer anchor moved over ${control}`);
          }
          assert.deepEqual(tab.problems, []);
        } finally { await tab.close(); }
      });
    }

    // 2026-12-08 (issue #138): on an iPad Safari's pinch events zoomed the Canvas view along with the touches, which
    // already pinch: fingers spread to twice their width zoomed it more than three times.
    it("zooms the Canvas view once for a pinch: Safari's pinch, and fingers with it on an iPad", async () => {
      const tab = await openDeck();
      try {
        await tab.click(...(await middle(tab, `document.querySelector('[aria-label="View"]')`)));
        assert.ok(await tab.waitFor(menuItem('Canvas')));
        await tab.evaluate(`${menuItem('Canvas')}.click()`);
        const board = `document.querySelector('[data-open-artifacts-canvas-engine]')`;
        assert.ok(await tab.waitFor(`${board} && window.__openArtifactsCanvasEngine?.().tiles > 0`, 10000), 'the Canvas view did not come up');
        for (let i = 0; i < 15 && await tab.evaluate(`Boolean(document.querySelector('[data-base-ui-inert], [role="menu"]'))`); i++) await pause(200);
        await pause(300);
        const zoom = () => tab.evaluate('window.__openArtifactsCanvasEngine().camera.zoom');
        const spot = await tab.evaluate(`(() => {
          for (const [fx, fy] of [[0.5, 0.9], [0.15, 0.85], [0.85, 0.85], [0.5, 0.15], [0.1, 0.5], [0.9, 0.5]]) {
            const x = Math.round(innerWidth * fx), y = Math.round(innerHeight * fy);
            if (document.elementFromPoint(x, y)?.tagName === 'CANVAS') return [x, y];
          }
          return null;
        })()`);
        assert.ok(spot, 'no spot on the Canvas view');
        const [x, y] = spot;
        const ratio = async (pinch) => {
          const before = await zoom();
          await pinch();
          await pause(300);
          return (await zoom()) / before;
        };
        const safari = await ratio(async () => assert.ok(await safariPinch(tab, x, y, { to: 0.5, wheel: true }), 'a gesture event was left to the browser'));
        assert.ok(Math.abs(safari - 0.5) < 0.01, `Safari's pinch to half the width (Ctrl+wheel events with it) zoomed by ${safari}`);
        await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        const ipad = await ratio(() => safariPinch(tab, x, y, { touches: true }));
        assert.ok(Math.abs(ipad - 2) < 0.05, `fingers spread to twice their width zoomed by ${ipad}`);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
        await tab.close();
      }
    });

    it('drags the zoomed stage with the right button, keeping the selection and opening no menu; a right-click still opens the menu', async () => {
      const tab = await openDeck();
      try {
        await selectBack(tab);
        assert.equal(await zoomIn(tab), true, 'zooming in left nothing to scroll');
        const frame = `[...document.querySelector('[data-open-artifacts-overlay]').children].find(el => el.classList.contains('border-accent'))`;
        const offBack = `(() => { const f = (${frame}).getBoundingClientRect(), b = (${back}).getBoundingClientRect(); return Math.max(Math.abs(f.left - b.left), Math.abs(f.top - b.top)); })()`;
        const left = await tab.evaluate(`${stage}.scrollLeft`);
        const dx = left > 150 ? 120 : -120;
        // Pressed on another element: a right-click there would select it for its menu.
        const [x, y] = await middle(tab, stageNode(1));
        await tab.dragMouse([x, y], [x + dx, y], { button: 'right' });
        const after = await tab.evaluate(`${stage}.scrollLeft`);
        assert.ok(Math.abs(after - (left - dx)) <= 2, `scrolled from ${left} to ${after} by ${dx}`);
        assert.ok(await tab.waitFor(`!${stage}.hasAttribute('data-open-artifacts-pan')`), 'the stage stayed in a drag after the button was let go');
        await pause(300);
        assert.ok(await tab.waitFor(`${selectedCount} === 1 && ${offBack} < 3`), 'the drag changed the selection');
        assert.equal(await tab.evaluate(`Boolean(document.querySelector('[role="menu"]'))`), false, 'a menu opened');

        // Without travel, it is a right-click: the menu opens for the element under the pointer.
        await tab.rightClick(...(await middle(tab, back)));
        assert.ok(await tab.waitFor(`${menuItem('Lock')}`), 'a right-click on the zoomed stage opened no menu');
        await tab.press('Escape');
        assert.equal(shapes(), SHAPES);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('leaves Space alone while a menu is open anywhere on the page', async () => {
      const tab = await openDeck();
      try {
        await selectBack(tab);
        // A menu that has not taken the focus: Space pressed on the stage still is not the stage's.
        await tab.evaluate(`(() => { const menu = document.createElement('div'); menu.setAttribute('role', 'menu'); menu.id = 'e2e-open-menu'; document.body.append(menu); })()`);
        await space(tab, true);
        await pause(100);
        assert.equal(await tab.evaluate(`${stage}.hasAttribute('data-open-artifacts-pan')`), false, 'Space readied a drag of the stage with a menu open');
        await space(tab, false);
        await tab.evaluate(`document.getElementById('e2e-open-menu').remove()`);
        await space(tab, true);
        assert.ok(await tab.waitFor(`${stage}.getAttribute('data-open-artifacts-pan') === 'ready'`), 'Space did not ready the stage once the menu was gone');
        await space(tab, false);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    const scaleField = `document.querySelector('[data-open-artifacts-scale] input')`;
    const scaleOn = `Boolean(document.querySelector('[data-open-artifacts-scale]'))`;
    const width = (tab, el) => tab.evaluate(`(${el}).getBoundingClientRect().width`);
    /** K as a keyboard sends it, typing a k wherever the focus lands: the Scale field must not get it. */
    const scaleKeyPress = async tab => {
      await tab.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, text: 'k' });
      await tab.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75 });
    };

    it('scales the selection from the Scale strip: a live preview, kept as one undo step with Enter, put back with Escape', async () => {
      const tab = await openDeck();
      try {
        await selectBack(tab);
        // The properties panel is open (no format strip for a shape): K still brings up the Scale strip.
        await scaleKeyPress(tab);
        assert.ok(await tab.waitFor(`${scaleField}?.value === '100%' && document.activeElement === ${scaleField}`), 'K did not bring up a focused Scale field at 100%');
        const before = await width(tab, back);
        await tab.type('150%');
        assert.ok(await tab.waitFor(`Math.abs((${back}).getBoundingClientRect().width - ${before * 1.5}) < 1`), 'typing 150% did not preview the scale');
        await pause(300);
        assert.equal(shapes(), SHAPES, 'the preview was written');
        await tab.press('Escape');
        assert.ok(await tab.waitFor(`!${scaleOn} && Math.abs((${back}).getBoundingClientRect().width - ${before}) < 1`), 'Escape did not put the element back');
        assert.ok(await tab.waitFor(`${announced} === 'Scale cancelled'`));
        assert.equal(shapes(), SHAPES);

        await scaleKeyPress(tab);
        assert.ok(await tab.waitFor(`document.activeElement === ${scaleField}`));
        await tab.type('50');
        await tab.press('Enter');
        const half = SHAPES.replace('left:200px;top:200px;width:400px;height:300px', 'left:200px;top:200px;width:200px;height:150px');
        assert.ok(await until(() => shapes() === half), shapes());
        assert.ok(await tab.waitFor(`!${scaleOn} && ${announced} === 'Scaled to 50%'`));
        assert.ok(await tab.waitFor(`document.activeElement !== document.body`), 'the focus was dropped when the strip went');
        const checked = await run.run(['check', deck]);
        assert.equal(checked.code, 0, checked.stdout + checked.stderr);
        await undoKey(tab);
        assert.ok(await until(() => shapes() === SHAPES), 'one undo did not take the scale back');

        // The arrow keys step it; a click elsewhere keeps it.
        await selectBack(tab);
        await scaleKeyPress(tab);
        assert.ok(await tab.waitFor(`document.activeElement === ${scaleField}`));
        await tab.press('ArrowUp', { shift: true });
        assert.ok(await tab.waitFor(`${scaleField}?.value === '110%' && ${announced} === '110%'`));
        await tab.press('ArrowDown');
        assert.ok(await tab.waitFor(`${scaleField}?.value === '109%'`));
        // Not a size: the field says so and the preview stays.
        await tab.press('a', { meta: mac, ctrl: !mac });
        await tab.type('abc');
        assert.ok(await tab.waitFor(`${scaleField}?.getAttribute('aria-invalid') === 'true' && ${scaleField}.title.startsWith('Type a scale from')`));
        assert.ok(Math.abs((await width(tab, back)) - before * 1.09) < 1);
        await tab.click(...(await middle(tab, caption)));
        const kept = SHAPES.replace('left:200px;top:200px;width:400px;height:300px', 'left:200px;top:200px;width:436px;height:327px');
        assert.ok(await until(() => shapes() === kept), shapes());
        assert.ok(await tab.waitFor(`!${scaleOn} && /stays at 109%/.test(${announced})`), await tab.evaluate(announced));
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('scales from a grip with the opposite corner in place, and from Scale… in the menu', async () => {
      const tab = await openDeck();
      try {
        await selectBack(tab);
        await tab.rightClick(...(await middle(tab, back)));
        assert.ok(await tab.waitFor(`${menuItem('Scale…')}`));
        await tab.evaluate(`${menuItem('Scale…')}.click()`);
        assert.ok(await tab.waitFor(`document.activeElement === ${scaleField}`), 'Scale… did not bring up the Scale field');
        const grips = await tab.evaluate(`document.querySelectorAll('[data-open-artifacts-scale-grip]').length`);
        assert.equal(grips, 8);
        const box = () => tab.evaluate(`(() => { const r = (${back}).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })()`);
        const [left, top, right, bottom] = await box();
        const grip = await middle(tab, `document.querySelector('[data-open-artifacts-scale-grip="nw"]')`);
        // Pulled out by half the width: twice as large less half, about the bottom-right corner.
        await tab.dragMouse(grip, [grip[0] - (right - left) / 2, grip[1] - (bottom - top) / 2]);
        assert.ok(await tab.waitFor(`${scaleField}?.value === '150%'`), await tab.evaluate(`${scaleField}?.value`));
        const [l2, t2, r2, b2] = await box();
        assert.ok(Math.abs(r2 - right) < 1.5 && Math.abs(b2 - bottom) < 1.5, `the far corner moved: ${[right, bottom]} → ${[r2, b2]}`);
        assert.ok(l2 < left - 10 && t2 < top - 10);
        assert.equal(shapes(), SHAPES, 'the drag was written before the scale was kept');
        assert.equal(await tab.evaluate(`document.activeElement === ${scaleField}`), true, 'the drag took the focus from the field');
        await tab.press('Enter');
        const grown = SHAPES.replace('left:200px;top:200px;width:400px;height:300px', 'left:0px;top:50px;width:600px;height:450px');
        assert.ok(await until(() => shapes() === grown), shapes());
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('keeps the Scale strip where it appeared while the selection grows, and centers the format strip again after', async () => {
      const tab = await openDeck();
      const off = `(() => { const s = ${strip}.getBoundingClientRect(), c = (${caption}).getBoundingClientRect(); return s.left + s.width / 2 - (c.left + c.width / 2); })()`;
      const stripBox = `(() => { const s = ${strip}.getBoundingClientRect(); return [Math.round(s.left + s.width / 2), Math.round(s.top)]; })()`;
      try {
        await tab.click(...(await middle(tab, caption)));
        assert.ok(await tab.waitFor(`${selectedCount} === 1`));
        await propertiesKey(tab);
        assert.ok(await tab.waitFor(`${strip} && Math.abs(${off}) <= 1`, 4000), 'no format strip centered over the caption');
        await scaleKeyPress(tab);
        assert.ok(await tab.waitFor(`document.activeElement === ${scaleField}`));
        await pause(200);
        const before = await tab.evaluate(stripBox);
        // Only the bottom-right grip for an element whose top-left stays put is checked elsewhere; here: no table buttons, no resize.
        const captionWidth = await width(tab, caption);
        await tab.type('120');
        assert.ok(await tab.waitFor(`(${caption}).getBoundingClientRect().width > ${captionWidth} + 20`), 'the caption did not grow');
        await pause(300);
        assert.deepEqual(await tab.evaluate(stripBox), before, 'the Scale strip moved with the preview');
        await tab.press('Escape');
        assert.ok(await tab.waitFor(`!${scaleOn} && ${strip} && Math.abs(${off}) <= 1`, 2000), `the strip stayed ${await tab.evaluate(off)}px off the caption's middle`);
        assert.equal(shapes(), SHAPES);
        assert.deepEqual(tab.problems, []);
      } finally {
        await forgetView(tab);
        await tab.close();
      }
    });

    it('measures from the selection to the hovered element while Alt is held, with the format strip faded', async () => {
      const tab = await openDeck();
      const distances = `[...document.querySelectorAll('[data-open-artifacts-distance]')].map(el => el.getAttribute('data-open-artifacts-distance'))`;
      try {
        await tab.click(...(await middle(tab, caption)));
        assert.ok(await tab.waitFor(`${selectedCount} === 1`));
        await propertiesKey(tab);
        assert.ok(await tab.waitFor(strip), 'no format strip over the caption');
        assert.equal(await tab.evaluate(`${distances}.length`), 0);
        const [x, y] = await middle(tab, back);
        await alt(tab, true);
        await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers: 1 });
        assert.ok(await tab.waitFor(`${distances}.length > 0`), 'no distances with Alt held over another element');
        const values = await tab.evaluate(distances);
        assert.ok(values.every(value => /^\d+$/.test(value)), values.join());
        assert.ok(await tab.waitFor(`${strip}?.hasAttribute('data-measuring') && getComputedStyle(${strip}).opacity === '0'`), 'the strip does not step aside');
        await alt(tab, false);
        assert.ok(await tab.waitFor(`${distances}.length === 0 && !${strip}?.hasAttribute('data-measuring')`), 'the distances stay after Alt is let go');
        assert.deepEqual(tab.problems, []);
      } finally {
        await forgetView(tab);
        await tab.close();
      }
    });

    it('links the words selected while typing with ⌘K, and gives the text the focus back', async () => {
      const tab = await openDeck();
      try {
        assert.ok(await tab.waitFor(`document.querySelector('[data-open-artifacts-properties]')`));
        await tab.clickTimes(...(await middle(tab, caption)), 2);
        assert.ok(await tab.waitFor('document.activeElement?.isContentEditable'));
        const pick = (word, collapse = false) => tab.evaluate(`(() => {
          const walker = document.createTreeWalker(document.activeElement, NodeFilter.SHOW_TEXT);
          for (let text = walker.nextNode(); text; text = walker.nextNode()) {
            const at = text.data.indexOf(${JSON.stringify(word)});
            if (at < 0) continue;
            const range = document.createRange();
            range.setStart(text, at);
            range.setEnd(text, ${collapse} ? at : at + ${word.length});
            getSelection().removeAllRanges();
            getSelection().addRange(range);
            return true;
          }
          return false;
        })()`);
        const linkKey = () => chord(tab, 'k', 'KeyK', 75, { mod: true, mac });
        const field = `document.activeElement?.getAttribute('aria-label') === 'Link URL'`;
        assert.ok(await pick('Caption'));
        await linkKey();
        assert.ok(await tab.waitFor(field), '⌘K did not open the link field');
        await tab.type('https://example.com/caption');
        await tab.press('Enter');
        assert.ok(await tab.waitFor(`document.activeElement?.isContentEditable && !document.querySelector('input[aria-label="Link URL"]')`), 'the text did not get the focus back');
        // Escape closes the field and returns to the text as well.
        assert.ok(await pick('text'));
        await linkKey();
        assert.ok(await tab.waitFor(field));
        await tab.press('Escape');
        assert.ok(await tab.waitFor(`document.activeElement?.isContentEditable && !document.querySelector('input[aria-label="Link URL"]')`), 'Escape did not give the text the focus back');
        // With only a caret there is nothing to link.
        assert.ok(await pick('text', true));
        await linkKey();
        await pause(500);
        assert.equal(await tab.evaluate(`Boolean(document.querySelector('input[aria-label="Link URL"]'))`), false, '⌘K opened the link field for a caret');
        assert.ok(await tab.evaluate('document.activeElement?.isContentEditable'));
        await tab.press('Escape');
        assert.ok(await until(() => shapes().includes('<a href="https://example.com/caption">Caption</a> text<')), shapes());
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('names the table cell a comment is dropped on, with its words', async () => {
      const thread = await commentOn(deckPublic, 'grid', '[data-open-artifacts-cell="1:0"]', 'Check this cell');
      assert.match(thread.label, /Row 2, column 1/, thread.label);
      assert.match(thread.label, /A2/, thread.label);
      assert.deepEqual(thread.location?.cell, { row: 2, column: 1 }, JSON.stringify(thread.location));
      assert.deepEqual(JSON.parse(thread.anchor).cell, [1, 0], thread.anchor);
    });

    it('keeps the focus on the page when a banner goes or the find bar closes', async () => {
      const first = await openDeck();
      // Unsaved changes from an earlier visit: the next one offers them back.
      await first.evaluate(`localStorage.setItem('open-artifacts-slides:recovery:' + location.pathname, ${JSON.stringify(JSON.stringify({ at: Date.now(), slides: { shapes: SHAPES.replace('Caption text', 'Unsaved caption') } }))})`);
      await first.close();
      const tab = await openDeck();
      const forgetRecovery = () => tab.evaluate(`localStorage.removeItem('open-artifacts-slides:recovery:' + location.pathname)`).catch(() => {});
      try {
        const discard = `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Discard')`;
        assert.ok(await tab.waitFor(discard), 'no banner offering the unsaved changes');
        await tab.click(...(await middle(tab, discard)));
        assert.ok(await tab.waitFor(`!(${discard})`));
        const onPage = `document.activeElement && document.activeElement !== document.body && document.activeElement !== document.documentElement`;
        assert.ok(await tab.waitFor(onPage, 2000), 'the focus fell to the page after Discard');
        for (const close of ['key', 'button']) {
          await chord(tab, 'f', 'KeyF', 70, { mod: true, mac });
          assert.ok(await tab.waitFor(`document.activeElement?.getAttribute('aria-label') === 'Find in presentation'`));
          if (close === 'key') await tab.press('Escape');
          else await tab.evaluate(`document.querySelector('[role="search"] button[aria-label="Close"]').click()`);
          assert.ok(await tab.waitFor(`!document.querySelector('[role="search"]')`));
          assert.ok(await tab.waitFor(onPage, 2000), `the focus fell to the page after the find bar closed by ${close}`);
        }
        assert.equal(shapes(), SHAPES);
        assert.deepEqual(tab.problems, []);
      } finally {
        await forgetRecovery();
        await tab.close();
      }
    });

    it('holds each collapsible properties heading around its button, and keeps the focus in the panel when a removed shadow takes its row', async () => {
      const shadowed = SHAPES.replace('background:#cc3333"', 'background:#cc3333;box-shadow:0px 4px 12px rgba(0,0,0,0.25)"');
      const tab = await openDeck('shapes', shadowed);
      try {
        await selectBack(tab);
        assert.ok(await tab.waitFor(`document.querySelector('[data-open-artifacts-properties] h3 > button[aria-expanded]')`), 'no heading holds a section button');
        const remove = `document.querySelector('[data-open-artifacts-properties] button[aria-label^="Remove"][aria-label$="shadow"]')`;
        assert.ok(await tab.waitFor(remove), 'no button removes the shadow');
        await tab.evaluate(`${remove}.focus()`);
        await tab.press('Enter');
        assert.ok(await until(() => !shapes().includes('box-shadow')), shapes());
        assert.ok(await tab.waitFor(`!${remove}`));
        assert.ok(await tab.waitFor(`document.activeElement !== document.body && document.activeElement?.closest('[data-open-artifacts-properties]')`, 2000),
          `the focus went to ${await tab.evaluate('document.activeElement?.outerHTML.slice(0, 120)')}`);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });
  });

  describe('videos on a slide', { skip: browserSkip }, () => {
    let deck, deckUrl;
    const present = id => `document.querySelector('[data-open-artifacts-mode="present"][data-open-artifacts-slide="${id}"]')`;
    const presenting = `document.querySelector('[aria-label="Presentation"]')`;
    /** The middle of `element` once it has stopped moving (the presentation eases in) and a click there reaches it. */
    const steadyMiddle = async (tab, element) => {
      assert.ok(await tab.waitFor(`(() => {
        const el = ${element};
        if (!el) return false;
        const r = el.getBoundingClientRect();
        const at = [Math.round(r.x), Math.round(r.y), Math.round(r.width)].join();
        const steady = window.__steady === at;
        window.__steady = at;
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return steady && (hit === el || el.contains(hit));
      })()`), 'the element never settled where a click reaches it');
      return middle(tab, element);
    };

    before(async () => {
      deck = tmpDir('slides-videos');
      fs.mkdirSync(path.join(deck, 'project/slides'), { recursive: true });
      // A short silent WebM, recorded in the browser (the suite needs no ffmpeg), and a still for the hosted video.
      const bytes = await sampleVideo();
      const media = tmpDir('slides-videos-media');
      fs.writeFileSync(path.join(media, 'clip.webm'), bytes);
      fs.writeFileSync(path.join(media, 'still.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#336"/></svg>');
      const uploaded = await run.run(['upload', deck, path.join(media, 'clip.webm'), path.join(media, 'still.svg')]);
      assert.equal(uploaded.code, 0, uploaded.stdout + uploaded.stderr);
      const [clip, still] = uploaded.stdout.trim().split('\n').map(line => line.split('\t')[0]);
      fs.writeFileSync(path.join(deck, 'project/deck.json'), JSON.stringify({
        v: 5, lists: 'css', title: 'Videos', order: ['clip', 'wait', 'link'], cover: 'clip',
        createdOnFiles: { v: 1, at: '2026-11-15T00:00:00Z' }, sections: {}, faces: {}, designSystems: [],
      }));
      fs.writeFileSync(path.join(deck, 'project/slides/clip.html'), `<section id="clip" style="background:#ffffff"><img id="up" data-video="${clip}" alt="A clip" style="position:absolute;left:480px;top:240px;width:960px;height:540px"></section>`);
      fs.writeFileSync(path.join(deck, 'project/slides/wait.html'), `<section id="wait" style="background:#ffffff"><img id="held" data-video="${clip}" data-video-start="click" alt="A clip that waits" style="position:absolute;left:480px;top:240px;width:960px;height:540px"></section>`);
      fs.writeFileSync(path.join(deck, 'project/slides/link.html'), `<section id="link" style="background:#ffffff"><img id="yt" src="${still}" data-video-youtube="M7lc1UVf-VE" alt="A hosted video" style="position:absolute;left:480px;top:240px;width:960px;height:540px"></section>`);
      deckUrl = new URL('index.html', (await run.json(['open', deck, '--json'])).url).href;
    });

    it('marks a video with a play sign on the stage and in the rail, and presents an uploaded clip with its play button and controls', async () => {
      const tab = await browser.load(`${deckUrl}#slide-~clip`, { ready: `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="clip"] [data-open-artifacts-path]')` });
      try {
        assert.ok(await tab.waitFor(`document.querySelector('[data-open-artifacts-mode="edit"] [data-open-artifacts-clip-sign=""] .open-artifacts-clip-button')`), 'no play sign over the clip on the stage');
        assert.ok(await tab.waitFor(`document.querySelectorAll('[data-open-artifacts-thumbs] [data-open-artifacts-clip-sign="small"]').length === 3`), 'no play sign on the videos in the rail');
        const mac = await tab.evaluate("navigator.platform.includes('Mac')");
        await tab.press('Enter', { meta: mac, ctrl: !mac });
        const clip = `${present('clip')}?.querySelector('video')`;
        assert.ok(await tab.waitFor(`${presenting} && ${clip} && !${clip}.paused && ${clip}.currentTime > 0`, 8000), 'the clip did not start with its slide');
        const controls = `${present('clip')}.querySelector('[data-open-artifacts-clip-controls]')`;
        const bar = `${controls}.querySelector('[role="group"][aria-label="Video"]')`;
        const labels = `[...${bar}.querySelectorAll('button')].map(b => b.getAttribute('aria-label'))`;
        assert.deepEqual(await tab.evaluate(labels), ['Restart', 'Pause', 'Unmute']);
        const playButton = `${present('clip')}.querySelector('button[aria-label="Play video"]')`;
        assert.equal(await tab.evaluate(`!!${playButton}`), false, 'the play button shows over a playing clip');
        // Moving over the clip shows the bar at its bottom-left.
        await tab.evaluate(`(() => {
          const control = ${bar}.querySelector('button[aria-label="Restart"]');
          control.focus();
          for (const [type, x] of [['pointerdown', 320], ['pointerup', 110]]) control.dispatchEvent(new PointerEvent(type, {
            isPrimary:true, pointerType:'touch', pointerId: 7, clientX:x, clientY:99, bubbles:true
          }));
        })()`);
        await tab.press('ArrowRight');
        await new Promise(resolve => setTimeout(resolve, 120));
        assert.ok(await tab.evaluate(`Boolean(${clip})`), 'video controls advanced the presentation');
        const [x, y] = await steadyMiddle(tab, controls);
        await tab.hover(x, y);
        assert.ok(await tab.waitFor(`${controls}.hasAttribute('data-awake') && getComputedStyle(${bar}).opacity === '1'`), 'moving over the clip did not show its bar');
        const video = await tab.evaluate(`(() => { const r = ${clip}.getBoundingClientRect(); return { left: r.left, bottom: r.bottom }; })()`);
        const placed = await tab.evaluate(`(() => { const r = ${bar}.getBoundingClientRect(); return { left: r.left, bottom: r.bottom }; })()`);
        assert.ok(placed.left - video.left < 80 && video.bottom - placed.bottom < 80, `the bar is not at the clip's bottom-left: ${JSON.stringify({ video, placed })}`);
        // A click on the clip pauses it (the slide stays) and brings up the play button, which plays it again.
        await tab.click(x, y);
        assert.ok(await tab.waitFor(`${clip}?.paused && ${playButton}`), 'a click did not pause the clip: ' + JSON.stringify(await tab.evaluate(`({
          hash: location.hash, paused: ${clip}?.paused, at: document.elementFromPoint(${x}, ${y})?.outerHTML.slice(0, 120), labels: ${present('clip')} && ${labels},
        })`)));
        assert.equal(await tab.evaluate(`!!${present('clip')} && location.hash.startsWith('#slide-~clip')`), true, 'a click on the clip turned the slide');
        assert.deepEqual(await tab.evaluate(labels), ['Restart', 'Play', 'Unmute']);
        await tab.click(...(await steadyMiddle(tab, playButton)));
        assert.ok(await tab.waitFor(`!${clip}.paused && !${playButton}`), 'the play button did not play the clip');
        await tab.evaluate(`${bar}.querySelector('button[aria-label="Unmute"]').click()`);
        assert.ok(await tab.waitFor(`!${clip}.muted && ${bar}.querySelector('button[aria-label="Mute"]')`), 'Unmute left the clip muted');
        await tab.press('Escape');
        assert.ok(await tab.waitFor(`!${presenting}`));
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('starts a clip that waits for a click on the forward step, and turns the slide on the step after', async () => {
      const tab = await browser.load(`${deckUrl}#slide-~wait`, { ready: `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="wait"] [data-open-artifacts-path]')` });
      try {
        const mac = await tab.evaluate("navigator.platform.includes('Mac')");
        await tab.press('Enter', { meta: mac, ctrl: !mac });
        const clip = `${present('wait')}?.querySelector('video')`;
        const playButton = `${present('wait')}?.querySelector('button[aria-label="Play video"]')`;
        assert.ok(await tab.waitFor(`${presenting} && ${playButton}`), 'the clip did not wait for its click');
        assert.equal(await tab.evaluate(`!${clip} || ${clip}.paused`), true, 'the clip started by itself');
        await tab.press('ArrowRight');
        assert.ok(await tab.waitFor(`${clip} && !${clip}.paused && ${clip}.currentTime > 0`, 8000), 'the forward step did not start the clip');
        assert.equal(await tab.evaluate(`!!${present('wait')}`), true, 'the forward step turned the slide');
        await tab.press('ArrowRight');
        assert.ok(await tab.waitFor(`!!${present('link')}`), 'the step after did not turn the slide');
        await tab.press('Escape');
        assert.ok(await tab.waitFor(`!${presenting}`));
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('presents a hosted video as its still and a play button, and loads the player, playing, with the page origin as referrer once clicked', async () => {
      const tab = await browser.load(`${deckUrl}#slide-~link`, { ready: `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="link"] [data-open-artifacts-path]')` });
      try {
        // The player itself is not loaded here: the frame is noted and emptied as it is added.
        await tab.evaluate(`window.players = []; new MutationObserver(() => {
          for (const frame of document.querySelectorAll('iframe[src*="youtube"]')) {
            window.players.push({ src: frame.src, referrerPolicy: frame.referrerPolicy, inPresenter: !!frame.closest('[aria-label="Presentation"]') });
            frame.src = 'about:blank';
          }
        }).observe(document.body, { childList: true, subtree: true })`);
        const mac = await tab.evaluate("navigator.platform.includes('Mac')");
        await tab.press('Enter', { meta: mac, ctrl: !mac });
        const playButton = `${present('link')}?.querySelector('button[aria-label="Play video"]')`;
        assert.ok(await tab.waitFor(`${presenting} && ${playButton} && ${present('link')}.querySelector('img')?.complete`), 'no still and play button while presenting');
        assert.equal(await tab.evaluate(`window.players.length`), 0, 'the player loaded before the play button was pressed');
        await tab.click(...(await steadyMiddle(tab, playButton)));
        assert.ok(await tab.waitFor(`window.players.length === 1`), 'the play button loaded no player');
        const [player] = await tab.evaluate(`window.players`);
        assert.equal(player.referrerPolicy, 'strict-origin-when-cross-origin');
        assert.equal(player.inPresenter, true);
        assert.match(player.src, /^https:\/\/www\.youtube-nocookie\.com\/embed\/M7lc1UVf-VE\?.*\bautoplay=1\b/);
        assert.equal(await tab.evaluate(`!!${present('link')} && location.hash.startsWith('#slide-~link')`), true, 'pressing play turned the slide');
        await tab.press('Escape');
        assert.ok(await tab.waitFor(`!${presenting}`));
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });
  });

  // Last, after the tests on the main deck: this opens a deck of its own on the same server and writes into it.
  it('warns in the PDF options while the deck is still being written, and says when every slide is in', { skip: browserSkip }, async () => {
    const deck = tmpDir('slides-writing');
    fs.mkdirSync(path.join(deck, 'project', 'slides'), { recursive: true });
    fs.writeFileSync(path.join(deck, 'project', 'deck.json'), JSON.stringify({
      v: 5, lists: 'css', title: 'Half written', order: ['first', 'second'], createdOnFiles: { v: 1, at: '2026-11-26T00:00:00Z' },
      sections: {}, faces: {}, designSystems: [],
    }));
    const slideFile = id => path.join(deck, 'project', 'slides', id + '.html');
    fs.writeFileSync(slideFile('first'), '<section id="first"><h1>First</h1></section>');
    const { url: deckPublic } = await run.json(['open', deck, '--json']);
    const shell = await browser.load(deckPublic + '#slide-~first', { ready: `document.querySelector('[data-comments-button]')` });
    try {
      // A file changed on disk: the agent is at work, and the outline still lists a slide it has not written.
      fs.writeFileSync(slideFile('first'), '<section id="first"><h1>First slide</h1></section>');
      assert.ok(await shell.waitFor(`document.querySelector('[data-open-artifacts-mode="edit"] h1')?.textContent === 'First slide'`));
      await chooseExport('PDF', shell);
      const warning = `document.querySelector('[role="dialog"] [data-testid="slides-download-warning"]')`;
      const buttons = `[...document.querySelectorAll('[role="dialog"] button')].map(b => b.textContent.trim())`;
      assert.ok(await shell.waitFor(`${warning}?.textContent.includes('1 of 2')`), 'no warning that a slide is missing');
      assert.ok(await shell.waitFor(`${buttons}.includes('Download anyway') && !${buttons}.includes('Download')`));
      assert.ok(await shell.waitFor(`document.activeElement?.closest('[role="dialog"]') && document.activeElement.textContent.trim() === 'Cancel'`), 'the dialog does not open on Cancel');
      fs.writeFileSync(slideFile('second'), '<section id="second"><h1>Second</h1></section>');
      const status = `document.querySelector('[role="dialog"] [data-testid="slides-download-warning-status"]')`;
      assert.ok(await shell.waitFor(`${status}?.textContent.includes('All the slides have arrived now') && ${warning}?.textContent.includes('All the slides have arrived now')`), 'the dialog does not say the warning is gone');
      assert.ok(await shell.waitFor(`${buttons}.includes('Download')`));
      await shell.evaluateAll(`[...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === 'Cancel')?.click()`);
      assert.deepEqual(shell.problems, []);
    } finally {
      // Not stopped: the deck under test shares its server (the suite stops it at the end).
      await shell.close();
    }
  });

  /** A source deck of its own whose sheet numbers its pages ("Page N" at the foot of each slide), with `written` on disk. */
  function numberedDeck(label, order, written) {
    const deck = tmpDir(label);
    const project = path.join(deck, 'project');
    fs.mkdirSync(path.join(project, 'slides'), { recursive: true });
    fs.writeFileSync(path.join(project, 'deck.json'), JSON.stringify({
      v: 5, lists: 'css', title: 'Numbered', order,
      format: { v: 1, shared: ['project/deck.css'] }, createdOnFiles: { v: 1, at: '2026-11-27T00:00:00Z' },
      sections: {}, faces: {}, designSystems: [],
    }));
    fs.writeFileSync(path.join(project, 'deck.css'), 'section { counter-increment: page; padding: 96px; } .folio { position: absolute; right: 96px; bottom: 64px; } .folio::after { content: "Page " counter(page); }');
    const slideFile = id => path.join(project, 'slides', id + '.html');
    const slideHtml = (id, title = `Slide ${id}`) => `<section id="${id}"><h1>${title}</h1><div class="folio"></div></section>`;
    const write = id => fs.writeFileSync(slideFile(id), slideHtml(id));
    for (const id of written) write(id);
    return { deck, slideFile, slideHtml, write, order: () => JSON.parse(fs.readFileSync(path.join(project, 'deck.json'), 'utf8')).order };
  }
  /** The page number each slide of the rail shows, in rail order: `one:1 two:2`. */
  const railNumbers = `[...document.querySelectorAll('${rail}')].map(item => { const slide = item.querySelector('[data-open-artifacts-slide]') ?? item; return (slide.getAttribute('data-open-artifacts-slide') ?? '?') + ':' + (/Page (\\d+)/.exec(slide.textContent)?.[1] ?? '-'); }).join(' ')`;
  const showsNumbers = async (tab, expected, why) => assert.ok(await tab.waitFor(`${railNumbers} === ${JSON.stringify(expected)}`, 15000), `${why}: ${(await tab.evaluateAll(railNumbers)).find(Boolean)}`);
  /** Picks `label` from the menu of the rail's slide `at`. */
  const railMenu = async (tab, at, label) => {
    await tab.rightClick(...(await middle(tab, `document.querySelectorAll('${rail}')[${at}]`)));
    assert.ok(await tab.waitFor(menuItem(label)), `the slide's menu has no ${label}`);
    await tab.evaluate(`${menuItem(label)}.click()`);
  };
  const synced = `document.querySelector('button[aria-label="All changes synced"]')`;

  it('numbers the pages of slides that arrive while the deck is open by their place in the order', { skip: browserSkip }, async () => {
    // The outline lists four slides; one is written. The agent writes the others into the open page, one out of
    // order, then deletes the first.
    const { deck, slideFile, slideHtml, write, order } = numberedDeck('slides-numbering', ['one', 'two', 'three', 'four'], ['one']);
    const { url: deckPublic } = await run.json(['open', deck, '--json']);
    const deckUrl = new URL('index.html', deckPublic).href;
    const tab = await browser.load(deckUrl, { ready: `document.querySelectorAll('${rail}').length === 1` });
    try {
      await showsNumbers(tab, 'one:1', 'the slide that was there');
      write('two');
      await showsNumbers(tab, 'one:1 two:2', 'a slide written into the open page');
      // Out of order: among the slides there are, it is the third page, until the one before it comes.
      write('four');
      await showsNumbers(tab, 'one:1 two:2 four:3', 'a slide written ahead of the one before it');
      write('three');
      await showsNumbers(tab, 'one:1 two:2 three:3 four:4', 'the slide after one that came late');
      // The stage shows the number too.
      await tab.evaluate(`location.hash = '#slide-~four'`);
      assert.ok(await tab.waitFor(`document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="four"]')?.textContent.includes('Page 4')`), 'the stage shows another number');
      fs.rmSync(slideFile('one'));
      await showsNumbers(tab, 'two:1 three:2 four:3', 'the slides after one that was deleted');
      // A page that loads the deck whole reads the same numbers, and nothing was written back.
      const whole = await browser.load(deckUrl, { ready: `document.querySelectorAll('${rail}').length === 3` });
      try {
        await showsNumbers(whole, 'two:1 three:2 four:3', 'the deck loaded whole');
      } finally {
        await whole.close();
      }
      for (const id of ['two', 'three', 'four']) assert.equal(fs.readFileSync(slideFile(id), 'utf8'), slideHtml(id), `${id}.html was rewritten`);
      assert.deepEqual(order(), ['one', 'two', 'three', 'four']);
      assert.deepEqual(tab.problems, []);
    } finally {
      // Not stopped: the deck under test shares its server (the suite stops it at the end).
      await tab.close();
    }
  });

  it('renumbers the pages when a slide is moved or deleted in the editor, and takes each step back on undo', { skip: browserSkip }, async () => {
    const { deck, slideFile, slideHtml, order } = numberedDeck('slides-renumbering', ['one', 'two', 'three'], ['one', 'two', 'three']);
    const { url: deckPublic } = await run.json(['open', deck, '--json']);
    const tab = await browser.load(new URL('index.html', deckPublic).href + '#slide-~three', { ready: `document.querySelectorAll('${rail}').length === 3` });
    const stage = id => `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="${id}"]')`;
    const text = id => fs.readFileSync(slideFile(id), 'utf8');
    try {
      await showsNumbers(tab, 'one:1 two:2 three:3', 'the deck as written');
      const mac = await tab.evaluate("navigator.platform.includes('Mac')");
      const undo = () => tab.press('z', { meta: mac, ctrl: !mac });
      // An edit first, so there is a step behind the move: the third slide's title, saved into its own markup.
      assert.ok(await tab.waitFor(`${stage('three')}?.querySelector('h1')`));
      const [x, y] = await tab.evaluate(`(() => { const box = ${stage('three')}.querySelector('h1').getBoundingClientRect(); return [box.x + 24, box.y + box.height / 2]; })()`);
      await tab.clickTimes(x, y, 2);
      assert.ok(await tab.waitFor(`document.activeElement?.isContentEditable`));
      await tab.press('a', { meta: mac, ctrl: !mac, commands: ['selectAll'] });
      await tab.type('Third');
      await tab.press('Escape');
      assert.ok(await until(() => text('three') === slideHtml('three', 'Third')), text('three'));

      // Moved up from its menu: it is page 2 and the slide it passed page 3, in the rail and on the stage.
      await railMenu(tab, 2, 'Move up');
      await showsNumbers(tab, 'one:1 three:2 two:3', 'after Move up');
      assert.ok(await tab.waitFor(`${stage('three')}?.textContent.includes('Page 2')`), 'the stage kept the old number');
      assert.ok(await until(() => order().join() === 'one,three,two'), `deck.json: ${order()}`);
      // Only the order was saved: a new number is not a change to a slide's file.
      assert.equal(text('three'), slideHtml('three', 'Third'));
      assert.equal(text('two'), slideHtml('two'));

      // Undo takes the move back, then the edit, with no warning that someone else changed the slide in between.
      await undo();
      await showsNumbers(tab, 'one:1 two:2 three:3', 'after undoing the move');
      assert.ok(await until(() => order().join() === 'one,two,three'), `deck.json: ${order()}`);
      await undo();
      assert.ok(await until(() => text('three') === slideHtml('three')), `the edit was not undone, or the slide was saved flat: ${text('three')}`);
      await showsNumbers(tab, 'one:1 two:2 three:3', 'after undoing the edit');

      // Deleted from its menu: the slides after it move up a page; undo brings it and their numbers back.
      await railMenu(tab, 0, 'Delete');
      await showsNumbers(tab, 'two:1 three:2', 'after deleting the first slide');
      assert.ok(await until(() => !fs.existsSync(slideFile('one'))), 'one.html is still there');
      // Whether or not the save has come back by now, the file comes back as it was written.
      await undo();
      await showsNumbers(tab, 'one:1 two:2 three:3', 'after undoing the delete');
      assert.ok(await until(() => fs.existsSync(slideFile('one')) && text('one') === slideHtml('one')), `one.html did not come back as it was: ${fs.existsSync(slideFile('one')) ? text('one') : 'no file'}`);
      assert.equal(text('two'), slideHtml('two'));
      assert.equal(text('three'), slideHtml('three'));
      assert.deepEqual(tab.problems, []);
    } finally {
      // Not stopped: the deck under test shares its server (the suite stops it at the end).
      await tab.close();
    }
  });

  it('writes a slide back as its file was when its delete is undone after the save', { skip: browserSkip }, async () => {
    const { deck, slideFile, slideHtml, order } = numberedDeck('slides-undo-delete', ['one', 'two', 'three'], ['one', 'two', 'three']);
    const { url: deckPublic } = await run.json(['open', deck, '--json']);
    const deckUrl = new URL('index.html', deckPublic).href;
    const tab = await browser.load(deckUrl, { ready: `document.querySelectorAll('${rail}').length === 3` });
    const file = id => (fs.existsSync(slideFile(id)) ? fs.readFileSync(slideFile(id), 'utf8') : null);
    try {
      await showsNumbers(tab, 'one:1 two:2 three:3', 'the deck as written');
      const mac = await tab.evaluate("navigator.platform.includes('Mac')");
      await railMenu(tab, 1, 'Delete');
      await showsNumbers(tab, 'one:1 three:2', 'after deleting the second slide');
      assert.ok(await until(() => file('two') === null && order().join() === 'one,three'), `the delete was not saved: ${order()}`);
      assert.ok(await tab.waitFor(synced), 'the delete never finished saving');

      // Undo: the file is the one that was deleted, classes and all, with no page number written into it.
      await tab.press('z', { meta: mac, ctrl: !mac });
      await showsNumbers(tab, 'one:1 two:2 three:3', 'after undoing the delete');
      assert.ok(await until(() => file('two') === slideHtml('two')), `two.html did not come back as it was: ${file('two') ?? 'no file'}`);
      assert.ok(await until(() => order().join() === 'one,two,three'), `deck.json: ${order()}`);
      assert.ok(await tab.waitFor(synced), 'the undo never finished saving');

      // Redo deletes the file again, and a second undo brings the same file back.
      await tab.press('z', { meta: mac, ctrl: !mac, shift: true });
      await showsNumbers(tab, 'one:1 three:2', 'after redoing the delete');
      assert.ok(await until(() => file('two') === null), 'two.html is still there after the redo');
      assert.ok(await tab.waitFor(synced), 'the redo never finished saving');
      await tab.press('z', { meta: mac, ctrl: !mac });
      await showsNumbers(tab, 'one:1 two:2 three:3', 'after the second undo');
      assert.ok(await until(() => file('two') === slideHtml('two')), `two.html did not come back as it was the second time: ${file('two') ?? 'no file'}`);
      assert.equal(file('one'), slideHtml('one'));
      assert.equal(file('three'), slideHtml('three'));

      // A page that loads the deck whole shows the three slides.
      assert.ok(await tab.waitFor(synced), 'the second undo never finished saving');
      const whole = await browser.load(deckUrl, { ready: `document.querySelectorAll('${rail}').length === 3` });
      try {
        await showsNumbers(whole, 'one:1 two:2 three:3', 'the deck loaded whole');
      } finally {
        await whole.close();
      }
      assert.deepEqual(tab.problems, []);
    } finally {
      // Not stopped: the deck under test shares its server (the suite stops it at the end).
      await tab.close();
    }
  });

  it('writes a slide back when its delete is undone while the save is on its way', { skip: browserSkip }, async () => {
    const { deck, slideFile, slideHtml, order } = numberedDeck('slides-undo-delete-on-its-way', ['one', 'two', 'three'], ['one', 'two', 'three']);
    const { url: deckPublic } = await run.json(['open', deck, '--json']);
    const deckUrl = new URL('index.html', deckPublic).href;
    const tab = await browser.load(deckUrl, { ready: `document.querySelectorAll('${rail}').length === 3` });
    const file = id => (fs.existsSync(slideFile(id)) ? fs.readFileSync(slideFile(id), 'utf8') : null);
    try {
      await showsNumbers(tab, 'one:1 two:2 three:3', 'the deck as written');
      const mac = await tab.evaluate("navigator.platform.includes('Mac')");
      // The host's answer to a save is held back from the page until the test lets it through.
      await tab.evaluate(`(() => {
        const send = window.fetch;
        window.heldSaves = [];
        window.holdSaves = true;
        window.fetch = async (...args) => {
          const response = await send(...args);
          if (window.holdSaves && String(args[0]?.url ?? args[0]).includes('_api/publish')) await new Promise(resolve => window.heldSaves.push(resolve));
          return response;
        };
      })()`);
      await railMenu(tab, 0, 'Delete');
      await showsNumbers(tab, 'two:1 three:2', 'after deleting the first slide');
      // The host has deleted the file; the page has not heard so yet.
      assert.ok(await until(() => file('one') === null), 'one.html is still there');
      assert.ok(await tab.waitFor(`window.heldSaves.length === 1`), 'the save was not held');
      await tab.press('z', { meta: mac, ctrl: !mac });
      await showsNumbers(tab, 'one:1 two:2 three:3', 'after undoing the delete');
      assert.equal(file('one'), null);
      await tab.evaluate(`(() => { window.holdSaves = false; for (const answer of window.heldSaves.splice(0)) answer(); })()`);

      // The slide stays, and its file is written again as it was.
      assert.ok(await until(() => file('one') === slideHtml('one')), `one.html did not come back as it was: ${file('one') ?? 'no file'}`);
      assert.ok(await until(() => order().join() === 'one,two,three'), `deck.json: ${order()}`);
      assert.ok(await tab.waitFor(synced), 'the undo never finished saving');
      await showsNumbers(tab, 'one:1 two:2 three:3', 'after the save');
      assert.equal(file('two'), slideHtml('two'));
      assert.equal(file('three'), slideHtml('three'));
      // A page that loads the deck whole shows the three slides.
      const whole = await browser.load(deckUrl, { ready: `document.querySelectorAll('${rail}').length === 3` });
      try {
        await showsNumbers(whole, 'one:1 two:2 three:3', 'the deck loaded whole');
      } finally {
        await whole.close();
      }
      assert.deepEqual(tab.problems, []);
    } finally {
      // Not stopped: the deck under test shares its server (the suite stops it at the end).
      await tab.close();
    }
  });

  it('keeps each element on its own tag when it is edited or undone after a save that moved elements in the file', { skip: browserSkip }, async () => {
    // A source deck whose boxes take their size and first colour from deck.css. Each save after a restack or a delete
    // moves the elements in the file; the next edit must still land on the element it was made on.
    const deck = tmpDir('slides-edit-after-save');
    const project = path.join(deck, 'project');
    fs.mkdirSync(path.join(project, 'slides'), { recursive: true });
    fs.writeFileSync(path.join(project, 'deck.json'), JSON.stringify({
      v: 5, lists: 'css', title: 'Boxes', order: ['boxes'],
      format: { v: 1, shared: ['project/deck.css'] }, createdOnFiles: { v: 1, at: '2026-11-27T00:00:00Z' },
      sections: {}, faces: {}, designSystems: [],
    }));
    fs.writeFileSync(path.join(project, 'deck.css'), '.box { position: absolute; width: 300px; height: 200px; background: #2670a0; color: #fff; }');
    const slideFile = path.join(project, 'slides', 'boxes.html');
    const written = '<section id="boxes"><div class="box" style="left:200px;top:300px">One</div><div class="box" style="left:700px;top:500px;background:#a02670">Two</div>' +
      '<div class="box" style="left:1200px;top:300px;background:#26a070">Three</div></section>';
    fs.writeFileSync(slideFile, written);
    /** The boxes of the file in order: their tag, words and own style. */
    const boxes = () => [...fs.readFileSync(slideFile, 'utf8').matchAll(/<(\w+)( class="box")?(?: style="([^"]*)")?>(One|Two|Three)<\/\1>/g)].map(m => `${m[4]}:${m[1]}${m[2] ? '.box' : ''}|${m[3] ?? ''}`).join(' ');
    const { url: deckPublic } = await run.json(['open', deck, '--json']);
    const tab = await browser.load(new URL('index.html', deckPublic).href, { ready: `${stageNode(2)} !== null` });
    try {
      const mac = await tab.evaluate("navigator.platform.includes('Mac')");
      const select = async at => {
        await tab.press('Escape');
        await tab.click(...(await middle(tab, stageNode(at))));
        assert.ok(await tab.waitFor(`${selectedCount} === 1`), `box ${at} was not selected`);
      };
      const ONE = 'One:div.box|left:200px;top:300px';
      const TWO = 'Two:div.box|left:700px;top:500px;background:#a02670';
      const THREE = 'Three:div.box|left:1200px;top:300px;background:#26a070';
      // Back one layer, saved; forward again: the file is as it was. Before the fix, One took Two's tag and the
      // colour its class gives it was written inline.
      await select(1);
      await chord(tab, '[', 'BracketLeft', 219, { mod: true, mac });
      assert.ok(await until(() => boxes() === `${TWO} ${ONE} ${THREE}`), boxes());
      await chord(tab, ']', 'BracketRight', 221, { mod: true, mac });
      assert.ok(await until(() => boxes() === `${ONE} ${TWO} ${THREE}`), boxes());
      // One deleted, saved; Three nudged: it moves on its own tag. Before the fix, it was written as a <p> with
      // every style inline and no class.
      await select(0);
      await tab.press('Delete');
      assert.ok(await until(() => boxes() === `${TWO} ${THREE}`), boxes());
      await select(1);
      await tab.press('ArrowRight');
      const nudged = new RegExp(`^${TWO.replace(/[.|]/g, '\\$&')} Three:div\\.box\\|left:12(?!00)\\d\\dpx;top:300px;background:#26a070$`);
      assert.ok(await until(() => nudged.test(boxes())), boxes());
      // The nudge and the delete undone, both after their saves: One comes back on its own tag. Before the fix, it
      // came back as a <p> with every style inline and no class.
      await chord(tab, 'z', 'KeyZ', 90, { mod: true, mac });
      assert.ok(await until(() => boxes() === `${TWO} ${THREE}`), boxes());
      await chord(tab, 'z', 'KeyZ', 90, { mod: true, mac });
      assert.ok(await until(() => boxes() === `${ONE} ${TWO} ${THREE}`), boxes());
      assert.equal(fs.readFileSync(slideFile, 'utf8').replace(/\s*\n\s*/g, ''), written);
      assert.deepEqual(tab.problems, []);
    } finally {
      // Not stopped: the deck under test shares its server (the suite stops it at the end).
      await tab.close();
    }
  });

  // What changed on disk while the page's event stream was down reaches the open deck once it is back, with the
  // slide on the stage and its selection kept.
  it('catches up on slides changed on disk while its event stream was down, keeping the slide and the selection', { skip: browserSkip }, async () => {
    const deck = tmpDir('slides-gap');
    const project = path.join(deck, 'project');
    fs.mkdirSync(path.join(project, 'slides'), { recursive: true });
    const index = order => JSON.stringify({
      v: 5, lists: 'css', title: 'Gap', order,
      format: { v: 1, shared: ['project/deck.css'] }, createdOnFiles: { v: 1, at: '2026-11-27T00:00:00Z' },
      sections: {}, faces: {}, designSystems: [],
    });
    fs.writeFileSync(path.join(project, 'deck.json'), index(['one', 'two']));
    fs.writeFileSync(path.join(project, 'deck.css'), 'section { padding: 96px; } .box { position: absolute; left: 600px; top: 500px; width: 300px; height: 200px; background: #2670a0; }');
    const slideFile = id => path.join(project, 'slides', id + '.html');
    fs.writeFileSync(slideFile('one'), '<section id="one"><h1>First</h1><div class="box"></div></section>');
    fs.writeFileSync(slideFile('two'), '<section id="two"><h1>Second</h1></section>');
    const { url: deckPublic } = await run.json(['open', deck, '--json']);
    const tab = await browser.load(new URL('index.html', deckPublic).href, { ready: `document.querySelectorAll('${rail}').length === 2` });
    // Keep each WebSocket, and while `__holdStream` is set send new ones to a port nobody listens on, so the page
    // keeps trying to reconnect and hears nothing.
    const watch = `(() => {
      const Native = window.WebSocket;
      window.__streams = [];
      window.__holdStream = false;
      window.WebSocket = class extends Native {
        constructor(url, protocols) {
          super(window.__holdStream ? 'ws://127.0.0.1:9/' : url, protocols);
          window.__streams.push(this);
        }
      };
    })()`;
    const heading = `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="one"] h1')`;
    try {
      await tab.cdp('Page.addScriptToEvaluateOnNewDocument', { source: watch });
      await tab.cdp('Page.reload', {});
      assert.ok(await tab.waitFor(`document.querySelectorAll('${rail}').length === 2 && ${heading} !== null`, 15000), 'the deck loaded again');
      assert.ok(await tab.waitFor('window.__streams?.some(s => s.readyState === 1)', 15000), 'its event stream is open');
      await tab.click(...(await middle(tab, stageNode(1))));
      assert.ok(await tab.waitFor(`${selectedCount} === 1`), 'the box was not selected');

      await tab.evaluate('window.__holdStream = true; for (const s of window.__streams ?? []) s.close()');
      assert.ok(await until(async () => !(await tab.evaluate('window.__streams.some(s => s.readyState === 1)')), 5000));
      // The agent retitles the first slide and adds a third while the page hears nothing.
      fs.writeFileSync(slideFile('one'), '<section id="one"><h1>First, updated</h1><div class="box"></div></section>');
      fs.writeFileSync(slideFile('three'), '<section id="three"><h1>Third</h1></section>');
      fs.writeFileSync(path.join(project, 'deck.json'), index(['one', 'two', 'three']));
      await new Promise(resolve => setTimeout(resolve, 1500)); // the server's watcher has sent its events to no one
      assert.equal(await tab.evaluate(`${heading}?.textContent`), 'First', 'the page heard the change while its stream was down');

      await tab.evaluate('window.__holdStream = false');
      assert.ok(await tab.waitFor(`${heading}?.textContent === 'First, updated'`, 15000), 'the reconnected editor did not read the slide it missed');
      assert.ok(await tab.waitFor(`document.querySelectorAll('${rail}').length === 3`), 'nor the slide added meanwhile');
      assert.ok(await tab.waitFor(`${selectedCount} === 1`), 'the box is no longer selected');
      assert.equal(fs.readFileSync(slideFile('one'), 'utf8'), '<section id="one"><h1>First, updated</h1><div class="box"></div></section>', 'the page wrote over the change');
      assert.deepEqual(tab.problems, []);
    } finally {
      // Not stopped: the deck under test shares its server (the suite stops it at the end).
      await tab.close();
    }
  });

  describe('recovery and loading', { skip: browserSkip }, () => {
    const ONE = '<section id="one"><h1>First</h1></section>';
    const TWO = '<section id="two"><h1>Second</h1></section>';
    const THEIRS = '<section id="two"><h1>Second, changed by someone</h1></section>';
    const MINE = '<section id="two"><h1>Second, unsaved</h1></section>';
    let deck, deckUrl;
    const slideFile = id => path.join(deck, 'project/slides', id + '.html');
    const stashKey = `'open-artifacts-slides:recovery:' + location.pathname`;
    const banner = `[...document.querySelectorAll('[role="status"]')].find(el => /unsaved edits|unsaved changes/.test(el.textContent))`;
    /** The offer's sentence (the banner without its buttons). */
    const bannerText = `((${banner})?.querySelector(':scope > span.flex-1')?.textContent ?? '')`;
    const button = label => `[...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${JSON.stringify(label)})`;
    const onStage = `document.activeElement?.matches('[data-open-artifacts-stage]') === true`;

    before(async () => {
      deck = tmpDir('slides-recovery');
      fs.mkdirSync(path.join(deck, 'project/slides'), { recursive: true });
      fs.writeFileSync(path.join(deck, 'project/deck.json'), JSON.stringify({
        v: 5, lists: 'css', title: 'Recovery', order: ['one', 'two'], createdOnFiles: { v: 1, at: '2026-12-01T00:00:00Z' },
        sections: {}, faces: {}, designSystems: [],
      }));
      deckUrl = new URL('index.html', (await run.json(['open', deck, '--json'])).url).href;
    });

    /**
     * The deck in a tab of its own, its slides as given, with `stash` stored as an earlier visit's unsaved edits and
     * `script` run before the page's own (both are in place when the editor starts).
     */
    async function openDeck({ two = TWO, stash = null, script = '' } = {}) {
      fs.writeFileSync(slideFile('one'), ONE);
      fs.writeFileSync(slideFile('two'), two);
      const tab = await browser.load(deckUrl, { ready: `document.querySelectorAll('${rail}').length === 2` });
      const store = stash ? `localStorage.setItem(${stashKey}, ${JSON.stringify(JSON.stringify(stash))});` : `localStorage.removeItem(${stashKey});`;
      const loadedAt = await tab.evaluate('performance.timeOrigin');
      await tab.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `${store}${script}` });
      await tab.cdp('Page.reload', {});
      assert.ok(await tab.waitFor(`window === top && performance.timeOrigin !== ${loadedAt} && document.querySelectorAll('${rail}').length === 2 && document.querySelector('[data-open-artifacts-mode="edit"] h1')`, 15000), 'the reloaded deck did not draw');
      return tab;
    }
    const stashed = tab => tab.evaluate(`localStorage.getItem(${stashKey}) !== null`);

    it('shows the requested slide read-only while another page is loading', async () => {
      fs.writeFileSync(slideFile('one'), ONE);
      fs.writeFileSync(slideFile('two'), TWO);
      const tab = await browser.load(`${deckUrl}#slide-~two`, { ready: `document.querySelectorAll('${rail}').length === 2` });
      try {
        const script = `(() => {
          const native = fetch.bind(window);
          const pending = new Promise(done => { window.finishOpening = done; });
          window.fetch = async (input, init) => {
            const url = new URL(input.url ?? input, document.baseURI);
            if (url.searchParams.get('path') === 'project/slides/one.html') await pending;
            return native(input, init);
          };
        })()`;
        await tab.cdp('Page.addScriptToEvaluateOnNewDocument', { source: script });
        await tab.cdp('Page.reload', {});
        assert.ok(await tab.waitFor(`document.querySelector('[data-opening=preview] [inert] h1')?.textContent === 'Second'`, 9000));
        assert.equal(await tab.evaluate(`document.querySelector('[data-open-artifacts-stage]') === null`), true);
        await tab.evaluate('window.finishOpening()');
        assert.ok(await tab.waitFor(`document.querySelector('[data-open-artifacts-mode="edit"] h1')?.textContent === 'Second'`, 8000));
        assert.equal(await tab.evaluate(`document.querySelector('[data-opening]') === null`), true);
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('offers a late draft only after the previous tab closes and restores it in one undo step', async () => {
      const tab = await openDeck({});
      try {
        const key = await tab.evaluate(`(async () => {
          const locks = (await navigator.locks.query()).held;
          const id = (await window.openartifacts.use('artifact')).id;
          const current = locks.find(lock => lock.name.startsWith('open-artifacts-slides:drafts:' + encodeURIComponent(id) + ':')).name;
          const previous = current.slice(0, current.lastIndexOf(':') + 1) + 'previous';
          const opened = new Promise(resolve => {
            navigator.locks.request(previous, () => new Promise(done => { window.releasePrevious = done; resolve(); }));
          });
          await opened;
          localStorage.setItem(previous, JSON.stringify({ v: 1, at: Date.now(), slides: { two: ${JSON.stringify(MINE)} }, bases: { two: ${JSON.stringify(TWO)} } }));
          return previous;
        })()`);
        assert.equal(await tab.waitFor(`!!(${banner})`, 2400), false, 'the other tab still owns its draft');
        await tab.evaluate('releasePrevious()');
        assert.ok(await tab.waitFor(`${bannerText} === 'Restore your unsaved edits to slide 2?'`, 7000));
        await tab.click(...await middle(tab, button('Restore')));
        assert.ok(await until(() => fs.readFileSync(slideFile('two'), 'utf8').includes('Second, unsaved')));
        assert.equal(await tab.evaluate(`localStorage.getItem(${JSON.stringify(key)})`), null);
        const apple = await tab.evaluate("navigator.platform.includes('Mac')");
        await chord(tab, 'z', 'KeyZ', 90, { mod: true, mac: apple });
        assert.ok(await until(() => !fs.readFileSync(slideFile('two'), 'utf8').includes('Second, unsaved')));
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('keeps a new write to the same recovery slot after an older offer is discarded', async () => {
      const tab = await openDeck({ stash: { at: Date.now(), slides: { two: MINE } } });
      try {
        assert.ok(await tab.waitFor(`!!(${banner})`, 3000));
        const next = JSON.stringify({ at: Date.now(), slides: { two: THEIRS } });
        await tab.evaluate(`localStorage.setItem(${stashKey}, ${JSON.stringify(next)})`);
        await tab.click(...await middle(tab, button('Discard')));
        assert.ok(await tab.waitFor(`!(${banner})`, 3000));
        assert.equal(await tab.evaluate(`localStorage.getItem(${stashKey})`), next);
        assert.equal(fs.readFileSync(slideFile('two'), 'utf8'), TWO);
      } finally {
        await tab.evaluate(`localStorage.removeItem(${stashKey})`);
        await tab.close();
      }
    });

    const hostFailures = `(() => {
      const native = fetch.bind(window);
      window.attempts = 0;
      window.fetch = (input, init) => {
        const url = new URL(input.url ?? input, document.baseURI);
        if (url.pathname.endsWith('/_api/publish')) {
          window.attempts++;
          if (window.saveFailure) return Promise.resolve(new Response('{}', { status: window.saveFailure }));
        }
        if (window.readFailure && url.searchParams.get('path') === 'project/slides/one.html') {
          return Promise.resolve(new Response('{}', { status: window.readFailure }));
        }
        return native(input, init);
      };
    })();`;
    const messageOnScreen = words => `[...document.querySelectorAll('[role="status"]')].some(b => b.textContent.includes(${JSON.stringify(words)}))`;

    it('retries opening in place without losing the requested page', async () => {
      fs.writeFileSync(slideFile('one'), ONE);
      fs.writeFileSync(slideFile('two'), TWO);
      const tab = await browser.load(`${deckUrl}#slide-~two`, { ready: `document.querySelectorAll('${rail}').length === 2` });
      try {
        await tab.cdp('Page.addScriptToEvaluateOnNewDocument', { source: hostFailures + 'window.readFailure = 403;' });
        await tab.cdp('Page.reload', {});
        assert.ok(await tab.waitFor(`!!(${button('Try again')})`, 10_000));
        const start = await tab.evaluate('performance.timeOrigin');
        await tab.evaluate('window.readFailure = 0');
        await tab.click(...await middle(tab, button('Try again')));
        assert.ok(await tab.waitFor(`document.querySelector('[data-open-artifacts-mode="edit"] h1')?.textContent === 'Second'`, 9000));
        assert.equal(await tab.evaluate('performance.timeOrigin'), start);
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('leaves the previous slide visible during a failed refresh and retries it', async () => {
      const tab = await openDeck({ script: hostFailures });
      try {
        await tab.click(...await middle(tab, `document.querySelector('${rail}')`));
        assert.ok(await tab.waitFor(`document.querySelector('[data-open-artifacts-mode="edit"] h1')?.textContent === 'First'`));
        await tab.evaluate('window.readFailure = 503');
        fs.writeFileSync(slideFile('one'), ONE.replace('First', 'Revised first'));
        assert.ok(await tab.waitFor(messageOnScreen('Could not load recent changes'), 8000));
        assert.equal(await tab.evaluate(`document.querySelector('[data-open-artifacts-mode="edit"] h1')?.textContent`), 'First');
        await tab.evaluate('window.readFailure = 0');
        await tab.click(...await middle(tab, button('Retry loading')));
        assert.ok(await tab.waitFor(`document.querySelector('[data-open-artifacts-mode="edit"] h1')?.textContent === 'Revised first'`, 6000));
        assert.equal(await tab.evaluate(messageOnScreen('Could not load recent changes')), false);
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('keeps a rate limited change, pauses on a newer outline and saves after repair', async () => {
      const file = path.join(deck, 'project/deck.json');
      const original = fs.readFileSync(file, 'utf8');
      const tab = await openDeck({ script: hostFailures + 'window.saveFailure = 429;', stash: { at: Date.now(), slides: { two: MINE } } });
      try {
        assert.ok(await tab.waitFor(`!!(${button('Restore')})`, 5000));
        await tab.click(...await middle(tab, button('Restore')));
        assert.ok(await tab.waitFor(messageOnScreen('slow down'), 6000));
        assert.ok(await tab.evaluate(messageOnScreen('up to 3 days')));
        fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(original), v: 99 }));
        assert.ok(await tab.waitFor(messageOnScreen('newer version of Slides'), 7000));
        await tab.evaluate('window.saveFailure = 0');
        const attempts = await tab.evaluate('window.attempts');
        assert.equal(await tab.waitFor(`window.attempts > ${attempts}`, 4300), false);
        assert.equal(fs.readFileSync(slideFile('two'), 'utf8'), TWO);
        fs.writeFileSync(file, original);
        assert.ok(await until(() => fs.readFileSync(slideFile('two'), 'utf8').includes('Second, unsaved')));
        assert.equal(await tab.evaluate(messageOnScreen('newer version of Slides')), false);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
        if (fs.readFileSync(file, 'utf8') !== original) fs.writeFileSync(file, original);
      }
    });

    it('keeps the old recovery copy if storage fills up and waits for a correction after rejection', async () => {
      const script = hostFailures + `(() => {
        window.saveFailure = 413;
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
          if (key.startsWith('open-artifacts-slides:drafts:')) throw new DOMException('Full', 'QuotaExceededError');
          return write.call(this, key, value);
        };
      })()`;
      const tab = await openDeck({ script, stash: { at: Date.now(), slides: { two: MINE } } });
      try {
        assert.ok(await tab.waitFor(`!!(${button('Restore')})`, 5000));
        await tab.click(...await middle(tab, button('Restore')));
        assert.ok(await tab.waitFor(messageOnScreen('rejected this edit'), 6000));
        assert.ok(await tab.evaluate(messageOnScreen('Keep this tab open')));
        assert.ok(await stashed(tab));
        assert.equal(await tab.waitFor('window.attempts > 1', 4300), false);
        await tab.evaluate('window.saveFailure = 0');
        await tab.click(...await middle(tab, button('Retry save')));
        assert.ok(await until(() => fs.readFileSync(slideFile('two'), 'utf8').includes('Second, unsaved')));
        assert.ok(await tab.waitFor(`localStorage.getItem(${stashKey}) === null`, 3000));
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('keeps the unsaved edits for the next visit when the restore offer is dismissed with × or Escape', async () => {
      for (const how of ['button', 'Escape']) {
        const tab = await openDeck({ stash: { at: Date.now(), slides: { two: MINE } } });
        try {
          assert.ok(await tab.waitFor(`${bannerText} === 'Restore your unsaved edits to slide 2?'`), await tab.evaluate(bannerText));
          if (how === 'button') {
            await tab.click(...(await middle(tab, button('Dismiss'))));
          } else {
            await tab.evaluate(`(${button('Restore')}).focus()`);
            await tab.press('Escape');
          }
          assert.ok(await tab.waitFor(`!(${banner})`), `the offer stayed after ${how}`);
          assert.ok(await tab.waitFor(onStage, 2000), `the focus is not on the stage after ${how}`);
          assert.equal(await stashed(tab), true, `${how} dropped the unsaved edits`);
          assert.equal(fs.readFileSync(slideFile('two'), 'utf8'), TWO, `${how} restored the unsaved edits`);
          // The next visit offers them again.
          await tab.cdp('Page.reload', {});
          assert.ok(await tab.waitFor(`${bannerText} === 'Restore your unsaved edits to slide 2?'`, 15000), `no offer on the next visit after ${how}`);
          assert.deepEqual(tab.problems, []);
        } finally {
          await tab.evaluate(`localStorage.removeItem(${stashKey})`).catch(() => {});
          await tab.close();
        }
      }
    });

    it('warns that restoring replaces a slide changed since the edits, and keeps the newer version when asked', async () => {
      // Changed before the visit: the saved slide is neither the unsaved edits nor what they were made on.
      const early = await openDeck({ two: THEIRS, stash: { at: Date.now(), slides: { two: MINE }, bases: { two: TWO } } });
      try {
        assert.ok(await early.waitFor(`${bannerText} === 'Slide 2 has changed since your unsaved edits. Restoring them replaces the newer version.'`), await early.evaluate(bannerText));
        assert.ok(await early.waitFor(button('Keep newer version')));
        assert.deepEqual(early.problems, []);
      } finally {
        await early.evaluate(`localStorage.removeItem(${stashKey})`).catch(() => {});
        await early.close();
      }
      // Changed while the offer waits.
      const tab = await openDeck({ stash: { at: Date.now(), slides: { two: MINE }, bases: { two: TWO } } });
      try {
        assert.ok(await tab.waitFor(`${bannerText} === 'Restore your unsaved edits to slide 2?'`), await tab.evaluate(bannerText));
        fs.writeFileSync(slideFile('two'), THEIRS);
        assert.ok(await tab.waitFor(`${bannerText} === 'Slide 2 has changed since your unsaved edits. Restoring them replaces the newer version.'`, 10000), await tab.evaluate(bannerText));
        await tab.click(...(await middle(tab, button('Keep newer version'))));
        assert.ok(await tab.waitFor(`!(${banner})`));
        assert.ok(await tab.waitFor(onStage, 2000), 'the focus is not on the stage');
        assert.equal(await stashed(tab), false, 'the unsaved edits were kept');
        assert.equal(fs.readFileSync(slideFile('two'), 'utf8'), THEIRS);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.evaluate(`localStorage.removeItem(${stashKey})`).catch(() => {});
        await tab.close();
      }
    });

    it('shows the request to copy when asking the agent to fix a damaged slide cannot be sent', async () => {
      const damaged = '<section id="two"><h1>Drawing</h1><svg viewBox="0 0 10 10" style="width:200px;height:200px"><style><b>x</b></style><rect width="10" height="10"/></svg></section>';
      // An agent waits on the deck, but the request never reaches it.
      fs.mkdirSync(path.join(deck, '_agent'), { recursive: true });
      fs.writeFileSync(path.join(deck, '_agent', 'waiting'), '');
      const refuse = `(() => {
        const native = window.fetch.bind(window);
        window.fetch = (input, init) => String(input instanceof Request ? input.url : input).includes('_api/agent/send') ? Promise.reject(new TypeError('Failed to fetch')) : native(input, init);
      })();`;
      const tab = await openDeck({ two: damaged, script: refuse });
      const field = `[...document.querySelectorAll('textarea')].find(t => t.labels?.[0]?.textContent === 'Copy this and paste it to the agent:')`;
      try {
        await tab.click(...(await middle(tab, `document.querySelectorAll('${rail}')[1]`)));
        assert.ok(await tab.waitFor(`document.body.innerText.includes("This slide's file has errors")`), 'the slide is not held');
        fs.writeFileSync(path.join(deck, '_agent', 'waiting'), '');
        assert.ok(await tab.waitFor(button('Ask Agent to fix'), 10000), 'no Ask button');
        await tab.click(...(await middle(tab, button('Ask Agent to fix'))));
        assert.ok(await tab.waitFor(field, 5000), 'no request to copy');
        const shown = await tab.evaluate(`(() => { const t = ${field}; const s = getComputedStyle(t); return { value: t.value, readOnly: t.readOnly, font: s.fontFamily, max: s.maxHeight }; })()`);
        assert.match(shown.value, /^Fix the errors that hold project\/slides\/two\.html read-only\.\n\n/);
        assert.equal(shown.readOnly, true);
        assert.match(shown.font, /mono/i);
        assert.equal(shown.max, '128px');
        assert.ok(await tab.waitFor(`[...document.querySelectorAll('[data-toast]')].some(t => t.textContent.includes('Could not reach the agent'))`), 'no failure notice');
        await tab.click(...(await middle(tab, field)));
        assert.ok(await tab.waitFor(`(() => { const t = ${field}; return document.activeElement === t && t.selectionStart === 0 && t.selectionEnd === t.value.length; })()`), 'the text is not all selected');
        // Fixed on disk: the request no longer applies.
        fs.writeFileSync(slideFile('two'), TWO);
        assert.ok(await tab.waitFor(`!(${field}) && !document.body.innerText.includes("This slide's file has errors")`, 10000), 'the request stayed after the slide was fixed');
        assert.deepEqual(tab.problems, []);
      } finally {
        fs.rmSync(path.join(deck, '_agent'), { recursive: true, force: true });
        await tab.close();
      }
    });

    it('loads through file reads the server failed a few times', async () => {
      const flaky = `(() => {
        const native = window.fetch.bind(window);
        window.__failedReads = 0;
        window.fetch = (input, init) => {
          const url = String(input instanceof Request ? input.url : input);
          if (/_api\\/file(\\?|$)/.test(url) && window.__failedReads < 3) {
            window.__failedReads++;
            return Promise.resolve(new Response('busy', { status: 503 }));
          }
          return native(input, init);
        };
      })();`;
      const tab = await openDeck({ script: flaky });
      try {
        assert.equal(await tab.evaluate('window.__failedReads'), 3, 'the reads did not fail');
        assert.equal(await tab.evaluate(`document.body.innerText.includes('HTTP 503')`), false);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });
  });

  describe('languages and pictures', { skip: browserSkip }, () => {
    const PHOTO = 'project/ds/fixture/photo.svg';
    const WORDS = '<section id="words" lang="ar" dir="rtl">\n' +
      '  <h1>مرحبا</h1>\n' +
      '  <p lang="en">Hello <span data-words style="font-family:Georgia">there</span></p>\n' +
      `  <img src="${PHOTO}" alt="A blue field" style="position:absolute;left:200px;top:500px;width:400px;height:200px">\n</section>\n`;
    let deck, deckUrl;
    const file = () => path.join(deck, 'project/slides/words.html');

    before(async () => {
      deck = tmpDir('slides-languages');
      fs.mkdirSync(path.join(deck, 'project/slides'), { recursive: true });
      fs.mkdirSync(path.join(deck, 'project/ds/fixture'), { recursive: true });
      fs.writeFileSync(path.join(deck, PHOTO), '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#1870e0"/></svg>');
      fs.writeFileSync(path.join(deck, 'project/deck.json'), JSON.stringify({
        v: 5, lists: 'css', title: 'Languages', order: ['words'], cover: 'words',
        createdOnFiles: { v: 1, at: '2026-11-15T00:00:00Z' }, sections: {}, faces: {}, designSystems: [],
      }));
      fs.writeFileSync(file(), WORDS);
      deckUrl = new URL('index.html', (await run.json(['open', deck, '--json'])).url).href;
    });

    const openDeck = async () => {
      fs.writeFileSync(file(), WORDS);
      return browser.load(`${deckUrl}#slide-~words`, { ready: `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="words"] h1')` });
    };

    it('keeps a right-to-left slide’s languages and chosen type when its heading is retyped', async () => {
      const tab = await openDeck();
      try {
        const heading = '[data-open-artifacts-mode="edit"][data-open-artifacts-slide="words"] h1';
        assert.equal(await tab.evaluate(`getComputedStyle(document.querySelector('${heading}')).direction`), 'rtl');
        await tab.clickTimes(...(await middle(tab, `document.querySelector('${heading}')`)), 2);
        assert.ok(await tab.waitFor('document.activeElement?.isContentEditable'));
        const mac = await tab.evaluate("navigator.platform.includes('Mac')");
        await tab.press('a', { meta: mac, ctrl: !mac, commands: ['selectAll'] });
        await tab.type('أهلا');
        await tab.press('Escape');
        assert.ok(await until(() => fs.readFileSync(file(), 'utf8').includes('أهلا')), fs.readFileSync(file(), 'utf8'));
        const saved = fs.readFileSync(file(), 'utf8');
        assert.match(saved, /<section id="words" lang="ar" dir="rtl"/);
        assert.match(saved, /<p lang="en">Hello <span data-words style="font-family:Georgia">there<\/span><\/p>/);
      } finally {
        await tab.close();
      }
    });

    it('marks a picture Decorative from Properties and brings its description back after reopening', async () => {
      let tab = await openDeck();
      try {
        await tab.click(...(await middle(tab, `document.querySelector('[data-open-artifacts-mode="edit"] img')`)));
        const box = `[...document.querySelectorAll('[data-open-artifacts-properties] label')].find(l => l.textContent.startsWith('Decorative'))`;
        assert.ok(await tab.waitFor(box), 'no Decorative checkbox');
        await tab.click(...(await middle(tab, box)));
        assert.ok(await until(() => /alt="" data-alt="decorative"/.test(fs.readFileSync(file(), 'utf8'))), fs.readFileSync(file(), 'utf8'));
        assert.match(fs.readFileSync(file(), 'utf8'), /data-alt-kept="A blue field"/);
        await tab.close();
        const picture = `document.querySelector('[data-open-artifacts-mode="edit"] img')`;
        tab = await browser.load(`${deckUrl}#slide-~words`, { ready: picture });
        await tab.click(...(await middle(tab, picture)));
        assert.ok(await tab.waitFor(`document.querySelector('[data-open-artifacts-properties]')?.textContent.includes('Uncheck Decorative to edit')`));
        await tab.click(...(await middle(tab, box)));
        assert.ok(await until(() => fs.readFileSync(file(), 'utf8').includes('alt="A blue field"')), fs.readFileSync(file(), 'utf8'));
        assert.doesNotMatch(fs.readFileSync(file(), 'utf8'), /data-alt/);
      } finally {
        await tab.close();
      }
    });
  });

  describe('properties panel', { skip: browserSkip }, () => {
    const BOXES = '<section id="boxes" style="background:#ffffff">\n' +
      '  <div id="shade" style="position:absolute;left:200px;top:200px;width:400px;height:300px;background:#cc3333;box-shadow:0px 4px 12px rgba(0,0,0,0.25)"></div>\n' +
      '  <div id="tint" style="position:absolute;left:800px;top:200px;width:400px;height:300px;background:linear-gradient(90deg, #ff0000, #0000ff)"></div>\n</section>\n';
    let deck, deckUrl, mac;
    const boxesFile = () => path.join(deck, 'project/slides/boxes.html');
    const boxes = () => fs.readFileSync(boxesFile(), 'utf8');
    const panel = `document.querySelector('[data-open-artifacts-properties]')`;
    const active = 'document.activeElement';
    const shadowField = `${panel}?.querySelector('button[aria-label*="shadow: "]')`;
    const shadowPopup = `document.querySelector('[role="dialog"]:has(input[aria-label="Horizontal offset"])')`;
    const fillField = `${panel}?.querySelector('button[aria-label^="Fill: "]')`;
    const gradientPopup = `document.querySelector('[role="dialog"]:has([aria-label="Gradient style"])')`;

    before(async () => {
      deck = tmpDir('slides-properties');
      fs.mkdirSync(path.join(deck, 'project/slides'), { recursive: true });
      fs.writeFileSync(path.join(deck, 'project/deck.json'), JSON.stringify({
        v: 5, lists: 'css', title: 'Properties', order: ['boxes'], cover: 'boxes',
        createdOnFiles: { v: 1, at: '2026-11-15T00:00:00Z' }, sections: {}, faces: {}, designSystems: [],
      }));
      fs.writeFileSync(boxesFile(), BOXES);
      deckUrl = new URL('index.html', (await run.json(['open', deck, '--json'])).url).href;
    });

    /** The deck in a tab of its own, as written above, with the element at `at` selected. */
    async function openSelected(at) {
      fs.writeFileSync(boxesFile(), BOXES);
      const tab = await browser.load(`${deckUrl}#slide-~boxes`, { ready: `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="boxes"] [data-open-artifacts-path]')` });
      mac = await tab.evaluate("navigator.platform.includes('Mac')");
      await tab.click(...(await middle(tab, stageNode(at))));
      assert.ok(await tab.waitFor(`${selectedCount} === 1 && ${propertySections}.includes('Appearance')`), 'the element was not selected');
      return tab;
    }
    const label = tab => tab.evaluate(`${active}?.getAttribute('aria-label')`);

    it('opens a property popover on its first field, and Tab and Shift+Tab go round inside it', async () => {
      const tab = await openSelected(0);
      try {
        assert.ok(await tab.waitFor(shadowField), 'no shadow field');
        await tab.click(...(await middle(tab, shadowField)));
        assert.ok(await tab.waitFor(`${active}?.getAttribute('aria-label') === 'Horizontal offset'`), `the popover opened on ${await label(tab)}`);
        await tab.press('Tab', { shift: true });
        assert.equal(await label(tab), 'Close');
        await tab.press('Tab', { shift: true });
        assert.ok(await tab.waitFor(`${active}?.getAttribute('aria-label')?.startsWith('Shadow color')`, 2000), `Shift+Tab from the first went to ${await label(tab)}`);
        await tab.press('Tab');
        assert.equal(await label(tab), 'Close');
        assert.ok(await tab.evaluate(`${shadowPopup}?.contains(${active})`), 'the focus left the popover');
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('refuses a shadow offset in another unit and says so, and reads one in px', async () => {
      const tab = await openSelected(0);
      const offset = `${shadowPopup}?.querySelector('input[aria-label="Horizontal offset"]')`;
      try {
        await tab.click(...(await middle(tab, shadowField)));
        assert.ok(await tab.waitFor(offset));
        await tab.evaluate(`${offset}.focus(), ${offset}.select()`);
        await tab.type('3em');
        assert.equal(await tab.evaluate(`${offset}.value`), '3em', 'the letters were not taken in');
        await tab.press('Enter');
        assert.ok(await tab.waitFor(`${announced} === 'Nothing changed. Horizontal offset takes a number in px.'`), `it said ${await tab.evaluate(announced)}`);
        assert.ok(await tab.waitFor(`${offset}?.value === '0'`), `the field shows ${await tab.evaluate(`${offset}?.value`)}`);
        assert.equal(boxes(), BOXES);

        await tab.evaluate(`${offset}.focus(), ${offset}.select()`);
        await tab.type('6 PX');
        await tab.press('Enter');
        assert.ok(await until(() => boxes().includes('box-shadow:6px 4px 12px')), boxes());
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('closes only the menu open in a popover at a press outside both, then the popover at the next', async () => {
      const tab = await openSelected(1);
      const style = `${gradientPopup}?.querySelector('[aria-label="Gradient style"]')`;
      const menuOpen = `(${style}?.getAttribute('aria-expanded') === 'true')`;
      try {
        assert.ok(await tab.waitFor(fillField), 'no fill field');
        await tab.click(...(await middle(tab, fillField)));
        assert.ok(await tab.waitFor(style), 'no gradient style menu in the fill popover');
        await tab.click(...(await middle(tab, style)));
        assert.ok(await tab.waitFor(menuOpen), 'the menu did not open');
        const outside = `${panel}.querySelector('h3')`;
        await tab.click(...(await middle(tab, outside)));
        assert.ok(await tab.waitFor(`!${menuOpen}`), 'the menu stayed open');
        await new Promise(resolve => setTimeout(resolve, 300));
        assert.ok(await tab.evaluate(`Boolean(${gradientPopup})`), 'the popover closed with the menu');
        await tab.click(...(await middle(tab, outside)));
        assert.ok(await tab.waitFor(`!${gradientPopup}`), 'the popover stayed open');
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('explains the two color axes and lifts the color input over a touch keyboard', async () => {
      const tab = await openSelected(0);
      const hex = `document.querySelector('[role="dialog"] input[aria-label="Hex color"]')`;
      const custom = `[...document.querySelectorAll('[role="dialog"] [role="tab"]')].find(t => t.textContent.trim() === 'Custom')`;
      const square = `document.querySelector('[role=slider][aria-label="Saturation and brightness"]')`;
      try {
        assert.ok(await tab.waitFor(fillField));
        await tab.click(...await middle(tab, fillField));
        assert.ok(await tab.waitFor(`${hex} || ${custom}`));
        if (!(await tab.evaluate(`Boolean(${hex})`))) await tab.click(...await middle(tab, custom));
        assert.ok(await tab.waitFor(`${square} && ${hex}`));
        assert.match(await tab.evaluate(`${square}.getAttribute('aria-description') ?? ''`), /Left.*Right.*Up.*Down/i);
        await tab.evaluate(`${square}.focus()`);
        const text = `${square}.getAttribute('aria-valuetext')`;
        const original = await tab.evaluate(text);
        await tab.press('ArrowLeft', { shift: true });
        assert.notEqual(await tab.evaluate(text), original);
        await tab.evaluate(`${hex}.focus(); Object.defineProperty(visualViewport, 'height', {value: 372, configurable: true}); visualViewport.dispatchEvent(new Event('resize'))`);
        assert.ok(await tab.waitFor(`${hex}?.getBoundingClientRect().bottom <= 372 && document.querySelector('[data-slide-workspace]').clientHeight === 372`, 3000));
        await tab.evaluate("delete visualViewport.height; visualViewport.dispatchEvent(new Event('resize'))");
        assert.ok(await tab.waitFor(`document.querySelector('[data-slide-workspace]').clientHeight === innerHeight`, 3000));
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('keeps the hex field after Enter, and ⌘Z there undoes the color in the deck', async () => {
      const tab = await openSelected(0);
      const hex = `document.querySelector('[role="dialog"] input[aria-label="Hex color"]')`;
      const custom = `[...document.querySelectorAll('[role="dialog"] [role="tab"]')].find(t => t.textContent.trim() === 'Custom')`;
      try {
        assert.ok(await tab.waitFor(fillField), 'no fill field');
        await tab.click(...(await middle(tab, fillField)));
        assert.ok(await tab.waitFor(`${hex} || ${custom}`), 'no color popover');
        if (!(await tab.evaluate(`Boolean(${hex})`))) await tab.click(...(await middle(tab, custom)));
        assert.ok(await tab.waitFor(hex), 'no hex field');
        await tab.evaluate(`${hex}.focus(), ${hex}.select()`);
        await tab.type('00aa00');
        await tab.press('Enter');
        assert.ok(await until(() => /background:#00aa00/i.test(boxes())), boxes());
        assert.ok(await tab.waitFor(`${active} === ${hex} && ${active}.hasAttribute('data-open-artifacts-scrubbed') && ${active}.selectionStart === 0 && ${active}.selectionEnd === ${active}.value.length`), `the focus went to ${await label(tab)}`);
        await tab.press('z', { meta: mac, ctrl: !mac });
        assert.ok(await until(() => /background:#cc3333;/i.test(boxes())), boxes());
        assert.ok(await tab.evaluate(`${active} === ${hex}`), 'the undo took the focus from the field');
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('leaves the slider where it is at a Control-click on a Mac', async t => {
      const tab = await openSelected(0);
      const thumb = `${panel}.querySelector('[aria-label="Opacity slider"]')`;
      // The slider's root: the outermost box of its own that carries an orientation (the thumb carries one too).
      const slider = `(() => { let root = null; for (let el = ${thumb}; el && !el.matches('[data-open-artifacts-properties]'); el = el.parentElement) if (el.hasAttribute('data-orientation')) root = el; return root; })()`;
      try {
        if (!mac) {
          t.skip('Control-click is a context click only on a Mac');
          return;
        }
        assert.ok(await tab.waitFor(thumb), 'no opacity slider');
        const point = await tab.evaluate(`(() => { const r = ${slider}.getBoundingClientRect(); return [r.x + r.width * 0.25, r.y + r.height / 2]; })()`);
        await tab.click(...point, { ctrl: true });
        await new Promise(resolve => setTimeout(resolve, 500));
        assert.equal(await tab.evaluate(`${thumb}.getAttribute('aria-valuenow')`), '100', 'the Control-click moved the slider');
        assert.equal(boxes(), BOXES);
        await tab.click(...point);
        assert.ok(await until(() => /opacity:0\.\d/.test(boxes())), `a plain click did not move it: ${boxes()}`);
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });
  });

  describe('editing keys and menus', { skip: browserSkip }, () => {
    const SHAPES = '<section id="shapes" style="background:#ffffff">\n' +
      '  <div id="back" style="position:absolute;left:200px;top:200px;width:400px;height:300px;background:#cc3333"></div>\n' +
      '  <div id="front" style="position:absolute;left:700px;top:300px;width:400px;height:300px;background:#3355cc"></div>\n' +
      '  <p id="caption" style="position:absolute;left:200px;top:700px;width:800px;font-size:48px">Caption text</p>\n</section>\n';
    const GRID = '<section id="grid" style="background:#ffffff"><table style="position:absolute;left:200px;top:200px;width:800px;font-size:32px">' +
      '<tr><td>A1</td><td>B1</td></tr><tr><td>A2</td><td>B2</td></tr></table></section>';
    let deck, deckPublic, deckUrl, mac;
    const file = id => path.join(deck, `project/slides/${id}.html`);
    const read = id => fs.readFileSync(file(id), 'utf8');
    const back = stageNode(0);
    const caption = stageNode(2);
    const inMenu = `document.activeElement?.closest('[role="menu"]')`;
    const menuOpen = `document.querySelector('[role="menu"]:not([data-closed]):not([data-ending-style])')`;
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

    before(async () => {
      deck = tmpDir('slides-keys');
      fs.mkdirSync(path.join(deck, 'project/slides'), { recursive: true });
      fs.writeFileSync(path.join(deck, 'project/deck.json'), JSON.stringify({
        v: 5, lists: 'css', title: 'Keys', order: ['shapes', 'grid'], cover: 'shapes',
        createdOnFiles: { v: 1, at: '2026-11-15T00:00:00Z' }, sections: {}, faces: {}, designSystems: [],
      }));
      deckPublic = (await run.json(['open', deck, '--json'])).url;
      deckUrl = new URL('index.html', deckPublic).href;
    });

    /** The deck in a tab of its own on `slide`, both slides as written above. */
    async function openDeck(slide = 'shapes', lang = '') {
      fs.writeFileSync(file('shapes'), SHAPES);
      fs.writeFileSync(file('grid'), GRID);
      const url = new URL(deckUrl);
      if (lang) url.searchParams.set('lang', lang);
      url.hash = `slide-~${slide}`;
      const tab = await browser.load(url.href, { ready: `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="${slide}"] [data-open-artifacts-path]')` });
      mac = await tab.evaluate("navigator.platform.includes('Mac')");
      return tab;
    }

    it('runs the row of a shortcut pressed while the stage menu is open', async () => {
      const tab = await openDeck();
      try {
        await tab.click(...(await middle(tab, back)));
        assert.ok(await tab.waitFor(`${selectedCount} === 1`));
        await tab.rightClick(...(await middle(tab, back)));
        assert.ok(await tab.waitFor(`${menuItem('Duplicate')} && ${inMenu}`), 'the menu did not take the focus');
        await chord(tab, 'd', 'KeyD', 68, { mod: true, mac });
        assert.ok(await until(() => read('shapes').match(/<div /g).length === 3), read('shapes'));
        assert.ok(await tab.waitFor(`!${menuOpen}`), 'the menu stayed open');
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('shows Copy’s shortcut without acting on it in a menu opened while typing', async () => {
      const tab = await openDeck();
      try {
        await tab.clickTimes(...(await middle(tab, caption)), 2);
        assert.ok(await tab.waitFor(`${caption}.isContentEditable`));
        await tab.rightClick(...(await middle(tab, caption)));
        const copy = `[...document.querySelectorAll('[role="menuitem"]')].find(el => /^Copy(?! style)/.test(el.textContent.trim()))`;
        assert.ok(await tab.waitFor(`${copy} && ${inMenu}`), 'the menu did not take the focus');
        assert.match(await tab.evaluate(`${copy}.getAttribute('aria-keyshortcuts')`), /\+C$/);
        assert.equal(await tab.evaluate(`${copy}.hasAttribute('data-menu-shortcut')`), false);
        await chord(tab, 'c', 'KeyC', 67, { mod: true, mac });
        await pause(400);
        assert.ok(await tab.evaluate(`Boolean(${menuOpen})`), '⌘C closed the menu, as if Copy had run');
        await tab.press('Escape');
        assert.ok(await tab.waitFor(`!${menuOpen}`));
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('pastes a rich table from another app and offers table markup as well as text on copy', async () => {
      const tab = await openDeck('grid');
      try {
        const target = '[data-open-artifacts-mode="edit"] table';
        await tab.click(...(await middle(tab, stageNode(0))));
        await tab.evaluate(`(() => {
          const data = new DataTransfer();
          data.setData('text/plain', 'Name\\tCount\\nOak\\t23');
          data.setData('text/html', '<table><tr><th>Name</th><th>Count</th></tr><tr><td><b>Oak</b></td><td>23</td></tr></table>');
          document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }));
        })()`);
        assert.ok(await tab.waitFor(`document.querySelectorAll('${target}').length === 2`, 5000), read('grid'));
        const [text, html] = await tab.evaluate(`(() => {
          const data = new DataTransfer();
          document.body.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, clipboardData: data }));
          return [data.getData('text/plain'), data.getData('text/html')];
        })()`);
        assert.equal(text, 'Name\tCount\nOak\t23');
        assert.match(html, /<table[ >]/);
        assert.match(html, /<b>Oak<\/b>/);
        assert.ok(await until(() => read('grid').includes('<b>Oak</b>')), read('grid'));
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('formats one table cell and moves between cells without adding lines or touching its neighbors', async () => {
      const tab = await openDeck('grid');
      try {
        const cell = at => `document.querySelector('[data-open-artifacts-mode="edit"] [data-open-artifacts-cell="${at}"]')`;
        const typing = at => `${cell(at)} === document.activeElement && document.activeElement.isContentEditable`;
        await tab.clickTimes(...(await middle(tab, cell('0:0'))), 2);
        assert.ok(await tab.waitFor(typing('0:0')));
        await tab.press('Tab');
        assert.ok(await tab.waitFor(typing('0:1')));
        await tab.press('Tab', { shift: true });
        assert.ok(await tab.waitFor(typing('0:0')));
        await tab.press('Enter');
        assert.ok(await tab.waitFor(typing('1:0')));
        const bold = `document.querySelector('[data-open-artifacts-format-bar] button[aria-label="Bold"]')`;
        assert.ok(await tab.waitFor(bold, 5000), await tab.evaluate(`document.querySelector('[data-open-artifacts-format-bar]')?.textContent`));
        await tab.evaluate(`new Promise(resolve => {
          const button = ${bold};
          let prior = null;
          let remaining = 12;
          const poll = () => {
            const rect = button.getBoundingClientRect();
            const place = [rect.left, rect.top, rect.width].join();
            if (prior === place || --remaining === 0) return resolve();
            prior = place;
            requestAnimationFrame(poll);
          };
          requestAnimationFrame(poll);
        })`);
        await tab.click(...(await middle(tab, bold)));
        assert.ok(await until(() => /font-weight:700[^>]*>A2<\//.test(read('grid'))), read('grid'));
        assert.match(read('grid'), /<td>B2<\/td>/);
        await tab.press('Enter', { meta: mac, ctrl: !mac });
        assert.ok(await tab.waitFor('!document.activeElement?.isContentEditable'));
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('deletes the row or column named by the Brazilian Portuguese cell menu', async () => {
      for (const [label, remaining] of [['Linha', ['A1', 'B1']], ['Coluna', ['B1', 'B2']]]) {
        const tab = await openDeck('grid', 'pt-BR');
        try {
          const cell = `document.querySelector('[data-open-artifacts-mode="edit"] [data-open-artifacts-cell="1:0"]')`;
          await tab.clickTimes(...await middle(tab, cell), 2);
          assert.ok(await tab.waitFor(`${cell}.isContentEditable`));
          await chord(tab, 'F10', 'F10', 121, { shift: true });
          assert.ok(await tab.waitFor(menuItem('Excluir')));
          await tab.click(...await middle(tab, menuItem('Excluir')));
          assert.ok(await tab.waitFor(menuItem(label)), label);
          await tab.evaluate(`${menuItem(label)}.click()`);
          const savedCells = () => read('grid').match(/\b[AB][12]\b/g);
          assert.ok(await until(() => savedCells()?.length === 2), read('grid'));
          assert.deepEqual(savedCells(), remaining, label);
          assert.deepEqual(tab.problems, []);
        } finally {
          await tab.close();
        }
      }
    });

    it('goes back into the cell after Insert row above from a cell menu opened with Shift+F10', async () => {
      const tab = await openDeck('grid');
      try {
        const cell = `document.querySelector('[data-open-artifacts-mode="edit"] [data-open-artifacts-cell="1:0"]')`;
        await tab.clickTimes(...(await middle(tab, cell)), 2);
        assert.ok(await tab.waitFor(`${cell}.isContentEditable`));
        await chord(tab, 'F10', 'F10', 121, { shift: true });
        assert.ok(await tab.waitFor(`${menuItem('Insert')} && ${inMenu}`), 'Shift+F10 opened no menu');
        // Insert opens its own menu: Row above, Row below, Column left, Column right.
        await tab.click(...(await middle(tab, menuItem('Insert'))));
        assert.ok(await tab.waitFor(menuItem('Row above')), 'Insert opened no menu');
        assert.ok(await tab.evaluate(`!!${menuItem('Row below')} && !!${menuItem('Column left')} && !!${menuItem('Column right')}`));
        await tab.evaluate(`${menuItem('Row above')}.click()`);
        assert.ok(await until(() => read('grid').match(/<tr/g).length === 3), read('grid'));
        // The cell moved down a row with the new one above it, and it is being typed in again.
        const editing = `document.activeElement?.closest('[data-open-artifacts-cell]')`;
        assert.ok(await tab.waitFor(`${editing}?.getAttribute('data-open-artifacts-cell') === '2:0' && ${editing}.isContentEditable`), 'the cell was not entered again');
        await tab.type('Z');
        await tab.press('Escape');
        assert.ok(await until(() => read('grid').includes('>A2Z<')), read('grid'));
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    it('undoes the deck with ⌘Z on a focused slider', async () => {
      const tab = await openDeck();
      try {
        await tab.click(...(await middle(tab, back)));
        assert.ok(await tab.waitFor(`${selectedCount} === 1 && ${propertySections}.includes('Size')`));
        await tab.press('ArrowRight');
        assert.ok(await until(() => read('shapes') !== SHAPES), 'the nudge was not saved');
        const slider = `document.querySelector('input[type="range"][aria-label="Opacity slider"]') ?? document.querySelector('[aria-label="Opacity slider"] input[type="range"]')`;
        assert.ok(await tab.waitFor(slider), 'no opacity slider');
        await tab.evaluate(`(${slider}).focus()`);
        assert.ok(await tab.waitFor(`document.activeElement === (${slider})`));
        await tab.press('z', { meta: mac, ctrl: !mac });
        assert.ok(await until(() => read('shapes') === SHAPES), read('shapes'));
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });

    /** The deck in the global frame on the shapes slide, in comment mode. */
    async function commenting() {
      fs.writeFileSync(file('shapes'), SHAPES);
      const shell = await browser.load(`${deckPublic}#slide-~shapes`, { ready: "document.querySelector('[data-comments-button]')", ignore: [/\/favicon\.ico$/] });
      const doc = `document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument`;
      assert.ok(await shell.waitFor(`${doc}?.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="shapes"] [data-open-artifacts-path]')`, 8000));
      await shell.evaluate(`document.querySelector('[data-comments-button] button[aria-pressed]').click()`);
      assert.ok(await shell.waitFor(`${doc}.querySelectorAll('[data-open-artifacts-comment-target]').length >= 4`, 4000), 'comment mode showed no keyboard targets');
      const fields = `[...${doc}.querySelectorAll('[data-comment-layer]'), ...document.querySelectorAll('[data-comment-layer]')].flatMap(l => [...(l.shadowRoot?.querySelectorAll('textarea') ?? [])])`;
      const focusTarget = n => shell.evaluate(`(() => {
        const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
        frame.contentWindow.focus();
        const target = frame.contentDocument.querySelectorAll('[data-open-artifacts-comment-target]')[${n}];
        target.focus();
        return frame.contentDocument.activeElement === target;
      })()`);
      return { shell, doc, fields, focusTarget };
    }
    const space = (tab, down) => tab.cdp('Input.dispatchKeyEvent', down
      ? { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' }
      : { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    const stored = async text => (await (await fetch(new URL('_api/comments', deckPublic))).json()).threads.find(t => t.messages.some(m => m.text === text));

    it('comments on the slide with Enter and on an element with Space from the comment-mode targets', async () => {
      for (const [key, n, text] of [['Enter', 0, 'Whole slide by keyboard'], ['Space', 1, 'Red box by keyboard']]) {
        const { shell, doc, fields, focusTarget } = await commenting();
        try {
          const target = `${doc}.querySelectorAll('[data-open-artifacts-comment-target]')[${n}]`;
          assert.equal(await shell.evaluate(`${target}.getAttribute('role')`), 'button');
          if (n === 0) {
            assert.match(await shell.evaluate(`${target}.getAttribute('aria-label')`), /^Comment on Slide 1/);
            assert.match(await shell.evaluate(`${doc}.getElementById(${target}.getAttribute('aria-describedby')).textContent`), /Tab moves to the things on it/);
          }
          assert.equal(await shell.evaluate(`${fields}.length`), 0);
          assert.ok(await focusTarget(n), `target ${n} took no focus`);
          if (key === 'Enter') await shell.press('Enter');
          else {
            await space(shell, true);
            await space(shell, false);
          }
          assert.ok(await shell.waitFor(`${fields}.length === 1`, 4000), `${key} opened no comment`);
          await shell.evaluate(`${fields}[0].focus()`);
          await shell.type(text);
          await shell.press('Enter');
          assert.ok(await until(() => stored(text)), 'the comment was not stored');
          const anchor = JSON.parse((await stored(text)).anchor);
          assert.equal(anchor.slide, 'shapes');
          if (n === 0) assert.equal(anchor.el, undefined, JSON.stringify(anchor));
          else assert.ok(anchor.el, 'the comment is not on the element');
          assert.deepEqual(shell.problems, []);
        } finally {
          await shell.close();
        }
      }
    });

    it('drags the zoomed stage while Space is held in comment mode, and comments on nothing', async () => {
      const { shell, doc, fields, focusTarget } = await commenting();
      try {
        const stage = `${doc}.querySelector('[data-open-artifacts-stage]')`;
        assert.ok(await focusTarget(0));
        const wide = `${stage}.scrollWidth > ${stage}.clientWidth + 300`;
        for (let n = 0; n < 8 && !(await shell.evaluate(wide)); n++) {
          await chord(shell, '=', 'Equal', 187, { mod: true, mac });
          await shell.waitFor(wide, 1000);
        }
        assert.ok(await shell.evaluate(wide), 'zooming in left nothing to scroll');
        assert.ok(await focusTarget(0));
        await space(shell, true);
        assert.ok(await shell.waitFor(`${stage}.getAttribute('data-open-artifacts-pan') === 'ready'`), 'Space held did not ready the stage for a drag');
        const left = await shell.evaluate(`${stage}.scrollLeft`);
        const dx = left > 150 ? 120 : -120;
        const from = await shell.evaluate(`(() => {
          const outer = document.querySelector('iframe[name="open-artifacts-shell"]').getBoundingClientRect(), r = (${stage}).getBoundingClientRect();
          return [outer.left + r.left + r.width / 2, outer.top + r.top + r.height / 2];
        })()`);
        await shell.dragMouse(from, [from[0] + dx, from[1]]);
        const moved = await shell.evaluate(`${stage}.scrollLeft`);
        assert.ok(Math.abs(moved - (left - dx)) <= 2, `scrolled from ${left} to ${moved} by ${dx}`);
        await space(shell, false);
        assert.ok(await shell.waitFor(`!${stage}.hasAttribute('data-open-artifacts-pan')`));
        await pause(300);
        assert.equal(await shell.evaluate(`${fields}.length`), 0, 'the drag or the release opened a comment');
        assert.deepEqual(shell.problems, []);
      } finally {
        await shell.evaluate(`localStorage.removeItem('open-artifacts-slides:view')`).catch(() => {});
        await shell.close();
      }
    });
    it('answers the zoom menu’s chords while it is open: ⌘+ zooms in and keeps it open, ⌘0 fits', async () => {
      const tab = await openDeck();
      const zoomButton = `document.querySelector('button[aria-label="Zoom"]')`;
      const readout = `${zoomButton}.textContent.trim()`;
      const fitRow = `[...document.querySelectorAll('[role="menuitem"]')].find(el => el.textContent.trim().startsWith('Fit the slide'))`;
      try {
        const fit = await tab.evaluate(readout);
        await tab.click(...(await middle(tab, zoomButton)));
        assert.ok(await tab.waitFor(`${fitRow} && ${inMenu}`), 'the zoom menu did not take the focus');
        assert.equal(await tab.evaluate(`${menuItem('Zoom out')}.getAttribute('aria-disabled')`), 'true');
        const presets = await tab.evaluate(`[...document.querySelectorAll('[role="menuitemradio"]')].map(row => [parseInt(row.textContent), row.getAttribute('aria-disabled') === 'true'])`);
        // One level to pick, 100%; the stepper between Zoom out and Zoom in reads the zoom now.
        assert.deepEqual(presets, [[100, 100 < parseInt(fit)]]);
        assert.ok(await tab.evaluate(`document.querySelector('[role="menu"] [data-zoom-steps]').innerText.includes(${JSON.stringify(fit)})`));
        assert.match(await tab.evaluate(`${fitRow}.getAttribute('aria-keyshortcuts')`), /\+0$/);
        await chord(tab, '=', 'Equal', 187, { mod: true, mac });
        assert.ok(await tab.waitFor(`${readout} !== ${JSON.stringify(fit)}`, 3000), 'the menu did not zoom in');
        assert.ok(await tab.evaluate(`Boolean(${menuOpen})`), 'zooming in closed the menu');
        await chord(tab, '0', 'Digit0', 48, { mod: true, mac });
        assert.ok(await tab.waitFor(`${readout} === ${JSON.stringify(fit)}`, 3000), 'the menu did not fit the slide');
        assert.ok(await tab.waitFor(`!${menuOpen}`), 'the menu stayed open');
        assert.deepEqual(tab.problems, []);
      } finally {
        await tab.close();
      }
    });
  });

  describe('presenting', { skip: browserSkip }, () => {
    const NOTES_KEY = 'open-artifacts.slides.speakerNotes';
    const presentButton = `document.querySelector('[data-open-artifacts-end-row] button[aria-label="Present"]')`;
    const show = `document.querySelector('[role="dialog"][aria-label="Presentation"]')`;
    const controls = `document.querySelector('[data-presenter-controls]')`;
    const controlsUp = `${controls}?.classList.contains('opacity-100')`;
    // waitFor asks every frame (the deck's embeds too): a negation holds only in the page itself.
    const not = expression => `window === top && !(${expression})`;
    const notesItem = `[...document.querySelectorAll('[role="menuitemcheckbox"]')].find(el => el.querySelector('.flex-1')?.textContent === 'Speaker notes')`;
    const checked = `${notesItem}?.getAttribute('aria-checked') === 'true' && Boolean(${notesItem}.querySelector('.lucide-check'))`;
    const tipSaying = text => `[...document.querySelectorAll('[data-side]')].some(el => el.textContent.startsWith(${JSON.stringify(text)}))`;
    const toastSaying = text => `[...document.querySelectorAll('[data-toast]')].some(t => t.textContent.includes(${JSON.stringify(text)}))`;
    const onShow = id => `document.querySelector('[role="dialog"][aria-label="Presentation"] [data-open-artifacts-mode="present"][data-open-artifacts-slide="${id}"]')`;
    /** Counts full-screen requests and keeps the windows the page opens (`window.__opened`, `window.__openArgs`). */
    const watch = `(() => {
      window.__fullscreenAsks = 0;
      const ask = Element.prototype.requestFullscreen;
      Element.prototype.requestFullscreen = function (...args) { window.__fullscreenAsks++; return ask.apply(this, args); };
      const open = window.open;
      window.open = function (...args) { window.__openArgs = args; return (window.__opened = open.apply(window, args)); };
    })()`;
    // Decks of its own: earlier cases change the suite's deck and stop its server.
    let url, publicUrl, bareUrl, skippedUrl;

    before(async () => {
      const deckWith = async (name, sections, extra = {}) => {
        const deck = tmpDir(name);
        fs.mkdirSync(path.join(deck, 'project/slides'), { recursive: true });
        fs.writeFileSync(path.join(deck, 'project/deck.json'), JSON.stringify({
          v: 5, lists: 'css', title: name, order: Object.keys(sections), cover: Object.keys(sections)[0],
          createdOnFiles: { v: 1, at: '2026-11-15T00:00:00Z' }, sections: {}, faces: {}, designSystems: [], ...extra,
        }));
        for (const [id, html] of Object.entries(sections)) fs.writeFileSync(path.join(deck, 'project/slides', id + '.html'), `<section id="${id}"${html}</section>`);
        if (extra.format) fs.writeFileSync(path.join(deck, 'project/deck.css'), 'section { background: #ffffff; padding: 128px; }');
        const opened = (await run.json(['open', deck, '--json'])).url;
        return [new URL('index.html', opened).href, opened];
      };
      [url, publicUrl] = await deckWith('slides-presenting', {
        cover: '><h1>Quarterly review</h1><div><p class="fragment">Details after a click</p></div><aside>Opening notes</aside>',
        plan: '><h1>Plan</h1>',
        end: '><h1>Close</h1>',
        // A shared-CSS deck: its in-flow builds step in while presenting.
      }, { size: '4:3', title: 'Quarterly review', format: { v: 1, shared: ['project/deck.css'] } });
      [bareUrl] = await deckWith('slides-bare', { a: '><h1>First</h1>', b: '><h1>Second</h1>' });
      [skippedUrl] = await deckWith('slides-skipped', { a: ' hidden><h1>First</h1>', b: ' hidden><h1>Second</h1>' });
    });

    const ready = (slides = 3) => `document.querySelectorAll('${rail}').length === ${slides} && ${presentButton}`;
    /** Reloads `tab` and waits for the new page (the old one stays ready until it goes). */
    async function reload(tab, slides = 3) {
      await tab.evaluate('window.__before = true');
      await tab.cdp('Page.reload', {});
      assert.ok(await tab.waitFor(`!window.__before && ${ready(slides)}`), 'the page did not come back');
    }
    /** A fresh tab on `target`, with the notes choice forgotten and `watch` installed. */
    async function openTab(target = url, slides = 3) {
      const tab = await browser.load(target, { ready: ready(slides) });
      assert.deepEqual(tab.problems, []);
      if (await tab.evaluate(`localStorage.getItem('${NOTES_KEY}') !== null`)) {
        await tab.evaluate(`localStorage.removeItem('${NOTES_KEY}')`);
        await reload(tab, slides);
      }
      await tab.evaluate(watch);
      return tab;
    }
    const waysButton = `document.querySelector('[data-open-artifacts-end-row] button[aria-label="Ways to present"]')`;
    async function openMenu(tab) {
      await tab.click(...(await middle(tab, waysButton)));
      assert.ok(await tab.waitFor(notesItem, 4000), 'the Present menu did not open');
    }
    async function choose(tab, label) {
      await openMenu(tab);
      await tab.click(...(await middle(tab, menuItem(label))));
    }
    async function exitShow(tab) {
      await tab.press('Escape');
      assert.ok(await tab.waitFor(not(show), 4000), 'Escape did not end the show');
    }

    it('offers full screen, this window and a new window, then a Speaker notes box it remembers', async () => {
      const tab = await openTab();
      try {
        await tab.hover(...(await middle(tab, presentButton)));
        assert.ok(await tab.waitFor(tipSaying('Present from the current slide'), 4000), 'no tip on Present');
        assert.ok(await tab.evaluate(`${waysButton}.querySelector('svg')?.getBoundingClientRect().width >= 12`), 'the Present arrow was squeezed out of its button');
        await openMenu(tab);
        const rows = await tab.evaluate(`[...document.querySelectorAll('[role="menu"] [role^="menuitem"], [role="menu"] [role="separator"]')].map(el => el.getAttribute('role') === 'separator' ? '—' : el.querySelector('.flex-1').textContent)`);
        assert.deepEqual(rows, ['Full screen', 'This window', 'New window', 'From the beginning', '—', 'Speaker notes']);
        assert.deepEqual(
          await tab.evaluate(`[...document.querySelectorAll('[role="menu"] [role="group"][aria-label="Present"] [role="menuitem"]')].map(el => el.querySelector('.flex-1').textContent)`),
          ['Full screen', 'This window', 'New window', 'From the beginning'],
        );
        assert.equal(await tab.evaluate(checked), false, 'Speaker notes starts on');
        await tab.click(...(await middle(tab, notesItem)));
        assert.ok(await tab.waitFor(checked, 3000), 'Speaker notes did not turn on');
        assert.ok(await tab.evaluate(`Boolean(${notesItem})`), 'the menu closed');
        assert.equal(await tab.evaluate(`localStorage.getItem('${NOTES_KEY}')`), '1');
        await tab.press('Escape');
        await reload(tab);
        await openMenu(tab);
        assert.equal(await tab.evaluate(checked), true, 'the choice was not remembered');
        await tab.click(...(await middle(tab, notesItem)));
        assert.ok(await tab.waitFor(not(checked), 3000));
        assert.equal(await tab.evaluate(`localStorage.getItem('${NOTES_KEY}')`), '0');
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('says why Speaker notes is off without notes, and why Present is off when every slide is skipped', async () => {
      const bare = await openTab(bareUrl, 2);
      try {
        await openMenu(bare);
        assert.equal(await bare.evaluate(`${notesItem}.hasAttribute('data-disabled')`), true, 'Speaker notes is on without notes');
        assert.equal(
          await bare.evaluate(`${notesItem}.getAttribute('title')`),
          'No speaker notes in this presentation yet—to add them, open the View menu and choose Speaker notes',
        );
      } finally { await bare.close(); }
      const skipped = await openTab(skippedUrl, 2);
      try {
        assert.equal(await skipped.evaluate(`${presentButton}.disabled`), true, 'Present is on with every slide skipped');
        await skipped.hover(...(await middle(skipped, presentButton)));
        assert.ok(await skipped.waitFor(tipSaying('Every slide is skipped — unskip one to present'), 4000), 'no reason on Present');
      } finally { await skipped.close(); }
    });

    it('plays This window without full screen, its pill in order, the controls up at least 6 s', async () => {
      const tab = await openTab();
      try {
        await tab.evaluate('window.__startedAt = performance.now()');
        await choose(tab, 'This window');
        assert.ok(await tab.waitFor(onShow('cover'), 4000), 'the show did not start');
        assert.equal(await tab.evaluate('window.__fullscreenAsks'), 0, 'This window asked for full screen');
        assert.equal(await tab.evaluate('Boolean(document.fullscreenElement)'), false);
        assert.deepEqual(
          await tab.evaluate(`[...${controls}.children].map(el => el.tagName === 'BUTTON' ? el.getAttribute('aria-label') ?? el.textContent.trim() : el.textContent.trim() || '|')`),
          ['Previous', '1 / 3', 'Next', '|', 'Show speaker notes', 'Full screen (F)', 'Exit (Esc)'],
        );
        assert.equal(await tab.evaluate(`${controls}.querySelector('button:last-child').textContent.trim()`), 'Exit (Esc)', 'Exit is not worded');
        // A move during the linger does not cut it short.
        await new Promise(resolve => setTimeout(resolve, 2500));
        await tab.hover(20, 20);
        await new Promise(resolve => setTimeout(resolve, 1000));
        assert.equal(await tab.evaluate(controlsUp), true, 'the controls hid during the linger');
        assert.ok(await tab.waitFor(not(controlsUp), 6000), 'the controls never hid');
        const hidden = await tab.evaluate('performance.now() - window.__startedAt');
        assert.ok(hidden >= 5800 && hidden < 7600, `the controls hid after ${Math.round(hidden)} ms`);
        await exitShow(tab);
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('asks for full screen from Full screen and hides the controls 1.8 s after the last move', async () => {
      const tab = await openTab();
      try {
        await choose(tab, 'Full screen');
        assert.ok(await tab.waitFor(onShow('cover'), 4000), 'the show did not start');
        assert.equal(await tab.evaluate('window.__fullscreenAsks'), 1);
        await tab.hover(30, 30);
        await tab.evaluate('window.__movedAt = performance.now()');
        assert.ok(await tab.waitFor(not(controlsUp), 5000), 'the controls never hid');
        const hidden = await tab.evaluate('performance.now() - window.__movedAt');
        assert.ok(hidden >= 1600 && hidden < 3200, `the controls hid after ${Math.round(hidden)} ms`);
        await exitShow(tab);
      } finally { await tab.close(); }
    });

    // 2026-12-03: a show's turns never reached the room: followers stayed on the slide the presenter started from.
    it('turns followers’ slides with the show, and a show of one’s own stops following', async () => {
      const leader = await openTab();
      const follower = await openTab();
      const people = `document.querySelector('[data-open-artifacts-presence] button[aria-label="People here and following"]')`;
      const banner = `[...document.querySelectorAll('[role="status"]')].some(el => el.textContent.startsWith('Following '))`;
      const editing = id => `document.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="${id}"]')`;
      // Keys and menus go to the tab in front.
      const front = tab => tab.cdp('Page.bringToFront', {});
      // A yes or no (an element found cannot come back over the wire).
      const seen = (tab, expression, ms) => tab.waitFor(`Boolean(${expression})`, ms);
      try {
        await front(leader);
        assert.ok(await seen(leader, people, 8000), 'the follower did not show up');
        await leader.click(...(await middle(leader, people)));
        assert.ok(await seen(leader, menuItem('Follow me'), 5000), 'the People menu did not open');
        await leader.click(...(await middle(leader, menuItem('Follow me'))));
        assert.ok(await seen(follower, banner, 8000), 'the follower did not follow');
        await choose(leader, 'This window');
        assert.ok(await seen(leader, onShow('cover'), 4000), 'the show did not start');
        // The cover's build, then the next slide: the follower turns with the show, not when it ends.
        await leader.press('ArrowRight');
        await leader.press('ArrowRight');
        assert.ok(await seen(leader, onShow('plan'), 4000), 'the show did not turn');
        assert.ok(await seen(follower, editing('plan'), 8000), 'the follower stayed where the show started');
        await front(follower);
        await follower.click(...(await middle(follower, people)));
        assert.ok(await seen(follower, `document.querySelector('[role="menu"]')?.textContent.includes('On slide 2')`, 5000), await follower.evaluate(`document.querySelector('[role="menu"]')?.textContent`));
        await follower.press('Escape');
        // The follower starts a show of their own: following stops, and the presenter's turns leave it alone.
        await choose(follower, 'This window');
        assert.ok(await seen(follower, onShow('plan'), 4000), 'the follower’s show did not start');
        assert.ok(await seen(follower, not(banner), 4000), 'starting a show did not stop following');
        await front(leader);
        // Back in front, the tab gives focus back to the People button under the show (its tip takes the first Escape).
        await leader.evaluate(`document.activeElement?.blur()`);
        await leader.press('ArrowRight');
        assert.ok(await seen(leader, onShow('end'), 4000));
        await new Promise(done => setTimeout(done, 1500));
        assert.ok(await follower.evaluate(`Boolean(${onShow('plan')})`), 'the presenter turned the follower’s own show');
        await exitShow(leader);
        await front(follower);
        await exitShow(follower);
        // The slide last seen is kept for the deck: the next cases open it at its first slide.
        await leader.evaluate(`Object.keys(localStorage).filter(k => k.startsWith('open-artifacts-slides:position:')).forEach(k => localStorage.removeItem(k))`);
        assert.deepEqual(leader.problems, []);
        assert.deepEqual(follower.problems, []);
      } finally {
        await follower.close();
        await leader.close();
      }
    });

    it('cycles only through visible presentation controls and keeps a real notes window in step until exit', async () => {
      const tab = await openTab();
      try {
        await choose(tab, 'This window');
        assert.ok(await tab.waitFor(onShow('cover'), 4000));
        await tab.press('b');
        assert.ok(await tab.waitFor(`document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('[data-presenter-blank]')`, 2500), 'the black screen is behind the slide');
        await tab.press('b');
        assert.ok(await tab.waitFor(`!document.querySelector('[data-presenter-blank]')`, 2500));
        const inside = `${show}?.contains(document.activeElement)`;
        const first = `${controls}.querySelector('button:not(:disabled)')`;
        const last = `[...${controls}.querySelectorAll('button:not(:disabled)')].at(-1)`;
        await tab.evaluate(`${last}.focus()`);
        await tab.press('Tab');
        assert.ok(await tab.evaluate(`${inside} && document.activeElement === ${first}`));
        await tab.press('Tab', { shift: true });
        assert.ok(await tab.evaluate(`${inside} && document.activeElement === ${last}`));
        const notes = `${controls}.querySelector('button[aria-label^="Show speaker notes"]')`;
        await tab.click(...await middle(tab, notes));
        const note = "window.__opened?.document.querySelector('textarea')";
        assert.ok(await tab.waitFor(`${note}?.value === 'Opening notes'`, 5000), 'expected a live notes popup');
        const keyIn = (place, key) => tab.evaluate(`${place}.dispatchEvent(new window.__opened.KeyboardEvent('keydown', { key:'${key}', bubbles:true }))`);
        await keyIn(note, 'End');
        assert.ok(await tab.evaluate(`!!${onShow('cover')}`), 'arrows in the notes belong to the text');
        await keyIn('window.__opened.document.body', 'End');
        assert.ok(await tab.waitFor(`${onShow('end')} && ${note}?.value === ''`, 4000), 'the notes did not follow the new slide');
        await keyIn('window.__opened.document.body', 'Home');
        assert.ok(await tab.waitFor(`${onShow('cover')} && ${note}?.value === 'Opening notes'`, 4000));
        await keyIn('window.__opened.document.body', 'Escape');
        assert.ok(await tab.waitFor(`${not(show)} && window.__opened.closed`, 3000));
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('takes a press that only focuses the window as a wake-up, not a step', async () => {
      const tab = await openTab();
      try {
        await choose(tab, 'This window');
        assert.ok(await tab.waitFor(onShow('cover'), 4000), 'the show did not start');
        const step = `[...(${show}?.querySelectorAll('p') ?? [])].some(p => p.textContent === 'Details after a click' && getComputedStyle(p).opacity === '1' && getComputedStyle(p).visibility === 'visible')`;
        const waiting = `[...(${show}?.querySelectorAll('p') ?? [])].some(p => p.textContent === 'Details after a click' && getComputedStyle(p).opacity === '0')`;
        assert.ok(await tab.waitFor(waiting, 3000), 'the build shows before any press');
        await tab.evaluate("window.dispatchEvent(new FocusEvent('focus'))");
        await tab.click(400, 300);
        await new Promise(resolve => setTimeout(resolve, 600));
        assert.equal(await tab.evaluate(step), false, 'the focusing press played a step');
        await tab.click(400, 300);
        assert.ok(await tab.waitFor(step, 3000), 'a later press did not play the step');
        await exitShow(tab);
      } finally { await tab.close(); }
    });

    it('plays here with a toast when a new window cannot open, and says when notes cannot open', async () => {
      const tab = await openTab();
      try {
        await tab.evaluate('window.open = () => null');
        await choose(tab, 'New window');
        assert.ok(await tab.waitFor(toastSaying('Couldn’t open a new window, so the presentation is playing in this one. Pop-ups are blocked or not supported here.'), 4000), 'no toast for the blocked window');
        assert.ok(await tab.waitFor(onShow('cover'), 4000), 'the show did not play here');
        assert.equal(await tab.evaluate('window.__fullscreenAsks'), 0, 'the fallback asked for full screen');
        await exitShow(tab);

        await tab.evaluate(`localStorage.setItem('${NOTES_KEY}', '1')`);
        await reload(tab);
        await tab.evaluate(`${watch}; window.open = () => null`);
        await choose(tab, 'New window');
        assert.ok(await tab.waitFor(toastSaying('Couldn’t open a new window, so the presentation is playing in this one without speaker notes. Pop-ups are blocked or not supported here.'), 4000), 'no toast for the blocked window with notes');
        assert.ok(await tab.waitFor(onShow('cover'), 4000));
        assert.equal(await tab.evaluate(`Boolean(document.querySelector('[data-presenter-notes]'))`), false, 'notes docked after the window fallback');
        await exitShow(tab);

        await choose(tab, 'This window');
        assert.ok(await tab.waitFor(toastSaying('Couldn’t open speaker notes. Pop-ups are blocked or not supported here.'), 4000), 'no toast for blocked notes in This window');
        assert.ok(await tab.waitFor(onShow('cover'), 4000));
        assert.equal(await tab.evaluate(`Boolean(document.querySelector('[data-presenter-notes]'))`), false, 'This window docked the notes');
        await exitShow(tab);

        await choose(tab, 'Full screen');
        assert.ok(await tab.waitFor(toastSaying('Couldn’t open a notes window here (no pop-ups, or one was blocked), so the notes are below the slide.'), 4000), 'no toast for docked notes');
        assert.ok(await tab.waitFor(`document.querySelector('[data-presenter-notes] textarea')?.value === 'Opening notes'`, 4000), 'a full-screen show did not dock the notes');
        await exitShow(tab);
      } finally { await tab.close(); }
    });

    it('plays a New window show in its own window, with this page as the speaker view', async () => {
      const tab = await openTab();
      const speaker = `document.querySelector('[role="dialog"][aria-label="Slide presentation"]')`;
      const inWindow = id => `window.__opened?.document.querySelector('[data-open-artifacts-mode="present"][data-open-artifacts-slide="${id}"]')`;
      try {
        await choose(tab, 'New window');
        assert.ok(await tab.waitFor(`${speaker} && ${inWindow('cover')}`, 5000), 'no speaker view here and show there');
        assert.equal(await tab.evaluate('window.__openArgs[2]'), 'popup,width=1280,height=960');
        assert.equal(await tab.evaluate('window.__opened.document.title'), 'Quarterly review');
        assert.equal(await tab.evaluate(`Boolean(${show})`), false, 'the show also plays here');
        assert.equal(await tab.evaluate('window.__fullscreenAsks'), 0);
        assert.equal(await tab.evaluate(`${speaker}.contains(document.activeElement)`), true, 'the speaker view did not take focus');
        assert.ok(await tab.evaluate(`[...${speaker}.querySelectorAll('button')].some(b => b.textContent.trim() === 'Exit (Esc)')`), 'no Exit pill');
        assert.equal(await tab.evaluate(`Boolean(${speaker}.querySelector('textarea'))`), false, 'notes shown with Speaker notes off');
        // Keys here and in the show window drive the show; closing the show window ends it.
        await tab.press('End');
        assert.ok(await tab.waitFor(inWindow('end'), 3000), 'End here did not reach the show window');
        await tab.evaluate("window.__opened.document.body.dispatchEvent(new window.__opened.KeyboardEvent('keydown', { key: 'Home', bubbles: true }))");
        assert.ok(await tab.waitFor(inWindow('cover'), 3000), 'Home in the show window did nothing');
        await tab.evaluate('window.__opened.close()');
        assert.ok(await tab.waitFor(not(speaker), 4000), 'closing the show window did not end the show');

        // Ending the show closes its window.
        await choose(tab, 'New window');
        assert.ok(await tab.waitFor(`${speaker} && ${inWindow('cover')}`, 5000));
        await tab.press('Escape');
        assert.ok(await tab.waitFor(`${not(speaker)} && window.__opened.closed`, 4000), 'Escape did not close the show window');
        assert.deepEqual(tab.problems, []);
      } finally { await tab.close(); }
    });

    it('says the draft comment is here on landing on its slide', async () => {
      const shell = await browser.load(`${publicUrl}#slide-~plan`, { ready: "document.querySelector('[data-comments-button]')", ignore: [/\/favicon\.ico$/] });
      const doc = `document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument`;
      const fields = `[...${doc}.querySelectorAll('[data-comment-layer]'), ...document.querySelectorAll('[data-comment-layer]')].flatMap((l) => [...(l.shadowRoot?.querySelectorAll('textarea') ?? [])])`;
      const comment = `${doc}.querySelector('[role="toolbar"][aria-label="Insert"] button[aria-label="Comment"]')`;
      const heard = `${doc}.querySelector('[role="status"][aria-atomic="true"]')?.textContent`;
      const go = hash => shell.evaluate(`document.querySelector('iframe[name="open-artifacts-shell"]').contentWindow.location.hash = ${JSON.stringify(hash)}`);
      try {
        const heading = `${doc}?.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="plan"] h1')`;
        assert.ok(await shell.waitFor(`${heading} && ${comment}`, 8000), 'the deck did not open with Comment');
        await shell.evaluate(`${comment}.click()`);
        const point = await shell.evaluate(`(() => {
          const outer = document.querySelector('iframe[name="open-artifacts-shell"]').getBoundingClientRect(), r = (${heading}).getBoundingClientRect();
          return [outer.left + r.left + r.width / 2, outer.top + r.top + r.height / 2];
        })()`);
        await shell.click(...point);
        assert.ok(await shell.waitFor(`${fields}.length === 1`, 4000), 'no comment field after the click');
        await go('#slide-~end');
        assert.ok(await shell.waitFor(`${doc}.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide="end"]')`, 4000));
        assert.notEqual(await shell.evaluate(heard), 'Slide 3 of 3: Close. Your draft comment is here.');
        await go('#slide-~plan');
        assert.ok(await shell.waitFor(`${heard} === 'Slide 2 of 3: Plan. Your draft comment is here.'`, 4000), `heard: ${await shell.evaluate(heard)}`);
      } finally { await shell.close(); }
    });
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

/**
 * Drawing on a slide in comment mode with the shared annotation tools, with real pointer and key events: the toolbar,
 * the marks, the composer, what is stored (marks in slide pixels naming the deck's elements, the picture), the pins,
 * posted marks shown again, leaving with marks, a picture that cannot be taken, and what the agent is sent.
 */
describe('slides comment marks', { skip: skipFor('slides') || browserSkip }, () => {
  const FRAME = `document.querySelector('iframe[name="open-artifacts-shell"]')`;
  const DOC = `${FRAME}.contentDocument`;
  const SLIDE = `${DOC}.querySelector('[data-open-artifacts-mode="edit"][data-open-artifacts-slide]')`;
  const TOOLS = `${DOC}.querySelector('[data-annotate-toolbar]')?.shadowRoot`;
  /** Everything matching a selector in the deck's page, inside open shadow roots too. */
  const deep = sel => `((sel) => { const out = []; const walk = r => { for (const el of r.querySelectorAll('*')) { if (el.matches(sel)) out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(${DOC}); return out; })(${JSON.stringify(sel)})`;
  const named = (label, sel = 'button') => `${deep(sel)}.find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)})`;
  const toolNames = `[...(${TOOLS}?.querySelectorAll('button') ?? [])].map(b => b.getAttribute('aria-label') || b.textContent.trim())`;
  const toolPressed = `[...(${TOOLS}?.querySelectorAll('[data-annotate-tools] button[aria-pressed="true"]') ?? [])].map(b => (b.dataset.annotateMenu ? b.getAttribute('aria-description') : b.getAttribute('aria-label'))).join()`;
  const toolButton = label => `[...(${TOOLS}?.querySelectorAll('button') ?? [])].find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)})`;
  const commentsOn = `document.querySelector('[data-comments-button] button[aria-pressed]')?.getAttribute('aria-pressed') === 'true'`;
  /**
   * The Shell's button says comment mode is off. Not `!(commentsOn)`: `waitFor` asks every frame, and in the deck's
   * frame, which has no such button, that is always true.
   */
  const commentsOff = `document.querySelector('[data-comments-button] button[aria-pressed]')?.getAttribute('aria-pressed') === 'false'`;
  const composerField = `${deep('[data-comment-layer]')}.flatMap(l => [...(l.shadowRoot?.querySelectorAll('textarea') ?? [])]).find(t => t.closest('[data-comment-marks-line]') === null)`;
  const markButton = `${deep('[data-comment-mark]')}[0]?.textContent.trim()`;
  let run, root, publicUrl, browser, shell, mac;

  before(async () => {
    const { dir } = install(typePath('slides'));
    run = cli(dir, { HOME: tmpDir('marks-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('marks-state') });
    root = tmpDir('marks-deck');
    const project = path.join(root, 'project');
    fs.mkdirSync(path.join(project, 'slides'), { recursive: true });
    fs.writeFileSync(path.join(project, 'deck.json'), JSON.stringify({
      v: 5, lists: 'css', title: 'Coast', order: ['cover', 'plan'], cover: 'cover',
      format: { v: 1, shared: ['project/deck.css'] }, createdOnFiles: { v: 1, at: '2026-11-15T00:00:00Z' },
      sections: {}, faces: {}, designSystems: [],
    }));
    fs.writeFileSync(path.join(project, 'deck.css'), 'section { background: #ffffff; padding: 128px; } h1 { color: #123456; font-size: 120px; margin: 0; }');
    fs.writeFileSync(path.join(project, 'slides', 'cover.html'), '<section id="cover"><h1>Coast letters</h1><p>From the north shore</p></section>');
    fs.writeFileSync(path.join(project, 'slides', 'plan.html'), plan(1200));
    ({ url: publicUrl } = await run.json(['open', root, '--json']));
    browser = await launch({ width: 1440, height: 900 });
    shell = await browser.load(publicUrl + '#slide-~cover', { ready: `document.querySelector('[data-comments-button]') && ${SLIDE}?.querySelector('h1')` });
    mac = await shell.evaluate("navigator.platform.includes('Mac')");
  });
  after(async () => {
    await browser?.close();
    await run?.run(['stop', root]);
    removeTmp();
  });

  /** The plan slide, with its blue box at `left` (or none). */
  function plan(left) {
    const box = left === null ? '' : `<div style="position:absolute;left:${left}px;top:600px;width:400px;height:240px;background:#2670a0"></div>`;
    return `<section id="plan"><h1>Plan</h1><p>Read through the shared sheet.</p>${box}</section>`;
  }
  const threads = () => {
    const file = path.join(root, 'comments.json');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).threads : [];
  };
  const threadWith = text => threads().find(t => t.messages.some(m => m.text === text));
  /** A point on the slide on stage (slide pixels) in the window. */
  const onSlide = (x, y) => shell.evaluate(`(() => { const o = ${FRAME}.getBoundingClientRect(); const r = (${SLIDE}).getBoundingClientRect(); const k = r.width / 1920; return [o.left + r.left + ${x} * k, o.top + r.top + ${y} * k]; })()`);
  /** The box of an element's words on the slide on stage, slide pixels. */
  const wordsOf = sel => shell.evaluate(`(() => { const s = (${SLIDE}).getBoundingClientRect(); const k = s.width / 1920; const range = ${DOC}.createRange(); range.selectNodeContents((${SLIDE}).querySelector(${JSON.stringify(sel)})); const r = range.getBoundingClientRect(); return { x: (r.left - s.left) / k, y: (r.top - s.top) / k, w: r.width / k, h: r.height / k }; })()`);
  /**
   * Clicks an element where it rests: found again at each look (a card may still be moving into place, or be drawn
   * again), and in the same place on two looks 50 ms apart, within 4 s.
   */
  const clickOn = async el => {
    const where = `(() => { const e = ${el}; if (!e) return null; const o = ${FRAME}.getBoundingClientRect(); const r = e.getBoundingClientRect(); const top = e.ownerDocument === document; return [(top ? 0 : o.left) + r.left + r.width / 2, (top ? 0 : o.top) + r.top + r.height / 2]; })()`;
    const end = Date.now() + 4000;
    let at = await shell.evaluate(where);
    while (Date.now() <= end) {
      await new Promise(resolve => setTimeout(resolve, 50));
      const now = await shell.evaluate(where);
      if (now && at && now[0] === at[0] && now[1] === at[1]) break;
      at = now ?? at;
    }
    assert.ok(at && await shell.evaluate(`!!(${el})`), `nothing to click: ${el.slice(0, 160)}`);
    await shell.click(...at);
  };
  /** A pointer drag in small steps, as a mouse moves; `shift` held throughout. */
  const drag = async (from, to, { shift = false } = {}) => {
    const modifiers = shift ? 8 : 0;
    await shell.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0], y: from[1], modifiers });
    await shell.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: from[0], y: from[1], button: 'left', buttons: 1, clickCount: 1, modifiers });
    for (let n = 1; n <= 8; n++) {
      await shell.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0] + (to[0] - from[0]) * n / 8, y: from[1] + (to[1] - from[1]) * n / 8, button: 'left', buttons: 1, modifiers });
    }
    await shell.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to[0], y: to[1], button: 'left', buttons: 0, clickCount: 1, modifiers });
  };
  const dragOnSlide = async (from, to, options) => drag(await onSlide(...from), await onSlide(...to), options);
  /**
   * Whether any canvas of the comment layers shows the mark colour (#e03131, or #1971c2 for 'blue') within a few pixels
   * of a slide point (the draft being drawn, or posted marks shown again).
   */
  const inkAt = (x, y, color = 'red') => shell.evaluate(`(() => {
    const s = (${SLIDE}).getBoundingClientRect(), k = s.width / 1920, cx = s.left + ${x} * k, cy = s.top + ${y} * k;
    for (const canvas of ${deep('canvas')}) {
      if (canvas.closest('[data-open-artifacts-slide]')) continue;
      const r = canvas.getBoundingClientRect();
      if (!r.width || cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) continue;
      const fx = canvas.width / r.width, fy = canvas.height / r.height;
      const px = Math.round((cx - r.left) * fx), py = Math.round((cy - r.top) * fy), reach = Math.ceil(4 * fx);
      const d = canvas.getContext('2d').getImageData(Math.max(0, px - reach), Math.max(0, py - reach), reach * 2 + 1, reach * 2 + 1).data;
      const like = ${color === 'blue' ? '(r, g, b) => b > 150 && r < 90' : '(r, g, b) => r > 180 && g < 110 && b < 110'};
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128 && like(d[i], d[i + 1], d[i + 2])) return true;
    }
    return false;
  })()`);
  const key = (k, options) => shell.press(k, options);
  /**
   * Closes the open comment card with its close button (Escape would end comment mode), and goes back to the tools.
   * `n`: a thread just posted. The deck opens its card once the post's answer is back, after `comments.json` has the
   * thread (the test reads the file first on a busy machine): its card is waited for, so it does not open later.
   */
  const closeCard = async n => {
    const close = `${deep('button')}.find(b => b.getAttribute('aria-label') === 'Close' && b.getRootNode() !== ${TOOLS})`;
    if (n !== undefined && !await shell.waitFor(`${deep('[data-comment-card]')}.some(card => /#${n}(?!\\d)/.test(card.textContent))`, 6000)) {
      if (process.env.E2E_SHOTS) await shell.screenshot(path.join(process.env.E2E_SHOTS, `fail-card-${n}.png`));
      assert.fail(`the card of #${n} did not open after its post`);
    }
    if (await shell.evaluate(`!!${close}`)) await clickOn(close);
    assert.ok(await shell.waitFor(`!${close}`, 3000), 'the card stayed open');
    await clickOn(toolButton('Comment'));
  };
  const undo = () => key('z', { meta: mac, ctrl: !mac });
  const redo = () => key('z', { meta: mac, ctrl: !mac, shift: true });
  const near = (actual, expected, slack = 6) => assert.ok(Math.abs(actual - expected) <= slack, `${actual} is not within ${slack} of ${expected}`);
  /**
   * Turns comment mode on or off with the Shell's button. The button sends the opposite of what the deck last reported,
   * so it is pressed once the deck's report has reached it (the button attached, and showing the deck's state).
   */
  const setComments = async on => {
    const button = `document.querySelector('[data-comments-button] button[aria-pressed]')`;
    const deckOn = `!!${DOC}?.querySelector('[data-comment-capture]')`;
    assert.ok(await shell.waitFor(`${button}?.isConnected && ${SLIDE}?.querySelector('h1') && (${commentsOn}) === ${deckOn}`, 8000), 'the Shell and the deck disagree on comment mode');
    if ((await shell.evaluate(commentsOn)) !== on) await shell.evaluate(`${button}.click()`);
    assert.ok(await shell.waitFor(on ? `${commentsOn} && !!${TOOLS}` : commentsOff, 5000), `comment mode did not turn ${on ? 'on' : 'off'}: ${await shell.evaluate(`[${commentsOn}, !!${TOOLS}, !!${DOC}.querySelector('[data-comment-capture]'), ${FRAME}.contentWindow.location.hash]`)}`);
  };
  /**
   * Holds back the deck's answer to each new comment for `ms` (0: no more), after the server has written it: the page
   * then hears of a post well after `comments.json` has it, as on a busy machine. The Shell's page makes the call.
   */
  const lateAnswers = ms => shell.evaluate(`(() => {
    window.__lateMs = ${ms};
    if (!window.__fetch) {
      window.__fetch = window.fetch;
      window.fetch = async function (input, init) {
        const answer = await window.__fetch.call(this, input, init);
        if (!String(input?.url ?? input).includes('/_api/comments/create')) return answer;
        if (window.__lateMs > 0) await new Promise(resolve => setTimeout(resolve, window.__lateMs));
        window.__answered = (window.__answered ?? 0) + 1;
        return answer;
      };
    }
    return 1;
  })()`);
  /** How many answers to new comments the deck has had. */
  const answered = () => shell.evaluate('window.__answered ?? 0');
  const pinOf = n => `${deep('[data-comment-number]')}.find(p => p.getAttribute('data-comment-number') === '${n}')`;
  const showSlide = async id => {
    await shell.evaluate(`${FRAME}.contentWindow.location.hash = '#slide-~${id}'`);
    assert.ok(await shell.waitFor(`${SLIDE}?.getAttribute('data-open-artifacts-slide') === '${id}'`, 5000));
  };

  it('rests as a small toolbar where the bottom bar was, and takes the tool keys', async () => {
    await setComments(true);
    const names = await shell.evaluate(toolNames);
    for (const name of ['Comment', 'Pen', 'Shapes', 'Text', 'Close']) assert.ok(names.includes(name), `${name} missing from ${names}`);
    for (const name of ['Undo', 'Write comment']) assert.equal(names.includes(name), false, `${name} shows before anything is drawn`);
    assert.equal(names.some(name => name.startsWith('Ink color')), false, 'the colours show before anything is drawn');
    assert.equal(await shell.evaluate(toolPressed), 'Comment');
    // The bottom bar gives way: the toolbar sits inside the stage, on no other control.
    assert.equal(await shell.evaluate(`!!${DOC}.querySelector('[role="toolbar"][aria-label="Insert"]')`), false, 'the insert bar shows beside the tools');
    const fits = `(() => { const bar = ${TOOLS}.querySelector('[data-annotate-tools]').closest('[role="toolbar"]') ?? ${TOOLS}.querySelector('[data-annotate-tools]'); const r = bar.getBoundingClientRect(); const w = ${FRAME}.contentWindow; const main = ${DOC}.querySelector('main').getBoundingClientRect(); return r.left >= main.left && r.right <= main.right && r.bottom <= w.innerHeight && r.top > main.top + main.height / 2; })()`;
    assert.ok(await shell.evaluate(fits), 'the toolbar is outside the stage');
    await clickOn(toolButton('Pen'));
    assert.equal(await shell.evaluate(toolPressed), 'Pen');
    await key('p');
    assert.equal(await shell.evaluate(toolPressed), 'Comment', 'P again puts the pen down');
    await key('r');
    assert.equal(await shell.evaluate(toolPressed), 'Rectangle');
    await key('a');
    assert.equal(await shell.evaluate(toolPressed), 'Arrow');
    await key('v');
    assert.equal(await shell.evaluate(toolPressed), 'Comment');
    // With nothing drawn or selected, Escape ends comment mode.
    await key('Escape');
    assert.ok(await shell.waitFor(commentsOff, 4000), 'Escape left comment mode on');
    // At a narrow window the toolbar still fits.
    await shell.cdp('Emulation.setDeviceMetricsOverride', { width: 760, height: 700, deviceScaleFactor: 1, mobile: false });
    try {
      await setComments(true);
      assert.ok(await shell.waitFor(fits, 4000), 'the toolbar does not fit a narrow window');
    } finally {
      await shell.cdp('Emulation.clearDeviceMetricsOverride');
    }
    assert.ok(await shell.waitFor(fits, 4000));
  });

  it('draws a box round the title and an arrow from it, selects, undoes, moves and resizes them', async () => {
    const title = await wordsOf('h1');
    const box = { x1: title.x - 20, y1: title.y - 20, x2: title.x + title.w + 20, y2: title.y + title.h + 20 };
    // A point on the box's left edge away from its handles.
    const edgeY = box.y1 + (box.y2 - box.y1) / 4;
    // The wide window is back (the Shell may lay its frame out again): a press on the toolbar puts the keys in the
    // deck's page.
    await setComments(true);
    await clickOn(toolButton('Comment'));
    await key('r');
    assert.equal(await shell.evaluate(toolPressed), 'Rectangle');
    await dragOnSlide([box.x1, box.y1], [box.x2, box.y2]);
    // The toolbar shows it once the page has drawn again (a busy machine may take a moment).
    assert.ok(await shell.waitFor(`(${toolPressed}) === 'Comment'`, 4000), `the tool goes back to pick with the box selected: ${await shell.evaluate(toolPressed)}`);
    const names = await shell.evaluate(toolNames);
    for (const name of ['Ink color', 'Line width', 'Undo', 'Redo', 'Clear all', 'Write comment']) assert.ok(names.includes(name), `${name} missing from ${names}`);
    assert.ok(await inkAt(box.x1, edgeY), 'no box drawn');
    await undo();
    assert.equal(await inkAt(box.x1, edgeY), false, 'undo left the box');
    await redo();
    assert.ok(await inkAt(box.x1, edgeY), 'redo did not bring the box back');
    // Select it by its edge, move it 40 left, then pull its bottom-right corner 100 right and 30 down.
    await shell.click(...await onSlide(box.x1, edgeY));
    await dragOnSlide([box.x1, edgeY], [box.x1 - 40, edgeY]);
    assert.ok(await inkAt(box.x1 - 40, edgeY), 'the box did not move');
    assert.equal(await inkAt(box.x1, edgeY), false, 'the box stayed');
    await dragOnSlide([box.x2 - 40, box.y2], [box.x2 + 60, box.y2 + 30]);
    assert.ok(await inkAt(box.x2 + 60, box.y2 + 30 - (box.y2 - box.y1) / 4), 'the box did not grow');
    // Escape drops the selection and keeps comment mode on.
    await key('Escape');
    assert.ok(await shell.evaluate(commentsOn));
    // An arrow from the title's words out to the right, Shift holding it to 45°.
    await key('a');
    const from = [title.x + title.w - 40, title.y + title.h / 2];
    await dragOnSlide(from, [from[0] + 300, from[1] + 260], { shift: true });
    assert.equal(await shell.evaluate(toolPressed), 'Comment');
    assert.ok(await inkAt(from[0] + 140, from[1] + 140), 'no arrow at 45°');
  });

  it('types a text label and stamps steps that number themselves again after a delete', async () => {
    await key('t');
    await shell.click(...await onSlide(1300, 300));
    assert.ok(await shell.waitFor(`${deep('[data-annotate-text-field]')}.length === 1`, 4000), 'no text field');
    await shell.type('Bigger');
    await key('Enter', { meta: mac, ctrl: !mac });
    assert.ok(await shell.waitFor(`${deep('[data-annotate-text-field]')}.length === 0`, 4000), 'the label was not committed');
    assert.equal(await shell.evaluate(toolPressed), 'Comment', 'a typed label leaves the pick tool');
    // Steps from the shapes menu: 1, 2; deleting 1 makes 2 the 1.
    await clickOn(toolButton('Shapes'));
    await clickOn(`${deep('[role="menuitemcheckbox"]')}.find(item => item.textContent.includes('Step'))`);
    // The pick closes the menu, so the keys reach the tools again.
    assert.ok(await shell.waitFor(`!${deep('[role="menu"]')}.some(menu => menu.getBoundingClientRect().height > 0)`, 3000), 'the shapes menu stayed open');
    assert.equal(await shell.evaluate(toolPressed), 'Step');
    await shell.click(...await onSlide(1500, 820));
    await shell.click(...await onSlide(1700, 820));
    await key('v');
    await shell.click(...await onSlide(1500, 820));
    await key('Delete');
  });

  let first;
  it('posts the marks with the words, and keeps them with the comment in slide pixels naming the title', async () => {
    await clickOn(toolButton('Write comment'));
    assert.ok(await shell.waitFor(`${markButton} === 'Marks · 4'`, 4000), `Mark button: ${await shell.evaluate(markButton)}`);
    await shell.type('Make the title bigger');
    await key('Enter');
    assert.ok(await until(() => threadWith('Make the title bigger'), 10000), 'not posted');
    first = threadWith('Make the title bigger');
    if (process.env.E2E_SHOW_MARKS) console.log(JSON.stringify(first, null, 1));
    const message = first.messages[0];
    const annotation = message.annotation;
    assert.ok(annotation, 'no annotation');
    assert.deepEqual(annotation.space, { kind: 'slide', unit: 'px', width: 1920, height: 1080, at: { slide: 'cover', index: 1 } });
    assert.ok(annotation.frame.w > 0 && annotation.frame.h > 0);
    assert.deepEqual(annotation.marks.map(m => m.kind), ['rect', 'arrow', 'text', 'step']);
    const title = annotation.targets.findIndex(t => t.label === 'Coast letters');
    assert.ok(title >= 0, JSON.stringify(annotation.targets));
    assert.equal(annotation.targets[title].kind, 'text');
    const [rect, arrow, text, step] = annotation.marks;
    assert.ok(rect.covers?.includes(title), JSON.stringify(rect));
    assert.equal(arrow.from, title);
    near(Math.abs(arrow.x2 - arrow.x1), Math.abs(arrow.y2 - arrow.y1), 2);
    const words = await wordsOf('h1');
    near(rect.x1, words.x - 20 - 40);
    near(rect.x2, words.x + words.w + 20 + 60);
    near(rect.y2, words.y + words.h + 20 + 30);
    assert.equal(text.text, 'Bigger');
    near(text.x, 1300, 8);
    assert.equal(step.value, '1');
    near(step.x, 1700, 8);
    // Where the comment is, for the agent.
    assert.equal(first.location?.space?.at?.slide, 'cover');
    assert.ok(first.location?.target?.id, JSON.stringify(first.location));
    // The picture: a PNG of the slide with the marks, inside the limits, and its thumbnail.
    const folder = path.join(root, '_comments', message.id);
    const bytes = fs.readFileSync(path.join(folder, annotation.picture.file));
    assert.ok(bytes.length <= 2 * 1024 * 1024);
    const png = readPng(bytes);
    assert.deepEqual([png.width, png.height], [annotation.picture.width, annotation.picture.height]);
    assert.ok(Math.max(png.width, png.height) <= 1600);
    const red = pixelsLike(png, [224, 49, 49]);
    const ink = pixelsLike(png, [18, 52, 86]);
    assert.ok(red && red.n > 100, 'no marks in the picture');
    assert.ok(ink && ink.n > 100, 'no title in the picture');
    assert.ok(ink.x1 > red.x1 && ink.y1 > red.y1 && ink.y2 < red.y2, `the title (${JSON.stringify(ink)}) is not inside the box (${JSON.stringify(red)})`);
    assert.equal(fs.readFileSync(path.join(folder, 'thumb.webp')).subarray(0, 4).toString(), 'RIFF');
  });

  it('numbers the pins, redraws the marks while their thread is open, and keeps numbers after a resolve', async () => {
    const pin = n => `${deep('[data-comment-number]')}.find(p => p.getAttribute('data-comment-number') === '${n}')`;
    assert.ok(await shell.waitFor(`!!${pin(first.n ?? 1)}`, 4000), 'no numbered pin');
    // A plain comment on the subtitle, numbered next.
    await closeCard(first.n);
    await shell.click(...await onSlide(...(await wordsOf('p').then(b => [b.x + b.w - 20, b.y + b.h / 2]))));
    assert.ok(await shell.waitFor(`!!${composerField}`, 4000), 'no composer on the subtitle');
    await shell.type('Plain words');
    // The deck hears of this post 400 ms after the file has it: its card, opening then, is waited for before closing.
    await lateAnswers(400);
    await key('Enter');
    if (!await until(() => threadWith('Plain words'), 10000)) {
      if (process.env.E2E_SHOTS) await shell.screenshot(path.join(process.env.E2E_SHOTS, 'fail-plain.png'));
      assert.fail(`not posted: ${JSON.stringify(threads().map(t => t.messages.map(m => m.text)))}`);
    }
    await lateAnswers(0);
    const plain = threadWith('Plain words');
    assert.equal(plain.location?.target?.kind, 'text');
    assert.equal(plain.location?.target?.label, 'From the north shore');
    assert.equal(plain.messages[0].annotation, undefined);
    await closeCard(plain.n);
    // Opening the first thread draws its marks; closing it hides them.
    const rect = first.messages[0].annotation.marks[0];
    const edge = [rect.x1, rect.y1 + (rect.y2 - rect.y1) / 4];
    assert.equal(await inkAt(...edge), false, 'marks show with no thread open');
    await clickOn(pin(1));
    assert.ok(await shell.waitFor(`${deep('[data-comment-number]')}.length >= 2`, 4000));
    assert.ok(await until(() => inkAt(...edge), 4000), 'the open thread shows no marks');
    const card = `${deep('*')}.find(el => el.textContent.trim().startsWith('You') && el.textContent.includes('#1'))`;
    assert.ok(await shell.evaluate(`!!${card}`), 'the card does not say #1');
    await closeCard();
    assert.ok(await until(async () => !(await inkAt(...edge)), 4000), 'the marks stayed after closing');
    // Resolving #1 (from its card) keeps #2's number.
    await clickOn(pin(1));
    await clickOn(named('Resolve'));
    assert.ok(await until(() => threadWith('Make the title bigger').status === 'resolved', 8000), 'not resolved');
    assert.equal(threadWith('Plain words').n, 2);
    assert.equal(threadWith('Make the title bigger').n, 1);
  });

  it('starts a new comment after one posted while another card opened before its answer came back', async () => {
    await closeCard();
    await lateAnswers(1500);
    try {
      // Low on the slide, clear of the plain comment's pin.
      await shell.click(...await onSlide(960, 900));
      assert.ok(await shell.waitFor(`!!${composerField}`, 4000), 'no composer low on the slide');
      await shell.type('Sent as a card opens');
      const before = await answered();
      await key('Enter');
      // Written, and before the answer is back, the plain comment's card is opened: the comment on its way is set
      // aside with its words.
      assert.ok(await until(() => threadWith('Sent as a card opens'), 10000), 'not posted');
      await clickOn(pinOf(threadWith('Plain words').n));
      assert.ok(await shell.waitFor(`${deep('[data-comment-card]')}.some(card => card.textContent.includes('Plain words'))`, 4000), 'the plain comment\'s card did not open');
      if (process.env.E2E_SHOTS) await shell.screenshot(path.join(process.env.E2E_SHOTS, 'slides-marks-posting-card-opened.png'));
      assert.equal(await answered(), before, 'the answer came back before the card opened');
      assert.ok(await until(async () => (await answered()) > before, 6000), 'no answer to the post');
    } finally {
      await lateAnswers(0);
    }
    await closeCard();
    // Posted, nothing of it is held aside: a comment starts elsewhere, empty. Before, the copy set aside kept every
    // other spot from starting one.
    const title = await wordsOf('h1');
    await shell.click(...await onSlide(title.x + 40, title.y + title.h / 2));
    if (!await shell.waitFor(`!!${composerField}`, 4000)) {
      if (process.env.E2E_SHOTS) await shell.screenshot(path.join(process.env.E2E_SHOTS, 'fail-held-aside.png'));
      assert.fail('no composer elsewhere: the posted comment is still held aside');
    }
    assert.equal(await shell.evaluate(`${composerField}.value`), '');
    assert.equal(threads().filter(t => t.messages.some(m => m.text === 'Sent as a card opens')).length, 1, 'posted twice');
    await key('Escape');
    assert.ok(await shell.waitFor(`!${composerField}`, 4000), 'the composer stayed open');
    await setComments(true);
    await clickOn(toolButton('Comment'));
  });

  let boxThread;
  it('keeps marks round a box with the box, follows it when it moves, and shows the picture once it is gone', async () => {
    await showSlide('plan');
    await key('r');
    await dragOnSlide([1180, 580], [1620, 860]);
    await clickOn(toolButton('Write comment'));
    assert.ok(await shell.waitFor(`${markButton} === 'Marks · 1'`, 4000));
    // Posted with no words: the marks say it.
    await key('Enter');
    assert.ok(await until(() => threads().find(t => t.messages[0]?.annotation?.space?.at?.slide === 'plan'), 10000), 'marks alone were not posted');
    boxThread = threads().find(t => t.messages[0]?.annotation?.space?.at?.slide === 'plan');
    assert.equal(boxThread.messages[0].text, '');
    assert.equal(boxThread.location?.target?.kind, 'box', JSON.stringify(boxThread.location));
    const anchor = JSON.parse(boxThread.anchor);
    assert.ok(anchor.el, 'the marks are not anchored on the box');
    await closeCard(boxThread.n);
    // The box moves 400 left on disk: opening the thread draws the marks round it there.
    fs.writeFileSync(path.join(root, 'project', 'slides', 'plan.html'), plan(800));
    assert.ok(await shell.waitFor(`(${SLIDE}).querySelector('div[style*="left: 800px"],div[style*="left:800px"]') !== null`, 8000), 'the move did not reach the page');
    const pin = `${deep('[data-comment-number]')}.find(p => p.getAttribute('data-comment-number') === '${boxThread.n}')`;
    await clickOn(pin);
    assert.ok(await until(() => inkAt(780, 720), 4000), 'the marks did not follow the box');
    assert.equal(await inkAt(1180, 720), false);
    // The card shows the picture as an attachment, which opens full size; Escape closes it, not the card.
    await assertCardPicture({ run: expr => shell.evaluate(expr), wait: (expr, ms) => shell.waitFor(expr, ms), deep, close: () => key('Escape') });
    await closeCard();
    // Gone: the card shows the picture as it was posted, and says so.
    fs.writeFileSync(path.join(root, 'project', 'slides', 'plan.html'), plan(null));
    assert.ok(await shell.waitFor(`(${SLIDE}).querySelector('div[style*="background"]') === null`, 8000));
    await clickOn(`${deep('[data-comment-number]')}.find(p => p.getAttribute('data-comment-number') === '${boxThread.n}')`);
    assert.ok(await shell.waitFor(`${deep('[data-annotation-picture] img')}.length === 1`, 6000), 'no picture in the card');
    assert.match(await shell.evaluate(`${deep('[data-annotation-picture] figcaption')}[0].textContent`), /changed/);
    await closeCard();
  });

  it('leaves the marks where they were drawn when the pin is dragged to another spot', async () => {
    await showSlide('plan');
    await key('r');
    await dragOnSlide([300, 300], [700, 600]);
    await clickOn(toolButton('Write comment'));
    assert.ok(await shell.waitFor(`${markButton} === 'Marks · 1'`, 4000));
    await shell.type('Dragged away');
    await key('Enter');
    assert.ok(await until(() => threadWith('Dragged away')?.messages[0]?.annotation, 10000), 'not posted');
    const thread = threadWith('Dragged away');
    // The spot the marks were drawn on goes with them.
    assert.equal(thread.messages[0].annotation.anchor, thread.anchor);
    await closeCard(thread.n);
    await clickOn(pinOf(thread.n));
    assert.ok(await until(() => inkAt(300, 450), 4000), 'the open thread shows no marks');
    // The pin dragged 900 right and 200 down: it moves, the marks stay round where they were drawn.
    const [a, b] = [await onSlide(300, 300), await onSlide(1200, 500)];
    const from = await shell.evaluate(`(() => { const o = ${FRAME}.getBoundingClientRect(); const r = (${pinOf(thread.n)}).getBoundingClientRect(); return [o.left + r.left + r.width / 2, o.top + r.top + r.height / 2]; })()`);
    await drag(from, [from[0] + b[0] - a[0], from[1] + b[1] - a[1]]);
    assert.ok(await until(() => threadWith('Dragged away')?.anchor !== thread.anchor, 6000), 'the pin did not move');
    assert.ok(await until(async () => (await inkAt(300, 450)) && !(await inkAt(1200, 650)), 4000), 'the marks went with the pin');
    await closeCard();
  });

  it('adds marks to a comment on an element and keeps the element as its place', async () => {
    const heading = await wordsOf('h1');
    await shell.click(...await onSlide(heading.x + 10, heading.y + heading.h / 2));
    assert.ok(await shell.waitFor(`${markButton} === 'Add marks'`, 4000), 'no Add marks button');
    await assertMarkInHeader({ run: expr => shell.evaluate(expr), deep });
    await clickOn(named('Add marks'));
    await key('o');
    await dragOnSlide([1300, 200], [1600, 400]);
    await clickOn(toolButton('Write comment'));
    assert.ok(await shell.waitFor(`${markButton} === 'Marks · 1'`, 4000));
    await assertMarkInHeader({ run: expr => shell.evaluate(expr), deep });
    await shell.type('About the heading');
    await key('Enter');
    assert.ok(await until(() => threadWith('About the heading'), 10000));
    const thread = threadWith('About the heading');
    assert.equal(thread.location.target.label, 'Plan');
    assert.equal(thread.messages[0].annotation.marks[0].kind, 'ellipse');
    await closeCard(thread.n);
  });

  it('keeps a pen click as a dot in the colour chosen first, and keeps Undo and Redo after Clear all', async () => {
    await key('p');
    const names = await shell.evaluate(toolNames);
    for (const name of ['Ink color', 'Line width', 'Write comment']) assert.ok(names.includes(name), `${name} missing before the first mark: ${names}`);
    assert.equal(names.includes('Undo'), false, 'Undo shows with nothing to undo');
    await clickOn(toolButton('Ink color'));
    await clickOn(`${deep('[role="menuitemradio"]')}.find(item => item.textContent.trim() === 'Blue')`);
    assert.ok(await shell.waitFor(`!${deep('[role="menu"]')}.some(menu => menu.getBoundingClientRect().height > 0)`, 3000), 'the colour menu stayed open');
    assert.equal(await shell.evaluate(toolPressed), 'Pen', 'choosing a colour put the pen down');
    await shell.click(...await onSlide(200, 960));
    assert.ok(await until(() => inkAt(200, 960, 'blue'), 3000), 'a pen click left no blue dot');
    await clickOn(toolButton('Clear all'));
    assert.ok(await until(async () => !(await inkAt(200, 960, 'blue')), 3000), 'Clear all left the dot');
    const after = await shell.evaluate(toolNames);
    for (const name of ['Undo', 'Redo', 'Clear all']) assert.ok(after.includes(name), `${name} went with Clear all: ${after}`);
    await clickOn(toolButton('Undo'));
    assert.ok(await until(() => inkAt(200, 960, 'blue'), 3000), 'Undo did not bring the dot back');
    await clickOn(toolButton('Ink color'));
    await clickOn(`${deep('[role="menuitemradio"]')}.find(item => item.textContent.trim() === 'Red')`);
    await key('p');
  });

  it('ends a label on a click elsewhere, breaks a line with Alt+Enter, and adds a shape with Enter', async () => {
    const fields = `${deep('[data-annotate-text-field]')}`;
    await key('t');
    await shell.click(...await onSlide(400, 860));
    assert.ok(await shell.waitFor(`${fields}.length === 1`, 4000), 'no text field');
    await shell.type('one');
    await key('Enter', { alt: true });
    await shell.type('two');
    assert.equal(await shell.evaluate(`${fields}[0].value`), 'one\ntwo', 'Alt+Enter did not break the line');
    // A click elsewhere keeps the label, selects it, and opens no second field.
    await shell.click(...await onSlide(1100, 960));
    assert.ok(await shell.waitFor(`${fields}.length === 0`, 4000), 'the field stayed open');
    assert.equal(await shell.evaluate(toolPressed), 'Comment', 'the click elsewhere did not go back to the pick');
    assert.ok(await until(() => inkAt(410, 880), 3000), 'the label was not kept');
    // Enter with a tool adds it over the middle of what shows, selected.
    await key('Escape');
    await key('r');
    await key('Enter');
    assert.equal(await shell.evaluate(toolPressed), 'Comment', 'Enter left the rectangle tool in hand');
    assert.ok(await until(() => inkAt(720, 540), 3000), 'Enter added no rectangle in the middle');
  });

  it('makes one undo step of a held arrow key', async () => {
    const arrow = { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, modifiers: 8 };
    await shell.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...arrow });
    for (let n = 0; n < 5; n++) await shell.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', autoRepeat: true, ...arrow });
    await shell.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...arrow });
    assert.ok(await until(async () => !(await inkAt(720, 540)), 3000), 'the held arrow did not move the rectangle');
    await undo();
    assert.ok(await until(() => inkAt(720, 540), 3000), 'one undo did not put the rectangle back where it was');
    await undo();
    assert.ok(await until(async () => !(await inkAt(720, 540)), 3000), 'the second undo did not take the rectangle away');
    await redo();
  });

  it('steps through the toolbar with the arrows, Home and End, from one Tab stop', async () => {
    const focused = `${TOOLS}.activeElement?.getAttribute('aria-label') ?? ${TOOLS}.activeElement?.textContent.trim()`;
    await clickOn(toolButton('Comment'));
    assert.equal(await shell.evaluate(focused), 'Comment');
    assert.equal(await shell.evaluate(`[...${TOOLS}.querySelectorAll('[data-annotate-tools] button')].filter(b => b.tabIndex === 0).length`), 1, 'more than one Tab stop');
    await key('ArrowRight');
    assert.equal(await shell.evaluate(focused), 'Pen');
    await key('End');
    assert.equal(await shell.evaluate(focused), 'Close');
    await key('ArrowRight');
    assert.equal(await shell.evaluate(focused), 'Comment', 'the arrows do not wrap');
    await key('Home');
    await key('ArrowLeft');
    assert.equal(await shell.evaluate(focused), 'Close');
    assert.ok(await inkAt(720, 540), 'an arrow in the toolbar moved the selected mark');
  });

  it('draws with one finger while a second one rests, and keeps a stroke whose touch was cancelled', async () => {
    await key('p');
    const [ax, ay] = await onSlide(300, 1010);
    const [bx] = await onSlide(800, 1010);
    const [rx, ry] = await onSlide(1700, 300);
    const one = (x, y) => ({ x, y, id: 1, radiusX: 2, radiusY: 2, force: 1 });
    const rest = { x: rx, y: ry, id: 2, radiusX: 2, radiusY: 2, force: 1 };
    await shell.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [one(ax, ay)] });
    await shell.cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [one(ax + (bx - ax) / 4, ay)] });
    await shell.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [one(ax + (bx - ax) / 4, ay), rest] });
    for (let n = 2; n <= 8; n++) await shell.cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [one(ax + (bx - ax) * n / 8, ay), rest] });
    await shell.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [one(bx, ay)] });
    await shell.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.ok(await until(() => inkAt(550, 1010), 3000), 'the stroke went with the second finger');
    assert.equal(await inkAt(1700, 300), false, 'the resting finger drew');
    // A touch the browser cancels keeps what was drawn.
    const [cx, cy] = await onSlide(300, 1050);
    const [dx] = await onSlide(800, 1050);
    await shell.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [one(cx, cy)] });
    for (let n = 1; n <= 8; n++) await shell.cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [one(cx + (dx - cx) * n / 8, cy)] });
    await shell.cdp('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    assert.ok(await until(() => inkAt(550, 1050), 3000), 'a cancelled touch lost its stroke');
    await key('p');
    // Done here: drop these marks.
    await clickOn(toolButton('Close'));
    await clickOn(named('Discard'));
    assert.ok(await shell.waitFor(commentsOff, 4000));
    await setComments(true);
  });

  it('puts the keys in the comment field after Write comment, also when it is pressed again with the comment open', async () => {
    /** The comment field has focus (through the shadow roots it sits in). */
    const fieldFocused = `(() => { let a = ${DOC}.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return !!a && a === ${composerField}; })()`;
    const shape = async name => {
      await clickOn(toolButton('Shapes'));
      await clickOn(`${deep('[role="menuitemcheckbox"]')}.find(item => item.textContent.includes(${JSON.stringify(name)}))`);
      assert.ok(await shell.waitFor(`(${toolPressed}) === ${JSON.stringify(name)}`, 3000), `tool: ${await shell.evaluate(toolPressed)}`);
    };
    await shape('Rectangle');
    await dragOnSlide([300, 650], [600, 850]);
    await clickOn(toolButton('Write comment'));
    assert.ok(await shell.waitFor(fieldFocused, 3000), 'Write comment left focus off the comment field');
    // Typed at once, the letters are words in the field, not tool keys (T would take the Text tool).
    await shell.type('to');
    assert.equal(await shell.evaluate(`${composerField}.value`), 'to');
    // With the comment open, another mark, then Write comment again: the keys go to the field again.
    await shape('Ellipse');
    await dragOnSlide([900, 650], [1200, 850]);
    assert.ok(await shell.evaluate(`!!${composerField}`), 'the comment closed while marking');
    await clickOn(toolButton('Write comment'));
    assert.ok(await shell.waitFor(fieldFocused, 3000), 'Write comment pressed again left focus on the toolbar');
    await shell.type('tv');
    assert.equal(await shell.evaluate(`${composerField}.value`), 'totv', 'keys went to the tools');
    assert.equal(await shell.evaluate(toolPressed), 'Ellipse', 'a letter changed the tool');
    // Done here: drop the comment, its words and its marks.
    await clickOn(toolButton('Close'));
    await clickOn(named('Discard'));
    assert.ok(await shell.waitFor(commentsOff, 4000));
    await setComments(true);
  });

  it('drops the words written with the marks on Discard, and asks before leaving with words alone', async () => {
    const question = `${deep('[role="alertdialog"]')}[0]?.textContent ?? ''`;
    // Marks and words: the question names both; Keep editing keeps both.
    await key('r');
    await dragOnSlide([300, 650], [600, 850]);
    await clickOn(toolButton('Write comment'));
    assert.ok(await shell.waitFor(`!!${composerField}`, 3000), 'no comment field');
    await shell.type('unsent words');
    await clickOn(toolButton('Close'));
    assert.ok(await shell.waitFor(`(${question}).includes('Discard your marks and words?')`, 3000), `the question: ${await shell.evaluate(question)}`);
    await clickOn(named('Keep editing'));
    assert.ok(await shell.waitFor(`!(${question})`, 3000), 'the question stayed');
    assert.equal(await shell.evaluate(`${composerField}?.value`), 'unsent words', 'Keep editing lost the words');
    // Discard: marks and words go, and the next comment starts empty.
    await clickOn(toolButton('Close'));
    await clickOn(named('Discard'));
    assert.ok(await shell.waitFor(commentsOff, 4000));
    await setComments(true);
    await key('r');
    await dragOnSlide([300, 650], [600, 850]);
    await clickOn(toolButton('Write comment'));
    assert.ok(await shell.waitFor(`!!${composerField}`, 3000), 'no comment field');
    assert.equal(await shell.evaluate(`${composerField}.value`), '', 'the discarded words came back in the next comment');
    await clickOn(toolButton('Close'));
    await clickOn(named('Discard'));
    assert.ok(await shell.waitFor(commentsOff, 4000));
    // Words alone (a plain comment, no marks): Close asks, naming the comment.
    await setComments(true);
    await clickOn(toolButton('Comment'));
    await shell.click(...await onSlide(960, 300));
    assert.ok(await shell.waitFor(`!!${composerField}`, 3000), 'no comment field');
    await shell.type('just words');
    await clickOn(toolButton('Close'));
    assert.ok(await shell.waitFor(`(${question}).includes('Discard your comment?')`, 3000), `the question: ${await shell.evaluate(question)}`);
    await clickOn(named('Discard'));
    assert.ok(await shell.waitFor(commentsOff, 4000));
    await setComments(true);
    await shell.click(...await onSlide(960, 300));
    assert.ok(await shell.waitFor(`!!${composerField}`, 3000), 'no comment field');
    assert.equal(await shell.evaluate(`${composerField}.value`), '', 'the discarded words came back');
    await key('Escape');
  });

  it('asks before leaving with marks that are not posted', async () => {
    await key('r');
    await dragOnSlide([300, 700], [600, 900]);
    await clickOn(toolButton('Close'));
    const question = `${deep('[data-annotate-discard]')}[0]`;
    assert.ok(await shell.waitFor(`!!${question}`, 4000), 'no question');
    await clickOn(named('Keep editing'));
    assert.ok(await shell.waitFor(`!${question} && ${commentsOn}`, 4000));
    assert.ok(await inkAt(300, 750), 'Keep editing lost the marks');
    await clickOn(toolButton('Close'));
    await clickOn(named('Discard'));
    assert.ok(await shell.waitFor(commentsOff, 4000), 'Discard left comment mode on');
    await setComments(true);
    assert.equal((await shell.evaluate(toolNames)).includes('Write comment'), false, 'the marks came back');
  });

  it('offers to try again or post without a picture when the picture cannot be taken', async () => {
    const encode = `${FRAME}.contentWindow.HTMLCanvasElement.prototype`;
    await shell.evaluate(`${encode}.__toBlob = ${encode}.toBlob; ${encode}.toBlob = function (done) { setTimeout(() => done(null)); }`);
    try {
      await key('r');
      await dragOnSlide([300, 700], [600, 900]);
      await clickOn(toolButton('Write comment'));
      await shell.type('Picture refused');
      await key('Enter');
      assert.ok(await shell.waitFor(`!!${named('Try again')}`, 8000), 'no Try again');
      await shell.evaluate(`${encode}.toBlob = ${encode}.__toBlob`);
      await clickOn(named('Try again'));
      assert.ok(await until(() => threadWith('Picture refused')?.messages[0].annotation?.picture, 10000), 'Try again did not post the picture');
      // A picture that never comes: after the wait, post without it.
      await shell.evaluate(`${encode}.toBlob = function () {}`);
      await closeCard(threadWith('Picture refused').n);
      await key('r');
      await dragOnSlide([1300, 700], [1600, 900]);
      await clickOn(toolButton('Write comment'));
      await shell.type('Picture stuck');
      await key('Enter');
      assert.ok(await shell.waitFor(`!!${named('Post without picture')}`, 10000), 'no Post without picture after the wait');
      await clickOn(named('Post without picture'));
      assert.ok(await until(() => threadWith('Picture stuck'), 10000));
      const stuck = threadWith('Picture stuck').messages[0];
      assert.ok(stuck.annotation?.marks.length === 1);
      assert.equal(stuck.annotation.picture, undefined);
      assert.equal(fs.existsSync(path.join(root, '_comments', stuck.id)), false);
    } finally {
      await shell.evaluate(`${encode}.toBlob = ${encode}.__toBlob ?? ${encode}.toBlob`);
    }
    await closeCard(threadWith('Picture stuck').n);
  });

  it('sends the agent the number, the box, the marks naming the element and the picture', async () => {
    const waiter = await run.start(['wait', root, '--timeout', '60'], { firstLine: false });
    try {
      assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting')), 10000), 'the agent is not waiting');
      await showSlide('cover');
      const words = await wordsOf('h1');
      await key('r');
      await dragOnSlide([words.x - 16, words.y - 16], [words.x + words.w + 16, words.y + words.h + 16]);
      await clickOn(toolButton('Write comment'));
      const box = `${deep('[role="checkbox"]')}[0]`;
      assert.ok(await shell.waitFor(`!!${box}`, 6000), 'no Send to Agent');
      if ((await shell.evaluate(`${box}.getAttribute('aria-checked')`)) !== 'true') await clickOn(box);
      await shell.type('Tighten the title');
      await key('Enter');
      const { code } = await Promise.race([waiter.exited, new Promise(resolve => setTimeout(() => resolve({ code: 'timeout' }), 20000))]);
      const text = waiter.stdout();
      assert.equal(code, 0, text + waiter.stderr());
      const thread = threadWith('Tighten the title');
      assert.match(text, new RegExp(`Comment: #${thread.n}\\b`));
      assert.match(text, /Target box: x [\d.]+, y [\d.]+, w [\d.]+, h [\d.]+, in slide pixels 1920×1080/);
      assert.match(text, /Where: Slide 1 › Coast letters \(slide cover, index 1; text "Coast letters"/);
      assert.match(text, /Marks \(1\)[^\n]*\n {2}1\. [^\n]*box[^\n]*around text "Coast letters"/);
      const picture = /Picture: (.+)/.exec(text)?.[1]?.trim();
      assert.ok(picture && fs.existsSync(picture), `no picture file: ${picture}`);
    } finally {
      waiter.child.kill();
    }
    const { threads: read } = await run.json(['comments', root, '--json']);
    const annotated = read.find(t => t.messages.some(m => m.text === 'Tighten the title'));
    assert.equal(annotated.messages[0].annotation.marks[0].kind, 'rect');
  });

  it('lists the threads by number, with a thumbnail of the marks', async () => {
    await closeCard(threadWith('Tighten the title')?.n);
    await shell.evaluate("document.querySelector('[data-comments-button] button[aria-haspopup]').click()");
    const all = "[...document.querySelectorAll('[role=menuitem],[role=menuitemcheckbox]')].find(el => el.textContent.trim().startsWith('Show all comments'))";
    assert.ok(await shell.waitFor(all, 4000), `no Show all comments: ${await shell.evaluate("[...document.querySelectorAll('[role^=menuitem]')].map(el => el.textContent.trim())")}`);
    await shell.evaluate(all + '.click()');
    const numbers = `${deep('[data-comment-number]')}.filter(el => el.tagName === 'SPAN').map(el => el.textContent)`;
    // Open threads, newest first, by their numbers (a resolved one, #1 when the cases before went through, not among
    // them), as comments.json has them.
    const open = threads().filter(t => t.status !== 'resolved').map(t => t.n).sort((a, b) => b - a).map(n => `#${n} · `).join('|');
    assert.ok(await shell.waitFor(`${numbers}.join('|') === ${JSON.stringify(open)}`, 6000), `numbers: ${await shell.evaluate(numbers)}, open threads: ${open}`);
    assert.ok(await shell.waitFor(`${deep('[data-annotation-thumb] img')}.some(img => img.complete && img.naturalWidth > 0)`, 6000), 'no thumbnail in the list');
    // The plain comment has none.
    assert.ok(await shell.evaluate(`${deep('[data-annotation-thumb]')}.length < ${threads().length}`));
  });

  it('draws the marks at the screen’s pixels when only the pixel ratio changes', async () => {
    const shots = process.env.E2E_SHOTS;
    // A tab of its own: Chrome's emulation does not tell the deck's frame when the ratio goes back to 1, nor of any
    // later change once it missed one, so the tab is not used again (the helpers act on `shell`, this tab meanwhile).
    const main = shell;
    shell = await browser.load(publicUrl + '#slide-~cover', { ready: `document.querySelector('[data-comments-button]') && ${SLIDE}?.querySelector('h1')` });
    try {
      await ratioCase(shots);
    } finally {
      await shell.close();
      shell = main;
    }
  });

  async function ratioCase(shots) {
    await setComments(true);
    await clickOn(toolButton('Comment'));
    await key('r');
    assert.ok(await shell.waitFor(`${toolPressed} === 'Rectangle'`, 3000), `R took ${await shell.evaluate(toolPressed)}, not the box`);
    await dragOnSlide([300, 700], [600, 900]);
    // In the ink chosen last (a case before may have chosen blue).
    const ink = async () => (await inkAt(450, 700)) || inkAt(450, 700, 'blue');
    assert.ok(await until(ink, 3000), 'no box');
    const backing = `${deep('[data-comment-capture] canvas')}.map(c => [c.width, c.getBoundingClientRect().width, c.height, c.getBoundingClientRect().height])`;
    const at = async ratio => shell.waitFor(`(() => { const all = ${backing}; return all.length > 0 && all.every(([w, cw, h, ch]) => Math.abs(w - ${ratio} * cw) <= 2 && Math.abs(h - ${ratio} * ch) <= 2); })()`, 5000);
    const crop = async name => {
      if (!shots) return;
      const [x, y] = await onSlide(260, 660);
      const [x2, y2] = await onSlide(640, 940);
      const { data } = await shell.cdp('Page.captureScreenshot', { format: 'png', clip: { x, y, width: x2 - x, height: y2 - y, scale: 1 } });
      fs.mkdirSync(shots, { recursive: true });
      fs.writeFileSync(path.join(shots, name), Buffer.from(data, 'base64'));
    };
    assert.ok(await at(1), `canvas not at its size: ${JSON.stringify(await shell.evaluate(backing))}`);
    await crop('slides-marks-ratio-1.png');
    const size = await shell.evaluate(`(() => { const c = ${deep('[data-comment-capture] canvas')}[0].getBoundingClientRect(); return [c.width, c.height]; })()`);
    // Only the ratio changes: the window, and so every box on the page, keeps its size.
    await shell.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    try {
      assert.ok(await at(2), `the canvas kept its old backing store: ${JSON.stringify(await shell.evaluate(backing))}`);
      assert.deepEqual(await shell.evaluate(`(() => { const c = ${deep('[data-comment-capture] canvas')}[0].getBoundingClientRect(); return [c.width, c.height]; })()`), size, 'the canvas box changed');
      assert.ok(await ink(), 'the box was not drawn again');
      await crop('slides-marks-ratio-2.png');
    } finally {
      await shell.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    }
    // The way back to 1 is not checked (see above). The marks are dropped and their canvas with them.
    await clickOn(toolButton('Close'));
    await clickOn(named('Discard'));
    assert.ok(await shell.waitFor(commentsOff, 4000));
  }

  it('keeps a mark drawn at another zoom and on a sharper screen where the pointer was, with the card beside the marks', async () => {
    await shell.evaluate("document.querySelector('[data-comments-button] button[aria-haspopup]').click()");
    await key('Escape');
    await setComments(false);
    // Twice the pixels per point, and the stage zoomed in two steps from fit.
    await shell.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    try {
      assert.ok(await shell.waitFor(`devicePixelRatio === 2 && ${SLIDE}?.querySelector('h1')`, 8000), 'the deck is not shown at 2×');
      const scale = () => shell.evaluate(`(${SLIDE}).getBoundingClientRect().width / 1920`);
      const fit = await scale();
      const zoom = `${DOC}.querySelector('button[aria-label="Zoom"]')`;
      const zoomIn = `[...${DOC}.querySelectorAll('[role=menuitem]')].find(el => el.textContent.trim() === 'Zoom in')`;
      for (let n = 0; n < 2; n++) {
        await clickOn(zoom);
        await clickOn(zoomIn);
        await key('Escape');
        assert.ok(await shell.waitFor(`!${zoomIn}`, 3000), 'the zoom menu stayed open');
      }
      const zoomed = await scale();
      assert.ok(zoomed > fit * 1.1, `the stage did not zoom: ${fit} → ${zoomed}`);
      await setComments(true);
      await clickOn(toolButton('Comment'));
      assert.equal(await shell.evaluate(`(${toolButton('Write comment')})?.getAttribute('aria-disabled') === null`), false, 'marks from an earlier case are still drawn and not posted');
      await key('r');
      assert.ok(await shell.waitFor(`${toolPressed} === 'Rectangle'`, 3000), `R took ${await shell.evaluate(toolPressed)}, not the box`);
      // A box round the middle of the stage, wherever the zoomed slide puts it.
      const middle = await shell.evaluate(`(() => { const o = ${FRAME}.getBoundingClientRect(); const m = ${DOC}.querySelector('main').getBoundingClientRect(); return [o.left + m.left + m.width / 2, o.top + m.top + m.height / 2]; })()`);
      const from = [Math.round(middle[0] - 120), Math.round(middle[1] - 90)];
      const to = [Math.round(middle[0] + 60), Math.round(middle[1] + 30)];
      // A press on a pin or a card (an earlier case's thread) opens that thread rather than drawing.
      await assertClearStart(shell, from);
      await drag(from, to);
      // The live layer draws at the screen's pixels: its backing store is twice its size on the page.
      await drawnAt(shell, deep('[data-comment-capture] canvas'), 2, async () => `tool ${await shell.evaluate(toolPressed)}, at the start ${await pressLandsOn(shell, from)}`);
      const toSlide = point => shell.evaluate(`(() => { const o = ${FRAME}.getBoundingClientRect(); const r = (${SLIDE}).getBoundingClientRect(); const k = r.width / 1920; return [(${point[0]} - o.left - r.left) / k, (${point[1]} - o.top - r.top) / k]; })()`);
      const [x1, y1] = await toSlide(from);
      const [x2, y2] = await toSlide(to);
      await clickOn(toolButton('Write comment'));
      const cardBox = `(() => { const c = ${deep('[data-comment-card]')}[0]; const r = c?.getBoundingClientRect(); return r && r.width ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null; })()`;
      const marksBox = `(() => { const r = (${SLIDE}).getBoundingClientRect(); const k = r.width / 1920; return { left: r.left + ${Math.min(x1, x2)} * k, top: r.top + ${Math.min(y1, y2)} * k, right: r.left + ${Math.max(x1, x2)} * k, bottom: r.top + ${Math.max(y1, y2)} * k }; })()`;
      const apart = async what => {
        assert.ok(await shell.waitFor(`${cardBox}`, 4000), `no ${what}`);
        const [card, marks] = [await shell.evaluate(cardBox), await shell.evaluate(marksBox)];
        assert.ok(card.left >= marks.right || card.right <= marks.left || card.top >= marks.bottom || card.bottom <= marks.top, `the ${what} covers the marks: ${JSON.stringify({ card, marks })}`);
      };
      await apart('composer');
      await shell.type('Drawn zoomed in');
      await key('Enter');
      assert.ok(await until(() => threadWith('Drawn zoomed in'), 10000), 'not posted');
      const annotation = threadWith('Drawn zoomed in').messages[0].annotation;
      const [rect] = annotation.marks;
      near(rect.x1, x1, 1);
      near(rect.y1, y1, 1);
      near(rect.x2, x2, 1);
      near(rect.y2, y2, 1);
      // The picture keeps to the limit at twice the pixels.
      const png = readPng(fs.readFileSync(path.join(root, '_comments', threadWith('Drawn zoomed in').messages[0].id, annotation.picture.file)));
      assert.ok(Math.max(png.width, png.height) <= 1600, `picture ${png.width}×${png.height}`);
      await apart('card');
      await setComments(false);
    } finally {
      await shell.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    }
  });
  it('takes Escape and the mark keys on the toolbar after a menu as on the slide; Escape with a menu open only closes it', async () => {
    await setComments(true);
    // A focused control's tooltip shows as its menu gives focus back: it took the Escape meant for the tools.
    const tip = `${deep('[data-cds=Tooltip]')}.some(t => t.getBoundingClientRect().height > 0)`;
    const focused = `${TOOLS}.activeElement?.getAttribute('aria-label')`;
    const question = `${deep('[data-annotate-discard]')}[0]`;
    const menuOpen = `${deep('[role="menu"]')}.some(m => m.getBoundingClientRect().height > 0 && !m.closest('[data-ending-style]') && !m.hasAttribute('data-ending-style'))`;
    await clickOn(toolButton('Comment'));
    await key('a');
    await clickOn(toolButton('Shapes'));
    assert.ok(await shell.waitFor(menuOpen, 3000), 'no shapes menu');
    await key('Escape');
    assert.ok(await shell.waitFor(`!(${menuOpen}) && ${focused} === 'Shapes'`, 3000), `the menu stayed open or kept the focus: ${await shell.evaluate(focused)}`);
    assert.ok(await shell.evaluate(commentsOn), 'Escape on the open menu ended comment mode');
    assert.equal(await shell.evaluate(toolPressed), 'Arrow');
    await key('v');
    assert.equal(await shell.evaluate(toolPressed), 'Comment');
    assert.ok(await shell.waitFor(tip, 3000), 'no tooltip on the focused menu button');
    // Nothing drawn: Escape on the toolbar ends comment mode, as on the slide.
    await key('Escape');
    assert.ok(await shell.waitFor(commentsOff, 4000), 'Escape on the toolbar left comment mode on');

    // A box, selected once drawn; its colour chosen from the menu, focus back on the menu's button.
    await setComments(true);
    await clickOn(toolButton('Comment'));
    await key('r');
    await dragOnSlide([300, 700], [600, 900]);
    assert.ok(await until(() => inkAt(450, 700), 3000), 'no box');
    await clickOn(toolButton('Ink color'));
    const blue = `${deep('[role="menuitemradio"]')}.find(r => r.textContent.trim() === 'Blue')`;
    assert.ok(await shell.waitFor(`!!${blue}`, 3000), 'no colour menu');
    await clickOn(blue);
    assert.ok(await shell.waitFor(`!(${menuOpen}) && ${focused} === 'Ink color'`, 3000), `focus did not come back to the colour button: ${await shell.evaluate(focused)}`);
    assert.ok(await until(() => inkAt(450, 700, 'blue'), 3000), 'the selected box did not turn blue');
    // A plain button beside it: Up and Down move the selected box, Delete removes it, as on the slide.
    await key('ArrowLeft');
    assert.equal(await shell.evaluate(focused), 'Text');
    // Shift+Down moves 10 screen pixels a press.
    const top = 700 + 50 / await shell.evaluate(`(${SLIDE}).getBoundingClientRect().width / 1920`);
    for (let n = 0; n < 5; n++) await key('ArrowDown', { shift: true });
    assert.ok(await until(async () => !(await inkAt(450, 700, 'blue')) && await inkAt(450, top, 'blue'), 3000), 'Shift+Down on the toolbar did not move the box 50 px down');
    await key('Delete');
    assert.ok(await until(async () => !(await inkAt(450, top, 'blue')), 3000), 'Delete on the toolbar left the box');
    await undo();
    assert.ok(await until(() => inkAt(450, top, 'blue'), 3000), 'undo on the toolbar did not bring the box back');
    assert.equal(await shell.evaluate(focused), 'Text', 'the keys moved the focus');
    // Escape steps back as on the slide: the selection, then the question before dropping marks, which it closes. A
    // second box, selected once drawn; its colour menu opened and closed with Escape, which only closes it.
    await key('r');
    await dragOnSlide([900, 700], [1200, 900]);
    assert.ok(await until(() => inkAt(1050, 700, 'blue'), 3000), 'no second box');
    await clickOn(toolButton('Ink color'));
    assert.ok(await shell.waitFor(`!!${blue}`, 3000), 'no colour menu');
    await key('Escape');
    assert.ok(await shell.waitFor(`!(${menuOpen}) && ${focused} === 'Ink color'`, 3000));
    assert.ok(await shell.evaluate(`${commentsOn} && !${question}`), 'Escape on the open menu did more than close it');
    await key('Escape');
    assert.ok(await shell.evaluate(`${commentsOn} && !${question}`), 'the first Escape on the toolbar did more than drop the selection');
    await key('ArrowLeft');
    await key('Delete');
    assert.ok(await inkAt(1050, 700, 'blue'), 'the box was still selected after Escape');
    await key('Escape');
    assert.ok(await shell.waitFor(`!!${question}`, 4000), 'Escape on the toolbar did not ask before dropping the marks');
    await key('Escape');
    assert.ok(await shell.waitFor(`!${question} && ${commentsOn}`, 4000), 'Escape did not close the question');
    assert.ok(await inkAt(450, top, 'blue') && await inkAt(1050, 700, 'blue'), 'closing the question lost the marks');
    await clickOn(toolButton('Close'));
    await clickOn(named('Discard'));
    assert.ok(await shell.waitFor(commentsOff, 4000));
  });

  it('reaches the annotation tools, Write comment and the comment field with the keyboard, and goes back', async () => {
    await setComments(true);
    // A card left open by an earlier case (with its picture, a tall one) would take the stroke drawn mid-slide.
    if (await shell.evaluate(`${deep('[data-comment-card]')}.length > 0`)) {
      await clickOn(`${deep('[data-comment-card] button')}.find(b => b.getAttribute('aria-label') === 'Close')`);
      assert.ok(await shell.waitFor(`${deep('[data-comment-card]')}.length === 0 && ${commentsOn}`, 3000), `a card stayed open: ${await shell.evaluate(`${deep('[data-comment-card]')}.map(c => c.textContent.slice(0, 60))`)}`);
    }
    const doc = `document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument`;
    const seen = await walkAnnotateKeys(shell, { doc, frame: `document.querySelector('iframe[name="open-artifacts-shell"]')`, artifact: `${doc}.querySelector('[data-open-artifacts-comment-target]')`, tab: true });
    if (process.env.E2E_ANNOTATE_KEYS) console.log('annotate keys', JSON.stringify(seen));
  });
});
