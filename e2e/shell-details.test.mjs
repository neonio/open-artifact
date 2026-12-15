// Edit details in the Shell's Share panel: the artifact's title and its thumbnail, on a real daemon
// (`open-artifacts daemon run`, from source, a temporary OPEN_ARTIFACTS_HOME and HOME on a free port) with the built
// Slides and Docs types, in Chrome. Sharing to the web is off: nothing reaches a share service.
//
//  (a) The panel opens on a card (thumbnail, title, Edit details); the pencil opens the form with the title selected;
//      a new title saved shows on the card and in the Library, and the keyboard is back on the pencil.
//  (b) An uploaded square image can be moved in the frame (an arrow key); saved, the Library serves it in place of the
//      captured one (`thumbnailPicked`), as a 1200×630 JPEG.
//  (c) Use original stages the captured one again ("The original shows once you save."); saved, `thumbnailPicked` goes.
//  (d) An image pasted while the form is open is the new thumbnail; Escape goes back to the panel's tabs, unsaved.
//  (e) The title menu's Edit thumbnail opens the thumbnail alone; Use current view takes a picture of the page, and
//      saving says so in a toast and closes the panel.
//  (f) A file dragged across the form's title, field, picture and buttons keeps the drop highlight on all the way;
//      it goes when the drag leaves.
//  (g) A doc keeps its own title: Edit details waits for the doc to save it. When the doc cannot, the form stays open
//      with the typed title and one message, from the Shell; saved again, the card and the doc show it.
//  (h) A board keeps its title in its own files too: Edit details writes it to db/board/meta.json as well.
//
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createHarness } from '@openartifactsai/harness-kit';
import { findChrome, launch } from './lib/browser.mjs';
import { buttonNamed, clickOn } from './lib/editor.mjs';
import { until } from './lib/http.mjs';
import { browserOff, removeTmp, repoRoot, skipFor, tmpDir, typePath } from './lib/target.mjs';

const CLI = path.join(repoRoot, 'packages', 'daemon', 'src', 'bin', 'open-artifacts.ts');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  const missing = skipFor('slides') || skipFor('docs');
  if (missing) return missing;
  return fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'shell', 'index.html')) ? false : 'the Shell is not built (npm run build)';
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const framed = async (page, expression) => (await page.evaluateAll(expression).catch(() => [])).find(v => v !== undefined && v !== null);
const slide = text => `<section class="slide"><h1>${text}</h1><p>Body</p></section>\n`;
const idOf = url => url.slice('open-artifacts://artifact/'.length);

/** An expression that gives a PNG `File` drawn in the page, `width`×`height`, top half red and bottom half blue. */
const pngFile = (width, height, name = 'picture.png') => `await new Promise(resolve => {
  const canvas = document.createElement('canvas');
  canvas.width = ${width};
  canvas.height = ${height};
  const context = canvas.getContext('2d');
  context.fillStyle = '#d33';
  context.fillRect(0, 0, ${width}, ${height / 2});
  context.fillStyle = '#33d';
  context.fillRect(0, ${height / 2}, ${width}, ${height / 2});
  canvas.toBlob(blob => resolve(new File([blob], ${JSON.stringify(name)}, { type: 'image/png' })), 'image/png');
})`;

describe('Edit details in the Share panel', { skip: skip() }, () => {
  const ctx = {};

  before(async () => {
    const root = tmpDir('shell-details');
    ctx.root = root;
    ctx.home = path.join(root, 'oa-home');
    ctx.workspace = path.join(root, 'work');
    const userHome = path.join(root, 'user-home');
    const builtin = path.join(root, 'builtin');
    const user = path.join(root, 'user');
    for (const dir of [builtin, ctx.workspace, user, userHome, ctx.home]) fs.mkdirSync(dir, { recursive: true });
    fs.cpSync(typePath('slides'), path.join(builtin, 'slides'), { recursive: true });
    fs.cpSync(typePath('docs'), path.join(builtin, 'docs'), { recursive: true });
    fs.cpSync(typePath('whiteboard'), path.join(builtin, 'whiteboard'), { recursive: true });
    fs.writeFileSync(path.join(ctx.home, 'settings.json'), JSON.stringify({ share: { enabled: false } }, null, 2));
    ctx.env = {
      ...process.env,
      HOME: userHome,
      USERPROFILE: userHome,
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_USER_TYPES: user,
      OPEN_ARTIFACTS_BUILTIN_TYPES: builtin,
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_IDLE_MS: '0',
    };
    for (const key of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_DAEMON_BIN']) delete ctx.env[key];
    const port = await freePort();
    assert.notEqual(port, 4800);
    ctx.daemonOut = '';
    ctx.daemon = spawn(process.execPath, [CLI, 'daemon', 'run', '--port', String(port)], { env: ctx.env, cwd: ctx.workspace, stdio: ['ignore', 'pipe', 'pipe'] });
    ctx.daemon.stdout.on('data', chunk => (ctx.daemonOut += chunk));
    ctx.daemon.stderr.on('data', chunk => (ctx.daemonOut += chunk));
    ctx.exited = new Promise(resolve => ctx.daemon.once('exit', resolve));
    ctx.kill = () => ctx.daemon.exitCode === null && ctx.daemon.kill('SIGKILL');
    process.on('exit', ctx.kill);
    assert.ok(await until(() => fs.existsSync(path.join(ctx.home, 'daemon.json')), 30000), `the daemon did not start:\n${ctx.daemonOut}`);
    ctx.state = JSON.parse(fs.readFileSync(path.join(ctx.home, 'daemon.json'), 'utf8'));
    ctx.host = await createHarness({ harness: 'details-e2e', agentName: 'Maker', home: ctx.home, autoStart: false, caps: { tools: 'native', library: 'own' }, wake: () => 'queued' });
    await ctx.host.ready();
    ctx.caller = { session: 'details-1', workspace: ctx.workspace };
    await ctx.host.attach({ ...ctx.caller, title: 'Details chat', status: 'idle' });
    ctx.call = async args => {
      const result = await ctx.host.call('Artifact', args, ctx.caller);
      assert.equal(result.error, undefined, `${args.action}: ${JSON.stringify(result.error)}`);
      return result;
    };
    const made = await ctx.call({ action: 'publish', type_url: 'open-artifacts://type/slides', title: 'Quarterly deck', open: 'never' });
    const viewUrl = (await ctx.call({ action: 'open', url: made.url })).view_url;
    const deckFile = path.join(made.root, 'project', 'deck.json');
    assert.ok(await until(() => fs.existsSync(deckFile), 15000), 'the server scaffolds the deck');
    const json = JSON.parse(fs.readFileSync(deckFile, 'utf8'));
    await ctx.call({ action: 'publish', url: made.url, files: { 'project/slides/s1.html': slide('Quarter in review'), 'project/deck.json': JSON.stringify({ ...json, order: ['s1'] }, null, 2) } });
    ctx.deck = { ...made, id: idOf(made.url), viewUrl };
    ctx.browser = await launch({ width: 1280, height: 900 });
    ctx.page = await ctx.browser.load(viewUrl, { ready: "document.querySelector('iframe')", ignore: [/favicon/] });
    assert.ok(await until(() => framed(ctx.page, `document.querySelector('[data-open-artifacts-mode="edit"] h1') ? true : undefined`), 20000), 'the slide did not show');
  });

  after(async () => {
    await ctx.browser?.close();
    ctx.host?.close();
    if (ctx.daemon && ctx.daemon.exitCode === null) {
      ctx.daemon.kill('SIGTERM');
      await Promise.race([ctx.exited, sleep(10000)]);
    }
    ctx.kill?.();
    if (ctx.kill) process.off('exit', ctx.kill);
    removeTmp(ctx.root);
  });

  /** The artifact as the Library answers it. */
  const library = async () => {
    const response = await fetch(`${ctx.state.url}/api/open-artifacts.artifact?id=${encodeURIComponent(ctx.deck.id)}`, { headers: { authorization: `Bearer ${ctx.state.token}` } });
    assert.equal(response.status, 200);
    return response.json();
  };
  /** The thumbnail's bytes, by the address the Library gives. */
  const thumbnailBytes = async address => Buffer.from(await (await fetch(new URL(address, ctx.state.url), { headers: { authorization: `Bearer ${ctx.state.token}` } })).arrayBuffer());
  const has = selector => ctx.page.evaluate(`!!document.querySelector('${selector}')`);
  const text = selector => ctx.page.evaluate(`document.querySelector('${selector}')?.textContent ?? null`);
  const body = () => ctx.page.evaluate('document.body.innerText');
  const staged = `document.querySelector('[data-thumbnail] [role=status]')?.textContent === 'Thumbnail changed. Save to keep it.'`;
  const openPanel = async () => {
    await ctx.page.evaluate(`document.querySelector('header button[aria-label="Share"]').click()`);
    assert.ok(await ctx.page.waitFor(`document.querySelector('[data-details-card]')`, 10000), `no details card: ${await body()}`);
  };
  /** Gives the form's file input a PNG drawn in the page. */
  const upload = (width, height) =>
    ctx.page.evaluate(`(async () => {
      const input = document.querySelector('[data-thumbnail] input[type=file]');
      const files = new DataTransfer();
      files.items.add(${pngFile(width, height)});
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);

  it('opens on a card, and saves a new title from Edit details', async () => {
    await openPanel();
    assert.equal(await text('[data-details-card] span[dir=auto]'), 'Quarterly deck');
    assert.equal(await ctx.page.evaluate(`document.querySelector('[data-details-edit]').getAttribute('aria-label')`), 'Edit details');
    await ctx.page.evaluate(`document.querySelector('[data-details-edit]').click()`);
    assert.ok(await ctx.page.waitFor(`document.querySelector('[data-details-form]')`, 5000), await body());
    assert.ok(await ctx.page.waitFor(`document.activeElement?.hasAttribute('data-details-title') && document.activeElement.selectionEnd - document.activeElement.selectionStart === 'Quarterly deck'.length`, 5000), 'the title is not selected');
    assert.equal(await has('[data-details-card]'), false, 'the form takes the tabs’ place');
    // Emptied, it says so and does not save.
    await ctx.page.press('Backspace');
    assert.match(await body(), /Enter a title\./);
    await ctx.page.type('Year in review');
    await ctx.page.press('Enter');
    assert.ok(await ctx.page.waitFor(`document.querySelector('[data-details-card] span[dir=auto]')?.textContent === 'Year in review'`, 10000), await body());
    assert.ok(await ctx.page.waitFor(`document.activeElement?.hasAttribute('data-details-edit')`, 5000), 'the keyboard is not back on the pencil');
    assert.equal(await text('[data-details-card] + [role=status]'), 'Saved.');
    assert.equal((await library()).title, 'Year in review');
  });

  it('moves an uploaded image in the frame, and the Library serves it in place of the captured one', async () => {
    await ctx.page.evaluate(`document.querySelector('[data-details-edit]').click()`);
    assert.ok(await ctx.page.waitFor(`document.querySelector('[data-details-form]')`, 5000));
    await upload(600, 600);
    assert.ok(await ctx.page.waitFor(`${staged} && document.querySelector('[data-thumbnail-crop]')`, 10000), await body());
    const top = () => ctx.page.evaluate(`parseFloat(document.querySelector('[data-thumbnail] img').style.top)`);
    const before = await top();
    await ctx.page.evaluate(`document.querySelector('[data-thumbnail-crop]').focus()`);
    await ctx.page.press('ArrowDown', { shift: true });
    assert.ok(await until(async () => (await top()) > before, 3000), `the image did not move: ${before} → ${await top()}`);
    await ctx.page.evaluate(`document.querySelector('[data-details-save]').click()`);
    assert.ok(await ctx.page.waitFor(`document.querySelector('[data-details-card]')`, 15000), `${await body()}\n${ctx.page.problems.join('\n')}`);
    const view = await library();
    assert.equal(view.thumbnailPicked, true);
    const bytes = await thumbnailBytes(view.thumbnail);
    assert.equal(bytes[0], 0xff, 'a JPEG');
    assert.equal(bytes[1], 0xd8, 'a JPEG');
    assert.ok(await ctx.page.waitFor(`document.querySelector('[data-details-card] img')?.naturalWidth === 1200 && document.querySelector('[data-details-card] img').naturalHeight === 630`, 10000), 'the card does not show the 1200×630 thumbnail');
  });

  it('goes back to the captured thumbnail with Use original', async () => {
    await ctx.page.evaluate(`document.querySelector('[data-details-edit]').click()`);
    assert.ok(await ctx.page.waitFor(`document.querySelector('[data-details-form]')`, 5000));
    await clickOn(ctx.page, buttonNamed('Use original'));
    assert.ok(await ctx.page.waitFor(`document.querySelector('[data-thumbnail]')?.textContent.includes('The original shows once you save.')`, 5000), await body());
    await ctx.page.evaluate(`document.querySelector('[data-details-save]').click()`);
    assert.ok(await ctx.page.waitFor(`document.querySelector('[data-details-card]')`, 15000), await body());
    assert.equal((await library()).thumbnailPicked, undefined);
  });

  it('takes a pasted image, and Escape goes back to the tabs without saving', async () => {
    await ctx.page.evaluate(`document.querySelector('[data-details-edit]').click()`);
    assert.ok(await ctx.page.waitFor(`document.querySelector('[data-details-form]')`, 5000));
    await ctx.page.evaluate(`(async () => {
      const data = new DataTransfer();
      data.items.add(${pngFile(800, 420, 'pasted.png')});
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
      return true;
    })()`);
    assert.ok(await ctx.page.waitFor(staged, 10000), await body());
    await ctx.page.press('Escape');
    assert.ok(await ctx.page.waitFor(`document.querySelector('[data-details-card]') && !document.querySelector('[data-details-form]')`, 5000), 'Escape did not go back to the tabs');
    assert.equal((await library()).thumbnailPicked, undefined, 'nothing was saved');
    await ctx.page.press('Escape');
    assert.ok(await ctx.page.waitFor(`!document.querySelector('[data-details-card]')`, 5000), 'Escape did not close the panel');
  });

  it('edits the thumbnail alone from the title menu, from the current view', async () => {
    await clickOn(ctx.page, buttonNamed('Artifact options'));
    await clickOn(ctx.page, buttonNamed('Edit thumbnail'));
    assert.ok(await ctx.page.waitFor(`document.querySelector('[data-details-form]')`, 5000), await body());
    assert.equal(await has('[data-details-title]'), false, 'no title field');
    assert.match(await text('[data-details-form] h2'), /^Edit thumbnail$/);
    await ctx.page.evaluate(`document.querySelector('[data-details-view]').click()`);
    assert.ok(await ctx.page.waitFor(staged, 60000), `no picture of the view: ${await body()}`);
    await ctx.page.evaluate(`document.querySelector('[data-details-save]').click()`);
    assert.ok(await ctx.page.waitFor(`!document.querySelector('[data-details-form]')`, 15000), await body());
    assert.ok(await ctx.page.waitFor(`document.body.innerText.includes('Saved.')`, 5000), 'no Saved. toast');
    assert.equal((await library()).thumbnailPicked, true);
    assert.deepEqual(ctx.page.problems, []);
  });

  it('pictures the slide itself for the current view, not the editor around it', async () => {
    const response = await fetch(`${ctx.state.url}/api/open-artifacts.artifacts.thumbnail.view`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ctx.state.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: ctx.deck.id, width: 1280, height: 800 }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    const png = Buffer.from(await response.arrayBuffer());
    const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    assert.ok(width < 1280 && Math.abs(width / height - 16 / 9) < 0.02, `a 16:9 slide, not ${width}×${height}`);
  });

  // 2026-12-05: every child the drag crossed turned the highlight off for a frame or more (issue #130).
  it('keeps the drop highlight on while a dragged file crosses the form', async () => {
    await openPanel();
    await ctx.page.evaluate(`document.querySelector('[data-details-edit]').click()`);
    assert.ok(await ctx.page.waitFor(`document.querySelector('[data-details-form] [data-thumbnail]')`, 5000), await body());
    // The middle of each part of the form, top to bottom, and the class changes of the picture's frame.
    const stops = await ctx.page.evaluate(`(() => {
      const middle = element => { const r = element.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; };
      const form = document.querySelector('[data-details-scroller]');
      const frame = [...form.querySelectorAll('[data-thumbnail] span[aria-hidden]')].find(s => /border-(line|accent)/.test(s.className));
      window.__lit = [];
      new MutationObserver(() => window.__lit.push(frame.classList.contains('border-accent'))).observe(frame, { attributes: true, attributeFilter: ['class'] });
      const box = form.getBoundingClientRect();
      return { stops: [[Math.round(box.left + box.width / 2), Math.round(box.top + 4)], ...[form.querySelector('label'), form.querySelector('[data-details-title]'), frame, ...form.querySelectorAll('[data-thumbnail] button')].map(middle)], out: middle(document.querySelector('[data-details-form] h2')) };
    })()`).then(({ stops, out }) => Object.assign(stops, { out }));
    assert.ok(stops.length >= 5, `the form has its parts: ${JSON.stringify(stops)}`);
    const file = path.join(ctx.root, 'dropped.png');
    fs.writeFileSync(file, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    const data = { items: [], files: [file], dragOperationsMask: 1 };
    const points = [];
    for (let i = 0; i < stops.length - 1; i++) for (let s = 0; s < 6; s++) points.push(stops[i].map((v, k) => Math.round(v + ((stops[i + 1][k] - v) * s) / 6)));
    points.push(stops.at(-1));
    await ctx.page.cdp('Input.dispatchDragEvent', { type: 'dragEnter', x: points[0][0], y: points[0][1], data });
    for (const [x, y] of points) {
      await ctx.page.cdp('Input.dispatchDragEvent', { type: 'dragOver', x, y, data });
      await sleep(16);
    }
    const lit = await ctx.page.evaluate('window.__lit');
    assert.deepEqual(lit, [true], `the highlight went off on the way (${lit.filter(on => !on).length} times)`);
    // Out of the form, onto the panel's heading: the highlight goes.
    await ctx.page.cdp('Input.dispatchDragEvent', { type: 'dragOver', x: stops.out[0], y: stops.out[1], data });
    assert.ok(await ctx.page.waitFor(`window.__lit.at(-1) === false`, 3000), `the highlight stayed after the drag left: ${JSON.stringify(await ctx.page.evaluate('window.__lit'))}`);
    await ctx.page.cdp('Input.dispatchDragEvent', { type: 'dragCancel', x: stops.out[0], y: stops.out[1], data });
    await ctx.page.press('Escape');
    assert.ok(await ctx.page.waitFor(`document.querySelector('[data-details-card]') && !document.querySelector('[data-details-form]')`, 5000));
    await ctx.page.press('Escape');
    assert.ok(await ctx.page.waitFor(`!document.querySelector('[data-details-card]')`, 5000));
  });

  // 2026-12-05: Edit details said Saved. and closed before the doc saved the name; when the doc could not, it put the
  // old name back with a message of its own, and the typed title was gone (issue #130).
  it('renames a doc once the doc has saved the name, and keeps the form when it could not', async () => {
    const made = await ctx.call({ action: 'publish', type_url: 'open-artifacts://type/docs', title: 'Field notes', open: 'never' });
    const viewUrl = (await ctx.call({ action: 'open', url: made.url })).view_url;
    const page = await ctx.browser.load(viewUrl, { ready: "document.querySelector('iframe')", ignore: [/favicon/, /doc\/call/, /Failed to fetch/] });
    try {
      assert.ok(await until(async () => (await page.evaluateAll(`document.querySelector('.ProseMirror') ? true : undefined`).catch(() => [])).some(Boolean), 30000), 'the doc did not show');
      // The doc's own save of a name fails like a dropped connection while `__fail` is set. The Shell makes the doc's
      // calls for it, so every frame gets the same fetch.
      const armed = await page.evaluateAll(`(() => {
        if (window.__wrapped) return undefined;
        window.__wrapped = true;
        const real = window.fetch.bind(window);
        window.__fail = true;
        window.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : input.url;
          if (window.__fail && url.includes('_api/doc/call') && typeof init?.body === 'string' && init.body.includes('"name"')) {
            await new Promise(r => setTimeout(r, 300));
            throw new TypeError('Failed to fetch');
          }
          return real(input, init);
        };
        return true;
      })()`);
      assert.ok(armed.filter(Boolean).length >= 2, 'the Shell and the doc frame');
      const pageBody = () => page.evaluate('document.body.innerText');
      const docText = async () => (await page.evaluateAll(`window === window.top ? undefined : document.body.innerText`).catch(() => [])).filter(Boolean).join('\n');
      await page.evaluate(`document.querySelector('header button[aria-label="Share"]').click()`);
      assert.ok(await page.waitFor(`document.querySelector('[data-details-card]')`, 10000), await pageBody());
      await page.evaluate(`document.querySelector('[data-details-edit]').click()`);
      assert.ok(await page.waitFor(`document.activeElement?.hasAttribute('data-details-title')`, 5000), await pageBody());
      await page.evaluate(`document.querySelector('[data-details-title]').select()`);
      await page.type('Field notes, December');
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.body.innerText.includes('Couldn\u2019t save your changes. Try again.')`, 10000), `no message from the Shell: ${await pageBody()}`);
      assert.equal(await page.evaluate(`document.querySelector('[data-details-title]')?.value ?? null`), 'Field notes, December', 'the form keeps the typed title');
      assert.equal(await page.evaluate(`document.querySelector('[data-details-card] + [role=status]')?.textContent ?? ''`), '', 'not Saved.');
      assert.doesNotMatch(await docText(), /Rename failed/, 'the doc says nothing of its own');
      // Saved this time: the card, and the doc, show the new title.
      await page.evaluateAll(`window.__fail = false`);
      await page.evaluate(`document.querySelector('[data-details-save]').click()`);
      assert.ok(await page.waitFor(`document.querySelector('[data-details-card] span[dir=auto]')?.textContent === 'Field notes, December'`, 10000), await pageBody());
      assert.equal(await page.evaluate(`document.querySelector('[data-details-card] + [role=status]')?.textContent`), 'Saved.');
      assert.ok(await until(() => page.evaluate(`document.querySelector('header')?.innerText.includes('Field notes, December')`), 10000), 'the bar shows the doc’s new name');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close?.();
    }
  });

  it('writes a board’s new title to the board itself', async () => {
    const made = await ctx.call({ action: 'publish', type_url: 'open-artifacts://type/whiteboard', title: 'Planning board', open: 'never' });
    const viewUrl = (await ctx.call({ action: 'open', url: made.url })).view_url;
    const meta = path.join(made.root, 'db', 'board', 'meta.json');
    const page = await ctx.browser.load(viewUrl, { ready: "document.querySelector('iframe')", ignore: [/favicon/] });
    try {
      assert.ok(await until(async () => (await page.evaluateAll(`document.querySelector('.wb-surface') ? true : undefined`).catch(() => [])).some(Boolean), 30000), 'the board did not show');
      const pageBody = () => page.evaluate('document.body.innerText');
      await page.evaluate(`document.querySelector('header button[aria-label="Share"]').click()`);
      assert.ok(await page.waitFor(`document.querySelector('[data-details-card]')`, 10000), await pageBody());
      await page.evaluate(`document.querySelector('[data-details-edit]').click()`);
      assert.ok(await page.waitFor(`document.activeElement?.hasAttribute('data-details-title')`, 5000), await pageBody());
      await page.evaluate(`document.querySelector('[data-details-title]').select()`);
      await page.type('Planning board, Q1');
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.querySelector('[data-details-card] span[dir=auto]')?.textContent === 'Planning board, Q1'`, 10000), await pageBody());
      const title = () => (fs.existsSync(meta) ? JSON.parse(fs.readFileSync(meta, 'utf8')).title : undefined);
      assert.ok(await until(() => title() === 'Planning board, Q1', 10000), `board/meta holds ${title()}`);
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close?.();
    }
  });
});
