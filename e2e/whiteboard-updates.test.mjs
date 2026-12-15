// Exercise saved edits in a clean installed editor with a separate home for every run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { cli } from './lib/cli.mjs';
import { clickOn } from './lib/editor.mjs';
import { png, until } from './lib/http.mjs';
import { browserOff, fixtures, install, removeTmp, skipFor, tmpDir, typePath } from './lib/target.mjs';

const shot = screenshots();
const query = selector => `document.querySelector(${JSON.stringify(selector)})`;
const action = name => `[...document.querySelectorAll('.wb-find-bar button')].find(el => el.textContent.trim() === ${JSON.stringify(name)})`;
const mac = process.platform === 'darwin';
const primary = mac ? { meta: true } : { ctrl: true };

describe('whiteboard editing across pages and layers', { skip: skipFor('whiteboard') || browserOff || !findChrome(), timeout: 120000 }, () => {
  let browser, run;
  before(async () => {
    const { dir } = install(typePath('whiteboard'));
    run = cli(dir, { HOME: tmpDir('wb-editor-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('wb-editor-state') });
    browser = await launch({ width: 1200, height: 800 });
  });
  after(async () => {
    await browser?.close();
    removeTmp();
  });

  async function openBoard(t, items, ready, options = {}) {
    const folder = tmpDir('wb-edit');
    const file = key => path.join(folder, 'db', key + '.json');
    const put = (key, value) => {
      fs.mkdirSync(path.dirname(file(key)), { recursive: true });
      fs.writeFileSync(file(key), JSON.stringify(value));
    };
    const get = key => JSON.parse(fs.readFileSync(file(key), 'utf8'));
    put('board/meta', { v: 1, title: 'Design review', order: Object.keys(items) });
    if (options.pages) put('board/pages', { pages: options.pages });
    for (const [sequence, step] of Object.entries(options.layout ?? {})) put('layout/' + sequence, step);
    for (const [id, item] of Object.entries(items)) put('elements/' + id, item);
    for (const [id, contentType, bytes] of options.blobs ?? []) {
      fs.mkdirSync(path.join(folder, '_blobs'), { recursive: true });
      fs.writeFileSync(path.join(folder, '_blobs', id), bytes);
      fs.writeFileSync(path.join(folder, '_blobs', id + '.json'), JSON.stringify({ name: id, contentType, bytes: bytes.length }));
    }
    const { url } = await run.json(['open', folder, '--type', 'whiteboard', '--json']);
    const entry = new URL(url);
    entry.searchParams.set('open_artifacts_bench', '1');
    if (options.lang) entry.searchParams.set('lang', options.lang);
    let page;
    t.after(async () => {
      await page?.close();
      await run.run(['stop', folder]);
    });
    page = await browser.load(entry.href, { ready: query(ready) });
    return { page, get, item: id => get('elements/' + id), folder, entry };
  }

  const note = { type: 'note', x: 10, y: 50, w: 220, h: 160, color: 'yellow', tilt: 0 };
  const grid = { type: 'table', x: 270, y: 50, head: true, color: 'white', cols: { a: { at: 1, w: 150 }, b: { at: 2, w: 190 } },
    rows: { one: { at: 1, a: 'Choice', b: 'Review' }, two: { at: 2, a: 'Red', b: '**Plum** tart' }, three: { at: 3, a: 'Blue', b: 'Berry' } } };

  it('keeps styled words, skips locked matches and reverts changes to multiple pages in one step', async t => {
    const { page: p, item } = await openBoard(t, {
      short: { ...note, text: 'A plum' },
      stable: { ...note, y: 260, text: 'Plum tree', locked: true },
      choices: grid,
      remote: { ...note, text: '[Plum](https://example.com/fruit)', page: 'p2' },
    }, '#wb-short', { pages: { p1: { name: 'First', at: 1 }, p2: { name: 'Second', at: 2 } } });
    await p.press('h', mac ? { meta: true, shift: true } : primary);
    const field = query('.wb-find-bar input');
    const count = query('.wb-find-bar [aria-hidden="true"]:is(span)');
    const matches = async n => assert.ok(await p.waitFor(`${count}?.textContent.endsWith('/${n}')`, 4500), `Expected ${n} matches, got ${await p.evaluate(count + '?.textContent')}`);
    assert.ok(await p.waitFor(`${field} && document.activeElement === ${field}`, 4000));
    await p.type('Plum');
    await matches(4);
    await clickOn(p, action('Match case'));
    await matches(3);
    const scope = query('.wb-find-bar select');
    const setScope = value => p.evaluate(`${scope}.value = '${value}'; ${scope}.dispatchEvent(new Event('change', { bubbles: true }))`);
    await setScope('here');
    await matches(2);
    await setScope('all');
    await matches(3);
    await clickOn(p, query('.wb-find-bar [aria-label="Replace with"]'));
    await p.type('Lemon');
    await clickOn(p, action('Replace all'));
    assert.ok(await p.waitFor(`${action('Undo')} && ${query('.wb-find-bar')}.innerText.includes('Replaced 2')`, 4000));
    assert.ok(await until(() => item('remote').text === '[Lemon](https://example.com/fruit)' && item('choices').rows.two.b === '**Lemon** tart'));
    assert.equal(item('short').text, 'A plum');
    assert.equal(item('stable').text, 'Plum tree');
    await shot(p, 'whiteboard-replace.png');
    await clickOn(p, action('Undo'));
    assert.ok(await until(() => item('remote').text.startsWith('[Plum]') && item('choices').rows.two.b === '**Plum** tart'));
    await matches(3);
    await p.press('Escape');
    assert.ok(await p.waitFor(`!${field}`, 3000));
  });

  it('keeps votes in the row while a table moves and resets a column alignment', async t => {
    const { page: p, item } = await openBoard(t, {
      choices: grid,
      vote1: { type: 'sticker', cell: ['choices', 'two', 'a'], w: 22, h: 22, glyph: '\ud83d\udc4d' },
      vote2: { type: 'sticker', cell: ['choices', 'two', 'a'], w: 22, h: 22, glyph: '\ud83c\udf89' },
    }, '#wb-vote2');
    const cell = query('#wb-choices [data-wb-row="two"][data-wb-col="a"]');
    const center = el => `(r => [r.x + r.width / 2, r.y + r.height / 2])(${el}.getBoundingClientRect())`;
    const inCell = id => `((x,y,r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)(...${center(query('#wb-' + id))}, ${cell}.getBoundingClientRect())`;
    assert.ok(await p.waitFor(`${cell} && ${inCell('vote1')} && ${inCell('vote2')}`), 'both votes land in the requested cell');
    const before = await p.evaluate(center(query('#wb-vote1')));
    assert.notDeepEqual(before, await p.evaluate(center(query('#wb-vote2'))));
    const target = query('#wb-choices [data-wb-row="two"][data-wb-col="b"]');
    await clickOn(p, target);
    await p.press('ArrowDown', { shift: true });
    assert.ok(await until(() => item('choices').y !== grid.y), 'moves the table');
    assert.ok(await p.waitFor(`${inCell('vote1')} && ${center(query('#wb-vote1'))}[1] > ${before[1]}`), 'moves the votes too');
    await p.press('Enter');
    const alignment = query('[aria-label^="Alignment:"]');
    assert.ok(await p.waitFor(alignment, 4000));
    const align = async title => {
      await clickOn(p, alignment);
      const item = `[...document.querySelectorAll('[role^="menuitem"]')].find(node => node.textContent.trim() === '${title}')`;
      assert.ok(await p.waitFor(item, 4000), title);
      await clickOn(p, item);
    };
    await align('Right');
    assert.ok(await until(() => Object.values(item('choices').aligns ?? {}).includes('right')));
    await shot(p, 'whiteboard-cell-votes.png');
    await align('Use table alignment');
    assert.ok(await until(() => !Object.values(item('choices').aligns ?? {}).includes('right')));
    assert.deepEqual(item('vote1').cell.slice(0, 3), ['choices', 'two', 'a']);
  });

  it('finds an arrow label, moves the bend and undoes the move', async t => {
    const { page: p, item } = await openBoard(t, {
      a: { ...note, text: 'Draft' },
      b: { ...note, x: 580, text: 'Ready' },
      arc: { type: 'arrow', from: 'a', to: 'b', bow: 0.3, head: 'end', label: 'Approve', color: 'ink' },
    }, '#wb-arc .wb-arrow-label');
    await p.press('f', primary);
    assert.ok(await p.waitFor(`document.activeElement === ${query('.wb-find-bar input')}`));
    await p.type('Approve');
    assert.ok(await p.waitFor(`${query('#wb-arc[data-wb-found]')} && ${query('.wb-find-bar')}.innerText.includes('1/1')`, 4000));
    await p.press('Escape');
    await clickOn(p, query('#wb-arc .wb-arrow-label'));
    const line = query('#wb-arc g > path');
    const before = await p.evaluate(`${line}.getAttribute('d')`);
    await p.press('ArrowRight', { alt: true });
    assert.ok(await until(() => item('arc').bowAt > 0.5));
    assert.notEqual(await p.evaluate(`${line}.getAttribute('d')`), before);
    await p.press('z', primary);
    assert.ok(await until(() => (item('arc').bowAt ?? 0.5) === 0.5));
    assert.equal(await p.evaluate(`${line}.getAttribute('d')`), before);
  });

  it('crops a video from its controls and saves the same poster and source', async t => {
    const still = 'a'.repeat(32), clip = 'b'.repeat(32);
    const { page: p, item } = await openBoard(t, {
      film: { type: 'image', x: 0, y: 0, w: 360, h: 220, src: '_blob/' + still, video: '_blob/' + clip },
    }, '#wb-film img', { blobs: [[still, 'image/png', png([40, 64, 122])], [clip, 'video/webm', fs.readFileSync(path.join(fixtures, 'whiteboard/blue.webm'))]] });
    const img = query('#wb-film img');
    assert.ok(await p.waitFor(`${img}.naturalWidth > 0`));
    const [x, y] = await p.evaluate(`(r => [r.left + 20, r.top + 20])(${img}.getBoundingClientRect())`);
    await p.click(x, y);
    const crop = query('button[aria-label="Crop"]');
    assert.ok(await p.waitFor(`${crop} && !${crop}.disabled`));
    await clickOn(p, crop);
    assert.ok(await p.waitFor(query('.wb-crop')));
    await p.press('=');
    await p.press('Enter');
    assert.ok(await until(() => item('film').crop?.zoom > 1));
    assert.equal(item('film').video, '/_blob/' + clip);
    assert.equal(item('film').src, '/_blob/' + still);
    await clickOn(p, query('#wb-film [data-video-play]'));
    assert.ok(await p.waitFor(`${query('#wb-film video')}?.currentTime > 0.1`));
  });

  it('looks up a linked dashboard, shows it read-only, enables its editor and goes back to a card', async () => {
    const env = {
      OPEN_ARTIFACTS_HOME: tmpDir('wb-host'), OPEN_ARTIFACTS_USER_TYPES: tmpDir('wb-types'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('wb-servers'), OPEN_ARTIFACTS_BROWSER: 'none',
    };
    const held = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
    Object.assign(process.env, env);
    let daemon, p;
    try {
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      daemon = await startDaemon({ port: 0, idleMs: 0, quiet: true, browse: null, builtinTypesDir: path.dirname(typePath('whiteboard')) });
      const caller = { harness: 'e2e', session: 'board-card', workspace: tmpDir('wb-client') };
      const make = async (type, title, files) => {
        const made = await daemon.tools.call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/' + type, title, open: 'never' }, caller);
        assert.equal(made.error, undefined, JSON.stringify(made.error));
        const { root, id } = daemon.store.require(made.url);
        for (const [key, body] of Object.entries(files)) {
          const file = path.join(root, 'db', key + '.json');
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, JSON.stringify(body));
        }
        return { id, root };
      };
      const data = await make('data', 'Fruit prices', {
        'dash/meta': { title: 'Fruit prices' },
        'files/index.html': { text: '<main><h1 id="prices">Fruit prices</h1><p>January review</p></main>' },
      });
      const href = 'open-artifacts://artifact/' + data.id;
      const board = await make('whiteboard', 'Reports', {
        'board/meta': { v: 1, title: 'Reports', order: ['summary'] },
        'elements/summary': { type: 'link', x: 0, y: 0, title: 'Older title', href },
      });
      const saved = () => JSON.parse(fs.readFileSync(path.join(board.root, 'db/elements/summary.json'))).preview;
      const label = query('#wb-summary .al-title');
      const check = async (condition, message) => assert.ok(await until(async () => (await p.evaluateAll(condition)).some(Boolean), 12000), message);
      const click = async selector => {
        await check(`!!${query(selector)}`, selector);
        if (selector === '[data-wb-card-edit]') {
          await p.evaluateAll(`${query(selector)}?.focus({ preventScroll: true })`);
          await check(`document.activeElement?.matches(${JSON.stringify(selector)})`, 'focus ' + selector);
          await p.press('Enter');
          return;
        }
        const inner = (await p.evaluateAll(`(() => {
          const r = ${query(selector)}?.getBoundingClientRect();
          return r ? [r.left + r.width * .5, r.top + r.height * .5] : null;
        })()`)).find(Boolean);
        const top = await p.evaluate(`document.querySelector('iframe').getBoundingClientRect().top`);
        // Extend the selection so a press on the link won't leave the board.
        await p.click(inner[0], inner[1] + top, { shift: selector === '#wb-summary .al-title' });
      };
      p = await browser.load(`${daemon.origin}/a/${board.id}`, { ready: label, settle: 300 });
      await check(`${label}?.textContent === 'Fruit prices'`, 'uses the host title');
      await click('#wb-summary .al-title');
      await click('[data-wb-card-switch]');
      await check(`document.documentElement.classList.contains('dash-inline-view') && !!document.querySelector('#prices')`, 'opens the read-only dashboard');
      assert.ok(await until(() => saved()?.editable === false));
      await shot(p, 'whiteboard-preview.png');
      await click('[data-wb-card-edit]');
      assert.ok(await until(() => saved()?.editable === true));
      await check(`${query('.wb-linked-preview iframe')}?.src.endsWith('toolbar=0')`, 'switches to the editor');
      await click('[data-wb-card-switch]');
      assert.ok(await until(() => saved() === undefined));
      await check(`${label} && !${query('.wb-linked-preview')}`, 'unmounts the editor');
    } finally {
      await p?.close();
      await daemon?.close();
      for (const [key, value] of Object.entries(held)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('labels the heat scale, fills and header outside the text in a cell', async t => {
    const { page: p } = await openBoard(t, {
      budget: { ...grid, rows: { one: grid.rows.one, two: { ...grid.rows.two, b: '23' }, three: { ...grid.rows.three, b: '78' } },
        heat: { cols: { b: 'blue' } }, fills: { two: { a: 'yellow' }, three: { a: 'yellow' } } },
    }, '#wb-budget td');
    const description = selector => p.evaluate(`${query('#wb-budget' + selector)}?.getAttribute('aria-description')`);
    assert.equal(await description(''), 'Heat map Blue: \u201cReview\u201d. Fill Yellow: \u201cChoice\u201d.');
    assert.equal(await description(' [data-wb-row="two"][data-wb-col="b"]'), 'Heat map: Blue, lowest');
    assert.equal(await description(' [data-wb-row="three"][data-wb-col="b"]'), 'Heat map: Blue, highest');
    assert.equal(await description(' [data-wb-row="three"][data-wb-col="a"]'), 'Fill color: Yellow');
    assert.deepEqual(p.problems, []);
  });

  it('prepares a scoped Turn into request without sending it or replacing a draft', async t => {
    const { page: p, folder } = await openBoard(t, {
      peach: { ...note, text: 'Share a report' },
      plum: { ...note, x: 350, text: 'Compare the results' },
    }, '#wb-peach');
    const waiting = await run.start(['wait', folder, '--timeout', '45'], { firstLine: false });
    t.after(async () => {
      waiting.child?.kill('SIGTERM');
      await waiting.exited;
    });
    assert.ok(await p.waitFor(query('[data-wb-ask]'), 15000));
    await clickOn(p, query('#wb-peach'));
    await p.press('a', primary);
    const button = query('[data-testid="wb-turn-into"]');
    assert.ok(await p.waitFor(button, 5000), 'selected multiple items');
    await clickOn(p, button);
    const slides = `[...document.querySelectorAll('[role="menuitem"]')].find(el => el.textContent.trim() === 'Slides')`;
    assert.ok(await p.waitFor(slides));
    await clickOn(p, slides);
    const field = query('.wb-ask-panel textarea');
    assert.ok(await p.waitFor(`${field}?.value.includes('slide deck') && document.activeElement === ${field}`));
    assert.ok(await p.evaluate(`${query('.wb-ask-panel')}.textContent.includes('2')`));
    await shot(p, 'whiteboard-selection-request.png');
    await p.press('Escape');
    assert.ok(await p.waitFor(`${button}?.getAttribute('aria-disabled') === 'true'`, 4000));
    const inbox = path.join(folder, '_agent', 'inbox');
    assert.ok(!fs.existsSync(inbox) || fs.readdirSync(inbox).length === 0);
    assert.deepEqual(p.problems, []);
  });

  it('keeps an edited meeting card and applies the next numbered update just once', async t => {
    const { page: p, folder, item, get } = await openBoard(t, {
      mine: { ...note, text: 'Outside the meeting' },
    }, '#wb-mine', { layout: {
      1: { at: new Date().toISOString(), cover: { title: 'Launch rehearsal' },
        stops: [{ id: 'send', title: 'Release checklist', blocks: [{ form: 'flow', items: [
          { id: 'step1', text: 'Plan' }, { id: 'step2', text: 'Practice' }, { id: 'step3', text: 'Share' },
        ] }] }], next: ['Review dates'] },
    } });
    const stage = name => `[...document.querySelectorAll('.wb-el')].find(e => e.innerText.trim() === ${JSON.stringify(name)})`;
    const order = () => get('board/meta').order;
    const hasLayout = () => fs.existsSync(path.join(folder, 'db/board/layout.json'));
    assert.ok(await p.waitFor(stage('Plan')), 'the first update is drawn');
    assert.ok(await until(() => hasLayout() && order().length > 5, 15000), 'writes the editable projection');
    const id = order().find(key => item(key).text === 'Plan');
    assert.ok(id);
    await shot(p, 'whiteboard-meeting.png');
    await clickOn(p, stage('Plan'));
    await p.press('Enter');
    assert.ok(await p.waitFor(`document.activeElement?.isContentEditable`, 4000));
    await p.press('ArrowRight');
    await p.type(' agenda');
    await p.press('Escape');
    assert.ok(await until(() => item(id).text === 'Plan agenda', 8000));
    const step = { at: new Date().toISOString(), stops: [{ id: 'send', blocks: [{ items: [
      { id: 'step1', text: 'Reset' }, { id: 'step2', text: 'Rehearse' },
    ] }] }], decided: ['Go live'] };
    await run.json(['write-db', folder, JSON.stringify([{ op: 'set', path: 'layout/2', data: step }])]);
    assert.ok(await p.waitFor(stage('Rehearse'), 12000), 'a second update reaches the board');
    assert.ok(await until(() => order().some(key => item(key).text === 'Rehearse'), 10000));
    assert.equal(item(id).text, 'Plan agenda');
    const after = order();
    // Wait for the new document: Page.reload answers while the old one still shows the board.
    const loaded = await p.evaluate('performance.timeOrigin');
    await p.cdp('Page.reload', {});
    assert.ok(await p.waitFor(`performance.timeOrigin !== ${loaded} && ${stage('Plan agenda')}`));
    assert.ok(await p.waitFor(stage('Rehearse')));
    assert.deepEqual(order(), after);
    assert.equal(new Set(after).size, after.length);
    assert.deepEqual(p.problems, []);
  });

  it('draws a seated person on both sides of a desk, edits the lettering layer and reopens the same PNG', async t => {
    const frame = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 260">' +
      '<g id="kit" data-person="floor 236 246; tall 218; who Kit; legs sit; near wave; over upper"/>' +
      '<g id="desk"><rect x="114" y="144" width="243" height="96" rx="4" fill="#98704b"/></g>' +
      '<g id="kit-front"/><g id="sign"><text x="350" y="64" fill="#334772" font-size="26">\u4f60\u597d Kit</text></g></svg>';
    const src = 'data:image/svg+xml;base64,' + Buffer.from(frame).toString('base64');
    const picture = { type: 'image', x: 20, y: 30, w: 780, h: 422, by: 'agent', style: 'marker', alt: 'Welcome desk', src };
    const { page: p, item, folder } = await openBoard(t, { welcome: picture }, '#wb-welcome');
    const decoded = () => {
      const { src } = item('welcome');
      const body = src.slice(src.indexOf(',') + 1);
      return src.startsWith('data:image/svg+xml;base64,') ? Buffer.from(body, 'base64').toString('utf8') : body;
    };
    const saved = () => (decoded().match(/data-drawn=/g) ?? []).length === 2;
    const painted = `${query('#wb-welcome img')}?.naturalWidth > 0 && ${query('#wb-welcome img')}.src.startsWith('blob:')`;
    assert.ok(await until(saved, 15000), 'saves both generated groups');
    assert.ok(await p.waitFor(painted, 20000), 'paints the picture');
    const file = path.join(folder, 'db/elements/welcome.json');
    const contents = decoded();
    assert.ok(contents.includes('\u4f60\u597d Kit') && contents.includes('data-person='));
    const render = () => p.evaluate(`window.__openArtifactsWhiteboard.picture('png')`, { timeout: 30000 });
    const original = await render();
    assert.ok(original?.length > 5000);
    await shot(p, 'whiteboard-people.png');
    await clickOn(p, query('#wb-welcome'));
    const layers = query('[data-wb-layers]');
    assert.ok(await p.waitFor(layers));
    await clickOn(p, layers);
    const row = `[...document.querySelectorAll('[role^=menuitem]')].find(node => /Sign/i.test(node.textContent))`;
    assert.ok(await p.waitFor(row, 5000), 'the words are a layer');
    await clickOn(p, row);
    assert.ok(await p.waitFor(query('[data-wb-layer-frame]'), 4000));
    await p.press('ArrowDown', { shift: true });
    assert.ok(await until(() => decoded() !== contents && saved(), 10000), 'persists the placement without redrawing the body');
    const placed = await render();
    assert.ok(placed !== original, 'moving a line of text changes the export');
    const changed = fs.statSync(file).mtimeMs;
    // Page.reload answers before the new document replaces the old one, which still paints the picture and has the hook.
    const before = await p.evaluate('performance.timeOrigin');
    await p.cdp('Page.reload', {});
    assert.ok(await p.waitFor(`performance.timeOrigin !== ${before} && ${painted} && typeof window.__openArtifactsWhiteboard?.picture === 'function'`, 20000));
    assert.equal(await render() === placed, true, 'the saved scene exports identically');
    assert.equal(fs.statSync(file).mtimeMs, changed, 'loading does not trigger a second save');
    assert.deepEqual(p.problems, []);
  });

  it('stops an entrance on input and honors reduced motion for the next update', async t => {
    const { page: p, folder } = await openBoard(t, { before: { ...note, text: 'First' } }, '#wb-before');
    const add = async (id, x) => run.json(['write-db', folder, JSON.stringify([
      { op: 'set', path: 'elements/' + id, data: { ...note, x, text: id, by: 'agent' } },
    ])]);
    const reduced = value => p.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
    await reduced('no-preference');
    await p.evaluate(`(() => {
      const animate = Element.prototype.animate;
      window.entrances = [];
      Element.prototype.animate = function(keyframes, options) {
        if (options?.id === 'board-entrance') window.entrances.push(this.id);
        return animate.call(this, keyframes, options);
      };
    })()`);
    await add('here', 205);
    assert.ok(await p.waitFor('window.entrances.includes("wb-here")', 10000));
    await p.press('Escape');
    assert.equal(await p.evaluate(`document.getAnimations().filter(animation => animation.id === 'board-entrance').length`), 0);
    await reduced('reduce');
    assert.ok(await p.waitFor("matchMedia('(prefers-reduced-motion: reduce)').matches"));
    await add('still', 280);
    assert.ok(await p.waitFor(query('#wb-still'), 12000));
    await p.evaluate('new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok(true))))');
    assert.deepEqual(await p.evaluate('window.entrances'), ['wb-here']);
    assert.deepEqual(p.problems, []);
  });

  it('localizes controls without translating stored words, user substitutions or color codes', async t => {
    const before = { ...note, text: 'Delete {1} Undo \u4fbf\u7b7e' };
    const { page: p, item, get } = await openBoard(t, { idea: before, choices: grid }, '#wb-idea', { lang: 'zh-CN' });
    assert.equal(await p.evaluate('document.documentElement.lang'), 'zh-Hans');
    assert.ok(await p.waitFor(query('[aria-label="\u767d\u677f\u5de5\u5177"]'), 2500));
    assert.equal(await p.evaluate(query('#wb-idea') + '.textContent.includes("Delete {1} Undo \u4fbf\u7b7e")'), true);
    await p.press('h', mac ? { meta: true, shift: true } : primary);
    const field = query('.wb-find-bar input');
    assert.ok(await p.waitFor(`${field} && document.activeElement === ${field}`, 4000));
    await p.type('Delete');
    assert.ok(await p.waitFor(`${action('\u5168\u90e8\u66ff\u6362')}?.disabled === false`, 4500));
    await clickOn(p, action('\u533a\u5206\u5927\u5c0f\u5199'));
    await clickOn(p, query('.wb-find-bar [aria-label="\u66ff\u6362\u4e3a"]'));
    await p.type('Redo {2}');
    await shot(p, 'whiteboard-language.png');
    await clickOn(p, action('\u5168\u90e8\u66ff\u6362'));
    assert.ok(await until(() => item('idea').text === 'Redo {2} {1} Undo \u4fbf\u7b7e'));
    await clickOn(p, action('\u64a4\u9500'));
    assert.ok(await until(() => item('idea').text === before.text));
    await p.press('Escape');
    await p.cdp('Page.reload', {});
    assert.ok(await p.waitFor(`document.documentElement.lang === "zh-Hans" && ${query('#wb-idea')}`, 20000));
    assert.equal(get('board/meta').title, 'Design review');
    assert.deepEqual(item('idea'), before);
    assert.deepEqual(item('choices'), grid);
    assert.deepEqual(p.problems, []);
  });

  it('fits a group of answers at load and speaks the local key and face count on a cell', async t => {
    const line = { type: 'text', x: 24, size: 'body', color: 'ink', wrap: 172, groups: ['feedback'] };
    const vote = { type: 'sticker', cell: ['choices', 'two', 'a'], w: 28, h: 28, glyph: 'V', art: 'face' };
    const { page: p, item } = await openBoard(t, {
      question: { ...line, y: 50, text: 'Which option?\nWho will handle it?\nPlease include a date.' },
      answer: { ...line, y: 74, text: '', placeholder: 'Owner and date' },
      choices: { ...grid, fills: { two: { a: 'green' } } },
      key: { type: 'text', text: 'Green = Ready; blue = Pending', x: 270, y: 8, color: 'ink' },
      apple: { ...note, color: 'blue', y: 220, text: 'Ask for an estimate' },
      first: { ...vote, authorId: 'one' }, second: { ...vote, authorId: 'two' },
    }, '#wb-answer');
    const cell = query('#wb-choices [data-wb-row="two"][data-wb-col="a"]');
    const details = cell + '?.getAttribute("aria-description")';
    assert.ok(await p.waitFor(`${details}?.includes('2 face stickers')`, 6000), await p.evaluate(details));
    assert.match(await p.evaluate(details), /Color key: Ready/);
    assert.equal(await p.evaluate(query('#wb-apple') + '.getAttribute("aria-description")'), 'Color key: Pending');
    const rect = id => `${query('#wb-' + id)}.getBoundingClientRect()`;
    assert.ok(await p.waitFor(`${rect('answer')}.top >= ${rect('question')}.bottom - 1`, 5000), 'the hint clears the wrapped prompt');
    assert.equal(item('answer').y, 74, 'loading the fonts did not write a new position');
    assert.deepEqual(item('first').cell, vote.cell, 'the saved vote uses its original cell');
    await shot(p, 'whiteboard-answer-key.png');
    assert.deepEqual(p.problems, []);
  });

  it('keeps the page button inside its card on wide and narrow boards', async t => {
    const button = query('[data-wb-pages-button]');
    async function checkCard(page) {
      const { inside, clear, label } = await page.evaluate(`(() => {
        const button = ${button};
        const card = button.closest('[data-wb-bar="pages"]').getBoundingClientRect();
        const bounds = button.getBoundingClientRect();
        return {
          inside: card.left <= bounds.left && bounds.right <= card.right,
          clear: card.right < document.querySelector('.wb-pill').getBoundingClientRect().left,
          label: button.querySelector('bdi').clientWidth,
        };
      })()`);
      assert.ok(inside, 'the card surrounds the page name and dropdown arrow');
      assert.ok(clear, 'the page menu leaves room for the board controls');
      assert.ok(label > 0, 'the page name is visible');
      return label;
    }

    const single = await openBoard(t, {}, '[data-wb-pages-button]');
    await checkCard(single.page);
    const pages = { p1: { name: 'A long name for the first page of the workshop', at: 1 }, p2: { name: 'Notes', at: 2 } };
    const { page } = await openBoard(t, {}, '[data-page-count]', { pages });
    const wide = await checkCard(page);
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: false });
    assert.ok(await checkCard(page) < wide, 'a long page name takes less space on a narrow board');
    await clickOn(page, button);
    assert.ok(await page.waitFor(query('[data-wb-pages-list]'), 3000));
  });

  it('offers section placement at the board entry stop and creates one with Enter', async t => {
    const { page: p, folder, item } = await openBoard(t, { idea: { ...note, text: 'One' } }, '#wb-idea');
    const section = query('[aria-label="Board tools"] button[data-wb-drags="container"]');
    const stop = query('#wb-board-stop');
    const hint = query('#wb-board-entry-hint');
    const directory = path.join(folder, 'db/elements');
    const files = () => fs.readdirSync(directory).filter(f => f.endsWith('.json') && f !== 'idea.json');
    await p.evaluate(`${section}.click(); ${stop}.focus(); 1`);
    assert.ok(await p.waitFor(`${stop}.getAttribute('aria-describedby') === 'wb-board-entry-hint' && ${hint}?.textContent.includes('to add a section here')`, 3000));
    await p.press('Enter');
    assert.ok(await until(() => files().length === 1, 5000), 'the section was saved');
    const id = files()[0].slice(0, -5);
    assert.equal(item(id).type, 'container');
    await p.type('Milestone');
    await p.press('Escape');
    assert.ok(await until(() => item(id).text === 'Milestone', 5000), 'the new section title had focus');
    assert.equal(item('idea').text, 'One');
    await shot(p, 'whiteboard-section.png');
  });

  it('edits both curve percentages for an attached arrow, clamps, undoes and reopens', async t => {
    const { page: p, item } = await openBoard(t, {
      a: { ...note, text: 'Plan' },
      b: { ...note, x: 520, text: 'Deliver' },
      arc: { type: 'arrow', from: 'a', to: 'b', bow: 0.3, bowAt: 0.7, head: 'end', label: 'Release', color: 'ink' },
    }, '#wb-arc .wb-arrow-label');
    const label = query('#wb-arc .wb-arrow-label');
    const curve = query('[data-wb-size-fields] input[aria-label="Curve"]');
    const at = query('[data-wb-size-fields] input[aria-label="Curve at"]');
    const open = async () => {
      await clickOn(p, label);
      for (const type of ['rawKeyDown', 'keyUp']) {
        await p.cdp('Input.dispatchKeyEvent', { type, key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 });
      }
      const choose = async (word, key) => {
        const present = `document.activeElement?.closest('[role="menu"]')?.textContent.includes('${word}')`;
        assert.ok(await p.waitFor(present, 3000), word);
        const focused = `document.activeElement?.textContent?.trim() === '${word}'`;
        for (let n = 0; n < 35 && !(await p.evaluate(focused)); n++) await p.press('ArrowDown');
        assert.ok(await p.evaluate(focused), `reach ${word} from the keyboard`);
        await p.press(key);
      };
      await choose('Reshape arrow', 'ArrowRight');
      await choose('Curve\u2026', 'Enter');
      assert.ok(await p.waitFor(`${curve}?.value === '15' && ${at}?.value === '70'`, 3000));
    };
    const change = async (field, text) => {
      await p.evaluate(`${field}.focus(); ${field}.select(); 1`);
      await p.type(text);
      await p.press('Tab');
    };
    await open();
    await shot(p, 'whiteboard-curve.png');
    await change(at, '155');
    assert.ok(await until(() => item('arc').bowAt === 1.25));
    await change(curve, '0');
    assert.ok(await until(() => item('arc').bow === 0 && item('arc').bowAt === undefined));
    await change(at, '35');
    await change(curve, '-20');
    assert.ok(await until(() => item('arc').bow === -0.4 && item('arc').bowAt === 0.35));
    await p.press('Escape');
    assert.ok(await p.waitFor(`!${curve}`));
    await p.press('z', primary);
    assert.ok(await until(() => item('arc').bow === 0));
    await p.press('z', { ...primary, shift: true });
    assert.ok(await until(() => item('arc').bow === -0.4));
    await p.cdp('Page.reload', {});
    assert.ok(await p.waitFor(`${label}`, 5000));
    assert.equal(item('arc').bowAt, 0.35);
    assert.equal(item('arc').bow, -0.4);
  });
});
