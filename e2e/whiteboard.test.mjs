// Open a board authored in the original on-disk format through the installed type.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { cli, run as runCli } from './lib/cli.mjs';
import { checkCanvasPinch, checkFoldCard, clickOn, pinchOver, safariPinch } from './lib/editor.mjs';
import { clickInFrame, inFrameLayer } from './lib/host-page.mjs';
import { png, until } from './lib/http.mjs';
import { browserOff, fixtures, install, removeTmp, skipFor, tmpDir, typePath } from './lib/target.mjs';
import { assertCardPicture, assertClearStart, assertMarkInHeader, clearDrag, drawnAt, pressLandsOn } from './lib/annotate-drawing.mjs';
import { walkAnnotateKeys } from './lib/annotate-keys.mjs';

const noBrowser = browserOff || !findChrome();
const pictureId = '0123456789abcdef0123456789abcdef';
const videoId = 'fedcba9876543210fedcba9876543210';
const bytes = png([34, 204, 117]);
const cell = '[data-wb-row="r2"][data-wb-col="c2"]';
const ready = 'document.querySelector(\'[aria-label="Board tools"]\')';
const webCardHref = 'https://example.org/diagram';
const localArtifactHref = 'open-artifacts://artifact/art_0123456789';

describe('whiteboard', { skip: skipFor('whiteboard') }, () => {
  let run, root, url, browser;

  before(async () => {
    const { dir } = install(typePath('whiteboard'));
    const home = tmpDir('whiteboard-home');
    run = cli(dir, { HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('whiteboard-state') });
    root = tmpDir('whiteboard-board');
    const elements = {
      table1: { type: 'table', x: 0, y: 0, head: true, color: 'white', cols: { c1: { at: 1 }, c2: { at: 2 } },
        rows: { r1: { at: 1, c1: 'First', c2: 'Second' }, r2: { at: 2, c1: 'A', c2: 'B' } } },
      picture: { type: 'image', x: 350, y: 0, w: 130, h: 120, src: '_blob/' + pictureId, href: 'https://example.org/' },
      card: { type: 'link', x: 0, y: 160, href: webCardHref, title: 'Diagram', kind: 'whiteboard' },
      native: { type: 'link', x: 520, y: 180, href: localArtifactHref, title: 'Local board' },
      video: { type: 'image', x: 560, y: 0, w: 160, h: 100, src: '_blob/' + pictureId, video: '_blob/' + videoId },
      overlay: { type: 'shape', kind: 'rect', x: 550, y: -15, w: 60, h: 60, color: 'green', text: 'Top' },
      box: { type: 'shape', kind: 'database', x: 300, y: 180, w: 120, h: 90, text: 'Store', color: 'blue', by: 'agent' },
      plain: { type: 'text', x: 350, y: 300, size: 'large', text: '**上线日 周二**' },
      resizeCard: { type: 'shape', kind: 'rounded', x: 0, y: 345, w: 260, h: 150, color: 'yellow', size: 'body', text: '**上线日 周二**\n保留发布说明和检查项' },
    };
    for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(root, sub), { recursive: true });
    fs.writeFileSync(path.join(root, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Editable diagram', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(root, 'db/elements', id + '.json'), JSON.stringify(el));
    fs.writeFileSync(path.join(root, '_blobs', pictureId), bytes);
    fs.writeFileSync(path.join(root, '_blobs', pictureId + '.json'), JSON.stringify({ name: 'diagram.png', contentType: 'image/png', bytes: bytes.length }));
    const movie = fs.readFileSync(path.join(fixtures, 'whiteboard/blue.webm'));
    fs.writeFileSync(path.join(root, '_blobs', videoId), movie);
    fs.writeFileSync(path.join(root, '_blobs', videoId + '.json'), JSON.stringify({ name: 'blue.webm', contentType: 'video/webm', bytes: movie.length }));
    ({ url } = await run.json(['open', root, '--type', 'whiteboard', '--json']));
    if (!noBrowser) browser = await launch({ width: 1200, height: 800 });
  });
  after(async () => {
    await browser?.close();
    await run?.run(['stop', root]);
    removeTmp();
  });

  it('checks the board and serves the original image bytes, MIME and ranges', async () => {
    const check = await run.run(['check', root, '--type', 'whiteboard']);
    assert.equal(check.code, 0, check.stdout + check.stderr);
    const image = new URL('/_blob/' + pictureId, url);
    const response = await fetch(image);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    const part = await fetch(image, { headers: { Range: 'bytes=0-7' } });
    assert.equal(part.status, 206);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), bytes.subarray(0, 8));
  });

  it('keeps board text visible and on whole device pixels throughout a pan', { skip: noBrowser }, async () => {
    const entry = new URL(url);
    entry.searchParams.set('open_artifacts_bench', '1');
    const p = await browser.load(entry.href, { ready });
    try {
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 2, mobile: false });
      await p.evaluate('window.__openArtifactsWhiteboard.setCamera({ x: -100, y: -100, zoom: 0.6 })');
      assert.ok(await p.waitFor(`(() => {
        const transform = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.wb-layer')).transform);
        return transform.a === 0.6 && transform.e === 60 && transform.f === 60;
      })()`), 'the requested camera has been painted');
      const readPositions = `(() => {
        const text = document.querySelector('.wb-layer #wb-plain');
        const card = document.querySelector('.wb-layer #wb-card');
        if (!text || !card) return null;
        const a = text.getBoundingClientRect();
        const b = card.getBoundingClientRect();
        const t = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.wb-layer')).transform);
        return { x: a.x, y: a.y, cardX: b.x, cardY: b.y, e: t.e, f: t.f, visibility: getComputedStyle(text).visibility };
      })()`;
      const initial = await p.evaluate(readPositions);
      const start = await p.evaluate(`(() => {
        const r = document.querySelector('[data-testid="board-surface"]').getBoundingClientRect();
        return { x: r.left + 850, y: r.top + 450 };
      })()`);
      const onDevicePixel = (v) => Math.abs(v * 2 - Math.round(v * 2)) < 1e-6;
      await p.cdp('Input.dispatchMouseEvent', { ...start, type: 'mousePressed', button: 'middle', buttons: 4, clickCount: 1 });
      const steps = [[40.18, 16.32], [40.42, 16.38], [40.7, 16.42], [56.95, 30.7]];
      for (const [i, [dx, dy]] of steps.entries()) {
        // 2026-11-20: Chrome can drop the capture while the button is still down, which ended the pan.
        if (i === 2) await p.evaluate(`document.querySelector('[data-testid="board-surface"]').dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1, pointerType: 'mouse', buttons: 4 }))`);
        await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x + dx, y: start.y + dy, buttons: 4 });
        assert.ok(await p.waitFor(`(() => {
          const current = ${readPositions};
          return Math.abs(current?.x - ${initial.x + dx}) <= 0.26 && Math.abs(current?.y - ${initial.y + dy}) <= 0.26;
        })()`, 3000), 'the text follows the pointer to within half a device pixel');
        const current = await p.evaluate(readPositions);
        assert.equal(current.visibility, 'visible', 'text stays visible while the camera moves');
        assert.ok(onDevicePixel(current.e) && onDevicePixel(current.f), 'the camera layer sits on whole device pixels');
        assert.ok(Math.abs((current.x - current.cardX) - (initial.x - initial.cardX)) <= 0.01, 'horizontal spacing stays fixed');
        assert.ok(Math.abs((current.y - current.cardY) - (initial.y - initial.cardY)) <= 0.01, 'vertical spacing stays fixed');
      }
      const end = await p.evaluate(readPositions);
      const [endX, endY] = steps.at(-1);
      await p.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: start.x + endX, y: start.y + endY, button: 'middle', buttons: 0, clickCount: 1 });
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.deepEqual(await p.evaluate(readPositions), end, 'the text stays in place when the pan ends');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });

  it('keeps the card text painted through move and resize previews', { skip: noBrowser }, async () => {
    const entry = new URL(url);
    entry.searchParams.set('open_artifacts_bench', '1');
    const p = await browser.load(entry.href, { ready });
    try {
      const card = '#wb-resizeCard';
      const readCard = `(() => {
        const element = document.querySelector('${card}');
        if (!element) return null;
        const box = element.getBoundingClientRect();
        return { x: box.x, y: box.y, w: box.width, h: box.height,
          text: element.querySelector('.wb-shape-text')?.textContent };
      })()`;
      const ink = async ({ x, y, w, h }) => {
        const { data } = await p.cdp('Page.captureScreenshot', {
          format: 'png', captureBeyondViewport: false,
          clip: { x: Math.ceil(x) + 8, y: Math.ceil(y) + 8, width: Math.floor(w) - 16, height: Math.floor(h) - 16, scale: 1 },
        });
        return p.evaluate(`(async () => {
          const image = new Image();
          image.src = 'data:image/png;base64,${data}';
          await image.decode();
          const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
          ctx.drawImage(image, 0, 0);
          const { data: rgba } = ctx.getImageData(0, 0, image.width, image.height);
          let ink = 0;
          for (let i = 0; i < rgba.length; i += 4) {
            if (rgba[i] + rgba[i + 1] + rgba[i + 2] < 420) ink++;
          }
          return ink;
        })()`);
      };
      const pointer = (type, x, y, buttons) => p.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
      assert.ok(await p.waitFor(`(${readCard})?.text`));
      const initial = await p.evaluate(readCard);
      const initialInk = await ink(initial);
      assert.ok(initialInk > 100, 'the text is present in the composed pixels');
      const x = initial.x + initial.w / 2;
      const y = initial.y + initial.h / 2;
      await pointer('mousePressed', x, y, 1);
      await pointer('mouseMoved', x + 30, y, 1);
      assert.ok(await p.waitFor(`(${readCard})?.x > ${initial.x + 15}`, 3000), 'the rendered card moves while held');
      const moved = await p.evaluate(readCard);
      assert.equal(moved.text, initial.text);
      assert.ok(await ink(moved) >= initialInk * 0.8, 'the moving card still paints its text');
      await pointer('mouseReleased', x + 30, y, 0);

      const handle = '.wb-handle[data-handle="se"]';
      assert.ok(await p.waitFor(`document.querySelector('${handle}')`));
      const corner = await p.evaluate(`(() => {
        const box = document.querySelector('${handle}').getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      })()`);
      await pointer('mousePressed', corner.x, corner.y, 1);
      let priorWidth = moved.w;
      for (const dx of [24, -28, -50]) {
        await pointer('mouseMoved', corner.x + dx, corner.y + 16, 1);
        const changed = dx > 0 ? `> ${priorWidth + 8}` : `< ${priorWidth - 8}`;
        assert.ok(await p.waitFor(`(${readCard})?.w ${changed}`, 3000), 'the displayed width follows the resize handle before release');
        const preview = await p.evaluate(readCard);
        priorWidth = preview.w;
        assert.ok(Math.abs(preview.x - moved.x) < 0.04, 'the opposite edge stays fixed');
        assert.equal(preview.text, initial.text);
        assert.ok(await ink(preview) >= initialInk * 0.8, 'the preview keeps painting the original words');
      }
      const last = await p.evaluate(readCard);
      await pointer('mouseReleased', corner.x - 50, corner.y + 16, 0);
      const stored = () => JSON.parse(fs.readFileSync(path.join(root, 'db/elements/resizeCard.json')));
      assert.ok(await until(() => stored().w < 240));
      assert.equal(stored().text, '**上线日 周二**\n保留发布说明和检查项');
      assert.equal(stored().size, 'body');
      assert.deepEqual(await p.evaluate(readCard), last, 'releasing the pointer keeps the final preview');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });

  it('keeps a resize handle under the pointer while it drags', { skip: noBrowser }, async () => {
    // 2026-11-27: the resize added the snapped drag onto the pointer's drag, so a handle ran twice as far as the mouse.
    const p = await browser.load(url, { ready });
    try {
      const pointer = (type, x, y, buttons, modifiers = 0) => p.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1, modifiers });
      const centerOf = (selector) => p.evaluate(`(() => {
        const node = document.querySelector('${selector}');
        if (!node) return null;
        const box = node.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      })()`);
      assert.ok(await p.waitFor(`document.querySelector('#wb-box')`));
      const body = await centerOf('#wb-box');
      await pointer('mousePressed', body.x, body.y, 1);
      await pointer('mouseReleased', body.x, body.y, 0);
      // ⌘ turns snapping off, so the handle sits exactly under the pointer; without it a guide may pull it up to 8 px.
      for (const [modifiers, within] of [[4, 1.5], [0, 8.5]]) {
        for (const handle of ['se', 'e', 's', 'nw']) {
          const selector = `.wb-handle[data-handle="${handle}"]`;
          assert.ok(await p.waitFor(`document.querySelector('${selector}')`), `the ${handle} handle shows`);
          const grab = await centerOf(selector);
          await pointer('mousePressed', grab.x, grab.y, 1, modifiers);
          let at = grab;
          for (const [dx, dy] of [[37, 23], [96, 61], [12, 9]]) {
            const step = { x: grab.x + (handle === 'nw' ? -dx : handle === 's' ? 0 : dx), y: grab.y + (handle === 'nw' ? -dy : handle === 'e' ? 0 : dy) };
            for (let i = 1; i <= 4; i++) await pointer('mouseMoved', at.x + (step.x - at.x) * i / 4, at.y + (step.y - at.y) * i / 4, 1, modifiers);
            at = step;
            assert.ok(await p.waitFor(`(() => {
              const node = document.querySelector('${selector}');
              if (!node) return false;
              const box = node.getBoundingClientRect();
              return Math.abs(box.x + box.width / 2 - ${at.x}) <= ${within} && Math.abs(box.y + box.height / 2 - ${at.y}) <= ${within};
            })()`, 3000), `the ${handle} handle stays under the pointer: ${JSON.stringify({ modifiers, pointer: at, handle: await centerOf(selector) })}`);
          }
          await pointer('mouseReleased', at.x, at.y, 0, modifiers);
        }
      }
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });

  it('undoes a drag with repeated positions and a pause in one step', { skip: noBrowser }, async () => {
    const dragRoot = tmpDir('whiteboard-drag-undo');
    for (const folder of ['db', '_blobs']) fs.cpSync(path.join(root, folder), path.join(dragRoot, folder), { recursive: true });
    const { url: dragUrl } = await run.json(['open', dragRoot, '--type', 'whiteboard', '--json']);
    const p = await browser.load(dragUrl, { ready });
    try {
      const card = "document.querySelector('#wb-resizeCard')";
      assert.ok(await p.waitFor(card));
      const start = await p.evaluate(`(() => {
        const box = ${card}.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      })()`);
      const position = () => p.evaluate(`${card}.style.left`);
      const original = await position();
      const pointer = (type, dx, buttons) => p.cdp('Input.dispatchMouseEvent', { type, x: start.x + dx, y: start.y, button: 'left', buttons, clickCount: 1 });
      await pointer('mousePressed', 0, 1);
      await pointer('mouseMoved', 40, 1);
      assert.ok(await p.waitFor(`${card}.style.left !== ${JSON.stringify(original)}`));
      const first = await position();
      await pointer('mouseMoved', 40, 1);
      await new Promise(resolve => setTimeout(resolve, 1650));
      const remoteText = 'Updated by another editor';
      await run.json(['write-db', dragRoot, JSON.stringify([{ op: 'update', path: 'elements/resizeCard', data: { text: remoteText } }])]);
      const text = `${card}.querySelector('.wb-shape-text').textContent`;
      assert.ok(await p.waitFor(`${text} === ${JSON.stringify(remoteText)}`));
      await pointer('mouseMoved', 117, 1);
      assert.ok(await p.waitFor(`${card}.style.left !== ${JSON.stringify(first)}`));
      await pointer('mouseReleased', 117, 0);
      const final = await position();
      assert.notEqual(final, original);

      const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
      await p.press('z', mod);
      assert.equal(await position(), original, 'one undo restores the start of the drag');
      assert.equal(await p.evaluate(text), remoteText, 'undo leaves the edit received during the drag');
      await p.press('z', { ...mod, shift: true });
      assert.equal(await position(), final, 'one redo restores the final drop');
      const saved = () => JSON.parse(fs.readFileSync(path.join(dragRoot, 'db/elements/resizeCard.json'))).x;
      assert.ok(await until(() => Math.abs(saved() - parseFloat(final)) < 0.01), `saved position ${saved()} should match ${final}`);

      await pointer('mousePressed', 117, 1);
      await pointer('mouseMoved', 155, 1);
      assert.ok(await p.waitFor(`${card}.style.left !== ${JSON.stringify(final)}`));
      const intermediate = await position();
      // On a horizontal drag, Shift recomputes the same position without moving the pointer.
      await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Shift', code: 'ShiftLeft', modifiers: 8 });
      await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft' });
      assert.equal(await position(), intermediate);
      await pointer('mouseMoved', 193, 1);
      assert.ok(await p.waitFor(`${card}.style.left !== ${JSON.stringify(intermediate)}`));
      await pointer('mouseReleased', 193, 0);
      await p.press('z', mod);
      assert.equal(await position(), final, 'a second drag undoes separately even after no-op frames');
      await p.press('z', mod);
      assert.equal(await position(), original);
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });

  it('follows the agent to new work, stops on Escape, and counts what lands out of view', { skip: noBrowser }, async () => {
    const followRoot = tmpDir('whiteboard-follow');
    for (const folder of ['db', '_blobs']) fs.cpSync(path.join(root, folder), path.join(followRoot, folder), { recursive: true });
    const { url: followUrl } = await run.json(['open', followRoot, '--type', 'whiteboard', '--json']);
    const p = await browser.load(followUrl, { ready });
    const note = (id, x, y) => ({ op: 'set', path: `elements/${id}`, data: { type: 'note', x, y, w: 200, text: id, color: 'yellow', by: 'agent' } });
    const write = (...ops) => run.json(['write-db', followRoot, JSON.stringify(ops)]);
    const banner = `document.querySelector('[data-wb-follow-agent-banner] [role=group][aria-label="Following the agent"]')`;
    const pill = `document.querySelector('[role=group][aria-label="New while the agent works"]')`;
    const inView = (id) => `(() => {
      const box = document.querySelector('#wb-${id}')?.getBoundingClientRect();
      return !!box && box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight;
    })()`;
    try {
      assert.ok(await p.waitFor(`document.querySelector('#wb-resizeCard')`));
      // The first outside write marks the agent busy; the next one is new work to follow.
      await write(note('followA', 20000, -20000));
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await write(note('followB', 20400, -20000));
      assert.ok(await p.waitFor(banner, 10000), 'the banner shows while following');
      assert.ok(await p.waitFor(inView('followB'), 10000), 'the camera brings the new note into view');
      // Another outside write keeps the agent busy, so the next note lands in this run.
      await write({ op: 'update', path: 'elements/followB', data: { text: 'followB again' } });
      await p.press('Escape');
      assert.ok(await p.waitFor(`!${banner}`), 'Escape stops following');
      await write(note('followC', -40000, -20000));
      assert.ok(await p.waitFor(pill, 10000), 'new work out of view is counted');
      assert.equal(await p.evaluate(`${pill}.dataset.heading`), 'w');
      assert.match(await p.evaluate(`${pill}.textContent`), /1 new/);
      assert.equal(await p.evaluate(inView('followC')), false, 'the view stays put after stopping');
      await p.evaluate(`${pill}.querySelector('button[aria-label="Hide"]').click()`);
      assert.ok(await p.waitFor(`!${pill}`), 'Hide clears the count');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });

  it('edits a non-first cell, saves it, and reopens it', { skip: noBrowser }, async () => {
    const p = await browser.load(url, { ready });
    try {
      assert.ok(await p.waitFor(`document.querySelector('${cell}')`));
      assert.equal(await p.evaluate("document.querySelector('#wb-card a').href"), webCardHref);
      assert.ok(await p.waitFor("document.querySelector('#wb-picture img')?.naturalWidth === 2"));
      const point = await p.evaluate(`(() => { const r = document.querySelector('${cell}').getBoundingClientRect(); return [r.x + r.width/2, r.y + r.height/2]; })()`);
      await p.clickTimes(...point, 2);
      assert.ok(await p.waitFor(`document.querySelector('${cell} [contenteditable=true]')`, 3000), 'editor opens inside the clicked cell');
      await p.type('Edited');
      await p.press('Escape');
      const saved = () => JSON.parse(fs.readFileSync(path.join(root, 'db/elements/table1.json'))).rows.r2;
      assert.ok(await until(() => saved().c2.includes('Edited')));
      assert.equal(saved().c1, 'A');
      await p.cdp('Page.reload', {});
      assert.ok(await p.waitFor(`document.querySelector('${cell}')?.innerText.includes('Edited')`));
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });

  it('refuses an Ask over 8000 UTF-8 bytes: the panel stays open with the draft and nothing is queued', { skip: noBrowser, timeout: 60000 }, async () => {
    const waiting = await run.start(['wait', root, '--timeout', '30'], { firstLine: false });
    const p = await browser.load(url, { ready });
    try {
      assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting')), 10000), 'wait wrote no heartbeat');
      await clickOn(p, `[...document.querySelectorAll('button')].find(b => /^Ask /.test(b.textContent.trim()))`, 'the Ask button');
      const field = `document.querySelector('textarea[aria-label^="Request for"]')`;
      assert.ok(await p.waitFor(`${field} && !${field}.disabled`, 15000), 'the Ask panel did not open for a waiting agent');
      await p.evaluate(`${field}.focus()`);
      // 2,667 CJK characters are 8,001 bytes, far under the 20,000 characters the panel took before.
      const wide = '蓝'.repeat(2667);
      await p.cdp('Input.insertText', { text: wide });
      await p.press('Enter');
      assert.ok(await p.waitFor("document.body.innerText.includes('That’s too long to send.')", 10000), 'the page does not say the Ask is too long');
      assert.equal(await p.evaluate(`${field}?.value`), wide, 'the panel stays open with the draft');
      const inbox = path.join(root, '_agent', 'inbox');
      assert.ok(!fs.existsSync(inbox) || fs.readdirSync(inbox).length === 0, 'nothing was queued');
      assert.deepEqual(p.problems, []);
    } finally {
      await p.close();
      waiting.child?.kill('SIGTERM');
      await waiting.exited;
    }
  });

  it('plays and pauses an imported video from the canvas', { skip: noBrowser }, async () => {
    const p = await browser.load(url, { ready });
    try {
      assert.ok(await p.waitFor("document.querySelector('.wb-layer #wb-overlay')"));
      const top = await p.evaluate(`(() => {
        const r = document.querySelector('#wb-overlay').getBoundingClientRect();
        return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('[data-wb-id]')?.dataset.wbId;
      })()`);
      assert.equal(top, 'overlay', 'a shape in front of the video still receives the press');
      const play = '#wb-video [data-video-play]';
      assert.ok(await p.waitFor(`document.querySelector('${play}')`));
      const point = await p.evaluate(`(() => {const r = document.querySelector('${play}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];})()`);
      await p.click(...point);
      assert.ok(await p.waitFor("document.querySelector('#wb-video video')?.currentTime > 0.65"));
      await p.click(...point);
      assert.ok(await p.waitFor("document.querySelector('#wb-video video')?.paused === true", 3000));
    } finally { await p.close(); }
  });

  it('makes an arrow flow from the Line menu, keeps it after a reload, and stills it with Dashed', { skip: noBrowser }, async () => {
    const flowRoot = tmpDir('whiteboard-flow');
    const elements = {
      s1: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 120, h: 80, color: 'white', text: 'Queue' },
      s2: { type: 'shape', kind: 'rect', x: 420, y: 0, w: 120, h: 80, color: 'white', text: 'Worker' },
      a1: { type: 'arrow', from: 's1', to: 's2', head: 'end', dash: false, color: 'ink' },
      back: { type: 'arrow', from: [0, 220], to: [540, 220], head: 'end', heads: ['arrow', 'none'], dash: true, flow: true, color: 'ink' },
    };
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(flowRoot, sub), { recursive: true });
    fs.writeFileSync(path.join(flowRoot, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Flow', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(flowRoot, 'db/elements', id + '.json'), JSON.stringify(el));
    const { url: flowUrl } = await run.json(['open', flowRoot, '--type', 'whiteboard', '--json']);
    const p = await browser.load(flowUrl + '?open_artifacts_bench=1', { ready });
    try {
      const line = id => `document.querySelector('#wb-${id} path.wb-arrow-flow')`;
      const animation = id => `(l => l && getComputedStyle(l).animationName)(${line(id)})`;
      assert.ok(await p.waitFor(`document.querySelector('#wb-a1 .wb-hit')`));
      assert.ok(await p.waitFor(`${line('back')}?.classList.contains('wb-arrow-flow-back')`), 'an arrow pointing back flows the other way');
      assert.equal(await p.evaluate(`${line('a1')}`), null);
      const middle = await p.evaluate(`(() => {
        const path = document.querySelector('#wb-a1 .wb-hit');
        const at = path.getPointAtLength(path.getTotalLength() / 2);
        const m = path.getScreenCTM();
        return [at.x * m.a + at.y * m.c + m.e, at.x * m.b + at.y * m.d + m.f];
      })()`);
      await p.click(...middle);
      assert.ok(await p.waitFor('window.__openArtifactsWhiteboard.state().selection[0] === "a1"'), 'the arrow is selected');
      const pick = async style => {
        await clickOn(p, `document.querySelector('button[aria-label="Line"]')`, 'the Line button');
        const radio = `[...document.querySelectorAll('[role=radiogroup][aria-label="Line style"] [role=radio]')].find(b => b.textContent.trim() === ${JSON.stringify(style)})`;
        assert.ok(await p.waitFor(radio), `the Line menu offers ${style}`);
        await clickOn(p, radio, style);
        await p.press('Escape');
      };
      await pick('Flowing');
      const saved = () => JSON.parse(fs.readFileSync(path.join(flowRoot, 'db/elements/a1.json')));
      assert.ok(await until(() => saved().flow === true && saved().dash === true), 'Flowing saves dash and flow');
      assert.ok(await p.waitFor(`${animation('a1')} === 'wb-arrow-flow'`), 'the line runs its animation');
      assert.equal(await p.evaluate(`${line('a1')}.classList.contains('wb-arrow-flow-back')`), false);

      // "Animate lines" in the zoom menu stills them for this viewer only.
      await clickOn(p, `document.querySelector('button[aria-label^="Zoom"]')`, 'the zoom menu');
      const animate = "[...document.querySelectorAll('[role^=menuitem]')].find(e => e.textContent.includes('Animate lines'))";
      assert.ok(await p.waitFor(animate), 'the zoom menu offers Animate lines');
      await clickOn(p, animate, 'Animate lines');
      assert.ok(await p.waitFor(`${animation('a1')} === 'none' && ${animation('back')} === 'none'`), 'Animate lines off stills the lines');
      assert.equal(saved().flow, true, 'the board keeps its flowing arrow');
      await p.cdp('Page.reload', {});
      assert.ok(await p.waitFor(`${line('a1')} && ${animation('a1')} === 'none'`), 'the line still flows after a reload, held still by the viewer\'s choice');
      await clickOn(p, `document.querySelector('button[aria-label^="Zoom"]')`, 'the zoom menu');
      assert.ok(await p.waitFor(animate));
      await clickOn(p, animate, 'Animate lines');
      assert.ok(await p.waitFor(`${animation('a1')} === 'wb-arrow-flow'`), 'Animate lines on moves them again');
      await p.press('Escape');
      await p.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      assert.ok(await p.waitFor(`${animation('a1')} === 'none'`), 'reduced motion stills the lines');
      await p.cdp('Emulation.setEmulatedMedia', { features: [] });
      assert.ok(await p.waitFor(`${animation('a1')} === 'wb-arrow-flow'`));

      const again = await p.evaluate(`(() => {
        const path = document.querySelector('#wb-a1 .wb-hit');
        const at = path.getPointAtLength(path.getTotalLength() / 2);
        const m = path.getScreenCTM();
        return [at.x * m.a + at.y * m.c + m.e, at.x * m.b + at.y * m.d + m.f];
      })()`);
      await p.click(...again);
      assert.ok(await p.waitFor('window.__openArtifactsWhiteboard.state().selection[0] === "a1"'));
      await pick('Dashed');
      assert.ok(await until(() => saved().dash === true && saved().flow === undefined), 'Dashed drops flow');
      assert.ok(await p.waitFor(`!${line('a1')} && document.querySelector('#wb-a1 path[stroke-dasharray]')`), 'a still dashed line');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });

  it('curves, straightens and routes an arrow from Arrow shape, first on its bar, with Comment last', { skip: noBrowser }, async () => {
    const routeRoot = tmpDir('whiteboard-route');
    const elements = {
      s1: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 120, h: 80, color: 'white', text: 'Start' },
      s2: { type: 'shape', kind: 'rect', x: 420, y: 200, w: 120, h: 80, color: 'white', text: 'End' },
      a1: { type: 'arrow', from: 's1', to: 's2', bends: ['h', 60], head: 'end', dash: false, color: 'ink' },
    };
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(routeRoot, sub), { recursive: true });
    fs.writeFileSync(path.join(routeRoot, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Route', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(routeRoot, 'db/elements', id + '.json'), JSON.stringify(el));
    const { url: routeUrl } = await run.json(['open', routeRoot, '--type', 'whiteboard', '--json']);
    const p = await browser.load(routeUrl + '?open_artifacts_bench=1', { ready });
    try {
      assert.ok(await p.waitFor(`document.querySelector('#wb-a1 .wb-hit')`));
      const middle = await p.evaluate(`(() => {
        const path = document.querySelector('#wb-a1 .wb-hit');
        const at = path.getPointAtLength(path.getTotalLength() / 2);
        const m = path.getScreenCTM();
        return [at.x * m.a + at.y * m.c + m.e, at.x * m.b + at.y * m.d + m.f];
      })()`);
      await p.click(...middle);
      assert.ok(await p.waitFor('window.__openArtifactsWhiteboard.state().selection[0] === "a1"'), 'the arrow is selected');
      const bar = `document.querySelector('[data-wb-bar="selection"]')`;
      assert.ok(await p.waitFor(`${bar}?.querySelector('button')?.dataset.testid === 'wb-route'`), 'Arrow shape comes first on the bar');
      assert.equal(await p.evaluate(`document.querySelector('[data-testid="wb-route"]').getAttribute('aria-label')`), 'Arrow shape: Elbow');
      assert.equal(await p.evaluate(`[...${bar}.querySelectorAll('button')].filter(b => b.offsetParent).at(-1)?.dataset.testid`), 'wb-bar-comment', 'Comment is the last button');

      const saved = () => JSON.parse(fs.readFileSync(path.join(routeRoot, 'db/elements/a1.json')));
      const pick = async route => {
        await clickOn(p, `document.querySelector('[data-testid="wb-route"]')`, 'Arrow shape');
        const option = `document.querySelector('[data-testid="wb-route-${route}"]')`;
        assert.ok(await p.waitFor(option), `Arrow shape offers ${route}`);
        await clickOn(p, option, route);
        assert.ok(await p.waitFor(`!${option}`), 'the choice closes the popover');
      };
      await pick('curved');
      assert.ok(await until(() => saved().bow === -0.22 && saved().bends === undefined), 'Curved saves a bow and drops the bends');
      assert.ok(await p.waitFor(`document.querySelector('[data-testid="wb-route"]').getAttribute('aria-label') === 'Arrow shape: Curved'`));
      await pick('straight');
      assert.ok(await until(() => saved().bow === 0), 'Straight saves a zero bow');
      await pick('elbow');
      assert.ok(await until(() => !('bow' in saved())), 'Elbow routes it again');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });

  it('paints a flowing arrow in the PNG exactly like a still dashed one', { skip: noBrowser }, async () => {
    const p = await browser.load(url + '?open_artifacts_bench=1', { ready });
    try {
      const board = flow => JSON.stringify([
        { type: 'shape', id: 's1', kind: 'rect', x: 0, y: 0, w: 120, h: 80, color: 'white', text: 'A' },
        { type: 'shape', id: 's2', kind: 'rect', x: 300, y: 120, w: 120, h: 80, color: 'white', text: 'B' },
        { type: 'arrow', id: 'a1', from: 's1', to: 's2', head: 'end', dash: true, ...(flow ? { flow: true } : {}), color: 'ink', label: 'next' },
      ]);
      const bench = 'window.__openArtifactsWhiteboard';
      assert.ok(await p.waitFor(bench));
      await p.evaluate(`${bench}.show(${board(false)})`);
      const still = await p.evaluate(`${bench}.picture('png')`, { timeout: 30000 });
      assert.equal(await p.evaluate(`${bench}.picture('gif')`), null, 'no GIF without a flowing arrow');
      await p.evaluate(`${bench}.show(${board(true)})`);
      const flowing = await p.evaluate(`${bench}.picture('png')`, { timeout: 30000 });
      assert.ok(still && still.length > 1000);
      assert.equal(flowing, still, 'the PNG is the same file');
    } finally { await p.close(); }
  });

  it('draws arrows by their bow and weight, keeps both through a save, and paints them in the PNG', { skip: noBrowser }, async () => {
    const bowRoot = tmpDir('whiteboard-bow');
    const elements = {
      s1: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 140, h: 80, color: 'white', text: 'From' },
      s2: { type: 'shape', kind: 'rect', x: 420, y: 200, w: 140, h: 80, color: 'white', text: 'To' },
      straight: { type: 'arrow', from: 's1', to: 's2', bow: 0, head: 'end', dash: false, color: 'ink' },
      curve: { type: 'arrow', from: 's1', to: 's2', bow: 0.4, weight: 4, head: 'end', dash: false, color: 'ink', label: 'curved' },
      thick: { type: 'arrow', from: 's1', to: 's2', weight: 9, bow: -7, head: 'end', heads: ['circle', 'arrow'], dash: true, color: 'blue' },
    };
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(bowRoot, sub), { recursive: true });
    fs.writeFileSync(path.join(bowRoot, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Bows', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(bowRoot, 'db/elements', id + '.json'), JSON.stringify(el));
    const { url: bowUrl } = await run.json(['open', bowRoot, '--type', 'whiteboard', '--json']);
    const p = await browser.load(bowUrl + '?open_artifacts_bench=1', { ready });
    try {
      const drawn = id => `document.querySelector('#wb-${id} g > path')`;
      assert.ok(await p.waitFor(`${drawn('curve')} && ${drawn('straight')} && ${drawn('thick')}`));
      assert.match(await p.evaluate(`${drawn('straight')}.getAttribute('d')`), /^M [\d.e-]+ [\d.e-]+ L [\d.e-]+ [\d.e-]+$/, 'bow 0 draws a straight line');
      assert.match(await p.evaluate(`${drawn('curve')}.getAttribute('d')`), / Q /, 'a bow draws a curve');
      assert.equal(await p.evaluate(`${drawn('curve')}.getAttribute('stroke-width')`), '4');
      assert.equal(await p.evaluate(`${drawn('thick')}.getAttribute('stroke-width')`), '6', 'a weight past 6 draws at 6');
      assert.ok(await p.evaluate(`!!document.querySelector('#wb-thick circle')`), 'the thick line keeps its circle end');

      const saved = id => JSON.parse(fs.readFileSync(path.join(bowRoot, 'db/elements', id + '.json')));
      const target = await p.evaluate(`(() => {
        const box = document.querySelector('#wb-s2').getBoundingClientRect();
        return [box.x + box.width / 2, box.y + box.height / 2];
      })()`);
      await p.click(...target);
      assert.ok(await p.waitFor('window.__openArtifactsWhiteboard.state().selection[0] === "s2"'));
      await p.press('ArrowDown', { shift: true });
      assert.ok(await until(() => saved('s2').y === 210), 'the shape moved and saved');
      assert.deepEqual([saved('straight').bow, saved('curve').bow, saved('curve').weight], [0, 0.4, 4]);
      assert.deepEqual([saved('thick').bow, saved('thick').weight], [-1.5, 6], 'out-of-range values are kept at their limits');
      assert.match(await p.evaluate(`${drawn('curve')}.getAttribute('d')`), / Q /, 'the curve follows the moved shape');

      const bench = 'window.__openArtifactsWhiteboard';
      const board = fields => JSON.stringify([
        { type: 'shape', id: 's1', kind: 'rect', x: 0, y: 0, w: 120, h: 80, color: 'white', text: 'A' },
        { type: 'shape', id: 's2', kind: 'rect', x: 300, y: 160, w: 120, h: 80, color: 'white', text: 'B' },
        { type: 'arrow', id: 'a1', from: 's1', to: 's2', head: 'end', dash: false, color: 'ink', ...fields },
      ]);
      await p.evaluate(`${bench}.show(${board({})})`);
      const routed = await p.evaluate(`${bench}.picture('png')`, { timeout: 30000 });
      await p.evaluate(`${bench}.show(${board({ bow: 0.4, weight: 5 })})`);
      const bowed = await p.evaluate(`${bench}.picture('png')`, { timeout: 30000 });
      assert.ok(routed && bowed && routed.length > 1000 && bowed.length > 1000);
      assert.notEqual(bowed, routed, 'the PNG paints the curve and its weight');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });

  describe('global frame shell', { skip: noBrowser }, () => {
    let daemon, shellUrl, downloads, shellRoot, previous;

    before(async () => {
      const home = tmpDir('whiteboard-shell-home');
      downloads = path.join(home, 'Downloads');
      const env = {
        HOME: home,
        OPEN_ARTIFACTS_HOME: path.join(home, 'daemon'),
        OPEN_ARTIFACTS_USER_TYPES: path.join(home, 'types'),
        OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(home, 'servers'),
      };
      previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
      Object.assign(process.env, env);
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      daemon = await startDaemon({ port: 0, idleMs: 0, quiet: true, browse: null, builtinTypesDir: path.dirname(typePath('whiteboard')) });
      shellRoot = tmpDir('whiteboard-shell-board');
      for (const folder of ['db', '_blobs']) fs.cpSync(path.join(root, folder), path.join(shellRoot, folder), { recursive: true });
      const board = daemon.store.create({ root: shellRoot, type: 'whiteboard', title: 'Editable diagram' });
      shellUrl = daemon.viewUrl(board.id);
    });
    after(async () => {
      try { await daemon?.close(); } finally {
        for (const [key, value] of Object.entries(previous ?? {})) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });

    it('opens the board at the element its address names, and follows a change of it', async () => {
      const linksRoot = tmpDir('whiteboard-shell-links');
      const elements = {
        s1: { type: 'container', x: 0, y: 0, w: 600, h: 300, text: 'Overview' },
        s2: { type: 'container', x: 5000, y: 2400, w: 600, h: 300, text: 'Payment DB' },
      };
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(linksRoot, sub), { recursive: true });
      fs.writeFileSync(path.join(linksRoot, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Linked board', order: Object.keys(elements) }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(linksRoot, 'db/elements', id + '.json'), JSON.stringify(el));
      const linked = daemon.store.create({ root: linksRoot, type: 'whiteboard', title: 'Linked board' });
      const inView = id => `(() => {
        const box = document.querySelector('.wb-elements [data-wb-id="${id}"]')?.getBoundingClientRect();
        return !!box && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
      })()`;
      const p = await browser.load(daemon.viewUrl(linked.id) + '#element=s2', { ready });
      try {
        assert.ok(await p.waitFor(inView('s2')), 'the board did not open at "Payment DB"');
        assert.ok(await p.waitFor(`${inView('s2')} && !document.querySelector('[data-wb-jump-back]')`), 'Back shows on a board opened at an element');
        await p.evaluate("location.hash = '#element=s1'; 1");
        assert.ok(await p.waitFor(`${inView('s1')} && !!document.querySelector('[data-wb-jump-back]')`), 'a change of the address did not go to "Overview"');
      } finally { await p.close(); }
    });

    it('opens sharing and downloads PNG and portable JSON from Share → Export', async () => {
      const p = await browser.load(shellUrl, { ready });
      try {
        const exportFromShell = async label => {
          await p.evaluate("document.querySelector('button[aria-label=Share]').click()");
          assert.ok(await p.waitFor("document.body.innerText.includes('Only this computer')"));
          await p.evaluate("[...document.querySelectorAll('button')].find(b => b.textContent === 'Export').click()");
          const row = `document.querySelector('[data-export-row="${label}"]')`;
          assert.ok(await p.waitFor(row + '?.disabled === false'));
          await p.evaluate(row + '.click()');
        };
        await exportFromShell('PNG image');
        const name = () => fs.existsSync(downloads) && fs.readdirSync(downloads).find(f => f.endsWith('.png'));
        assert.ok(await until(name, 15000), 'a PNG reached the download folder');
        // 2026-12-09, issue #142: the PNG went to the Downloads folder without a word, so the click seemed to do nothing.
        assert.ok(await p.waitFor(`document.body.innerText.includes('Exported ${name()}') && document.body.innerText.includes(${JSON.stringify(path.join('Downloads', name()))})`),
          'the board says where the PNG was saved');
        const file = fs.readFileSync(path.join(downloads, name()));
        assert.equal(file.subarray(1, 4).toString(), 'PNG');
        assert.ok(file.readUInt32BE(16) > 350 && file.readUInt32BE(20) > 160);
        const samples = await p.evaluate(`(async () => {
          const img = new Image();
          img.src = 'data:image/png;base64,${file.toString('base64')}';
          await img.decode();
          const ctx = new OffscreenCanvas(img.width, img.height).getContext('2d');
          ctx.drawImage(img, 0, 0);
          const { data } = ctx.getImageData(0, 0, img.width, img.height);
          let count = 0;
          for (let i = 0; i < data.length; i += 4) {
            if (data[i] === 34 && data[i + 1] === 204 && data[i + 2] === 117) count++;
          }
          return count;
        })()`);
        assert.ok(samples > 10, 'the exported board contains the pixels of the original upload');
        await exportFromShell('Board file');
        const filename = path.join(downloads, 'Editable diagram.json');
        assert.ok(await until(() => fs.existsSync(filename), 15000));
        const exported = JSON.parse(fs.readFileSync(filename));
        assert.equal(exported.format, 'open-artifacts-whiteboard');
        const embedded = exported.items.find(el => el.id === 'picture').src;
        assert.ok(embedded.startsWith('data:image/'));
        assert.equal(await p.evaluate(`(async () => {
          const img = new Image(); img.src = ${JSON.stringify(embedded)}; await img.decode(); return img.naturalWidth;
        })()`), 130, 'the picture is embedded as the board shows it, one pixel per unit');
        assert.equal(exported.items.find(el => el.id === 'video').video, undefined);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('offers an animated GIF only for a board with flowing arrows, and downloads ten looping frames', async () => {
      const openExport = async page => {
        await page.evaluate("document.querySelector('button[aria-label=Share]').click()");
        assert.ok(await page.waitFor("document.body.innerText.includes('Only this computer')"));
        await page.evaluate("[...document.querySelectorAll('button')].find(b => b.textContent === 'Export').click()");
        assert.ok(await page.waitFor(`document.querySelector('[data-export-row="PNG image"]')?.disabled === false`));
      };
      const gifRow = `document.querySelector('[data-export-row="Animated GIF"]')`;
      const still = await browser.load(shellUrl, { ready });
      try {
        await openExport(still);
        assert.equal(await still.evaluate(`Boolean(${gifRow})`), false, 'a board without flowing arrows has no GIF');
      } finally { await still.close(); }

      const flowRoot = tmpDir('whiteboard-shell-flow');
      const elements = {
        s1: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 120, h: 80, color: 'blue', text: 'In' },
        s2: { type: 'shape', kind: 'rect', x: 360, y: 0, w: 120, h: 80, color: 'green', text: 'Out' },
        a1: { type: 'arrow', from: 's1', to: 's2', head: 'end', dash: true, flow: true, color: 'ink' },
      };
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(flowRoot, sub), { recursive: true });
      fs.writeFileSync(path.join(flowRoot, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Flowing board', order: Object.keys(elements) }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(flowRoot, 'db/elements', id + '.json'), JSON.stringify(el));
      const board = daemon.store.create({ root: flowRoot, type: 'whiteboard', title: 'Flowing board' });
      const p = await browser.load(daemon.viewUrl(board.id), { ready });
      try {
        await openExport(p);
        assert.ok(await p.waitFor(`${gifRow}?.disabled === false`), 'the Export tab lists the animated GIF');
        await p.evaluate(gifRow + '.click()');
        const filename = path.join(downloads, 'Flowing board.gif');
        assert.ok(await until(() => fs.existsSync(filename) && fs.statSync(filename).size > 0, 30000), 'a GIF reached the download folder');
        const file = fs.readFileSync(filename);
        assert.equal(file.subarray(0, 6).toString(), 'GIF89a');
        const loop = file.indexOf('NETSCAPE2.0');
        assert.ok(loop > 0, 'the GIF has a loop block');
        assert.equal(file.readUInt16LE(loop + 13), 0, 'it loops for ever');
        const frames = await p.evaluate(`(async () => {
          const bytes = Uint8Array.from(atob('${file.toString('base64')}'), c => c.charCodeAt(0));
          const decoder = new ImageDecoder({ data: bytes, type: 'image/gif' });
          await decoder.tracks.ready;
          const track = decoder.tracks.selectedTrack;
          await decoder.completed;
          const pixels = [];
          const durations = [];
          for (let i = 0; i < track.frameCount; i++) {
            const { image } = await decoder.decode({ frameIndex: i });
            durations.push(image.duration);
            const canvas = new OffscreenCanvas(image.displayWidth, image.displayHeight);
            const ctx = canvas.getContext('2d');
            ctx.drawImage(image, 0, 0);
            image.close();
            let hash = 0;
            for (const v of ctx.getImageData(0, 0, canvas.width, canvas.height).data) hash = (hash * 31 + v) | 0;
            pixels.push(hash);
          }
          return { count: track.frameCount, repetition: String(track.repetitionCount), pixels, durations };
        })()`, { timeout: 30000 });
        assert.equal(frames.count, 10, 'ten frames');
        assert.equal(frames.repetition, 'Infinity', 'it loops');
        assert.ok(frames.durations.every(d => d === 50_000), `each frame shows 5/100 s: ${frames.durations}`);
        for (let i = 0; i < frames.count; i++) {
          assert.notEqual(frames.pixels[i], frames.pixels[(i + 1) % frames.count], `frames ${i} and ${(i + 1) % frames.count} differ`);
        }
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('offers an MP4 video only for a board with flowing arrows, and downloads six silent seconds', async t => {
      const openExport = async page => {
        await page.evaluate("document.querySelector('button[aria-label=Share]').click()");
        assert.ok(await page.waitFor("document.body.innerText.includes('Only this computer')"));
        await page.evaluate("[...document.querySelectorAll('button')].find(b => b.textContent === 'Export').click()");
        assert.ok(await page.waitFor(`document.querySelector('[data-export-row="PNG image"]')?.disabled === false`));
      };
      const mp4Row = `document.querySelector('[data-export-row="MP4 video"]')`;
      const still = await browser.load(shellUrl, { ready });
      try {
        await openExport(still);
        assert.equal(await still.evaluate(`Boolean(${mp4Row})`), false, 'a board without flowing arrows has no video');
        const encodes = await still.evaluate(`(async () => {
          if (typeof VideoEncoder === 'undefined') return false;
          for (const codec of ['avc1.42001f', 'vp09.00.10.08', 'av01.0.04M.08']) {
            const { supported } = await VideoEncoder.isConfigSupported({ codec, width: 640, height: 360, bitrate: 2_000_000 }).catch(() => ({}));
            if (supported) return true;
          }
          return false;
        })()`);
        if (!encodes) {
          t.skip('this browser has no video encoder');
          return;
        }
      } finally { await still.close(); }

      const flowRoot = tmpDir('whiteboard-shell-flow-video');
      const elements = {
        s1: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 120, h: 80, color: 'blue', text: 'In' },
        s2: { type: 'shape', kind: 'rect', x: 361, y: 0, w: 121, h: 81, color: 'green', text: 'Out' },
        a1: { type: 'arrow', from: 's1', to: 's2', head: 'end', dash: true, flow: true, color: 'ink' },
      };
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(flowRoot, sub), { recursive: true });
      fs.writeFileSync(path.join(flowRoot, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Flowing video', order: Object.keys(elements) }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(flowRoot, 'db/elements', id + '.json'), JSON.stringify(el));
      const board = daemon.store.create({ root: flowRoot, type: 'whiteboard', title: 'Flowing video' });
      const p = await browser.load(daemon.viewUrl(board.id), { ready });
      try {
        await openExport(p);
        assert.ok(await p.waitFor(`${mp4Row}?.disabled === false`), 'the Export tab lists the MP4 video');
        assert.equal(
          await p.evaluate(`[...document.querySelectorAll('[data-export-row]')].map(row => row.dataset.exportRow).slice(0, 4).join('|')`),
          'PNG image|Animated GIF|MP4 video|Board file',
          'the video comes after the GIF',
        );
        await p.evaluate(mp4Row + '.click()');
        const filename = path.join(downloads, 'Flowing video.mp4');
        assert.ok(await until(() => fs.existsSync(filename) && fs.statSync(filename).size > 0, 60000), 'a video reached the download folder');
        const file = fs.readFileSync(filename);
        assert.equal(file.subarray(4, 8).toString(), 'ftyp', 'an MP4 starts with its ftyp box');
        // The top-level boxes, then the movie's length from its mvhd box.
        const boxes = new Map();
        for (let at = 0; at + 8 <= file.length; ) {
          const size = file.readUInt32BE(at);
          boxes.set(file.subarray(at + 4, at + 8).toString(), at);
          if (size < 8) break;
          at += size;
        }
        assert.ok(boxes.has('moov'), 'the file has a moov box');
        const moov = boxes.get('moov');
        const mvhd = file.indexOf('mvhd', moov);
        const version = file[mvhd + 4];
        const timescale = file.readUInt32BE(mvhd + (version === 1 ? 24 : 16));
        const duration = version === 1 ? Number(file.readBigUInt64BE(mvhd + 28)) : file.readUInt32BE(mvhd + 20);
        const seconds = duration / timescale;
        assert.ok(Math.abs(seconds - 6) < 0.15, `about six seconds: ${seconds}`);
        const handlers = [];
        for (let at = file.indexOf('hdlr', moov); at > 0; at = file.indexOf('hdlr', at + 4)) handlers.push(file.subarray(at + 12, at + 16).toString());
        assert.ok(handlers.includes('vide'), `a video track: ${handlers}`);
        assert.ok(!handlers.includes('soun'), 'no sound track');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('routes the board shortcut through the shell and keeps download out of the zoom menu', async () => {
      const p = await browser.load(shellUrl, { ready });
      try {
        await p.evaluateAll("document.querySelector('.wb-foot') && document.querySelector('button[aria-label^=Zoom]').click()");
        const sheetItem = "[...document.querySelectorAll('[role^=menuitem]')].find(e => e.textContent.includes('Keyboard shortcuts'))";
        assert.ok(await p.waitFor(sheetItem));
        assert.ok(await p.waitFor("document.querySelector('.wb-foot [aria-label=Select]') && !document.body.innerText.includes('Download board')"));
        assert.ok(await p.waitFor("document.querySelector('.wb-foot') && ![...document.querySelectorAll('[role^=menuitem]')].some(e => e.textContent.includes('Single-key tool shortcuts'))"), 'single keys are switched in the sheet, not the zoom menu');
        await p.evaluateAll(sheetItem + '?.click()');
        const singleKeys = "document.querySelector('[data-single-keys-switch] [role=switch]')";
        assert.ok(await p.waitFor(singleKeys));
        await p.evaluateAll(singleKeys + '?.click()');
        assert.ok(await p.waitFor(singleKeys + "?.getAttribute('aria-checked') === 'true'"), 'the sheet turns single keys on');
        await p.press('Escape');
        assert.ok(await p.waitFor("document.querySelector('.wb-foot') && !document.querySelector('[data-shortcuts-sheet]')"), 'Escape closes the sheet');
        await p.click(420, 320);
        await p.evaluate(`addEventListener('message', e => {
          if (e.source === document.querySelector('iframe').contentWindow && e.data?.openArtifacts === 'request_comment_mode') window.requestedOn = e.data.on;
        })`);
        await p.type('c');
        assert.ok(await p.waitFor("window.requestedOn === true && document.querySelector('[data-comments-button] button[aria-pressed]')?.getAttribute('aria-pressed') === 'true'"));
        assert.ok(await p.waitFor("document.querySelector('.wb-surface.wb-commenting')"));
      } finally { await p.close(); }
    });

    it('creates a pinned comment from the header and reads it in the global comments list', async () => {
      const p = await browser.load(shellUrl, { ready });
      try {
        const toggle = "document.querySelector('[data-comments-button] button[aria-pressed]')";
        assert.ok(await p.waitFor(toggle));
        assert.ok(await p.waitFor("document.querySelector('.wb-foot') && !document.querySelector('button[aria-label=Comment]')"));
        await p.evaluate(toggle + '.click()');
        assert.ok(await p.waitFor("document.querySelector('.wb-surface.wb-commenting')"));
        await p.click(420, 320);
        const layer = "document.querySelector('[data-comment-layer]')?.shadowRoot";
        assert.ok(await p.waitFor(layer + "?.querySelector('textarea')"));
        assert.ok(await p.waitFor("(t => Boolean(t) && getComputedStyle(t).maxHeight.endsWith('px'))(" + layer + "?.querySelector('textarea'))"), 'a long draft scrolls in its box');
        await p.type('Review this spot');
        await p.press('Enter');
        assert.ok(await until(() => fs.existsSync(path.join(shellRoot, 'comments.json')) && fs.readFileSync(path.join(shellRoot, 'comments.json'), 'utf8').includes('Review this spot')));
        await p.evaluate("document.querySelector('button[aria-label=\"More comment options\"]').click()");
        const list = "[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Show all comments'))";
        // Saving reaches disk before the framed editor reports its count to the Shell.
        assert.ok(await p.waitFor(`/1/.test((${list})?.textContent ?? '')`), 'the Shell shows the saved comment count');
        assert.match(await p.evaluate(list + '.textContent'), /1/);
        await p.evaluate(list + '.click()');
        assert.ok(await p.waitFor("document.querySelector('[data-comments-panel-layer]')?.shadowRoot?.textContent.includes('Review this spot')"));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('lists comments with marks by number with a thumbnail, numbers their pins, and opens the pen from the Comments menu', { timeout: 60000 }, async () => {
      const marksRoot = tmpDir('whiteboard-shell-marks');
      const elements = {
        n1: { type: 'note', x: 0, y: 0, w: 200, h: 160, color: 'yellow', text: 'Ship it', tilt: 0 },
        box: { type: 'shape', kind: 'rect', x: 400, y: 0, w: 200, h: 120, color: 'blue', text: 'Box' },
      };
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(marksRoot, sub), { recursive: true });
      fs.writeFileSync(path.join(marksRoot, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Marks', order: Object.keys(elements) }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(marksRoot, 'db/elements', id + '.json'), JSON.stringify(el));
      // Threads 7, 42, 128 and 1024 by different people (one the agent): open, resolved, with new activity; two on the box.
      const space = { kind: 'board', unit: 'units', at: { page: 'p1' } };
      const at = '2026-12-01T10:00:00.000Z';
      const thread = (n, anchor, author, extra = {}, marked = true) => {
        const id = `m_seed${n}`;
        if (marked) {
          fs.mkdirSync(path.join(marksRoot, '_comments', id), { recursive: true });
          // Whole pictures in the mark colour (a bare number would make the helper's 2×2, nearly white, picture).
          fs.writeFileSync(path.join(marksRoot, '_comments', id, 'marked.png'), png([230, 60, 60], { width: 64, height: 64 }));
          fs.writeFileSync(path.join(marksRoot, '_comments', id, 'thumb.webp'), png([230, 60, 60], { width: 32, height: 32 }));
        }
        return {
          id: `c_seed${n}`, n, anchor, label: anchor === 'wi000000box' ? 'Shape "Box"' : 'Note "Ship it"', status: 'open', createdAt: at, updatedAt: at,
          messages: [{
            id, author, text: `Thread ${n}`, at,
            ...(marked ? { annotation: { version: 1, space, frame: { x: 400, y: 0, w: 200, h: 120 }, marks: [{ kind: 'rect', color: '#e03131', x1: 390, y1: -10, x2: 610, y2: 130, width: 4 }], picture: { file: 'marked.png', thumb: 'thumb.webp', width: 64, height: 64 }, capturedAt: at } } : {}),
          }],
          ...extra,
        };
      };
      const board = daemon.store.create({ root: marksRoot, type: 'whiteboard', title: 'Marks' });
      // The board is framed in the Shell: these read it in its frame, and a point in it in the window.
      const inBoard = expr => `(document.querySelector('.wb-surface') ? (${expr}) : undefined)`;
      const read = async (page, expr) => (await page.evaluateAll(inBoard(expr))).find(value => value !== undefined && value !== null);
      const frameAt = page => page.evaluate(`(r => [r.left, r.top])(document.querySelector('iframe').getBoundingClientRect())`);
      const p = await browser.load(daemon.viewUrl(board.id), { ready });
      try {
        // The anchors as the page writes them: post one plain comment on each item to learn them.
        const anchors = {};
        const toggle = "document.querySelector('[data-comments-button] button[aria-pressed]')";
        assert.ok(await p.waitFor(toggle));
        const layer = "document.querySelector('[data-comment-layer]')?.shadowRoot";
        for (const [id, words] of [['n1', 'Learn n1'], ['box', 'Learn box']]) {
          if (!await read(p, "!!document.querySelector('.wb-surface.wb-commenting')")) await p.evaluate(toggle + '.click()');
          assert.ok(await p.waitFor("document.querySelector('.wb-surface.wb-commenting')"));
          const [x, y] = await read(p, `(r => [r.left + 20, r.top + 20])(document.querySelector('.wb-elements [data-wb-id="${id}"]').getBoundingClientRect())`);
          const [fx, fy] = await frameAt(p);
          await p.click(fx + x, fy + y);
          assert.ok(await p.waitFor(layer + "?.querySelector('textarea')"));
          await p.type(words);
          await p.press('Enter');
          const file = path.join(marksRoot, 'comments.json');
          assert.ok(await until(() => fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(words), 8000));
          anchors[id] = JSON.parse(fs.readFileSync(file, 'utf8')).threads.find(t => t.messages[0].text === words).anchor;
          await p.press('Escape');
        }
        // A real comment with marks: the toolbar's pen, a stroke across the box, posted with its picture.
        const marking = "document.querySelector('[data-annotate-toolbar]')?.shadowRoot";
        const toolsButton = name => `[...(${marking}?.querySelectorAll('button') ?? [])].find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(name)})`;
        const clickTool = async name => {
          assert.ok(await p.waitFor(inBoard(`!!${toolsButton(name)}`), 4000), `no ${name} on the toolbar`);
          const [tx, ty] = await read(p, `(r => [r.left + r.width / 2, r.top + r.height / 2])(${toolsButton(name)}.getBoundingClientRect())`);
          const [fx, fy] = await frameAt(p);
          await p.click(fx + tx, fy + ty);
        };
        await clickTool('Pen');
        const penIn = `${toolsButton('Pen')}?.getAttribute('aria-pressed') === 'true'`;
        assert.ok(await p.waitFor(inBoard(penIn), 5000), 'the pen is not in hand');
        {
          const [bx, by] = await read(p, `(r => [r.left, r.top])(document.querySelector('.wb-elements [data-wb-id="box"]').getBoundingClientRect())`);
          const [fx, fy] = await frameAt(p);
          // Clear of the pin the plain comment on the box left near its corner.
          const from = [fx + bx + 80, fy + by + 70];
          const to = [fx + bx + 185, fy + by + 105];
          await p.dragMouse(from, to);
          await clickTool('Write comment');
          assert.ok(await p.waitFor(layer + "?.querySelector('textarea')", 5000), 'no composer for the marks');
          await p.type('Real marks');
          await p.press('Enter');
        }
        const file = path.join(marksRoot, 'comments.json');
        const realThread = () => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).threads.find(t => t.messages[0].text === 'Real marks' && t.messages[0].annotation?.picture?.thumb) : undefined;
        assert.ok(await until(realThread, 10000), 'the comment with marks was not posted with its picture');
        const real = realThread();
        await p.close();
        fs.writeFileSync(path.join(marksRoot, 'comments.json'), JSON.stringify({ version: 1, next: 1025, threads: [
          real,
          thread(7, anchors.box, { kind: 'user', name: 'You' }),
          thread(42, anchors.box, { kind: 'agent', name: 'Agent' }, { status: 'resolved' }),
          thread(128, anchors.n1, { kind: 'user', name: 'Ada' }, { updatedAt: '2026-12-02T10:00:00.000Z' }),
          thread(1024, anchors.n1, { kind: 'user', name: 'Grace' }, {}, false),
        ] }));
        const q = await browser.load(daemon.viewUrl(board.id), { ready });
        try {
          const numbers = "[...(document.querySelector('[data-comment-layer]')?.shadowRoot?.querySelectorAll('[data-comment-number]') ?? [])].map(el => el.getAttribute('data-comment-number')).sort((a, b) => a - b).join()";
          assert.ok(await q.waitFor(inBoard(`${numbers} === '${real.n},7,128,1024'`), 8000), `pins: ${await read(q, numbers)}`);
          if (process.env.E2E_SHOTS) await q.screenshot(path.join(process.env.E2E_SHOTS, 'shell-numbered-pins-light.png'));
          // All comments, by number, with the marks' thumbnails.
          await q.evaluate("document.querySelector('button[aria-label=\"More comment options\"]').click()");
          const list = "[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Show all comments'))";
          assert.ok(await q.waitFor(list));
          await q.evaluate(list + '.click()');
          const panel = "document.querySelector('[data-comments-panel-layer]')?.shadowRoot";
          const rows = `[...(${panel}?.querySelectorAll('span[data-comment-number]') ?? [])].map(el => el.textContent.trim())`;
          assert.ok(await q.waitFor(`${rows}.join('|').includes('#1024')`, 6000), `rows: ${(await q.evaluateAll(rows)).flat()}`);
          assert.ok(await q.waitFor(`[...(${panel}?.querySelectorAll('[data-annotation-thumb] img') ?? [])].some(img => img.complete && img.naturalWidth > 0)`, 6000), 'no thumbnail in the list');
          // The real comment's row: its thumbnail is decoded, as large as it was kept, and shows the red stroke.
          const realThumb = `[...(${panel}?.querySelectorAll('article') ?? [])].find(a => a.textContent.includes('Real marks'))?.querySelector('[data-annotation-thumb] img')`;
          assert.ok(await q.waitFor(`(img => !!img && img.complete && img.naturalWidth > 16 && img.getBoundingClientRect().width > 16)(${realThumb})`, 6000), `the real comment's thumbnail: ${JSON.stringify(await q.evaluateAll(`(img => img && [img.complete, img.naturalWidth, img.naturalHeight])(${realThumb})`))}`);
          const reds = await q.evaluateAll(`(img => {
            if (!img) return undefined;
            const c = document.createElement('canvas');
            c.width = img.naturalWidth; c.height = img.naturalHeight;
            const g = c.getContext('2d');
            g.drawImage(img, 0, 0);
            const d = g.getImageData(0, 0, c.width, c.height).data;
            let n = 0;
            for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128 && d[i] > 180 && d[i + 1] < 110 && d[i + 2] < 110) n++;
            return n;
          })(${realThumb})`);
          assert.ok(reds.some(n => n > 10), `no stroke in the thumbnail: ${reds}`);
          if (process.env.E2E_SHOTS) await q.screenshot(path.join(process.env.E2E_SHOTS, 'shell-list-thumbnails-light.png'));
          await q.press('Escape');
          // The Comments menu offers the pen: the board's tools give way to the annotation tools with the pen in hand.
          await q.evaluate("document.querySelector('button[aria-label=\"More comment options\"]').click()");
          const pen = "document.querySelector('[data-comments-annotate-item]')";
          assert.ok(await q.waitFor(pen), 'no annotate item in the Comments menu');
          await q.evaluate(pen + '.click()');
          const pressed = `[...(document.querySelector('[data-annotate-toolbar]')?.shadowRoot?.querySelectorAll('[data-annotate-tools] button[aria-pressed="true"]') ?? [])].map(b => (b.dataset.annotateMenu ? b.getAttribute('aria-description') : b.getAttribute('aria-label'))).join()`;
          assert.ok(await q.waitFor(inBoard(`${pressed} === 'Pen' && !document.querySelector('[aria-label="Board tools"]')`), 5000), `pressed: ${await read(q, pressed)}`);
          // The Shell's button turns comment mode off again.
          await q.evaluate(toggle + '.click()');
          assert.ok(await q.waitFor(inBoard(`!document.querySelector('.wb-surface.wb-commenting') && !!document.querySelector('[aria-label="Board tools"]')`), 5000));
          assert.deepEqual(q.problems, []);
        } finally { await q.close(); }
      } finally { await p.close().catch(() => {}); }
    });

    it('resolves a new thread from its card, which closes', async () => {
      const p = await browser.load(shellUrl, { ready });
      try {
        const toggle = "document.querySelector('[data-comments-button] button[aria-pressed]')";
        assert.ok(await p.waitFor(toggle));
        await p.evaluate(toggle + '.click()');
        assert.ok(await p.waitFor("document.querySelector('.wb-surface.wb-commenting')"));
        await p.click(520, 380);
        const layer = "document.querySelector('[data-comment-layer]')?.shadowRoot";
        assert.ok(await p.waitFor(layer + "?.querySelector('textarea')"));
        await p.type('Resolve me');
        await p.press('Enter');
        const resolve = layer + "?.querySelector('[data-comment-card] button[aria-label=Resolve]')";
        assert.ok(await p.waitFor(resolve));
        // The comments layer is in the board's frame.
        assert.ok((await p.evaluateAll(`(b => Boolean(b) && (b.click(), true))(${resolve})`)).includes(true));
        assert.ok(await p.waitFor(`${layer} && !${layer}.querySelector('[data-comment-card]')`), 'the card closes on Resolve');
        const saved = () => JSON.parse(fs.readFileSync(path.join(shellRoot, 'comments.json'), 'utf8')).threads.find(t => t.messages[0]?.text === 'Resolve me');
        assert.ok(await until(() => saved()?.status === 'resolved'));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    // 2026-12-09: Edit and Delete thread in a comment card's ⋯ menu did nothing. The pins' layer lets presses through to
    // the board (pointer-events: none), its menus inherited that, and a press on a menu item landed on the card under it.
    it('edits and deletes a thread from its card\'s menu, pressed with the mouse', async () => {
      const p = await browser.load(shellUrl, { ready });
      try {
        const toggle = "document.querySelector('[data-comments-button] button[aria-pressed]')";
        assert.ok(await p.waitFor(toggle));
        await p.evaluate(toggle + '.click()');
        assert.ok(await p.waitFor("document.querySelector('.wb-surface.wb-commenting')"));
        await p.click(760, 460);
        const layer = "document.querySelector('[data-comment-layer]')?.shadowRoot";
        assert.ok(await p.waitFor(layer + "?.querySelector('textarea')"));
        await p.type('Fix the tpyo');
        await p.press('Enter');
        const saved = () => JSON.parse(fs.readFileSync(path.join(shellRoot, 'comments.json'), 'utf8')).threads.find(t => t.messages[0]?.text.startsWith('Fix the'));
        assert.ok(await until(() => fs.existsSync(path.join(shellRoot, 'comments.json')) && saved()));
        const more = "layer.querySelector('[data-comment-card] button[aria-label=\"More options\"]')";
        const item = name => `[...layer.querySelectorAll('[role=menuitem]')].find(e => e.textContent.trim() === '${name}')`;
        // A menu still opening moves its rows, and the card follows its pin while the board settles: wait until what is
        // pressed holds still, then press it.
        const where = selector => inFrameLayer(p, `(e => e ? (r => [r.x, r.y, r.width, r.height].join()) (e.getBoundingClientRect()) : null)(${selector})`);
        const press = async (selector, what) => {
          assert.ok(await until(async () => {
            const was = await where(selector);
            await new Promise(resolve => setTimeout(resolve, 100));
            return Boolean(was) && was === await where(selector);
          }), `nothing to press: ${what}`);
          await clickInFrame(p, selector, what);
        };

        await press(more, 'More options');
        await press(item('Edit'), 'Edit');
        const editBox = "layer.querySelector('[data-comment-card] textarea[aria-label=\"Edit comment\"]')";
        assert.ok(await until(async () => (await inFrameLayer(p, `${editBox}?.value`)) === 'Fix the tpyo'), 'Edit opens the comment in an edit box');
        await p.press('End');
        await p.type(' (typo)');
        await press("[...layer.querySelectorAll('[data-comment-card] button')].find(b => b.textContent.trim() === 'Save')", 'Save');
        assert.ok(await until(() => saved()?.messages[0].text === 'Fix the tpyo (typo)'), 'the edit is saved');

        await press(more, 'More options');
        await press(item('Delete thread'), 'Delete thread');
        const confirmDelete = "[...layer.querySelectorAll('[data-comment-card] button')].find(b => b.textContent.trim() === 'Delete')";
        await press(confirmDelete, 'Delete (Delete thread asks first)');
        assert.ok(await until(() => saved() === undefined), 'the thread is deleted');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('places zoom beside the toolbar and above it when space runs out', async () => {
      const p = await browser.load(shellUrl, { ready });
      try {
        assert.ok(await p.waitFor(`document.querySelector('#wb-native a')?.href === '${daemon.origin}/a/art_0123456789'`));
        const layout = test => `(() => {
          const c = document.querySelector('.wb-corner-zoom')?.getBoundingClientRect();
          const f = document.querySelector('.wb-foot')?.getBoundingClientRect();
          return c && f && (${test});
        })()`;
        assert.ok(await p.waitFor(layout('c.left >= f.right && Math.abs(c.bottom - f.bottom) < 2'), 5000), 'zoom follows the available toolbar space');
        await p.evaluate("document.querySelector('iframe').style.width = '400px'");
        assert.ok(await p.waitFor(layout('c.bottom <= f.top - 6 && c.right <= 400'), 3000), 'zoom follows the available toolbar space');
      } finally { await p.close(); }
    });
  });

  // 2026-11-20: a board opened while its pane was still narrow kept that zoom once the pane widened, most of it off screen.
  it('fits the board again when the view widens before anyone uses the page, and not after', { skip: noBrowser }, async () => {
    const p = await browser.load('about:blank', { ready: 'true' });
    try {
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 420, height: 320, deviceScaleFactor: 1, mobile: false });
      await p.cdp('Page.navigate', { url: url + '?open_artifacts_bench=1' });
      const zoom = 'window.__openArtifactsWhiteboard?.state().camera.zoom';
      assert.ok(await p.waitFor(`${zoom} > 0 && ${zoom} < 0.9`, 10000), 'fitted to the narrow view');
      const narrow = await p.evaluate(zoom);
      await p.cdp('Emulation.clearDeviceMetricsOverride');
      assert.ok(await p.waitFor(`${zoom} > ${narrow} + 0.05`, 5000), `fitted again to the wide view, zoom ${await p.evaluate(zoom)}`);
      const wide = await p.evaluate(zoom);
      await p.press('Escape');
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 420, height: 320, deviceScaleFactor: 1, mobile: false });
      assert.ok(await p.waitFor('innerWidth === 420'));
      await new Promise(resolve => setTimeout(resolve, 500));
      assert.equal(await p.evaluate(zoom), wide, 'the view is the viewer\'s once they used the page');
    } finally { await p.close(); }
  });

  // 2026-11-23: in a pane about 660 px wide (an agent app's side pane) the zoom stopped at 60%: "Fit the board" left part
  // of the board cut off, "Zoom out" was disabled and ⌘/ctrl + wheel did not zoom out. Narrow views had a larger minimum.
  // A narrow view still opens close up at 60% on one part of a big board; 60% is no longer a floor.
  it('fits the whole board in a narrow pane and zooms out past 60% from the menu and the wheel', { skip: noBrowser }, async () => {
    const p = await browser.load('about:blank', { ready: 'true' });
    try {
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 660, height: 400, deviceScaleFactor: 1, mobile: false });
      await p.cdp('Page.navigate', { url: url + '?open_artifacts_bench=1' });
      const zoom = 'window.__openArtifactsWhiteboard?.state().camera.zoom';
      // Every element wholly inside the view.
      const allInView = `(() => {
        const boxes = [...document.querySelectorAll('.wb-elements [data-wb-id]')].map(e => e.getBoundingClientRect());
        return boxes.length > 0 && boxes.every(r => r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight);
      })()`;
      assert.ok(await p.waitFor(`innerWidth === 660 && ${zoom} === 0.6`, 10000), `the board did not open close up: zoom ${await p.evaluate(zoom)}`);

      const item = name => `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.trim().startsWith(${JSON.stringify(name)}))`;
      const enabled = name => `(() => { const e = ${item(name)}; return !!e && e.getAttribute('aria-disabled') !== 'true' && !e.hasAttribute('data-disabled'); })()`;
      const openMenu = async () => {
        await clickOn(p, "document.querySelector('button[aria-label^=\"Zoom \"]')", 'the zoom readout');
        assert.ok(await p.waitFor(item('Zoom out'), 3000), 'the zoom menu did not open');
      };
      // "Fit the board" shows all of it, below 60%.
      await openMenu();
      await clickOn(p, item('Fit the board'), 'Fit the board');
      assert.ok(await p.waitFor(`${zoom} > 0 && ${zoom} < 0.6 && ${allInView}`, 3000), `"Fit the board" left zoom ${await p.evaluate(zoom)}`);
      const fitted = await p.evaluate(zoom);

      // The zoom menu: "Zoom out" is there to use, and zooms out.
      await openMenu();
      assert.ok(await p.evaluate(enabled('Zoom out')), '"Zoom out" is disabled');
      await clickOn(p, item('Zoom out'), 'Zoom out');
      assert.ok(await p.waitFor(`${zoom} < ${fitted} - 0.01`, 3000), `"Zoom out" left the zoom at ${await p.evaluate(zoom)}`);
      const stepped = await p.evaluate(zoom);
      await p.press('Escape');

      // ⌘/ctrl + wheel over the board zooms out further, and back in.
      const wheel = deltaY => p.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 330, y: 200, deltaX: 0, deltaY, modifiers: 2 });
      await wheel(200);
      assert.ok(await p.waitFor(`${zoom} < ${stepped} - 0.01`, 3000), `the wheel did not zoom out: ${await p.evaluate(zoom)}`);
      const wheeled = await p.evaluate(zoom);
      await wheel(-200);
      assert.ok(await p.waitFor(`${zoom} > ${wheeled} + 0.01`, 3000), `the wheel did not zoom in: ${await p.evaluate(zoom)}`);

      // "Fit the board" brings the whole board back.
      await openMenu();
      await clickOn(p, item('Fit the board'), 'Fit the board');
      assert.ok(await p.waitFor(`Math.abs(${zoom} - ${fitted}) < 0.005 && ${allInView}`, 3000), `"Fit the board" left zoom ${await p.evaluate(zoom)}, fitted was ${fitted}`);
    } finally { await p.close(); }
  });

  it('says the keys an item takes as Tab reaches it, and resizes and moves an arrow\'s legs with the arrow keys', { skip: noBrowser, timeout: 60000 }, async () => {
    const board = tmpDir('whiteboard-item-keys');
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Item keys', order: ['box', 'left', 'right', 'link'] }));
    fs.writeFileSync(path.join(board, 'db/elements/box.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'white', text: 'Box' }));
    fs.writeFileSync(path.join(board, 'db/elements/left.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 0, y: 300, w: 100, h: 60, color: 'white', text: 'L' }));
    fs.writeFileSync(path.join(board, 'db/elements/right.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 400, y: 500, w: 100, h: 60, color: 'white', text: 'R' }));
    fs.writeFileSync(path.join(board, 'db/elements/link.json'), JSON.stringify({ type: 'arrow', from: 'left', to: 'right', fromSide: 'right', toSide: 'left', head: 'end', dash: false, color: 'ink' }));
    const stored = id => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', id + '.json')));
    const live = text => `[...document.querySelectorAll('[aria-live]')].some(node => node.textContent.includes(${JSON.stringify(text)}))`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    try {
      assert.ok(await p.waitFor("document.querySelector('[data-wb-id=link]')", 5000));
      await p.evaluate("document.querySelector('[data-testid=\"board-surface\"]').focus()");
      await p.press('Tab');
      assert.ok(await p.waitFor("document.querySelector('[data-wb-id=box]')?.getAttribute('aria-describedby') === 'wb-item-hint-edit wb-item-hint-resize wb-item-hint-joins'", 3000), 'the box Tab reached is described by its keys');
      assert.ok(await p.waitFor(live('to edit, arrow keys to move, Escape to leave the board.'), 3000), 'Tab says the edit key after the item');
      assert.ok(await p.waitFor(live('with arrow keys to resize.'), 3000), 'and the resize keys');

      await p.press('ArrowRight', { ...mod, shift: true });
      assert.ok(await p.waitFor(live('Resized to 170 by 100'), 3000), 'the size is said');
      assert.ok(await until(() => stored('box').w === 170), `the wider box is saved: ${stored('box').w}`);
      assert.ok(await p.waitFor("!document.querySelector('[data-wb-id=box]')?.getAttribute('aria-describedby')?.includes('resize')", 3000), 'the resize hint is not said again');

      const onArrow = "document.querySelector('[data-wb-id=link]')?.hasAttribute('aria-describedby')";
      for (let i = 0; i < 6 && !await p.evaluate(onArrow); i++) await p.press('Tab');
      assert.ok(await p.waitFor("document.querySelector('[data-wb-id=link]')?.getAttribute('aria-describedby')?.includes('wb-item-hint-legs')", 3000), `the elbow arrow names its legs: ${await p.evaluate("document.querySelector('[data-wb-id=link]')?.getAttribute('aria-describedby')")}`);
      await p.press('ArrowRight', { alt: true });
      assert.ok(await p.waitFor(live('Arrow route moved'), 3000));
      assert.ok(await until(() => stored('link').bends !== undefined), 'the moved leg is saved as bends');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });

  it('connects an item from the menu with the keyboard, puts a move back on Escape, and sets a size in the Size and rotation fields', { skip: noBrowser, timeout: 60000 }, async () => {
    const board = tmpDir('whiteboard-aim');
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Aim', order: ['box', 'other', 'grid'] }));
    fs.writeFileSync(path.join(board, 'db/elements/grid.json'), JSON.stringify({ type: 'table', x: 0, y: 400, head: true, color: 'white', cols: { c1: { at: 1, w: 140 }, c2: { at: 2, w: 100 } }, rows: { r1: { at: 1, c1: 'Region', c2: 'Q1' }, r2: { at: 2, c1: 'North', c2: 12 } } }));
    fs.writeFileSync(path.join(board, 'db/elements/box.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'white', text: 'Box' }));
    fs.writeFileSync(path.join(board, 'db/elements/other.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 400, y: 0, w: 100, h: 60, color: 'white', text: 'Other' }));
    const stored = id => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', id + '.json')));
    const arrows = () => fs.readdirSync(path.join(board, 'db/elements')).filter(name => name.endsWith('.json') && !name.startsWith('.')).map(name => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', name)))).filter(element => element.type === 'arrow');
    const live = text => `[...document.querySelectorAll('[aria-live]')].some(node => node.textContent.includes(${JSON.stringify(text)}))`;
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    const onBox = "document.querySelector('[data-wb-id=box]')?.hasAttribute('aria-describedby')";
    const choose = async (label) => {
      await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 });
      await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 });
      assert.ok(await p.waitFor(`document.activeElement?.getAttribute('role')?.startsWith('menuitem') === true`, 5000), `Shift+F10 opens the menu for ${label}, focus on its first row`);
      const on = `document.activeElement?.textContent?.startsWith(${JSON.stringify(label)}) === true`;
      for (let i = 0; i < 40 && !await p.evaluate(on); i++) await p.press('ArrowDown');
      assert.ok(await p.evaluate(on), `${label} is in the menu`);
      await p.press('Enter');
    };
    try {
      assert.ok(await p.waitFor("document.querySelector('[data-wb-id=other]')", 5000));
      await p.evaluate("document.querySelector('[data-testid=\"board-surface\"]').focus()");
      await p.press('Tab');
      assert.ok(await p.waitFor(onBox, 3000), 'Tab reaches the box');

      await choose('Connect to…');
      assert.ok(await p.waitFor("document.querySelector('[data-wb-aim-bar]') && !document.querySelector('[role=\"menu\"]')", 3000), 'the aim bar shows and the menu is gone');
      await p.press('Tab');
      assert.ok(await p.waitFor("document.querySelector('[data-wb-id=other]')?.getAttribute('aria-describedby') === 'wb-item-hint-aim'", 3000), 'Tab reaches the other item, described by the aim hint');
      assert.ok(await p.waitFor(live('Return to place, Escape to cancel.'), 3000), 'and says it');
      await p.press('Enter');
      assert.ok(await p.waitFor("!document.querySelector('[data-wb-aim-bar]')", 3000), 'Return makes the arrow and ends aiming');
      assert.ok(await until(() => arrows().some(arrow => arrow.from === 'box' && arrow.to === 'other')), 'the arrow from the box to the other item is saved');

      await p.press('Home');
      assert.ok(await p.waitFor(onBox, 3000), 'Home goes back to the box');
      const before = [stored('box').x, stored('box').y];
      assert.deepEqual(before, [0, 0], 'the menu keys left the box where it was');
      await choose('Move');
      // Move opens its submenu; Within this page… is its first row.
      const within = `document.activeElement?.textContent?.startsWith('Within this page') === true`;
      if (!await p.waitFor(within, 1000)) await p.press('ArrowRight');
      if (!await p.waitFor(within, 3000)) assert.fail(`the Move submenu offers Within this page…: ${await p.evaluate("JSON.stringify([document.activeElement?.textContent, [...document.querySelectorAll('[role^=menuitem]')].map(n => n.textContent)])")}`);
      await p.press('Enter');
      assert.ok(await p.waitFor("document.querySelector('[data-wb-aim-bar]') && !document.querySelector('[role=\"menu\"]')", 3000), 'moving starts');
      await p.press('Tab');
      await p.press('Escape');
      assert.ok(await p.waitFor(live('Canceled'), 3000), 'Escape says the move was canceled');
      assert.deepEqual([stored('box').x, stored('box').y], [0, 0], 'the box is back where it was');

      await p.press('Home');
      assert.ok(await p.waitFor(onBox, 3000), 'Home goes back to the box');
      await choose('Resize and rotate…');
      const width = `document.querySelector('[data-wb-size-fields] input[aria-label="Width"]')`;
      assert.ok(await p.waitFor(`document.activeElement === ${width}`, 3000), 'the Width field has focus');
      await p.evaluate(`${width}.select()`);
      await p.type('200');
      await p.press('Enter');
      assert.ok(await p.waitFor("!document.querySelector('[data-wb-size-fields]')", 3000), 'Return closes the fields');
      assert.ok(await until(() => stored('box').w === 200), `the new width is saved: ${stored('box').w}`);

      await p.press('End');
      for (let i = 0; i < 6 && !await p.evaluate("document.querySelector('[data-wb-id=grid]')?.hasAttribute('aria-describedby')"); i++) await p.press('Tab', { shift: true });
      await choose('Resize…');
      assert.ok(await p.waitFor(`document.activeElement === ${width}`, 3000), 'the table\'s fields open on Width');
      await p.press('Tab');
      await p.type('2');
      await p.press('Enter');
      const columnWidth = `document.querySelector('[data-wb-size-fields] input[aria-label="Column width"]')`;
      assert.ok(await p.waitFor(`document.activeElement === ${columnWidth} && ${columnWidth}.value === '100' && ${columnWidth}.selectionStart === 0 && ${columnWidth}.selectionEnd === 3`, 3000), 'Return in Which column goes on to the picked column\'s width, all of it selected');
      assert.ok(await p.waitFor(live('Column 2, “Q1”, 100 pixels wide'), 3000), 'the picked column is said');
      assert.equal(await p.evaluate("[...document.querySelectorAll('[data-wb-meant]')].every(cell => cell.getAttribute('data-wb-col') === 'c2')"), true, 'the picked column is marked');
      await p.type('150');
      await p.press('Enter');
      assert.ok(await until(() => stored('grid').cols.c2.w === 150), `the column width is saved: ${JSON.stringify(stored('grid').cols)}`);
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });

  it('comments on an area chosen with the keys, on an item with two Returns and on an empty spot, and leaves comment mode on Escape', { skip: noBrowser, timeout: 60000 }, async () => {
    const board = tmpDir('whiteboard-comment-keys');
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Comment keys', order: ['box', 'other'] }));
    fs.writeFileSync(path.join(board, 'db/elements/box.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'white', text: 'Box' }));
    fs.writeFileSync(path.join(board, 'db/elements/other.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 400, y: 0, w: 100, h: 60, color: 'white', text: 'Other' }));
    const threads = () => fs.existsSync(path.join(board, 'comments.json')) ? JSON.parse(fs.readFileSync(path.join(board, 'comments.json'), 'utf8')).threads : [];
    const said = pattern => `[...document.querySelectorAll('[aria-live]')].some(node => ${pattern}.test(node.textContent))`;
    const field = "document.querySelector('[data-comment-layer]')?.shadowRoot?.querySelector('textarea')";
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    const write = async (text, what) => {
      assert.ok(await p.waitFor(`${field} && !${field}.readOnly && document.querySelector('[data-comment-layer]').shadowRoot.activeElement === ${field}`, 5000), `${what}: the comment box opens, ready to type`);
      await p.type(text);
      await p.press('Enter');
      assert.ok(await until(() => threads().some(thread => thread.messages[0]?.text === text)), `${what}: the comment is saved`);
      return threads().find(thread => thread.messages[0]?.text === text);
    };
    try {
      assert.ok(await p.waitFor("document.querySelector('[data-wb-id=other]')", 5000));
      await p.evaluate("document.querySelector('[data-testid=\"board-surface\"]').focus()");
      await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 });
      await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 });
      assert.ok(await p.waitFor("document.activeElement?.getAttribute('role')?.startsWith('menuitem') === true", 5000), 'Shift+F10 opens the board menu');
      const onArea = "document.activeElement?.textContent === 'Comment on an area…'";
      for (let i = 0; i < 20 && !await p.evaluate(onArea); i++) await p.press('ArrowDown');
      assert.ok(await p.evaluate(onArea), 'the board menu offers Comment on an area…');
      await p.press('Enter');
      assert.ok(await p.waitFor("document.querySelector('[data-wb-aim-bar]')?.textContent.includes('Choose an area to comment on')", 3000), 'the bar asks for an area');
      assert.ok(await p.waitFor(said('/^Marking an area: .* \\d+ by \\d+, covers/'), 3000), 'the keys and the first box are said');
      await p.press('ArrowRight');
      await p.press('ArrowDown', { shift: true });
      assert.ok(await p.waitFor(said('/^168 by 144, covers/'), 3000), 'Shift+Down makes the box a step taller, said');
      await p.press('Enter');
      assert.ok(await p.waitFor("!document.querySelector('[data-wb-aim-bar]')", 3000), 'Return comments on the box');
      const area = await write('Area note', 'an area');
      assert.match(area.anchor, /^wa/, 'the comment is on an area');

      await p.press('Escape');
      await p.evaluate("document.querySelector('button[aria-label=Comment]').click()");
      assert.ok(await p.waitFor("document.querySelector('.wb-surface.wb-commenting')", 3000), 'comment mode is on');
      await p.evaluate("document.querySelector('[data-testid=\"board-surface\"]').focus()");
      await p.press('Tab');
      assert.ok(await p.waitFor("document.querySelector('[data-wb-id=box]')?.hasAttribute('aria-describedby')", 3000), 'Tab reaches the box');
      await p.press('Enter');
      assert.ok(await p.waitFor(said('/^Press (Return|Enter) again to start a new comment here\\.$/'), 3000), 'the first Return says what the next one does');
      await p.press('Enter');
      const onBox = await write('Box note', 'an item');
      assert.match(onBox.anchor, /box/, 'the comment is on the box');

      const card = "document.querySelector('[data-comment-layer]')?.shadowRoot?.querySelector('[data-comment-card]')";
      await p.evaluate('document.activeElement?.blur()');
      await p.press('Escape');
      assert.ok(await p.waitFor(`!${card} && !!document.querySelector('.wb-surface.wb-commenting')`, 3000), 'Escape closes the open card first, comment mode kept');
      await p.evaluate("document.querySelector('[data-testid=\"board-surface\"]').focus()");
      await p.press('Enter', { shift: true });
      const spot = await write('Spot note', 'an empty spot');
      assert.doesNotMatch(spot.anchor, /box|other/, 'the comment is on the board, not an item');

      await p.evaluate('document.activeElement?.blur()');
      await p.press('Escape');
      assert.ok(await p.waitFor(`!${card} && !!document.querySelector('.wb-surface.wb-commenting')`, 3000), 'Escape closes the card on the spot');
      await p.press('Escape');
      assert.ok(await p.waitFor("!document.querySelector('.wb-surface.wb-commenting')", 3000), 'the next Escape leaves comment mode');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });

  const commentButton = `document.querySelector('button[aria-label="Comment"]')`;
  const markTool = selector => `document.querySelector('[data-annotate-toolbar]')?.shadowRoot?.querySelector('${selector}')`;

  it('pinching the whiteboard controls and Marks toolbar zooms only the board', { skip: noBrowser }, async () => {
    const p = await browser.load(url + '?open_artifacts_bench=1', { ready });
    const camera = () => p.evaluate('window.__openArtifactsWhiteboard.state().camera');
    const check = async control => {
      const { x, y, before, after } = await checkCanvasPinch(p, control, camera);
      const dx = before.x + x / before.zoom - after.x - x / after.zoom;
      const dy = before.y + y / before.zoom - after.y - y / after.zoom;
      assert.ok(Math.abs(dx) < 1 && Math.abs(dy) < 1, `the pointer anchor moved over ${control}`);
    };
    try {
      await check(`document.querySelector('[data-wb-pages-button]')`);
      await check(`document.querySelector('button[aria-label^="Zoom "]')`);
      await check(commentButton);
      await clickOn(p, commentButton);
      const pen = markTool('button[aria-label="Pen"]');
      assert.ok(await p.waitFor(pen));
      await p.evaluate(`${pen}.click()`);
      await check(markTool('[data-annotate-menu="color"]'));
      await check(pen);
      await check(markTool('[data-annotate-write]'));
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });

  it('leaves the zoom keys and pinching to the browser once "Zoom shortcuts enlarge everything" is on', { skip: noBrowser }, async () => {
    const p = await browser.load(url + '?open_artifacts_bench=1', { ready });
    const stored = "localStorage.getItem('open-artifacts-whiteboard-page-zoom')";
    try {
      const zoom = 'window.__openArtifactsWhiteboard?.state().camera.zoom';
      assert.ok(await p.waitFor(`${zoom} > 0`, 10000));
      const item = name => `[...document.querySelectorAll('[role=menuitem], [role=menuitemcheckbox]')].find(e => e.textContent.trim().startsWith(${JSON.stringify(name)}))`;
      const openMenu = async () => {
        await clickOn(p, "document.querySelector('button[aria-label^=\"Zoom \"]')", 'the zoom readout');
        assert.ok(await p.waitFor(item('Zoom out'), 3000), 'the zoom menu opens');
      };
      await openMenu();
      assert.ok(await p.evaluate(`${item('Zoom in')}.textContent.includes('+')`), 'Zoom in shows its keys');
      await clickOn(p, item('Zoom shortcuts enlarge everything'), 'the page zoom setting');
      assert.ok(await p.waitFor(`${stored} === '1'`, 3000), 'the setting is kept');
      assert.ok(await p.waitFor(`(document.querySelector('.wb-announcer')?.textContent ?? '').includes('Zoom shortcuts enlarge everything: on')`, 3000), 'it says so');
      await p.press('Escape');
      await new Promise(resolve => setTimeout(resolve, 300));
      const before = await p.evaluate(zoom);
      const ratio = await p.evaluate('devicePixelRatio');
      // ⌘/Ctrl with -, = and 0 are the browser's now: the board stays where it is.
      for (const [name, code, keyCode] of [['-', 'Minus', 189], ['=', 'Equal', 187], ['0', 'Digit0', 48]]) {
        await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code, windowsVirtualKeyCode: keyCode, modifiers: 2 });
        await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode, modifiers: 2 });
        await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code, windowsVirtualKeyCode: keyCode, modifiers: 4 });
        await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode, modifiers: 4 });
      }
      await new Promise(resolve => setTimeout(resolve, 400));
      assert.equal(await p.evaluate(zoom), before, 'the zoom keys left the board alone');
      // A pinch (Ctrl with the wheel) does not reach the board.
      await p.evaluate(`(() => { window.__boardWheel = 0; document.querySelector('[data-testid="board-surface"]').addEventListener('wheel', () => window.__boardWheel++); return true; })()`);
      await p.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 400, y: 300, deltaX: 0, deltaY: 100, modifiers: 2 });
      await new Promise(resolve => setTimeout(resolve, 400));
      assert.equal(await p.evaluate('window.__boardWheel'), 0, 'the pinch went past the board');
      assert.equal(await p.evaluate(zoom), before, 'the pinch left the board alone');
      assert.equal(await p.evaluate('devicePixelRatio'), ratio, 'the test browser does not zoom the page itself');
      // The menu still zooms the board, and no longer shows the keys.
      await openMenu();
      assert.ok(!(await p.evaluate(`${item('Zoom in')}.textContent.includes('+')`)), 'Zoom in no longer shows the keys');
      await clickOn(p, item('Zoom in'), 'Zoom in');
      assert.ok(await p.waitFor(`${zoom} > ${before} + 0.01`, 3000), 'the menu still zooms the board');
      await p.press('Escape');
      // Over the Marks toolbar the same setting still hands the pinch to the browser.
      const enlarged = await p.evaluate(zoom);
      await clickOn(p, commentButton);
      await pinchOver(p, markTool('button[aria-label="Pen"]'));
      assert.ok(await p.waitFor('visualViewport.scale > 1.1'), 'the pinch over the Marks toolbar did not reach the browser');
      assert.equal(await p.evaluate(zoom), enlarged);
      assert.deepEqual(p.problems, []);
    } finally {
      await p.evaluate("localStorage.removeItem('open-artifacts-whiteboard-page-zoom')").catch(() => {});
      await p.close();
    }
  });

  it('lists the titled sections under "Go to section" and glides the view to the one picked', { skip: noBrowser }, async () => {
    const board = tmpDir('whiteboard-sections');
    const elements = {
      s1: { type: 'container', x: 0, y: 0, w: 600, h: 300, text: 'Overview' },
      s2: { type: 'container', x: 5000, y: 2400, w: 600, h: 300, text: 'Payment DB' },
      s3: { type: 'container', x: 5000, y: -3000, w: 600, h: 300, text: '' },
      n1: { type: 'shape', kind: 'rect', x: 5040, y: 2440, w: 200, h: 100, color: 'blue', text: 'Postgres' },
    };
    fs.mkdirSync(path.join(board, 'db/elements'), { recursive: true });
    fs.mkdirSync(path.join(board, 'db/board'), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Sections', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
    const opened = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(opened.url + '?open_artifacts_bench=1', { ready });
    try {
      const state = 'window.__openArtifactsWhiteboard?.state()';
      assert.ok(await p.waitFor(`${state}?.elementViews === 4`, 10000), 'the board did not draw');
      const item = name => `[...document.querySelectorAll('[role^=menuitem]')].find(e => e.textContent.trim() === ${JSON.stringify(name)})`;
      await clickOn(p, "document.querySelector('button[aria-label^=\"Zoom \"]')", 'the zoom readout');
      await clickOn(p, item('Go to section'), 'Go to section');
      assert.ok(await p.waitFor(item('Payment DB'), 3000), 'the section list did not open');
      // Titled sections only, in reading order.
      const listed = await p.evaluate(`[...document.querySelectorAll('[role=menu]')].at(-1).innerText.split('\\n').map(s => s.trim()).filter(Boolean)`);
      assert.deepEqual(listed, ['Overview', 'Payment DB']);

      await clickOn(p, item('Payment DB'), 'Payment DB');
      // The section and its title are in view, no closer than 100%; the selection is untouched.
      const inView = `(() => {
        const box = document.querySelector('.wb-elements [data-wb-id="s2"]')?.getBoundingClientRect();
        return !!box && box.left >= 0 && box.top >= 28 && box.right <= innerWidth && box.bottom <= innerHeight;
      })()`;
      assert.ok(await p.waitFor(`${inView} && ${state}.camera.zoom <= 1 && ${state}.camera.zoom > 0.5`, 3000),
        `"Payment DB" was not brought into view: ${JSON.stringify(await p.evaluate(`${state}.camera`))}`);
      assert.deepEqual(await p.evaluate(`${state}.selection`), []);
    } finally {
      // No `stop` here: the board shares the type server with the rest of the suite, which `after` stops.
      await p.close();
    }
  });

  it('follows links to elements of the board, goes back, opens at one and keeps them through copy and paste', { skip: noBrowser, timeout: 60000 }, async () => {
    const board = tmpDir('whiteboard-element-links');
    const elements = {
      s1: { type: 'container', x: 0, y: 0, w: 600, h: 300, text: 'Overview' },
      s2: { type: 'container', x: 5000, y: 2400, w: 600, h: 300, text: 'Payment DB' },
      card: { type: 'link', x: 0, y: 400, href: '#element=s2' },
      lost: { type: 'link', x: 0, y: 500, href: '#element=gone', title: 'Old place' },
      words: { type: 'text', x: 0, y: 620, w: 320, text: 'See [the DB](#element=s2)' },
    };
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Element links', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
    const opened = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const state = 'window.__openArtifactsWhiteboard?.state()';
    const inView = id => `(() => {
      const box = document.querySelector('.wb-elements [data-wb-id="${id}"]')?.getBoundingClientRect();
      return !!box && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
    })()`;
    const centre = sel => `(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const back = '[data-wb-jump-back]';
    const p = await browser.load(opened.url + '?open_artifacts_bench=1', { ready });
    try {
      assert.ok(await p.waitFor(`${state}?.elementViews === 5`, 10000), 'the board did not draw');
      // A card to an element shows that element's title and kind; one whose element is gone is greyed with its stored title.
      assert.ok(await p.waitFor("document.querySelector('[data-wb-id=card]')?.innerText.includes('Payment DB')", 3000), 'the card shows its target');
      assert.match(await p.evaluate("document.querySelector('[data-wb-id=card]').innerText"), /Section · On this board/);
      assert.equal(await p.evaluate("!!document.querySelector('.wb-link-gone[data-wb-id=lost], [data-wb-id=lost] .wb-link-gone')"), true, 'the card to a removed element is greyed');
      assert.match(await p.evaluate("document.querySelector('[data-wb-id=lost]').innerText"), /Old place/);

      // Opening the card takes the view there and rings it; Back returns.
      const start = await p.evaluate(`${state}.camera`);
      await p.clickTimes(...await p.evaluate(centre('[data-wb-id=card]')), 2);
      assert.ok(await p.waitFor(`${inView('s2')} && !!document.querySelector('[data-wb-jump-flash="s2"]')`, 4000),
        `the card did not go to "Payment DB": ${JSON.stringify(await p.evaluate(`${state}.camera`))}`);
      assert.ok(await p.waitFor(`!!document.querySelector('${back}')`, 2000), 'no Back after going to it');
      await clickOn(p, `[...document.querySelectorAll('${back} button')].find(b => b.textContent.trim() === 'Back')`, 'Back');
      assert.ok(await p.waitFor(`(() => { const c = ${state}.camera; return Math.abs(c.x - ${start.x}) < 1 && Math.abs(c.y - ${start.y}) < 1 && !document.querySelector('${back}'); })()`, 4000),
        `Back did not return: ${JSON.stringify(await p.evaluate(`${state}.camera`))}`);

      // A text link to an element: its card offers Go to.
      const link = await p.evaluate(centre('[data-wb-id=words] a[data-wb-link]'));
      await p.hover(link[0] - 4, link[1]);
      await p.hover(...link);
      assert.ok(await p.waitFor("document.querySelector('[data-wb-link-card]')?.innerText.includes('Payment DB')", 3000), 'the text link card names its target');
      await clickOn(p, "document.querySelector('[data-wb-link-card] button[aria-label=\"Go to\"]')", 'Go to');
      assert.ok(await p.waitFor(inView('s2'), 4000), 'Go to did not show "Payment DB"');

      // A change of the fragment goes there too, with Back.
      await p.evaluate("location.hash = '#element=s1'; 1");
      assert.ok(await p.waitFor(`${inView('s1')} && !!document.querySelector('${back}')`, 4000), 'the fragment did not go to "Overview"');

      // Copying an element with a card to it: the pasted card points at the pasted element.
      await p.evaluate("history.replaceState(null, '', location.pathname + location.search); 1");
      const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
      await p.evaluate(`document.querySelector('[data-testid="board-surface"]').focus()`);
      await p.press('a', mod);
      assert.ok(await p.waitFor(`${state}.selection.length === 5`, 2000), 'select all');
      const pasted = await p.evaluate(`(() => {
        const d = new DataTransfer();
        document.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: d }));
        document.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d }));
        return true;
      })()`);
      assert.equal(pasted, true);
      assert.ok(await p.waitFor(`${state}.elements === 10`, 4000), 'the copies did not land');
      const hrefs = await p.evaluate(`(() => {
        const ids = [...document.querySelectorAll('.wb-elements [data-wb-id]')].map(e => e.dataset.wbId);
        const els = window.__openArtifactsWhiteboard.elements(ids).filter(Boolean);
        const sections = new Map(els.filter(e => e.type === 'container').map(e => [e.id, e.text]));
        return els.filter(e => e.type === 'link' && e.id !== 'card' && e.id !== 'lost').map(e => ({ href: e.href, target: sections.get(e.href.replace('#element=', '')) }));
      })()`);
      assert.equal(hrefs.length, 2, JSON.stringify(hrefs));
      const copy = hrefs.find(h => h.href !== '#element=gone');
      assert.notEqual(copy.href, '#element=s2', 'the pasted card still points at the original');
      assert.equal(copy.target, 'Payment DB', `the pasted card points at the pasted section: ${JSON.stringify(hrefs)}`);
      assert.deepEqual(p.problems, []);
    } finally {
      // No `stop` here: the board shares the type server with the rest of the suite, which `after` stops.
      await p.close();
    }
    // Opened at an element: it is in view at first, with nothing to go back to.
    const deep = await browser.load(opened.url + '?open_artifacts_bench=1#element=s2', { ready });
    try {
      assert.ok(await deep.waitFor(`${state}?.elementViews >= 5 && ${inView('s2')}`, 10000), 'the page did not open at "Payment DB"');
      assert.equal(await deep.evaluate(`!!document.querySelector('${back}')`), false, 'Back shows on a page opened at an element');
      assert.ok(await deep.waitFor(`JSON.stringify(${state}.selection) === '["s2"]'`, 3000), `the element the page opened at is not selected: ${await deep.evaluate(`JSON.stringify(${state}.selection)`)}`);
    } finally { await deep.close(); }
  });

  it('points a pasted link to a copied arrow at the arrow\'s copy', { skip: noBrowser }, async () => {
    const board = tmpDir('whiteboard-arrow-links');
    const elements = {
      q: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 120, h: 80, color: 'white', text: 'Queue' },
      w: { type: 'shape', kind: 'rect', x: 420, y: 0, w: 120, h: 80, color: 'white', text: 'Worker' },
      a1: { type: 'arrow', from: 'q', to: 'w', head: 'end', dash: false, color: 'ink' },
      note: { type: 'text', x: 0, y: 200, w: 320, text: 'See [the hand-off](#element=a1)' },
    };
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Arrow links', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
    const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const state = 'window.__openArtifactsWhiteboard?.state()';
    const p = await browser.load(url + '?open_artifacts_bench=1', { ready });
    try {
      assert.ok(await p.waitFor(`${state}?.elements === 4 && !!document.querySelector('#wb-a1')`, 10000), 'the board did not draw');
      await clickOn(p, "document.querySelector('#wb-q')", 'the shape');
      await p.press('a', process.platform === 'darwin' ? { meta: true } : { ctrl: true });
      assert.ok(await p.waitFor(`${state}.selection.length === 4`, 2000), 'select all');
      await p.evaluate(`(() => {
        const d = new DataTransfer();
        document.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: d }));
        document.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d }));
        return true;
      })()`);
      assert.ok(await p.waitFor(`${state}.elements === 8`, 4000), 'the copies did not land');
      const result = await p.evaluate(`(() => {
        const ids = [...new Set([...document.querySelectorAll('.wb-elements [data-wb-id]')].map(e => e.dataset.wbId))];
        const els = window.__openArtifactsWhiteboard.elements(ids).filter(Boolean);
        const arrows = els.filter(e => e.type === 'arrow' && e.id !== 'a1').map(e => e.id);
        const text = els.find(e => e.type === 'text' && e.id !== 'note');
        return { arrows, text: text?.text };
      })()`);
      assert.equal(result.arrows.length, 1, JSON.stringify(result));
      assert.equal(result.text, `See [the hand-off](#element=${result.arrows[0]})`, `the pasted text does not point at the pasted arrow: ${JSON.stringify(result)}`);
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); } // No `stop`: the type server is shared with the rest of the suite.
  });

  it('shows no More tools on a selection bar that fits when a right-click opens the menu', { skip: noBrowser }, async () => {
    const board = tmpDir('whiteboard-menu-fold');
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Menu fold', order: ['box', 'other'] }));
    fs.writeFileSync(path.join(board, 'db/elements/box.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'blue', text: 'Box' }));
    fs.writeFileSync(path.join(board, 'db/elements/other.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 300, y: 0, w: 160, h: 100, color: 'white', text: 'Other' }));
    const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(url + '?open_artifacts_bench=1', { ready });
    const bar = `document.querySelector('[data-wb-bar="selection"]')`;
    const toggleShown = `(t => !!t && t.getClientRects().length > 0)(${bar}?.querySelector('[data-fold-toggle]'))`;
    try {
      assert.ok(await p.waitFor(`document.querySelector('#wb-box')`, 10000));
      // Right-clicked while nothing is selected: the shape is selected, its bar comes up and the menu opens at once.
      const at = await p.evaluate(`(() => { const r = document.querySelector('#wb-box').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      await p.rightClick(...at);
      assert.ok(await p.waitFor(`${bar} && document.querySelector('[role="menu"]')`, 4000), 'the right-click did not open the menu with the bar');
      assert.equal(await p.evaluate(`${bar}.querySelector('[data-fold-more]') === null`), true, 'a screen with only a mouse has no More actions on the bar');
      assert.equal(await p.evaluate(toggleShown), false, 'More tools shows on a bar that fits while the menu is open');
      await p.press('Escape');
      assert.ok(await p.waitFor(`!document.querySelector('[role="menu"]')`, 2000), 'Escape did not close the menu');
      await p.evaluate('new Promise(r => setTimeout(r, 400))');
      assert.equal(await p.evaluate(toggleShown), false, 'More tools shows on a bar that fits after the menu closed');
      // A touch screen has More actions; a menu opened with a right-click leaves it shown as closed.
      await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      assert.ok(await p.waitFor(`matchMedia('(any-pointer: coarse)').matches && ${bar}?.querySelector('[data-fold-more]') != null`, 5000), 'a touch screen has More actions on the bar');
      await p.rightClick(...at);
      assert.ok(await p.waitFor(`document.querySelector('[role="menu"]')`, 4000), 'the right-click opens the menu on a touch screen');
      assert.equal(await p.evaluate(`${bar}.querySelector('[data-fold-more]')?.getAttribute('aria-expanded')`), 'false', 'More actions shows as open for a right-click menu');
      await p.press('Escape');
      assert.ok(await p.waitFor(`!document.querySelector('[role="menu"]')`, 2000));
      assert.deepEqual(p.problems, []);
    } finally {
      await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
      await p.close();
    } // No `stop`: the type server is shared with the rest of the suite.
  });

  it('recovers after an interrupted load and restores pictures on request', { skip: noBrowser }, async () => {
    const p = await browser.load(url, { ready });
    try {
      // Seed the marker only after the previous healthy load has released ownership. That takes 5 s of frames with no
      // gap over 2 s, and a frame stall on a busy machine (another suite running) starts the count again.
      assert.ok(await p.waitFor("!localStorage.getItem('wb-load:' + location.pathname)", 30000));
      await p.evaluate("localStorage.setItem('wb-load:' + location.pathname, '1')");
      await p.cdp('Page.reload', {});
      assert.ok(await p.waitFor("document.querySelector('#wb-picture.wb-paused-media')"));
      assert.equal(await p.evaluate("document.querySelector('#wb-picture img')"), null);
      await p.evaluate("window.recoveredInPlace = true; document.querySelector('.wb-recovery button').click()");
      assert.ok(await p.waitFor("document.querySelector('#wb-picture img')?.naturalWidth === 2"));
      assert.equal(await p.evaluate("Boolean(document.querySelector('.wb-recovery'))"), false);
      assert.equal(await p.evaluate('window.recoveredInPlace'), true);
    } finally { await p.close(); }
  });
  it('pastes a local artifact link as a card and syncs undo and redo to another tab', { skip: noBrowser }, async () => {
    const writer = await browser.load(url, { ready });
    const reader = await browser.load(url, { ready });
    try {
      const count = "document.querySelectorAll('[data-wb-type=link]').length";
      const before = await reader.evaluate(count);
      const transfer = `const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(localArtifactHref)});`;
      await writer.evaluate(`(() => { ${transfer} document.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: d })); })()`);
      assert.ok(await reader.waitFor(`${count} === ${before + 1}`, 5000));
      const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
      await writer.press('z', mod);
      assert.ok(await reader.waitFor(`${count} === ${before}`, 5000));
      await writer.press('z', { ...mod, shift: true });
      assert.ok(await reader.waitFor(`${count} === ${before + 1}`, 5000));
    } finally { await writer.close(); await reader.close(); }
  });

  it('shares a running and paused timer across two tabs', { skip: noBrowser }, async () => {
    const first = await browser.load(url, { ready });
    const second = await browser.load(url, { ready });
    try {
      await first.evaluate("document.querySelector('[data-wb-timer] button').click()");
      assert.ok(await first.waitFor("document.querySelector('button[aria-label=Start]')"));
      await first.evaluate("document.querySelector('button[aria-label=Start]').click()");
      assert.ok(await second.waitFor("document.querySelector('[data-wb-clock=running]')"));
      await second.evaluate("document.querySelector('[data-wb-clock=running]').click()");
      assert.ok(await second.waitFor("document.querySelector('button[aria-label=Pause]')"));
      await second.evaluate("document.querySelector('button[aria-label=Pause]').click()");
      assert.ok(await first.waitFor("document.querySelector('[data-wb-clock=held]')"));
    } finally { await first.close(); await second.close(); }
  });

  it('places a section from the Shapes tray using touch', { skip: noBrowser }, async () => {
    const p = await browser.load(url, { ready });
    const tap = async (x, y) => {
      await p.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await p.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const button = async label => {
      const selector = `button[aria-label="${label}"]`;
      assert.ok(await p.waitFor(`document.querySelector('${selector}')`, 3000));
      assert.ok(await p.waitFor(`(() => {const b=document.querySelector('${selector}'); const r=b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})()`, 3000));
      const point = await p.evaluate(`(() => {const r = document.querySelector('${selector}').getBoundingClientRect(); return [r.x+r.width/2,r.y+r.height/2];})()`);
      await tap(...point);
    };
    try {
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 740, deviceScaleFactor: 2, mobile: true });
      await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      assert.ok(await p.waitFor("matchMedia('(pointer: coarse) and (max-width:599px)').matches"));
      await p.cdp('Page.reload', {});
      assert.ok(await p.waitFor(ready));
      await button('Shapes');
      await button('Section');
      await tap(112, 225);
      const sections = () => fs.readdirSync(path.join(root, 'db/elements')).filter(n =>
        JSON.parse(fs.readFileSync(path.join(root, 'db/elements', n))).type === 'container');
      assert.ok(await until(() => sections().length > 0));
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });

  it('tints table cells by heat map and fill, removes a column heat map from the menu and sets a cell color', { skip: noBrowser }, async () => {
    const board = tmpDir('whiteboard-tints');
    const table = { type: 'table', x: 0, y: 0, head: true, color: 'white', cols: { c1: { at: 1 }, c2: { at: 2 } },
      rows: { r1: { at: 1, c1: 'Item', c2: 'Cost' }, r2: { at: 2, c1: 'A', c2: '$10' }, r3: { at: 3, c1: 'B', c2: '$30' } }, heat: { cols: { c2: 'blue' } } };
    const file = path.join(board, 'db/elements/tints.json');
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Costs', order: ['tints'] }));
    fs.writeFileSync(file, JSON.stringify(table));
    const saved = () => JSON.parse(fs.readFileSync(file));
    const at = selector => `document.querySelector('${selector}')`;
    const cellAt = (row, col) => `[data-wb-row="${row}"][data-wb-col="${col}"]`;
    const center = selector => `(() => { const r = ${at(selector)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    try {
      assert.ok(await p.waitFor(`${at(cellAt('r3', 'c2'))}?.dataset.wbTint`), 'the heat-mapped column is tinted');
      assert.ok(await p.evaluate(`${at(cellAt('r2', 'c2'))}.dataset.wbTint !== ${at(cellAt('r3', 'c2'))}.dataset.wbTint`), 'by value');
      assert.equal(await p.evaluate(`${at(cellAt('r1', 'c2'))}.hasAttribute('data-wb-tint')`), false, 'the header row is not shaded');

      fs.writeFileSync(file, JSON.stringify({ ...table, fills: { r2: { c1: 'pink' } } }));
      assert.ok(await p.waitFor(`${at(cellAt('r2', 'c1'))}?.dataset.wbTint`, 5000), 'a fill the agent writes shows at once');

      await p.rightClick(...await p.evaluate(center(cellAt('r3', 'c2'))));
      const menuItem = label => `[...document.querySelectorAll('[role=menuitem], [role=menuitemcheckbox]')].find(e => e.textContent.trim() === '${label}')`;
      assert.ok(await p.waitFor(menuItem('Remove column heat map'), 3000));
      assert.equal(await p.evaluate(`Boolean(${menuItem('Heat map this row')})`), true);
      await p.evaluate(`${menuItem('Remove column heat map')}.click()`);
      assert.ok(await until(() => saved().heat?.cols?.c2 === undefined), 'the column heat map is gone from the file');
      assert.ok(await p.waitFor(`!${at(cellAt('r3', 'c2'))}.hasAttribute('data-wb-tint')`));

      await p.clickTimes(...await p.evaluate(center(cellAt('r2', 'c1'))), 2);
      assert.ok(await p.waitFor(at(`${cellAt('r2', 'c1')} [contenteditable=true]`), 3000));
      assert.ok(await p.waitFor(at('[data-wb-bar="selection"] button[aria-label="Fill color"]'), 3000));
      await p.evaluate(`${at('[data-wb-bar="selection"] button[aria-label="Fill color"]')}.click()`);
      const green = '[role=group][aria-label="Fill color"] button[aria-label="Green"]';
      assert.ok(await p.waitFor(at(green), 3000));
      await p.evaluate(`${at(green)}.click()`);
      assert.ok(await until(() => saved().fills?.r2?.c1 === 'green'), 'the picked cell color is saved');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('offers nine fill colors painted as the picked items draw them, stores the palette colors and draws notes, shapes and headers in their own shades', { skip: noBrowser }, async () => {
    const board = tmpDir('whiteboard-fills');
    const elements = {
      n: { type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'peach', text: 'Note', tilt: 0 },
      s: { type: 'shape', kind: 'rect', x: 260, y: 0, w: 160, h: 100, color: 'white', text: 'Shape' },
      t: { type: 'table', x: 0, y: 260, head: true, color: 'blue', cols: { c1: { at: 1 }, c2: { at: 2 } }, rows: { r1: { at: 1, c1: 'Head', c2: 'Two' }, r2: { at: 2, c1: 'a', c2: 'b' } } },
    };
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Fills', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
    const saved = id => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', id + '.json')));
    const at = selector => `document.querySelector('${selector}')`;
    const center = selector => `(() => { const r = ${at(selector)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const fillButton = '[data-wb-bar="selection"] button[aria-label="Fill color"]';
    const swatches = group => `[...document.querySelectorAll('[role=group][aria-label="${group}"] button[data-swatch]:not([data-swatch=none])')].map(b => [b.getAttribute('aria-label'), getComputedStyle(b.firstElementChild).backgroundColor])`;
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    try {
      assert.ok(await p.waitFor(at('.wb-elements [data-wb-id="n"]'), 10000));
      assert.equal(await p.evaluate(`getComputedStyle(${at('.wb-elements [data-wb-id="n"] .wb-note')} ?? ${at('.wb-elements [data-wb-id="n"]')}).getPropertyValue('--wb-note-fill').trim()`), '#f6b293', 'a peach note draws the palette orange');
      await p.click(...await p.evaluate(center('.wb-elements [data-wb-id="n"]')));
      assert.ok(await p.waitFor(at(fillButton), 5000));
      await p.evaluate(`${at(fillButton)}.click()`);
      assert.ok(await p.waitFor(`document.querySelectorAll('[role=group][aria-label="Fill color"] button[data-swatch]').length === 9`, 3000));
      const noteSwatches = await p.evaluate(swatches('Fill color'));
      assert.deepEqual(noteSwatches.map(([label]) => label), ['Gray', 'Red', 'Orange', 'Yellow', 'Green', 'Teal', 'Blue', 'Purple', 'Pink']);
      assert.deepEqual(noteSwatches[0], ['Gray', 'rgb(194, 194, 194)']);
      assert.equal(await p.evaluate(`${at('[role=group][aria-label="Fill color"] [aria-label="Orange"]')}.getAttribute('aria-pressed')`), 'true', 'peach is the palette orange');
      await p.evaluate(`${at('[role=group][aria-label="Fill color"] [aria-label="Red"]')}.click()`);
      assert.ok(await until(() => saved('n').color === '#f49090'), 'Red is stored as its hex');

      await p.press('Escape');
      await p.click(...await p.evaluate(center('.wb-elements [data-wb-id="s"]')));
      assert.ok(await p.waitFor(`${at(fillButton)} && !${at('[role=group][aria-label="Fill color"]')}`, 5000));
      await p.evaluate(`${at(fillButton)}.click()`);
      assert.ok(await p.waitFor(at('[role=group][aria-label="Fill color"]'), 3000));
      const shapeSwatches = await p.evaluate(swatches('Fill color'));
      assert.deepEqual(shapeSwatches.find(([label]) => label === 'Orange'), ['Orange', 'rgb(241, 138, 89)'], 'a shape selection shows the shape shades');
      assert.equal(await p.evaluate(`${at('[role=group][aria-label="Fill color"] [aria-label="Gray"]')}.getAttribute('aria-pressed')`), 'true', 'white is the palette gray');
      await p.evaluate(`${at('[role=group][aria-label="Fill color"] [aria-label="Teal"]')}.click()`);
      assert.ok(await until(() => saved('s').color === '#77ddc7'));

      await p.press('Escape');
      await p.click(...await p.evaluate(center('.wb-elements [data-wb-id="t"] [data-wb-row="r2"][data-wb-col="c2"]')));
      const headerButton = '[data-wb-bar="selection"] button[aria-label="Header fill"]';
      assert.ok(await p.waitFor(at(headerButton), 5000));
      await p.evaluate(`${at(headerButton)}.click()`);
      assert.ok(await p.waitFor(at('[role=group][aria-label="Header fill"]'), 3000));
      const headSwatches = await p.evaluate(swatches('Header fill'));
      assert.deepEqual(headSwatches.find(([label]) => label === 'Blue'), ['Blue', 'rgb(204, 227, 253)'], 'a table selection shows the header shades');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('colors a mixed selection from popovers: halves for a mix, a custom page, a Border color row with None, a line color and thickness of their own', { skip: noBrowser, timeout: 90000 }, async () => {
    const board = tmpDir('whiteboard-color-popovers');
    const elements = {
      n: { type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'peach', text: 'Note', tilt: 0 },
      s: { type: 'shape', kind: 'rect', x: 260, y: 0, w: 160, h: 100, color: 'white', text: 'Shape', stroke: 'blue' },
      tx: { type: 'text', x: 520, y: 40, text: 'Words', color: 'ink' },
      t: { type: 'table', x: 0, y: 260, color: 'blue', cols: { c1: { at: 1 } }, rows: { r1: { at: 1, c1: 'Cell' } } },
      a: { type: 'arrow', from: [300, 300], to: [520, 360], head: 'end', color: 'red' },
      k: { type: 'stroke', x: 620, y: 260, points: [0, 0, 40, 30, 80, 10, 120, 60], color: 'purple', width: 4 },
    };
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Colors', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
    const saved = id => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', id + '.json')));
    const at = selector => `document.querySelector('${selector}')`;
    const barButton = label => `[data-wb-bar="selection"] button[aria-label="${label}"]`;
    const pointOf = id => p.evaluate(`(() => {
      const hit = document.querySelector('#wb-${id} .wb-hit');
      if (hit) { const at = hit.getPointAtLength(hit.getTotalLength() / 2); const m = hit.getScreenCTM(); return [at.x * m.a + at.y * m.c + m.e, at.x * m.b + at.y * m.d + m.f]; }
      const r = document.querySelector('.wb-elements [data-wb-id="${id}"]').getBoundingClientRect();
      return [r.x + r.width / 2, r.y + Math.min(r.height / 2, 24)];
    })()`);
    const selected = ids => `JSON.stringify([...window.__openArtifactsWhiteboard.state().selection].sort()) === ${JSON.stringify(JSON.stringify([...ids].sort()))}`;
    const select = async (...ids) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        await p.press('Escape');
        await p.press('Escape');
        for (const [i, id] of ids.entries()) await p.click(...await pointOf(id), { shift: i > 0 });
        if (await p.waitFor(`${selected(ids)} && document.querySelectorAll('[data-wb-bar="selection"] button').length > 0`, 3000)) return;
      }
      assert.fail(`could not select ${ids.join(', ')}`);
    };
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
    try {
      assert.ok(await p.waitFor(at('.wb-elements [data-wb-id="k"]'), 10000));

      // A note and a shape: the fill says Mixed, and a custom color goes to both.
      await select('n', 's');
      assert.ok(await p.waitFor(at(barButton('Fill color')), 5000));
      assert.equal(await p.evaluate(`${at(barButton('Fill color'))}.getAttribute('aria-description')`), 'Mixed');
      assert.match(await p.evaluate(`getComputedStyle(${at(barButton('Fill color'))}.querySelector('[data-swatch-chip]')).backgroundImage`), /linear-gradient/, 'a mix shows two halves');
      await p.evaluate(`${at(barButton('Fill color'))}.click()`);
      assert.ok(await p.waitFor(at('[role=group][aria-label="Fill color"]'), 3000));
      assert.deepEqual(await p.evaluate(`[...document.querySelectorAll('[role=tab]')].map(t => t.textContent)`), ['Colors', 'Custom']);
      await p.evaluate(`[...document.querySelectorAll('[role=tab]')].find(t => t.textContent === 'Custom').click()`);
      assert.ok(await p.waitFor(`[...document.querySelectorAll('[role=tab]')].find(t => t.textContent === 'Custom').hasAttribute('data-active')`, 3000));
      await p.press('Escape');

      // A shape's border: None in the Border color row takes the border off.
      await select('s');
      await p.evaluate(`${at(barButton('Border'))}.click()`);
      assert.ok(await p.waitFor(`[...document.querySelectorAll('button')].some(b => b.getAttribute('aria-label') === 'Border color: Blue')`, 3000), 'the row says the border color');
      await p.evaluate(`[...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Border color: Blue').click()`);
      assert.ok(await p.waitFor(at('[role=group][aria-label="Border color"] button[aria-label="None"]'), 3000));
      await p.evaluate(`${at('[role=group][aria-label="Border color"] button[aria-label="None"]')}.click()`);
      assert.ok(await until(() => saved('s').stroke === undefined), 'None removes the border');
      await p.press('Escape');
      await p.press('Escape');

      // A text and a table: the text color is a box with an A, and goes to the table's text too.
      await select('tx', 't');
      assert.ok(await p.waitFor(at(barButton('Text color')), 5000));
      assert.ok(await p.evaluate(`Boolean(${at(barButton('Text color'))}.querySelector('svg path'))`), 'the trigger shows the A glyph');
      await p.evaluate(`${at(barButton('Text color'))}.click()`);
      assert.ok(await p.waitFor(at('[role=group][aria-label="Text color"] button[aria-label="Red"]'), 3000));
      await p.evaluate(`${at('[role=group][aria-label="Text color"] button[aria-label="Red"]')}.click()`);
      assert.ok(await until(() => saved('tx').color === '#dc3c3d' && saved('t').ink === '#dc3c3d'), 'the text and the table take the color');
      await p.press('Escape');

      // An arrow: its line color has a button of its own; a drawing beside it gets a thickness button.
      await select('a');
      assert.ok(await p.waitFor(at(barButton('Line color')), 5000));
      await p.evaluate(`${at(barButton('Line'))}.click()`);
      assert.ok(await p.waitFor(at('input[aria-label="Line thickness"]'), 3000), 'the Line popover has the thickness');
      await p.press('Escape');
      await select('k', 'a');
      assert.ok(await p.waitFor(at(barButton('Line thickness')), 5000));
      assert.equal(await p.evaluate(`Boolean(${at(barButton('Line color'))})`), false);
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('offers the plain ink and nine tones for text, painted as the text would draw, and fits inks to what they sit on', { skip: noBrowser, timeout: 60000 }, async () => {
    const board = tmpDir('whiteboard-inks');
    const elements = {
      card: { type: 'note', x: 400, y: 0, w: 320, h: 200, color: 'purple', text: '', tilt: 0 },
      tx: { type: 'text', x: 0, y: 40, text: 'On the paper', color: 'terracotta' },
      tn: { type: 'text', x: 440, y: 40, text: 'On the note', color: 'blue' },
      nb: { type: 'note', x: 0, y: 260, w: 160, h: 160, color: 'blue', text: 'Inked', ink: 'terracotta', tilt: 0 },
    };
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Inks', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
    const saved = id => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', id + '.json')));
    const at = selector => `document.querySelector('${selector}')`;
    const center = selector => `(() => { const r = ${at(selector)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const words = id => `getComputedStyle(${at(`.wb-elements [data-wb-id="${id}"]`)}).color`;
    const colorButton = '[data-wb-bar="selection"] button[aria-label="Text color"]';
    const swatch = label => `[role=group][aria-label="Text color"] [aria-label="${label}"]`;
    const paintOf = label => `getComputedStyle(${at(swatch(label))}.firstElementChild).backgroundColor`;
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    try {
      assert.ok(await p.waitFor(at('.wb-elements [data-wb-id="tn"][data-wb-backdrop]'), 10000), 'the text on the note knows its backdrop');
      assert.equal(await p.evaluate(words('tx')), 'rgb(165, 69, 24)', 'terracotta small text deepens on the paper');
      assert.equal(await p.evaluate(`getComputedStyle(${at('.wb-elements [data-wb-id="nb"]')}).getPropertyValue('--wb-paper-text').trim().toLowerCase()`), '#8f3400', 'a note ink is fitted to the note');

      await p.click(...await p.evaluate(center('.wb-elements [data-wb-id="tx"]')));
      assert.ok(await p.waitFor(at(colorButton), 5000));
      await p.evaluate(`${at(colorButton)}.click()`);
      assert.ok(await p.waitFor(at('[role=group][aria-label="Text color"]'), 3000));
      const labels = await p.evaluate(`[...document.querySelectorAll('[role=group][aria-label="Text color"] button[data-swatch]')].map(b => b.getAttribute('aria-label'))`);
      assert.deepEqual(labels, ['Default', 'Gray', 'Red', 'Orange', 'Yellow', 'Green', 'Teal', 'Blue', 'Purple', 'Pink']);
      assert.equal(await p.evaluate(`${at(swatch('Orange'))}.getAttribute('aria-pressed')`), 'true', 'terracotta is the orange tone');
      assert.equal(await p.evaluate(paintOf('Orange')), 'rgb(165, 69, 24)', 'the swatch shows the color as the text draws it');
      await p.evaluate(`${at(swatch('Red'))}.click()`);
      assert.ok(await until(() => saved('tx').color === '#dc3c3d'), 'Red is stored as its tone hex');
      assert.ok(await p.waitFor(`${words('tx')} === 'rgb(164, 37, 40)'`, 3000), 'the red tone draws in its deep shade on light paper');

      await p.press('Escape');
      await p.click(...await p.evaluate(center('.wb-elements [data-wb-id="tn"]')));
      assert.ok(await p.waitFor(at(colorButton), 5000));
      await p.evaluate(`${at(colorButton)}.click()`);
      assert.ok(await p.waitFor(at('[role=group][aria-label="Text color"]'), 3000));
      assert.equal(await p.evaluate(`${at(swatch('Blue'))}.getAttribute('aria-pressed')`), 'true');
      assert.equal(await p.evaluate(paintOf('Blue')), await p.evaluate(words('tn')), 'on a note the swatch takes the note into account too');
      await p.press('Escape');

      await p.colorScheme('dark');
      assert.ok(await p.waitFor(`${words('tx')} === 'rgb(241, 119, 120)'`, 3000), 'on a dark board a tone ink draws in its bright shade');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('replaces a picture with a chosen file, keeping its width and taking the new shape', { skip: noBrowser, timeout: 60000 }, async () => {
    const board = tmpDir('whiteboard-replace');
    const elements = { pic: { type: 'image', x: 350, y: 0, w: 130, h: 120, src: '_blob/' + pictureId, href: 'https://example.org/' } };
    for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Replace', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
    fs.writeFileSync(path.join(board, '_blobs', pictureId), bytes);
    fs.writeFileSync(path.join(board, '_blobs', pictureId + '.json'), JSON.stringify({ name: 'square.png', contentType: 'image/png', bytes: bytes.length }));
    const wide = path.join(tmpDir('whiteboard-replace-file'), 'wide.png');
    fs.writeFileSync(wide, png([40, 90, 200], { width: 4, height: 2 }));
    const at = selector => `document.querySelector('${selector}')`;
    const center = selector => `(() => { const r = ${at(selector)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    try {
      assert.ok(await p.waitFor(at('.wb-elements [data-wb-id="pic"] img'), 10000));
      await p.click(...await p.evaluate(center('.wb-elements [data-wb-id="pic"]')));
      const replace = '[data-wb-bar="selection"] [data-wb-replace]';
      assert.ok(await p.waitFor(`${at(replace)}?.getAttribute('aria-label') === 'Replace image'`, 5000), 'the bar offers Replace image');
      // The picker's input is made on the click: keep it, then hand it the file.
      await p.evaluate(`(() => {
        const click = HTMLInputElement.prototype.click;
        HTMLInputElement.prototype.click = function () {
          if (this.type === 'file') { window.__picker = this; return; }
          return click.call(this);
        };
        return true;
      })()`);
      await p.click(...await p.evaluate(center(replace)));
      assert.ok(await p.waitFor(`window.__picker?.accept === 'image/*'`, 5000), 'a picture picker opens');
      const { result } = await p.cdp('Runtime.evaluate', { expression: 'window.__picker' });
      await p.cdp('DOM.setFileInputFiles', { files: [wide], objectId: result.objectId });
      const saved = () => JSON.parse(fs.readFileSync(path.join(board, 'db/elements/pic.json')));
      assert.ok(await until(() => saved().src !== '_blob/' + pictureId, 10000), 'the picture was replaced');
      const after = saved();
      assert.deepEqual([after.x, after.y, after.w, after.h, after.href], [350, 0, 130, 71, 'https://example.org/']);
      assert.ok(await p.waitFor(`(document.querySelector('.wb-announcer')?.textContent ?? '').includes('Image replaced')`, 3000), 'it says so');
      assert.deepEqual(p.problems, []);
    } finally {
      await p.close();
      await run.run(['stop', board]);
    }
  });

  it('gives a picture alt text, keeps it on Escape and finds it; restyles and pins a drawing\'s style', { skip: noBrowser, timeout: 60000 }, async () => {
    const board = tmpDir('whiteboard-alt-style');
    const svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 120' stroke='currentColor' fill='none' stroke-width='2.5'><desc>A hill</desc><g id='sky'><rect width='200' height='60' fill='%23bfdbfe'/></g><g id='hill'><path d='M0 120 Q100 30 200 120Z' fill='%2316a34a'/></g></svg>";
    const elements = {
      pic: { type: 'image', x: 0, y: 0, w: 160, h: 120, src: '_blob/' + pictureId },
      drawing: { type: 'image', x: 260, y: 0, w: 200, h: 120, by: 'agent', style: 'draft', alt: 'A green hill', src: 'data:image/svg+xml,' + svg },
    };
    for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Pictures', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
    fs.writeFileSync(path.join(board, '_blobs', pictureId), bytes);
    fs.writeFileSync(path.join(board, '_blobs', pictureId + '.json'), JSON.stringify({ name: 'square.png', contentType: 'image/png', bytes: bytes.length }));
    const saved = id => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', id + '.json')));
    const savedPin = () => {
      const file = path.join(board, 'db/board/style.json');
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)).pinnedStyle : undefined;
    };
    const at = selector => `document.querySelector('${selector}')`;
    const center = selector => `(() => { const r = ${at(selector)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const hint = 'textarea[placeholder="Describe it for people who can’t see it"]';
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    try {
      assert.ok(await p.waitFor(at('.wb-elements [data-wb-id="pic"] img')));
      await p.click(...await p.evaluate(center('.wb-elements [data-wb-id="pic"]')));
      assert.ok(await p.waitFor(at('button[aria-label="Alt text"]'), 3000), 'a picture offers Alt text');
      await p.click(...await p.evaluate(center('button[aria-label="Alt text"]')));
      assert.ok(await p.waitFor(`document.activeElement?.matches('${hint}')`, 3000), 'the field takes focus');
      await p.type('A blue square');
      await p.press('Enter');
      assert.ok(await until(() => saved('pic').alt === 'A blue square'), 'the alt text is saved');
      assert.ok(await p.waitFor(`${at('.wb-elements [data-wb-id="pic"] .wb-alt')}?.textContent === 'A blue square'`, 3000));

      await p.click(...await p.evaluate(center('button[aria-label="Alt text"]')));
      assert.ok(await p.waitFor(`document.activeElement?.matches('${hint}') && document.activeElement.selectionEnd - document.activeElement.selectionStart === 13`, 3000), 'the alt text opens selected');
      await p.type('Something else');
      await p.press('Escape');
      assert.ok(await p.waitFor(`!${at(hint)}`, 3000));
      assert.equal(saved('pic').alt, 'A blue square', 'Escape keeps the alt text as it was');

      await p.press('Escape');
      await p.click(...await p.evaluate(center('.wb-elements [data-wb-id="drawing"]')));
      assert.ok(await p.waitFor(at('button[aria-label="Style: Draft"]'), 3000), 'a drawing of the agent\'s offers Style');
      await p.click(...await p.evaluate(center('button[aria-label="Style: Draft"]')));
      assert.ok(await p.waitFor(`document.querySelectorAll('[data-wb-style]').length === 7`, 3000), 'seven styles');
      assert.equal(await p.evaluate(`${at('[data-wb-style="draft"]')}.getAttribute('aria-pressed')`), 'true');
      await p.evaluate(`${at('[data-wb-pin="marker"]')}.click(); 1`);
      assert.ok(await until(() => savedPin() === 'marker'), 'the board saves the drawing preference separately');
      assert.ok(await p.waitFor(`${at('[data-wb-pin="marker"]')}.getAttribute('aria-pressed') === 'true'`, 3000));
      const comic = await p.evaluate(center('[data-wb-style="comic"]'));
      await p.hover(comic[0] - 4, comic[1]);
      await p.hover(...comic);
      await p.click(...comic);
      assert.ok(await until(() => saved('drawing').style === 'comic'), 'a mouse pick restyles the drawing');
      assert.ok(await p.waitFor(`!document.querySelector('[data-wb-style]')`, 3000), 'and closes the menu');
      assert.equal(saved('drawing').alt, 'A green hill', 'a restyle keeps the alt text');
      assert.equal(savedPin(), 'marker', 'and the pin');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('draws a screen sketch with its words, keeps only its markup and width, and says it was deleted', { skip: noBrowser, timeout: 60000 }, async () => {
    const board = tmpDir('whiteboard-sketch');
    const signIn = '<main title="Sign in"><h2>Welcome back</h2><input placeholder="Email"><button class="bg-blue-500">Sign in</button></main>';
    const elements = {
      s1: { type: 'image', x: 0, y: 0, w: 360, by: 'agent', alt: 'Sign-in screen', sketch: signIn },
      s2: { type: 'image', x: 420, y: 0, by: 'agent', sketch: signIn },
    };
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Screens', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
    const file = id => path.join(board, 'db/elements', id + '.json');
    const saved = id => JSON.parse(fs.readFileSync(file(id)));
    const at = selector => `document.querySelector('${selector}')`;
    const center = selector => `(() => { const r = ${at(selector)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const words = id => `[...document.querySelectorAll('.wb-elements [data-wb-id="${id}"] .wb-sketch-word')].map(node => node.textContent)`;
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    try {
      assert.ok(await p.waitFor(`${words('s1')}.includes('Welcome back')`, 5000), 'the words are drawn as text');
      assert.ok(await p.waitFor(`${at('.wb-elements [data-wb-id="s1"] img')}?.getAttribute('src')?.startsWith('data:image/svg+xml')`, 3000), 'and the screen as a drawing');
      assert.match(await p.evaluate(`${at('.wb-elements [data-wb-id="s2"] .wb-sketch-not-drawn')}?.textContent ?? ''`), /Couldn’t draw this screen sketch/, 'a sketch without a width says why it is grey');

      await p.click(...await p.evaluate(center('.wb-elements [data-wb-id="s1"]')));
      assert.ok(await p.waitFor(at('button[aria-label="Alt text"]'), 3000), 'a sketch offers Alt text');
      assert.equal(await p.evaluate(`!!${at('button[aria-label="Crop"]')}`), false, 'but no Crop');
      assert.equal(await p.evaluate(`!!${at('button[aria-label^="Style"]')}`), false, 'and no Style');
      await p.press('ArrowRight');
      assert.ok(await until(() => saved('s1').x > 0), 'a nudge moves it');
      assert.deepEqual(Object.keys(saved('s1')).sort(), ['alt', 'by', 'sketch', 'type', 'w', 'x', 'y'], 'the store keeps only its markup and width');

      await p.press('Backspace');
      assert.ok(await until(() => !fs.existsSync(file('s1'))), 'it is deleted');
      assert.ok(await p.waitFor(`(document.querySelector('.wb-announcer')?.textContent ?? '').includes('Screen sketch deleted')`, 3000), 'and it says so');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('picks a part of a screen sketch, moves it with a key, undoes it to the same markup, and hides it', { skip: noBrowser, timeout: 60000 }, async () => {
    const board = tmpDir('whiteboard-sketch-parts');
    const signIn = '<main title="Sign in"><h2>Welcome back</h2><input placeholder="Email"><button class="bg-blue-500">Sign in</button></main>';
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Screens', order: ['s1'] }));
    fs.writeFileSync(path.join(board, 'db/elements/s1.json'), JSON.stringify({ type: 'image', x: 0, y: 0, w: 360, by: 'agent', sketch: signIn }));
    const sketch = () => JSON.parse(fs.readFileSync(path.join(board, 'db/elements/s1.json'))).sketch;
    const at = selector => `document.querySelector('${selector}')`;
    const center = selector => `(() => { const r = ${at(selector)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const said = text => `(document.querySelector('.wb-announcer')?.textContent ?? '').includes(${JSON.stringify(text)})`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    try {
      assert.ok(await p.waitFor(at('.wb-elements [data-wb-id="s1"] img'), 5000));
      await p.click(...await p.evaluate(center('.wb-elements [data-wb-id="s1"]')));
      assert.ok(await p.waitFor(at('[data-wb-layers]'), 3000), 'a screen sketch has a Layers button');
      await p.press('Enter');
      assert.ok(await p.waitFor(said('Welcome back'), 3000), 'Enter picks the first part');
      assert.ok(await p.waitFor(at('[data-wb-layer-frame]'), 3000), 'with a frame around it');

      await p.press('ArrowRight');
      assert.ok(await until(() => sketch().includes('<h2 style="translate:1px 0px">')), 'a nudge writes translate into its start tag');
      assert.ok(await p.waitFor(said('moved right'), 3000), 'and says which way');
      await p.press('z', mod);
      assert.ok(await until(() => sketch() === signIn), 'undo gives back the same markup');

      await p.press('d', mod);
      assert.ok(await p.waitFor(`(document.body.textContent ?? '').includes('That works on the whole screen sketch')`, 3000), 'whole-sketch commands wait for Esc');
      await p.press('Delete');
      assert.ok(await until(() => sketch().includes('<h2 style="visibility:hidden">')), 'Delete hides the part');
      assert.ok(await p.waitFor(said('hidden'), 3000));
      await p.press('Escape');
      assert.ok(await p.waitFor(said('Whole screen sketch selected'), 3000) || await p.evaluate(`!${at('[data-wb-layer-frame]')}`), 'Esc leaves the parts');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('switches pages, undoes a change on another page there first, and adds a named page', { skip: noBrowser, timeout: 60000 }, async () => {
    const board = tmpDir('whiteboard-pages');
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Pages', order: ['a', 'b'] }));
    fs.writeFileSync(path.join(board, 'db/board/pages.json'), JSON.stringify({ pages: { p1: { name: 'One', at: 1 }, p2: { name: 'Two', at: 2 } } }));
    fs.writeFileSync(path.join(board, 'db/elements/a.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'yellow', text: 'first' }));
    fs.writeFileSync(path.join(board, 'db/elements/b.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'blue', text: 'second', page: 'p2' }));
    const stored = id => (fs.existsSync(path.join(board, 'db/elements', id + '.json')) ? JSON.parse(fs.readFileSync(path.join(board, 'db/elements', id + '.json'))) : undefined);
    const pages = () => JSON.parse(fs.readFileSync(path.join(board, 'db/board/pages.json'))).pages;
    const at = selector => `document.querySelector('${selector}')`;
    const center = selector => `(() => { const r = ${at(selector)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const label = `${at('[data-wb-pages-button]')}?.getAttribute('aria-label')`;
    const shown = id => `!!${at(`.wb-elements [data-wb-id="${id}"]`)}`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    const openPage = async id => {
      if (!await p.evaluate(`!!${at('[data-wb-pages-list]')}`)) await p.click(...await p.evaluate(center('[data-wb-pages-button]')));
      assert.ok(await p.waitFor(at(`[data-wb-page-row="${id}"] [data-wb-page-name]`), 3000));
      await p.click(...await p.evaluate(center(`[data-wb-page-row="${id}"] [data-wb-page-name]`)));
    };
    try {
      assert.ok(await p.waitFor(shown('a')));
      assert.equal(await p.evaluate(shown('b')), false, 'the other page\'s element is not drawn');
      assert.equal(await p.evaluate(label), 'One, 2 pages');

      // From the keyboard the list opens on the open page's row; Escape takes focus back.
      await p.evaluate(`${at('[data-wb-pages-button]')}.focus()`);
      await p.press('Enter');
      assert.ok(await p.waitFor(`document.activeElement === ${at('[data-wb-page-row="p1"] [data-wb-page-name]')}`, 3000));
      await p.press('Escape');
      assert.ok(await p.waitFor(`!${at('[data-wb-pages-list]')} && document.activeElement === ${at('[data-wb-pages-button]')}`, 3000));

      await openPage('p2');
      assert.ok(await p.waitFor(`${shown('b')} && !${shown('a')}`, 3000), 'the second page shows only its own');
      assert.equal(await p.evaluate(label), 'Two, 2 pages');
      // Both pages fit at the same position and zoom. A page change alone still needs to be remembered.
      const beforeReload = await p.evaluate('performance.timeOrigin');
      await p.cdp('Page.reload', {});
      assert.ok(await p.waitFor(`performance.timeOrigin !== ${beforeReload} && ${label} === 'Two, 2 pages' && ${shown('b')}`, 8000), 'a reload restores the page that owns the saved view');
      await p.click(...await p.evaluate(center('.wb-elements [data-wb-id="b"]')));
      await p.press('Backspace');
      assert.ok(await until(() => stored('b') === undefined), 'the delete is saved');

      await openPage('p1');
      assert.ok(await p.waitFor(shown('a'), 3000));
      await p.press('z', mod);
      assert.ok(await p.waitFor(`${label} === 'Two, 2 pages'`, 3000), 'undoing a change made on another page opens that page');
      assert.ok(await p.waitFor(`document.body.textContent.includes('The change to undo is on “Two”. Undo again to take it back.')`, 3000));
      assert.equal(stored('b'), undefined, 'and leaves the change for the next undo');
      await p.press('z', mod);
      assert.ok(await until(() => stored('b')?.page === 'p2'), 'the second undo brings it back on its page');
      assert.ok(await p.waitFor(shown('b'), 3000));

      await p.click(...await p.evaluate(center('[data-wb-pages-button]')));
      assert.ok(await p.waitFor(at('[data-wb-page-add]'), 3000));
      await p.click(...await p.evaluate(center('[data-wb-page-add]')));
      assert.ok(await p.waitFor(`document.activeElement?.matches('[data-wb-page-rename]') && document.activeElement.value === 'Page 3'`, 3000), 'a new page opens to be named');
      await p.type('Three');
      await p.press('Enter');
      assert.ok(await until(() => Object.values(pages()).some(page => page.name === 'Three' && page.at === 3)), 'the named page is saved after the others');
      assert.ok(await p.waitFor(`${label} === 'Three, 3 pages'`, 3000));

      // The agent adds a page by updating the list with its entry alone, then fills it.
      await run.json(['write-db', board, JSON.stringify([
        { op: 'update', path: 'board/pages', data: { pages: { p9: { name: 'Risks', at: 9 } } } },
        { op: 'set', path: 'elements/r', data: { page: 'p9', type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'pink', text: 'risk', by: 'agent' } },
      ])]);
      assert.ok(await p.waitFor(`${label} === 'Three, 4 pages, changed'`, 5000), 'the new page joins the list, marked as changed');
      assert.equal(Object.keys(pages()).length, 4, 'and the update keeps the other pages');
      assert.equal(await p.evaluate(shown('r')), false, 'its element stays on its page');
      await openPage('p9');
      assert.ok(await p.waitFor(`${shown('r')} && ${label} === 'Risks, 4 pages'`, 3000));
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('suggests pages after @, shows a link to a page as a mention, moves an item to another page and opens a page from its card', { skip: noBrowser, timeout: 60000 }, async () => {
    const board = tmpDir('whiteboard-page-links');
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Page links', order: ['words', 'note', 'card'] }));
    fs.writeFileSync(path.join(board, 'db/board/pages.json'), JSON.stringify({ pages: { p1: { name: 'One', at: 1 }, p2: { name: 'Two', at: 2 }, p3: { name: 'Ideas', at: 3 } } }));
    fs.writeFileSync(path.join(board, 'db/elements/words.json'), JSON.stringify({ type: 'text', x: 0, y: 0, size: 'large', color: 'ink', text: 'See [Two](#page-p2)' }));
    fs.writeFileSync(path.join(board, 'db/elements/note.json'), JSON.stringify({ type: 'note', x: 0, y: 120, w: 200, h: 120, color: 'yellow', text: 'Next' }));
    fs.writeFileSync(path.join(board, 'db/elements/card.json'), JSON.stringify({ type: 'link', x: 300, y: 0, href: '#page-p3', look: 'page' }));
    fs.writeFileSync(path.join(board, 'db/elements/other.json'), JSON.stringify({ type: 'note', x: 0, y: 0, w: 200, h: 120, color: 'blue', text: 'There', page: 'p2' }));
    const stored = id => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', id + '.json')));
    const centre = sel => `(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const live = text => `[...document.querySelectorAll('[aria-live]')].some(node => node.textContent.includes(${JSON.stringify(text)}))`;
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    try {
      assert.ok(await p.waitFor("document.querySelector('[data-wb-id=words] a[data-wb-page=\"p2\"]')", 5000));
      const link = await p.evaluate(centre('[data-wb-id=words] a[data-wb-page]'));
      await p.hover(link[0], link[1] + 80);
      await p.hover(...link);
      assert.ok(await p.waitFor("document.querySelector('.wb-looks [data-pressed]')?.textContent === 'Link'", 3000), '"Show as" shows by the link, at Link');
      await p.click(...await p.evaluate(centre('.wb-looks button:nth-child(2)')));
      assert.ok(await until(() => stored('words').text === 'See [@Two](#page-p2)'), 'the link is saved as a mention');
      assert.ok(await p.waitFor("document.querySelector('[data-wb-id=words] a[data-wb-mention]')?.textContent === 'Two'", 3000), 'and drawn as one');

      await p.click(...await p.evaluate(centre('[data-wb-id=note]')));
      await p.press('Enter');
      assert.ok(await p.waitFor("document.activeElement?.matches('.wb-edit-rich')", 3000), 'the note is being edited');
      await p.press('End', { commands: ['moveToEndOfDocument'] });
      await p.type(' @Id');
      assert.ok(await p.waitFor("[...document.querySelectorAll('.wb-mentions-row')].map(row => row.textContent).join() === 'Ideas'", 3000), 'the pages that match are offered');
      assert.ok(await p.waitFor(live('Mention “Ideas”'), 3000));
      await p.press('Enter');
      assert.ok(await p.waitFor(live('Link to page “Ideas” added'), 3000));
      await p.press('Escape');
      assert.ok(await until(() => /^Next \[@Ideas\]\(#page-p3\)\s*$/.test(stored('note').text)), `the mention is saved: ${JSON.stringify(stored('note').text)}`);

      // Opening Move's pages keeps the item's menu open.
      const row = label => `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.trim() === ${JSON.stringify(label)})`;
      const rowCentre = label => `(() => { const r = ${row(label)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
      const note = await p.evaluate("(() => { const r = document.querySelector('[data-wb-id=note]').getBoundingClientRect(); return [r.x + r.width / 2, r.bottom - 12]; })()");
      await p.rightClick(...note);
      assert.ok(await p.waitFor(row('Move'), 3000), 'the item menu offers Move');
      await p.click(...await p.evaluate(rowCentre('Move')));
      assert.ok(await p.waitFor(row('To “Two”'), 3000), 'Move lists the other pages');
      await p.click(...await p.evaluate(rowCentre('To “Two”')));
      assert.ok(await until(() => stored('note').page === 'p2'), 'the note moves to Two');
      assert.ok(await p.waitFor(live('Moved 1 item to “Two”.'), 3000));
      assert.ok(await p.waitFor("document.querySelector('[data-wb-pages-button]')?.getAttribute('aria-label') === 'Two, 3 pages' && document.querySelector('[data-wb-id=note]')", 3000), 'Two opens with the note on it');
      if (!await p.evaluate("Boolean(document.querySelector('[data-wb-page-row=p1] [data-wb-page-name]'))")) await p.click(...await p.evaluate(centre('[data-wb-pages-button]')));
      assert.ok(await p.waitFor("document.querySelector('[data-wb-page-row=p1] [data-wb-page-name]')", 3000), 'the page list shows');
      await p.click(...await p.evaluate(centre('[data-wb-page-row=p1] [data-wb-page-name]')));
      assert.ok(await p.waitFor("document.querySelector('[data-wb-id=card] a[data-wb-page]')", 3000), 'back on One');
      if (await p.evaluate("Boolean(document.querySelector('[role=dialog] [data-wb-page-row]'))")) await p.press('Escape');

      await p.click(...await p.evaluate(centre('[data-wb-id=card] a[data-wb-page]')));
      assert.ok(await p.waitFor("document.querySelector('[data-wb-pages-button]')?.getAttribute('aria-label') === 'Ideas, 3 pages'", 3000), 'the card opens its page');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('shows a text\'s placeholder, edits it on one click and saves what is typed', { skip: noBrowser }, async () => {
    const board = tmpDir('whiteboard-hint');
    const file = path.join(board, 'db/elements/hint.json');
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Ideas', order: ['hint'] }));
    fs.writeFileSync(file, JSON.stringify({ type: 'text', x: 0, y: 0, text: '', placeholder: 'First idea' }));
    const hint = '[data-wb-id="hint"]';
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    try {
      assert.ok(await p.waitFor(`document.querySelector('${hint} .wb-text-hint')?.textContent === 'First idea'`, 5000), 'the hint shows');
      const at = await p.evaluate(`(() => { const r = document.querySelector('${hint}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      await p.click(...at);
      assert.ok(await p.waitFor(`document.activeElement?.isContentEditable && document.querySelector('${hint}')?.contains(document.activeElement)`, 3000), 'one click starts typing');
      await p.type('Launch plan');
      await p.press('Escape');
      assert.ok(await until(() => JSON.parse(fs.readFileSync(file)).text === 'Launch plan'), 'the typed text is saved');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('shows a link\'s card on hover, copies it, opens it after a click and not on a double click', { skip: noBrowser }, async () => {
    const board = tmpDir('whiteboard-links');
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Links', order: ['words'] }));
    fs.writeFileSync(path.join(board, 'db/elements/words.json'), JSON.stringify({ type: 'text', x: 0, y: 200, w: 320, text: 'Read [the guide](https://example.org/docs/guide) first' }));
    const centre = sel => `(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const linkCard = '[data-wb-link-card]';
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    try {
      await p.cdp('Browser.grantPermissions', { origin: new URL(boardUrl).origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
      await p.evaluate('window.opened = []; window.open = (href) => { window.opened.push(href); return null; }; 1');
      assert.ok(await p.waitFor("document.querySelector('[data-wb-id=words] a[data-wb-link]')", 5000));
      const link = await p.evaluate(centre('[data-wb-id=words] a[data-wb-link]'));
      await p.hover(link[0] - 4, link[1]);
      await p.hover(...link);
      assert.ok(await p.waitFor(`document.querySelector('${linkCard}')?.innerText.includes('example.org')`, 3000), 'the card shows the domain');
      await p.hover(...await p.evaluate(centre(`${linkCard} button[aria-label="Copy link"]`)));
      await p.click(...await p.evaluate(centre(`${linkCard} button[aria-label="Copy link"]`)));
      assert.ok(await p.waitFor(`document.querySelector('${linkCard} button[aria-label="Link copied"]')`, 2000), 'the button says the link was copied');
      assert.equal(await p.evaluate('navigator.clipboard.readText()'), 'https://example.org/docs/guide');

      await p.click(...link);
      assert.deepEqual(await p.evaluate('window.opened'), [], 'a plain click waits');
      assert.ok(await p.waitFor('window.opened.length === 1', 2000), 'a plain click opens after the delay');
      assert.equal(await p.evaluate('window.opened[0]'), 'https://example.org/docs/guide');

      await p.evaluate('window.opened = []; 1');
      await new Promise(resolve => setTimeout(resolve, 800));
      await p.clickTimes(...link, 2);
      assert.ok(await p.waitFor("!!document.querySelector('[data-wb-id=words] [contenteditable=true]')", 3000), 'a double click starts typing');
      await new Promise(resolve => setTimeout(resolve, 500));
      assert.deepEqual(await p.evaluate('window.opened'), [], 'a double click does not open the link');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('adds a shape and no arrow from a shape\'s side dot, and gives a text no side dots', { skip: noBrowser }, async () => {
    const board = tmpDir('whiteboard-dots');
    const dir = path.join(board, 'db/elements');
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    const items = {
      step: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'blue', text: 'Step' },
      label: { type: 'text', x: 0, y: 260, w: 200, text: 'A caption' },
    };
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Dots', order: Object.keys(items) }));
    for (const [id, el] of Object.entries(items)) fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify(el));
    const saved = () => fs.readdirSync(dir).filter(n => n.endsWith('.json')).map(n => ({ id: n.slice(0, -5), ...JSON.parse(fs.readFileSync(path.join(dir, n))) }));
    const centre = sel => `(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    try {
      assert.ok(await p.waitFor("document.querySelector('[data-wb-id=label]') && document.querySelector('[data-wb-id=step]')", 5000));
      await p.click(...await p.evaluate(centre('[data-wb-id=label]')));
      assert.ok(await p.waitFor("document.querySelector('.wb-sel-frame')", 3000));
      await p.press('Escape');
      await p.hover(...await p.evaluate(centre('[data-wb-id=label]')));
      assert.equal(await p.evaluate("document.querySelectorAll('.wb-side-dot').length"), 0, 'a text has no side dots');
      await p.click(...await p.evaluate(centre('[data-wb-id=step]')));
      const dot = '.wb-sel .wb-side-dot[data-side=right]';
      assert.ok(await p.waitFor(`document.querySelector('${dot}')`, 3000), 'a selected shape has side dots');
      assert.equal(await p.evaluate(`document.querySelector('${dot}').title`), 'Click to add a shape\nDrag to connect');
      await p.click(...await p.evaluate(centre(dot)));
      assert.ok(await until(() => saved().length === 3), 'one item is added');
      const added = saved().find(el => !(el.id in items));
      assert.equal(added.type, 'shape');
      assert.equal(added.kind, 'rect');
      assert.ok(added.x > 160, 'the new shape sits to the right');
      assert.equal(added.by, undefined);
      assert.ok(saved().every(el => el.type !== 'arrow'), 'no arrow joins them');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('drops the rest of a double click on a menu row and keeps a typed-into panel open on a press outside', { skip: noBrowser }, async () => {
    const board = tmpDir('whiteboard-follow-up');
    const dir = path.join(board, 'db/elements');
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Menus', order: ['only'] }));
    fs.writeFileSync(path.join(dir, 'only.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 0, y: 0, w: 120, h: 80, color: 'blue', text: 'Only' }));
    const count = () => fs.readdirSync(dir).filter(n => n.endsWith('.json')).length;
    const centre = sel => `(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const menuItem = label => `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('${label}'))`;
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    try {
      assert.ok(await p.waitFor("document.querySelector('[data-wb-id=only]')", 5000));
      const spot = await p.evaluate("(() => { const r = document.querySelector('[data-wb-id=only]').getBoundingClientRect(); return [Math.round(r.right + 200), Math.round(r.bottom + 120)]; })()");
      await p.rightClick(...spot);
      assert.ok(await p.waitFor(menuItem('Select all'), 3000), 'the board menu opens');
      const row = await p.evaluate(`(() => { const r = ${menuItem('Select all')}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      await p.clickTimes(...row, 2);
      assert.ok(await p.waitFor("!document.querySelector('[role=menu]')", 3000), 'the first click runs the row and closes the menu');
      await new Promise(resolve => setTimeout(resolve, 600));
      assert.equal(count(), 1, 'the second click adds no text to the board beneath');

      await p.evaluate("document.querySelector('[data-wb-timer] button').click()");
      assert.ok(await p.waitFor("document.querySelector('input[aria-label=Minutes]')", 3000));
      await p.click(...await p.evaluate(centre('input[aria-label=Minutes]')));
      await p.type('7');
      await p.click(...spot);
      await new Promise(resolve => setTimeout(resolve, 300));
      assert.ok(await p.evaluate("Boolean(document.querySelector('.wb-timer-panel'))"), 'a panel typed into stays open');
      await p.press('Escape');
      assert.ok(await p.waitFor("!document.querySelector('.wb-timer-panel')", 3000), 'Escape still closes it');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('moves between the page\'s regions with F6 and cancels a crop with Command-Z', { skip: noBrowser }, async () => {
    const board = tmpDir('whiteboard-keys');
    const dir = path.join(board, 'db/elements');
    for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Keys', order: ['pic'] }));
    fs.writeFileSync(path.join(dir, 'pic.json'), JSON.stringify({ type: 'image', x: 0, y: 0, w: 240, h: 200, src: '_blob/' + pictureId }));
    fs.writeFileSync(path.join(board, '_blobs', pictureId), bytes);
    fs.writeFileSync(path.join(board, '_blobs', pictureId + '.json'), JSON.stringify({ name: 'diagram.png', contentType: 'image/png', bytes: bytes.length }));
    const saved = () => JSON.parse(fs.readFileSync(path.join(dir, 'pic.json')));
    const centre = sel => `(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const region = "document.activeElement?.closest('[data-wb-region]')?.dataset.wbRegion";
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    const f6 = async (shift = false) => {
      for (const type of ['rawKeyDown', 'keyUp']) await p.cdp('Input.dispatchKeyEvent', { type, key: 'F6', code: 'F6', windowsVirtualKeyCode: 117, modifiers: shift ? 8 : 0 });
    };
    try {
      assert.ok(await p.waitFor("document.querySelector('#wb-pic img')?.naturalWidth === 2", 5000));
      await p.evaluate("document.querySelector('.wb-surface').focus(); 1");
      assert.equal(await p.evaluate(region), 'canvas');
      const steps = [];
      for (let step = 0; step < 3 && steps.at(-1) !== 'zoom'; step++) {
        await f6();
        steps.push(await p.evaluate(region));
      }
      assert.equal(steps.at(-1), 'zoom', `F6 from the board reaches the zoom bar (went ${steps.join(' → ')})`);
      await f6(true);
      assert.equal(await p.evaluate(region), steps.length > 1 ? steps.at(-2) : 'canvas', 'Shift-F6 goes back');
      await p.evaluate("document.querySelector('.wb-surface').focus(); 1");
      await f6(true);
      assert.equal(await p.evaluate(region), 'toolbar', 'Shift-F6 from the board reaches the toolbar');

      await p.clickTimes(...await p.evaluate(centre('#wb-pic')), 2);
      assert.ok(await p.waitFor("document.querySelector('.wb-crop-handle[data-handle=e]')", 3000), 'a double click crops the picture');
      const [x, y] = await p.evaluate(centre('.wb-crop-handle[data-handle=e]'));
      await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await p.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      for (const dx of [-20, -40, -60]) await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + dx, y, button: 'left', buttons: 1 });
      await p.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x - 60, y, button: 'left', buttons: 0, clickCount: 1 });
      assert.ok(await until(() => saved().crop !== undefined), 'the crop is saved as it is dragged');
      await p.press('z', process.platform === 'darwin' ? { meta: true } : { ctrl: true });
      assert.ok(await p.waitFor("!document.querySelector('.wb-crop')", 3000), 'Command-Z leaves crop mode');
      assert.ok(await until(() => saved().crop === undefined), 'the picture gets back its crop from before');
      assert.ok(await p.waitFor("document.querySelector('.wb-announcer')?.textContent === 'Cropping canceled.'", 2000));
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('crops a picture exactly from the keyboard: Exact crop fields, arrow and plus keys, Return keeps it and Command-Z cancels it', { skip: noBrowser }, async () => {
    const board = tmpDir('whiteboard-exact-crop');
    const dir = path.join(board, 'db/elements');
    for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Exact crop', order: ['pic'] }));
    fs.writeFileSync(path.join(dir, 'pic.json'), JSON.stringify({ type: 'image', x: 0, y: 0, w: 240, h: 240, src: '_blob/' + pictureId }));
    fs.writeFileSync(path.join(board, '_blobs', pictureId), bytes);
    fs.writeFileSync(path.join(board, '_blobs', pictureId + '.json'), JSON.stringify({ name: 'diagram.png', contentType: 'image/png', bytes: bytes.length }));
    const saved = () => JSON.parse(fs.readFileSync(path.join(dir, 'pic.json')));
    const said = "document.querySelector('.wb-announcer')?.textContent";
    const focused = "document.activeElement?.getAttribute('aria-label')";
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    const undoKey = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const cropFromKeys = async () => {
      assert.ok(await p.waitFor("document.querySelector('[data-wb-bar=\"selection\"] button[aria-label=\"Crop\"]')", 3000), 'the picture has a Crop button');
      await p.evaluate("void document.querySelector('[data-wb-bar=\"selection\"] button[aria-label=\"Crop\"]').focus()");
      await p.press('Enter');
      assert.ok(await p.waitFor("document.querySelector('[data-wb-size-fields]')", 3000), 'Crop pressed from the keyboard opens the Exact crop fields');
      // The fields mount before focus moves. Wait on every entry before sending Tab.
      assert.ok(await p.waitFor(`${focused} === 'Left, percent cropped'`, 2000), 'the fields take the keys, Left first');
    };
    try {
      assert.ok(await p.waitFor("document.querySelector('#wb-pic img')?.naturalWidth === 2", 5000));
      await clickOn(p, "document.querySelector('#wb-pic')", 'the picture');
      await cropFromKeys();
      assert.match(await p.evaluate(said), /^Cropping\. Tab for the next field, .+ when done\. Escape closes the fields\.$/);
      assert.equal(await p.evaluate("document.querySelector('[data-wb-crop-toggle=\"fields\"]')?.getAttribute('aria-expanded')"), 'true');

      await p.type('25');
      await p.press('Tab');
      assert.ok(await until(() => saved().x === 60 && saved().w === 180), `Left 25 crops a quarter off the left (saved ${JSON.stringify(saved())})`);
      assert.equal(await p.evaluate(focused), 'Top, percent cropped', 'Tab goes on to Top');

      // The hint after closing waits for a quiet moment: it would cut short what was just said.
      await new Promise((done) => setTimeout(done, 1100));
      await p.press('Escape');
      assert.ok(await p.waitFor("!document.querySelector('[data-wb-size-fields]')", 2000), 'Escape closes the fields');
      assert.equal(await p.evaluate(focused), 'Exact crop', 'and gives the keys to the Exact crop button');
      assert.ok(await p.evaluate("Boolean(document.querySelector('.wb-crop'))"), 'still cropping');
      assert.ok(await p.waitFor(`${said} === 'Arrow keys move the image.'`, 3000), 'says the arrow keys move a picture that spills past its frame');

      const before = saved().crop;
      await p.press('ArrowRight');
      assert.ok(await until(() => saved().crop?.x < before.x), 'an arrow key moves the picture inside its frame');
      await p.type('=');
      assert.ok(await until(() => saved().crop?.zoom > 1.05), 'plus zooms it');

      await p.press('Enter');
      assert.ok(await p.waitFor("document.querySelector('[data-wb-size-fields]')", 2000), 'Return on the Exact crop button opens the fields again');
      assert.ok(await p.waitFor(`${focused} === 'Left, percent cropped'`, 2000), 'with the keys in them');
      await p.press('Enter');
      assert.ok(await p.waitFor("!document.querySelector('.wb-crop') && !document.querySelector('[data-wb-size-fields]')", 3000), 'Return in the fields ends cropping');
      const kept = saved();
      assert.equal(kept.w, 180, 'the crop is kept');
      assert.ok(kept.crop.zoom > 1.05);

      await cropFromKeys();
      await p.press('Tab');
      await p.press('Tab');
      await p.press('Tab');
      assert.equal(await p.evaluate(focused), 'Bottom, percent cropped');
      await p.type('20');
      await p.press('Tab');
      assert.ok(await until(() => saved().h < 240), 'Bottom crops the frame from below');
      await p.press('z', undoKey);
      assert.ok(await p.waitFor("!document.querySelector('.wb-crop') && !document.querySelector('[data-wb-size-fields]')", 3000), 'Command-Z in the fields cancels cropping');
      assert.ok(await until(() => saved().h === 240 && saved().w === 180), 'the picture gets back the frame it had when cropping began');
      assert.deepEqual(saved().crop, kept.crop);
      assert.ok(await p.waitFor(`${said} === 'Cropping canceled.'`, 2000));
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('folds the selection bar into More tools in a narrow view: the keyboard opens the card, Escape closes it and keeps the selection', { skip: noBrowser }, async () => {
    const board = tmpDir('whiteboard-fold');
    for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Fold', order: ['box'] }));
    fs.writeFileSync(path.join(board, 'db/elements/box.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'blue', text: 'Narrow' }));
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load('about:blank', { ready: 'true' });
    const bar = `document.querySelector('[data-wb-bar="selection"]')`;
    try {
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 340, height: 640, deviceScaleFactor: 1, mobile: false });
      await p.cdp('Page.navigate', { url: boardUrl });
      assert.ok(await p.waitFor(`${ready} && document.querySelector('#wb-box')`, 10000));
      // Clicked once the board has fitted itself to the view and the shape holds still.
      await clickOn(p, "document.querySelector('#wb-box')", 'the shape');
      assert.ok(await p.waitFor(bar, 5000), 'the shape is selected');
      await checkFoldCard(p, bar);
      assert.ok(await p.evaluate(`Boolean(${bar})`), 'Escape from the card kept the selection');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('shows a viewer a Read-only badge beside the zoom, and a link to the section it right-clicks in', { skip: noBrowser }, async () => {
    const { createTypeServer } = await import('../packages/type-server/src/index.ts');
    const server = createTypeServer({
      secret: 'whiteboard-viewer', idleMs: 0, assetsDir: path.join(typePath('whiteboard'), 'scripts'),
      lanAddresses: () => [], isLocal: req => !req.headers['x-test-guest'],
    });
    const board = tmpDir('whiteboard-viewer');
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Shared', order: ['s1', 'note1'] }));
    fs.writeFileSync(path.join(board, 'db/elements/s1.json'), JSON.stringify({ type: 'container', x: 300, y: 0, w: 400, h: 300, text: 'Ideas' }));
    fs.writeFileSync(path.join(board, 'db/elements/note1.json'), JSON.stringify({ type: 'note', x: 0, y: 0, text: 'Hello' }));
    let guest;
    try {
      await server.listen();
      const { id, url: ownerUrl } = await server.open({ root: board, type: 'whiteboard', title: 'Shared' });
      const share = new URL('/__open-artifacts/share', ownerUrl);
      const headers = { 'content-type': 'application/json', authorization: 'Bearer whiteboard-viewer' };
      const view = await (await fetch(share, { method: 'POST', headers, body: JSON.stringify({ id, lan: true }) })).json();
      const link = new URL(new URL(view.links.viewer.url).pathname, ownerUrl);
      guest = await browser.load('about:blank');
      await guest.cdp('Network.setExtraHTTPHeaders', { headers: { 'x-test-guest': '1' } });
      await guest.cdp('Page.navigate', { url: link.href });
      assert.ok(await guest.waitFor("document.querySelector('input[name=name]')"));
      await guest.evaluate("document.querySelector('[name=name]').value = 'Guest'; document.querySelector('form').requestSubmit()");
      const badge = "document.querySelector('[data-wb-read-only][role=status]')";
      assert.ok(await guest.waitFor(`${badge}?.textContent === 'Read-only'`, 15000), 'the viewer sees the badge');
      assert.ok(await guest.waitFor(`${badge}?.querySelector('svg') && ${badge}.getAttribute('aria-label').includes('not change it')`), 'with a lock and the reason');
      assert.ok(await guest.waitFor(`${badge}?.closest('.wb-corner-zoom, .wb-pill')?.querySelector('button[aria-label^=Zoom]')`), 'beside the zoom');
      assert.equal(await guest.evaluate("!!document.querySelector('[data-wb-pages-button]')"), false, 'a viewer of a one-page board sees no page list');
      // Inside a section, off its title, the viewer's menu is the board's, with a link to that section.
      // The section's place once the opening view has settled (two reads a moment apart agree).
      const place = `(() => { const r = document.querySelector('.wb-elements [data-wb-id="s1"]')?.getBoundingClientRect(); return r ? [r.x + r.width / 2, r.y + r.height / 2] : null; })()`;
      let inside = null;
      for (let tries = 0; tries < 20; tries += 1) {
        const first = await guest.evaluate(place);
        await new Promise(resolve => setTimeout(resolve, 150));
        const second = await guest.evaluate(place);
        if (first !== null && JSON.stringify(first) === JSON.stringify(second)) { inside = second; break; }
      }
      assert.ok(inside, 'the section kept moving');
      await guest.rightClick(...inside);
      const row = `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Copy link to section'))`;
      assert.ok(await guest.waitFor(row, 3000), 'a right-click inside the section did not offer its link');
      assert.ok(await guest.evaluate(`${row}.textContent.includes('Ideas')`), 'the row does not name the section');
      assert.equal(await guest.evaluate(`!!document.querySelector('[data-wb-bar="selection"]')`), false, 'the right-click picked the section');
      const labels = `[...document.querySelectorAll('[role=menu] [role=menuitem]')].map(e => (e.querySelector('.flex-1 > .truncate') ?? e.querySelector('.flex-1'))?.textContent.trim())`;
      assert.equal(await guest.evaluate(`${labels}.includes('Paste')`), false, 'the viewer\'s board menu offers Paste');
      await guest.press('Escape');
      // On an item the viewer gets what it can do: copy it, and center the view there; no editing rows.
      const note = await guest.evaluate(`(() => { const r = document.querySelector('.wb-elements [data-wb-id="note1"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      await guest.rightClick(...note);
      assert.ok(await guest.waitFor(`${labels}.includes('Copy')`, 3000), `the viewer's item menu has no Copy: ${await guest.evaluate(`JSON.stringify(${labels})`)}`);
      const viewerRows = await guest.evaluate(labels);
      assert.ok(viewerRows.includes('Center view here'), `no Center view here for the viewer: ${viewerRows.join(', ')}`);
      for (const editing of ['Cut', 'Paste', 'Duplicate', 'Delete', 'Lock', 'Bring to front']) assert.ok(!viewerRows.includes(editing), `the viewer is offered ${editing}: ${viewerRows.join(', ')}`);
      await guest.press('Escape');
      assert.deepEqual(guest.problems, []);
    } finally { await guest?.close(); await server.stop(); }
  });

  it('shows a viewer the pages of a board split into pages, without the controls that change them', { skip: noBrowser }, async () => {
    const { createTypeServer } = await import('../packages/type-server/src/index.ts');
    const server = createTypeServer({
      secret: 'whiteboard-pages-viewer', idleMs: 0, assetsDir: path.join(typePath('whiteboard'), 'scripts'),
      lanAddresses: () => [], isLocal: req => !req.headers['x-test-guest'],
    });
    const board = tmpDir('whiteboard-pages-viewer');
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Shared pages', order: ['one', 'two'] }));
    fs.writeFileSync(path.join(board, 'db/board/pages.json'), JSON.stringify({ pages: { p1: { name: 'One', at: 1 }, p2: { name: 'Two', at: 2 } } }));
    fs.writeFileSync(path.join(board, 'db/elements/one.json'), JSON.stringify({ type: 'note', x: 0, y: 0, text: 'First' }));
    fs.writeFileSync(path.join(board, 'db/elements/two.json'), JSON.stringify({ type: 'note', x: 0, y: 0, text: 'Second', page: 'p2' }));
    let guest;
    try {
      await server.listen();
      const { id, url: ownerUrl } = await server.open({ root: board, type: 'whiteboard', title: 'Shared pages' });
      const share = new URL('/__open-artifacts/share', ownerUrl);
      const headers = { 'content-type': 'application/json', authorization: 'Bearer whiteboard-pages-viewer' };
      const view = await (await fetch(share, { method: 'POST', headers, body: JSON.stringify({ id, lan: true }) })).json();
      const link = new URL(new URL(view.links.viewer.url).pathname, ownerUrl);
      guest = await browser.load('about:blank');
      await guest.cdp('Network.setExtraHTTPHeaders', { headers: { 'x-test-guest': '1' } });
      await guest.cdp('Page.navigate', { url: link.href });
      assert.ok(await guest.waitFor("document.querySelector('input[name=name]')"));
      await guest.evaluate("document.querySelector('[name=name]').value = 'Guest'; document.querySelector('form').requestSubmit()");
      const button = "document.querySelector('[data-wb-pages-button]')";
      assert.ok(await guest.waitFor(`${button}?.getAttribute('aria-label') === 'One, 2 pages'`, 15000), 'the viewer gets the page list');
      await guest.evaluate(`${button}.click()`);
      assert.ok(await guest.waitFor("document.querySelectorAll('[data-wb-page-row]').length === 2"));
      assert.equal(await guest.evaluate("!!document.querySelector('[data-wb-page-add-under]') || [...document.querySelectorAll('[data-wb-pages-list] button')].some(b => b.textContent.trim() === 'New page')"), false, 'no New page and no Add subpage');
      await guest.evaluate("document.querySelector('[data-wb-page-row=\"p1\"] [data-wb-page-menu]').click()");
      assert.ok(await guest.waitFor("document.querySelectorAll('[role=menuitem]').length > 0"));
      assert.deepEqual(await guest.evaluate("[...document.querySelectorAll('[role=menuitem]')].map(item => item.textContent.trim())"), ['Copy link to page'], 'a row menu holds only Copy link to page');
      // Escape once the menu has the keyboard, as a person presses it.
      assert.ok(await guest.waitFor("!!document.activeElement?.closest('[role=menu]')", 3000), 'the open menu takes the keyboard');
      await guest.evaluate("document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
      assert.ok(await guest.waitFor("document.querySelectorAll('[role=menuitem]').length === 0"));
      assert.equal(await guest.evaluate("document.querySelectorAll('[data-wb-page-row]').length"), 2, 'Escape closes the row menu and leaves the list open');
      await guest.evaluate("document.querySelector('[data-wb-page-row=\"p2\"] [data-wb-page-name]').click()");
      assert.ok(await guest.waitFor(`${button}?.getAttribute('aria-label') === 'Two, 2 pages' && !!document.querySelector('.wb-elements [data-wb-id="two"]')`, 5000), 'and can switch pages');
      assert.deepEqual(guest.problems, []);
    } finally { await guest?.close(); await server.stop(); }
  });

  it('paints a watercolor drawing and draws a draft one unlike a plain one', { skip: noBrowser }, async () => {
    const board = tmpDir('whiteboard-looks');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120" fill="none" stroke="currentColor" stroke-width="3">'
      + '<rect x="20" y="20" width="90" height="70" rx="8" fill="#60a5fa"/><circle cx="150" cy="60" r="30" fill="#f59e0b"/><path d="M20 105H180"/></svg>';
    const src = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
    const elements = {
      wash: { type: 'image', x: 0, y: 0, w: 300, h: 180, src, style: 'watercolor' },
      sketch: { type: 'image', x: 340, y: 0, w: 300, h: 180, src, style: 'draft' },
      clean: { type: 'image', x: 680, y: 0, w: 300, h: 180, src, style: 'plain' },
      screen: { type: 'image', x: 340, y: 200, w: 300, h: 180, src: 'data:image/svg+xml;base64,' + Buffer.from(svg.replace('<svg ', '<svg data-look="clean" ')).toString('base64'), style: 'draft' },
    };
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Looks', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    const p = await browser.load(boardUrl, { ready });
    const img = id => `document.querySelector('#wb-${id} img')`;
    try {
      for (const id of ['wash', 'sketch']) {
        assert.ok(await p.waitFor(`${img(id)}?.src.startsWith('blob:') && ${img(id)}.naturalWidth > 0`, 15000), id + ' is painted');
      }
      for (const id of ['clean', 'screen']) {
        assert.ok(await p.waitFor(`${img(id)}?.src.startsWith('data:image/svg+xml') && ${img(id)}.complete`, 5000), id + ' stays vector');
      }
      const sample = id => p.evaluate(`(() => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 200, height: 120 });
        const ctx = canvas.getContext('2d');
        ctx.drawImage(${img(id)}, 0, 0, 200, 120);
        const data = ctx.getImageData(30, 30, 60, 40).data;
        const shades = new Set();
        for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0) shades.add(data[i]);
        return shades.size;
      })()`);
      assert.ok((await sample('sketch')) > (await sample('clean')) + 5, 'draft has textured hatching inside a flat shape');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  it('shows what changed on disk while its event stream was down, without a reload', { skip: noBrowser }, async () => {
    const board = tmpDir('whiteboard-gap');
    const elements = {
      note: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 200, h: 100, color: 'yellow', text: 'Before' },
      gone: { type: 'shape', kind: 'rect', x: 260, y: 0, w: 200, h: 100, color: 'blue', text: 'Leaving' },
    };
    for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
    fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Gap', order: Object.keys(elements) }));
    for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
    const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
    // The page's event stream is a WebSocket. Keep each one, and while `__holdStream` is set send new ones to a port
    // nobody listens on, so the page keeps trying to reconnect (every 2 s) and hears nothing.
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
    const p = await browser.load(boardUrl, { ready, ignore: [/WebSocket connection to 'ws:\/\/127\.0\.0\.1:9\/' failed/] });
    try {
      await p.cdp('Page.addScriptToEvaluateOnNewDocument', { source: watch });
      await p.cdp('Page.reload', {});
      assert.ok(await p.waitFor(`window.__streams?.some(s => s.readyState === 1) && ${ready} && document.querySelector('#wb-note')?.textContent.includes('Before')`, 15000));
      await p.evaluate('window.__holdStream = true; for (const s of window.__streams) s.close()');
      assert.ok(await p.waitFor('window.__streams.every(s => s.readyState === 3)', 5000));
      // The agent edits one element and removes another while the page hears nothing.
      fs.writeFileSync(path.join(board, 'db/elements/note.json'), JSON.stringify({ ...elements.note, text: 'After' }));
      fs.rmSync(path.join(board, 'db/elements/gone.json'));
      await new Promise(resolve => setTimeout(resolve, 1500)); // the server's watcher has sent its event to no one
      assert.ok(await p.evaluate("document.querySelector('#wb-note').textContent.includes('Before')"), 'nothing heard yet');
      await p.evaluate('window.__holdStream = false');
      assert.ok(await p.waitFor("document.querySelector('#wb-note')?.textContent.includes('After') && !document.querySelector('#wb-gone')", 15000),
        'the reconnected page reads again what it missed');
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); await run.run(['stop', board]); }
  });

  // Opt in with the published reference CLI path. The normal suite has no dependency on another checkout.
  const reference = process.env.E2E_WHITEBOARD_REFERENCE;
  it('exchanges an editable shape in both directions with the reference editor', { skip: noBrowser || !reference }, async t => {
    const referenceRoot = tmpDir('whiteboard-reference-board');
    const currentRoot = tmpDir('whiteboard-exchange-board');
    for (const board of [referenceRoot, currentRoot]) {
      for (const sub of ['db/board', 'db/elements', '_blobs']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Exchange', order: ['box'] }));
      fs.writeFileSync(path.join(board, 'db/elements/box.json'), JSON.stringify({ type: 'shape', kind: 'database', x: 0, y: 0, w: 120, h: 90, text: 'Store', color: 'blue' }));
    }
    const currentBoard = await run.json(['open', currentRoot, '--type', 'whiteboard', '--json']);
    t.after(() => run.run(['stop', currentRoot]));
    const env = { ...process.env, HOME: tmpDir('whiteboard-reference-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('whiteboard-reference-state') };
    const refCli = args => runCli(reference, args, { env, cwd: referenceRoot });
    t.after(() => refCli(['stop', referenceRoot]));
    const opened = await refCli(['open', referenceRoot, '--json']);
    assert.equal(opened.code, 0, opened.stderr);
    let original, current;
    const exchange = async (from, to, destination) => {
      const label = "[...document.querySelectorAll('.wb-shape')].find(e => e.textContent.includes('Store'))";
      assert.ok(await from.waitFor(label));
      const point = await from.evaluate(`(() => {const r = (${label}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];})()`);
      await from.click(...point);
      const html = await from.evaluate(`(() => {const d = new DataTransfer(); document.dispatchEvent(new ClipboardEvent('copy', {bubbles: true, clipboardData: d})); return d.getData('text/html');})()`);
      assert.match(html, /data-appifact-object=/);
      const stores = () => fs.readdirSync(destination).map(n => JSON.parse(fs.readFileSync(path.join(destination, n)))).filter(el => el.type === 'shape' && el.text === 'Store').length;
      const before = stores();
      await to.evaluate(`(() => {const d = new DataTransfer(); d.setData('text/html', ${JSON.stringify(html)}); document.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, clipboardData: d}));})()`);
      assert.ok(await until(() => stores() === before + 1), 'the pasted shape reached the destination board');
    };
    try {
      original = await browser.load(opened.json.url, { ready });
      current = await browser.load(currentBoard.url, { ready });
      await exchange(original, current, path.join(currentRoot, 'db/elements'));
      await exchange(current, original, path.join(referenceRoot, 'db/elements'));
    } finally { await current?.close(); await original?.close(); }
  });

  describe('pen and touch', { skip: noBrowser }, () => {
    let board, boardUrl;
    const elementsDir = () => path.join(board, 'db/elements');
    const stored = () => fs.readdirSync(elementsDir()).map(n => JSON.parse(fs.readFileSync(path.join(elementsDir(), n))));

    before(async () => {
      board = tmpDir('whiteboard-pen');
      const elements = {
        left: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 80, h: 60, color: 'blue', text: 'Left' },
        right: { type: 'shape', kind: 'rect', x: 120, y: 0, w: 80, h: 60, color: 'green', text: 'Right' },
        far: { type: 'shape', kind: 'rect', x: 420, y: 260, w: 80, h: 60, color: 'red', text: 'Far' },
        scribble: { type: 'stroke', x: 300, y: 0, points: [0, 0, 60, 20, 120, 0], color: 'ink', width: 4 },
      };
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Pen board', order: Object.keys(elements) }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(elementsDir(), id + '.json'), JSON.stringify(el));
      ({ url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });
    after(async () => { await run?.run(['stop', board]); });

    // A stylus on a touch screen: Chrome reports maxTouchPoints > 0 and pointerType "pen".
    const open = async () => {
      const p = await browser.load(boardUrl, { ready });
      await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      await p.cdp('Page.reload', {});
      assert.ok(await p.waitFor(ready));
      assert.ok(await p.waitFor('navigator.maxTouchPoints > 0'));
      return p;
    };
    const pen = (p, type, x, y, extra = {}) => p.cdp('Input.dispatchMouseEvent', {
      type, x, y, pointerType: 'pen', button: type === 'mouseMoved' ? 'none' : 'left',
      buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, force: 0.5, ...extra,
    });
    const centre = (p, selector) => p.evaluate(`(() => {const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];})()`);
    const box = (p, id) => p.evaluate(`(() => {const r = document.querySelector('[data-wb-id="${id}"]').getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height};})()`);

    it('stores the widths of a stroke drawn with pressure', async () => {
      const p = await open();
      try {
        await p.click(...await centre(p, '[aria-label="Board tools"] button[aria-label="Draw"]'));
        const before = stored().filter(el => el.type === 'stroke').length;
        const far = await box(p, 'far');
        const x = far.x - 160, y = far.y + far.h + 40;
        await pen(p, 'mousePressed', x, y, { force: 0.1 });
        for (let i = 1; i <= 12; i++) await pen(p, 'mouseMoved', x + i * 8, y + (i % 3) * 4, { buttons: 1, force: Math.min(1, 0.1 + i * 0.08) });
        await pen(p, 'mouseReleased', x + 96, y, { force: 0 });
        assert.ok(await until(() => stored().filter(el => el.type === 'stroke').length === before + 1), 'the stroke was saved');
        const drawn = stored().filter(el => el.type === 'stroke' && el.widths !== undefined);
        assert.equal(drawn.length, 1, 'only the new stroke has widths');
        assert.equal(drawn[0].widths.length, drawn[0].points.length / 2, 'one width per point');
        assert.match(drawn[0].widths, /^[0-9a-z]+$/);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('clicks a toolbar button once for a stylus tap and still takes mouse clicks after it', async () => {
      const p = await open();
      try {
        await p.evaluate(`window.__penClicks = 0; document.addEventListener('click', e => { if (e.target.closest('[aria-label="Board tools"] button')) window.__penClicks++; }, true)`);
        const [x, y] = await centre(p, '[aria-label="Board tools"] button[aria-label="Text"]');
        await pen(p, 'mouseMoved', x, y, { buttons: 0 });
        await pen(p, 'mousePressed', x, y);
        await pen(p, 'mouseReleased', x, y);
        assert.ok(await p.waitFor('window.__penClicks >= 1', 2000), 'the tap clicked the button');
        await new Promise(resolve => setTimeout(resolve, 900));
        assert.equal(await p.evaluate('window.__penClicks'), 1, 'one click for one tap');
        await p.click(x, y);
        assert.ok(await p.waitFor('window.__penClicks === 2', 2000), 'a mouse click still lands');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('selects what a stylus loops around on the empty board', async () => {
      const p = await open();
      try {
        const left = await box(p, 'left');
        const right = await box(p, 'right');
        const x0 = left.x - 20, y0 = left.y - 20, x1 = right.x + right.w + 20, y1 = right.y + right.h + 20;
        const loop = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0 + 4]];
        await pen(p, 'mouseMoved', x0, y0, { buttons: 0 });
        await pen(p, 'mousePressed', x0, y0);
        for (let i = 1; i < loop.length; i++) {
          const [ax, ay] = loop[i - 1], [bx, by] = loop[i];
          for (let s = 1; s <= 8; s++) await pen(p, 'mouseMoved', ax + (bx - ax) * s / 8, ay + (by - ay) * s / 8, { buttons: 1 });
        }
        await pen(p, 'mouseReleased', x0, y0 + 4);
        assert.ok(await p.waitFor("document.querySelector('.wb-announcer')?.textContent.includes('2 items selected')", 3000),
          await p.evaluate("document.querySelector('.wb-announcer')?.textContent ?? ''"));
        assert.ok(await p.waitFor("document.querySelector('.wb-sel-frame')", 3000));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('rubs a stroke out with the stylus eraser', async () => {
      const p = await open();
      try {
        assert.ok(stored().some(el => el.type === 'stroke' && el.points.length === 6), 'the scribble is there');
        const s = await box(p, 'scribble');
        const x = s.x + s.w / 2, y0 = s.y - 30, y1 = s.y + s.h + 30;
        // The input domain has no eraser button, so the eraser end's events are made in the page.
        await p.evaluate(`(() => {
          const send = (type, y, button, buttons) => document.elementFromPoint(${x}, y).dispatchEvent(new PointerEvent(type,
            { bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: 'pen', isPrimary: true, clientX: ${x}, clientY: y, button, buttons, pressure: 0.5 }));
          send('pointerdown', ${y0}, 5, 32);
          for (let i = 1; i <= 10; i++) send('pointermove', ${y0} + (${y1} - ${y0}) * i / 10, -1, 32);
          send('pointerup', ${y1}, 5, 0);
        })()`);
        assert.ok(await until(() => !fs.existsSync(path.join(elementsDir(), 'scribble.json'))), 'the scribble was erased');
        assert.ok(fs.existsSync(path.join(elementsDir(), 'far.json')), 'nothing else was erased');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  describe('text, menus and keys', { skip: noBrowser }, () => {
    let board, boardUrl, entry;
    const longText = 'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen';
    const els = {
      cut: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 120, h: 60, color: 'white', text: longText },
      under: { type: 'shape', kind: 'rect', x: 0, y: 70, w: 120, h: 40, color: 'blue', text: 'Below' },
      other: { type: 'shape', kind: 'rect', x: 0, y: 260, w: 120, h: 60, color: 'green', text: 'Other' },
    };
    const byId = id => `document.querySelector('#wb-${id}')`;
    const selection = p => p.evaluate('window.__openArtifactsWhiteboard.state().selection');
    /** One key down and up through DevTools (`mods`: 2 Ctrl, 4 Meta, 8 Shift). */
    const key = async (p, { key: name, code, keyCode, mods = 0, text }) => {
      await p.cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: keyCode, modifiers: mods, text });
      await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode, modifiers: mods });
    };
    const selectOnly = async (p, id) => {
      await p.press('Escape');
      await clickOn(p, byId(id));
      assert.ok(await p.waitFor(`JSON.stringify(window.__openArtifactsWhiteboard.state().selection) === '["${id}"]'`, 5000), `${id} selected`);
    };
    const fresh = async () => {
      const p = await browser.load(entry, { ready });
      assert.ok(await p.waitFor(`${byId('cut')} && ${byId('other')}`, 10000));
      return p;
    };
    /** A spot on the open board: not on the embed (its frame takes its own wheel) or on the chrome. */
    const openSpot = async p => {
      const spot = await p.evaluate(`(() => {
        const surface = document.querySelector('[data-testid="board-surface"]'), r = surface.getBoundingClientRect();
        for (let fy = 0.2; fy < 0.9; fy += 0.1) for (let fx = 0.2; fx < 0.9; fx += 0.1) {
          const at = [r.x + r.width * fx, r.y + r.height * fy], hit = document.elementFromPoint(...at);
          if (hit && surface.contains(hit) && !hit.closest('iframe, [data-wb-id], [data-wb-chrome]')) return at;
        }
        return null;
      })()`);
      assert.ok(spot, 'no open spot on the board');
      return spot;
    };

    before(async () => {
      board = tmpDir('whiteboard-text-keys');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      ({ url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
      const all = { ...els, embed: { type: 'html', x: 400, y: 0, w: 320, h: 200,
        html: `<!doctype html><title>Links</title><a href="${new URL('/elsewhere', boardUrl).href}" style="display:block;height:100vh;font-size:32px">Go elsewhere</a>` } };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Text and keys', order: Object.keys(all) }));
      for (const [id, el] of Object.entries(all)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      const at = new URL(boardUrl);
      at.searchParams.set('open_artifacts_bench', '1');
      entry = at.href;
    });
    after(async () => { await run.run(['stop', board]); });

    it('pans the board with a right-button drag, keeping the selection and opening no menu; a right-click still opens the menu', async () => {
      const p = await fresh();
      const camera = () => p.evaluate('window.__openArtifactsWhiteboard.state().camera');
      const centre = id => p.evaluate(`(() => { const r = ${byId(id)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      try {
        await selectOnly(p, 'cut');
        const start = await camera();
        // Pressed on another shape: a right-click there would select it for its menu.
        const from = await centre('other');
        await p.dragMouse(from, [from[0] + 120, from[1] - 60], { button: 'right' });
        // The camera is the board point at the view's corner: the board follows the pointer, so it goes the other way.
        assert.ok(await p.waitFor(`(c => Math.abs(c.x - ${start.x - 120 / start.zoom}) <= 2 && Math.abs(c.y - ${start.y + 60 / start.zoom}) <= 2)(window.__openArtifactsWhiteboard.state().camera)`, 5000),
          `the camera went from ${JSON.stringify(start)} to ${JSON.stringify(await camera())}`);
        assert.equal((await camera()).zoom, start.zoom);
        await new Promise(resolve => setTimeout(resolve, 300));
        assert.equal(await p.evaluate(`Boolean(document.querySelector('[role="menu"]'))`), false, 'a menu opened after the drag');
        assert.deepEqual(await selection(p), ['cut'], 'the drag changed the selection');
        assert.equal(await p.evaluate(`document.querySelector('[data-testid="board-surface"]').hasAttribute('data-wb-grabbing')`), false, 'the board stayed grabbed');

        // Without travel, it is a right-click: the shape under the pointer is selected and its menu opens.
        await p.rightClick(...await centre('other'));
        assert.ok(await p.waitFor(`document.querySelector('[role="menu"] [role="menuitem"]')`, 5000), 'a right-click opened no menu');
        assert.deepEqual(await selection(p), ['other']);
        await p.press('Escape');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    // 2026-12-01: "Scroll to zoom" (issue #83) makes a plain wheel zoom at the pointer; turned off, the wheel pans again.
    it('with Scroll to zoom on, a plain wheel zooms the board; off, it pans', async () => {
      const p = await fresh();
      const camera = () => p.evaluate('window.__openArtifactsWhiteboard.state().camera');
      const item = `[...document.querySelectorAll('[role^=menuitem]')].find(e => e.textContent.trim().startsWith('Scroll to zoom'))`;
      const toggle = async () => {
        await clickOn(p, "document.querySelector('button[aria-label^=\"Zoom \"]')", 'the zoom readout');
        assert.ok(await p.waitFor(item, 3000), 'the zoom menu has no Scroll to zoom');
        await clickOn(p, item, 'Scroll to zoom');
        await p.press('Escape');
      };
      try {
        const [x, y] = await openSpot(p);
        const wheel = deltaY => p.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
        const pans = async () => {
          const before = await camera();
          await wheel(100);
          assert.ok(await p.waitFor(`(c => Math.abs(c.y - ${before.y}) > 1 && c.zoom === ${before.zoom})(window.__openArtifactsWhiteboard.state().camera)`, 5000),
            `the wheel did not pan: ${JSON.stringify(before)} to ${JSON.stringify(await camera())}`);
        };
        await pans();
        await toggle();
        assert.equal(await p.evaluate(`localStorage.getItem('open-artifacts-canvas-wheel-zoom')`), '1');
        // A new stream: the last one decided to pan.
        await new Promise(resolve => setTimeout(resolve, 300));
        const before = await camera();
        await wheel(-100);
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.state().camera.zoom > ${before.zoom} + 0.01`, 5000), `the wheel did not zoom in: ${JSON.stringify(await camera())}`);
        await toggle();
        await new Promise(resolve => setTimeout(resolve, 300));
        await pans();
        assert.deepEqual(p.problems, []);
      } finally {
        await p.evaluate(`localStorage.removeItem('open-artifacts-canvas-wheel-zoom')`).catch(() => {});
        await p.close();
      }
    });

    // 2026-12-08: Safari's trackpad pinch did not zoom the board (issue #138). On an iPad the same events come with
    // the touches, which already pinch: they must not zoom it twice.
    it("zooms the board by Safari's pinch, about the pinch, and once when fingers pinch too", async () => {
      const p = await fresh();
      const zoom = () => p.evaluate('window.__openArtifactsWhiteboard.state().camera.zoom');
      const corner = () => p.evaluate(`(() => { const r = ${byId('other')}.getBoundingClientRect(); return [r.x, r.y]; })()`);
      const from = async () => {
        await p.evaluate('window.__openArtifactsWhiteboard.setCamera({ x: -100, y: -100, zoom: 0.5 })');
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.state().camera.zoom === 0.5`, 5000));
        await p.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      };
      try {
        const [x, y] = await openSpot(p);
        await from();
        const before = await corner();
        assert.ok(await safariPinch(p, x, y, { wheel: true }), 'a gesture event was left to the browser');
        assert.ok(Math.abs((await zoom()) - 1) < 0.005, `a pinch to twice the width (Ctrl+wheel events with it) zoomed 0.5 to ${await zoom()}`);
        await p.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        const after = await corner();
        // The board grows about the pinch: what was d from it is 2d from it.
        assert.ok(Math.abs(after[0] - (x + (before[0] - x) * 2)) < 2 && Math.abs(after[1] - (y + (before[1] - y) * 2)) < 2,
          `${JSON.stringify(before)} to ${JSON.stringify(after)} about ${[x, y]}`);
        await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        await from();
        await safariPinch(p, x, y, { touches: true });
        assert.ok(Math.abs((await zoom()) - 1) < 0.02, `fingers spread to twice their width zoomed 0.5 to ${await zoom()}`);
        assert.deepEqual(p.problems, []);
      } finally {
        await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
        await p.close();
      }
    });

    it('clips a shape too small for its words and shows them all on a card while it is selected', async () => {
      const p = await fresh();
      try {
        const text = `${byId('cut')}.querySelector('.wb-shape-text')`;
        const look = `(() => { const t = ${text}; const s = getComputedStyle(t); const card = getComputedStyle(t, '::before');
          return { clamp: s.webkitLineClamp, clipped: t.scrollHeight > t.clientHeight + 1, card: card.content !== 'none' && card.display !== 'none',
            open: ${byId('cut')}.hasAttribute('data-wb-open'), h: ${byId('cut')}.getBoundingClientRect().height }; })()`;
        assert.ok(await p.waitFor(`document.fonts.status === 'loaded'`, 10000));
        const shut = await p.evaluate(look);
        assert.notEqual(shut.clamp, 'none', 'the words are cut to the lines that fit');
        assert.equal(shut.clipped, true);
        assert.equal(shut.card, false);
        assert.deepEqual((await p.evaluate(`window.__openArtifactsWhiteboard.elements(['cut'])`))[0].h, 60, 'the shape did not grow over its neighbor');
        await selectOnly(p, 'cut');
        const open = await p.evaluate(look);
        assert.equal(open.open, true);
        assert.equal(open.clamp, 'none', 'all the words show');
        assert.equal(open.card, true, 'a card holds the words that run past the shape');
        assert.ok(await p.evaluate(`document.querySelector('.wb-sel-frame[data-bare]') !== null`), 'the selection outline gives way to the card');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!${byId('cut')}.hasAttribute('data-wb-open') && getComputedStyle(${text}).webkitLineClamp !== 'none'`, 5000));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('adds a picture chosen from Media in the tool bar', async () => {
      const p = await fresh();
      const picture = path.join(tmpDir('whiteboard-pick'), 'dot.png');
      fs.writeFileSync(picture, bytes);
      const imageItem = `[...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === 'Image')`;
      try {
        await p.cdp('Page.setInterceptFileChooserDialog', { enabled: true });
        await clickOn(p, `document.querySelector('[aria-label="Board tools"] [data-testid="wb-media"]')`);
        assert.ok(await p.waitFor(imageItem, 5000), 'with a mouse Media asks for a picture or a video');
        await clickOn(p, imageItem);
        assert.ok(await p.waitFor(`!(${imageItem})`, 5000), 'the menu closes');
        const before = (await p.evaluate('window.__openArtifactsWhiteboard.state()')).elements;
        const { result } = await p.cdp('Runtime.evaluate', { expression: `document.querySelector('input[type="file"]')` });
        await p.cdp('DOM.setFileInputFiles', { files: [picture], objectId: result.objectId });
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.state().elements === ${before + 1}`, 10000), 'the chosen file lands on the board');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('keeps an embed running when a link in it is clicked', async () => {
      const p = await fresh();
      try {
        assert.ok(await p.waitFor(`${byId('embed')}?.querySelector('iframe')`, 10000));
        await clickOn(p, `${byId('embed')}.querySelector('.wb-html-tab')`);
        assert.ok(await p.waitFor(`${byId('embed')}.hasAttribute('data-wb-live')`, 5000));
        const [left, top, width, height] = await p.evaluate(`(({ left, top, width, height }) => [left, top, width, height])(${byId('embed')}.querySelector('iframe').getBoundingClientRect())`);
        for (const shift of [false, true]) await p.click(left + width / 2, top + height / 2, { shift });
        await new Promise(resolve => setTimeout(resolve, 1500));
        assert.ok(await p.evaluate(`${byId('embed')}.querySelector('.wb-html-stopped') === null && ${byId('embed')}.querySelector('iframe') !== null`), 'the embed was not stopped');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('reads shortcut letters as typed on Latin layouts and by place on others', async () => {
      const p = await fresh();
      try {
        const mods = (await p.evaluate(`/Mac|iPhone|iPad/.test(navigator.platform)`)) ? 4 : 2;
        await selectOnly(p, 'other');
        await key(p, { key: 'q', code: 'KeyA', keyCode: 81, mods });
        await new Promise(resolve => setTimeout(resolve, 300));
        assert.deepEqual(await selection(p), ['other'], 'Q on a layout that puts it where A is selects nothing more');
        await key(p, { key: 'ф', code: 'KeyA', keyCode: 65, mods });
        assert.ok(await p.waitFor(`(({ selection, elements }) => elements > 1 && selection.length === elements)(window.__openArtifactsWhiteboard.state())`, 5000), 'the A key on a Cyrillic layout selects all');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('zooms with Z held: a click zooms in at the pointer, ⌥-click zooms out, a drag zooms to the box', async () => {
      const flag = 'open-artifacts-whiteboard-letter-keys';
      const p = await fresh();
      const camera = () => p.evaluate('window.__openArtifactsWhiteboard.state().camera');
      const sheet = `document.querySelector('[data-wb-zoom-sheet]')`;
      const zKey = type => p.cdp('Input.dispatchKeyEvent', { type, key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, ...(type === 'keyDown' ? { text: 'z' } : {}) });
      const mouse = (type, x, y, { alt = false, buttons = 0 } = {}) =>
        p.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1, modifiers: alt ? 1 : 0 });
      const clickAt = async (x, y, alt = false) => {
        await mouse('mouseMoved', x, y, { alt });
        await mouse('mousePressed', x, y, { alt, buttons: 1 });
        await mouse('mouseReleased', x, y, { alt });
      };
      try {
        // Off with single-letter keys off.
        await zKey('keyDown');
        await new Promise(resolve => setTimeout(resolve, 200));
        assert.equal(await p.evaluate(`Boolean(${sheet})`), false, 'Z laid the sheet with single-letter keys off');
        await zKey('keyUp');

        await p.evaluate(`localStorage.setItem(${JSON.stringify(flag)}, '1')`);
        await p.cdp('Page.navigate', { url: entry });
        assert.ok(await p.waitFor(`${byId('other')} && window.__openArtifactsWhiteboard?.state().camera.zoom > 0`, 10000));
        await new Promise(resolve => setTimeout(resolve, 300));
        await zKey('keyDown');
        assert.ok(await p.waitFor(`${sheet}?.getAttribute('data-wb-zoom-sheet') === 'in'`, 3000), 'holding Z laid no sheet');

        const at = [700, 450];
        const before = await camera();
        await clickAt(...at);
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.state().camera.zoom > ${before.zoom + 0.01}`, 3000), 'a click did not zoom in');
        const zoomedIn = await camera();
        const under = c => [c.x + at[0] / c.zoom, c.y + at[1] / c.zoom];
        for (const [a, b] of under(zoomedIn).map((v, i) => [v, under(before)[i]])) assert.ok(Math.abs(a - b) < 1, 'the point under the pointer moved');

        await clickAt(...at, true);
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.state().camera.zoom < ${zoomedIn.zoom - 0.01}`, 3000), '⌥-click did not zoom out');
        const zoomedOut = await camera();

        await mouse('mouseMoved', 600, 400);
        await mouse('mousePressed', 600, 400, { buttons: 1 });
        for (const [x, y] of [[620, 410], [660, 430], [700, 450]]) await mouse('mouseMoved', x, y, { buttons: 1 });
        assert.ok(await p.waitFor(`Boolean(document.querySelector('.wb-zoom-box'))`, 3000), 'no box drawn while dragging');
        await mouse('mouseReleased', 700, 450);
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.state().camera.zoom > ${zoomedOut.zoom * 3}`, 3000), `the drag did not zoom to its box: ${JSON.stringify(await camera())}`);

        await zKey('keyUp');
        assert.ok(await p.waitFor(`!${sheet}`, 3000), 'the sheet stayed after Z came up');
        assert.deepEqual(p.problems, []);
      } finally {
        await p.evaluate(`localStorage.removeItem(${JSON.stringify(flag)})`).catch(() => {});
        await p.close();
      }
    });

    it('leaves Escape to the input method while it composes', async () => {
      const p = await fresh();
      try {
        const search = `document.querySelector('[aria-label="Search stickers"]')`;
        await clickOn(p, `document.querySelector('[aria-label="Board tools"] button[aria-label="Stickers"]')`);
        assert.ok(await p.waitFor(search, 5000));
        await p.evaluate(`${search}.focus()`);
        await key(p, { key: 'Escape', code: 'Escape', keyCode: 229 });
        await new Promise(resolve => setTimeout(resolve, 300));
        assert.ok(await p.evaluate(`${search} !== null`), 'an Escape the input method takes leaves the panel open');
        await key(p, { key: 'Escape', code: 'Escape', keyCode: 27 });
        assert.ok(await p.waitFor(`!${search}`, 5000), 'a plain Escape closes it');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('puts focus on the first item of a context menu opened from the keyboard', async () => {
      const p = await fresh();
      const focusedItem = `document.activeElement?.getAttribute('role')?.startsWith('menuitem') === true`;
      try {
        await selectOnly(p, 'other');
        await key(p, { key: 'F10', code: 'F10', keyCode: 121, mods: 8 });
        assert.ok(await p.waitFor(`document.querySelector('[role="menu"]')`, 5000), 'Shift+F10 opens the menu');
        assert.ok(await p.waitFor(focusedItem, 2000), 'its first item has focus');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!document.querySelector('[role="menu"]')`, 5000));
        const more = `document.querySelector('button[aria-label="More actions"]')`;
        assert.equal(await p.evaluate(`${more} === null`), true, 'a screen with only a mouse has no More actions');
        // A touch screen has More actions: Enter on it opens the same menu, a click leaves the focus to Base UI.
        await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        assert.ok(await p.waitFor(`${more} !== null`, 5000), 'a touch screen has More actions');
        await p.evaluate(`${more}.focus()`);
        await p.press('Enter');
        assert.ok(await p.waitFor(`document.querySelector('[role="menu"]')`, 5000), 'Enter on More actions opens the menu');
        assert.ok(await p.waitFor(focusedItem, 2000), 'its first item has focus');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!document.querySelector('[role="menu"]')`, 5000));
        await clickOn(p, more);
        assert.ok(await p.waitFor(`document.querySelector('[role="menu"]')`, 5000));
        await new Promise(resolve => setTimeout(resolve, 200));
        assert.equal(await p.evaluate(focusedItem), false, 'a click leaves focus where Base UI puts it');
        assert.deepEqual(p.problems, []);
      } finally {
        await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
        await p.close();
      }
    });

    it('sets a pixel text size from Custom in the text size panel and shows it on the button', async () => {
      const p = await fresh();
      const sizeButton = `document.querySelector('button[aria-label^="Text style: "]')`;
      const row = `document.querySelector('[data-custom-size]')`;
      const search = `document.querySelector('input[aria-label="Type a size"]')`;
      const custom = `document.querySelector('input[aria-label="Custom text size"]')`;
      const stored = () => JSON.parse(fs.readFileSync(path.join(board, 'db/elements/under.json'), 'utf8')).size;
      const typeASize = async size => {
        await clickOn(p, sizeButton, 'the text size button');
        assert.ok(await p.waitFor(row, 3000), 'the panel has a Custom row');
        await clickOn(p, row, 'the Custom row');
        assert.ok(await p.waitFor(`document.activeElement === ${search}`, 3000), 'it opens Type a size');
        await p.type(size);
        await p.press('Enter');
        assert.ok(await p.waitFor(`!${search} && !${row}`, 3000), 'Enter closes the panels');
      };
      try {
        await selectOnly(p, 'under');
        await clickOn(p, sizeButton, 'the text size button');
        assert.ok(await p.waitFor(row, 3000), 'the panel has a Custom row');
        await p.press('Escape');
        await typeASize('31');
        assert.ok(await p.waitFor(`${sizeButton}?.getAttribute('aria-label') === 'Text style: Sans 31'`, 3000), await p.evaluate(`${sizeButton}?.getAttribute('aria-label') ?? ''`));
        assert.ok(await p.waitFor("document.querySelector('.wb-announcer')?.textContent === 'Text size 31 pixels'", 3000),
          await p.evaluate("document.querySelector('.wb-announcer')?.textContent ?? ''"));
        assert.equal(await p.evaluate(`getComputedStyle(${byId('under')}.querySelector('.wb-shape-label')).fontSize`), '31px');
        for (let i = 0; i < 50 && stored() !== 31; i++) await new Promise(resolve => setTimeout(resolve, 100));
        assert.equal(stored(), 31, 'the pixel size is saved');

        // A size past the range is held at its end: typed in the Custom field, as on a touch screen.
        await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
        await clickOn(p, sizeButton, 'the text size button');
        assert.ok(await p.waitFor(custom, 3000), 'with touch the Custom row holds a field');
        await clickOn(p, custom, 'the Custom field');
        await p.evaluate(`${custom}.select()`);
        await p.type('500');
        await p.press('Enter');
        assert.ok(await p.waitFor(`${sizeButton}?.getAttribute('aria-label') === 'Text style: Sans 400'`, 3000), await p.evaluate(`${sizeButton}?.getAttribute('aria-label') ?? ''`));
        for (let i = 0; i < 50 && stored() !== 400; i++) await new Promise(resolve => setTimeout(resolve, 100));
        assert.equal(stored(), 400);
        await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: false });

        // 16 is Body's size: it is stored by name, and the panel opened from the keyboard starts on it.
        await typeASize('16');
        assert.ok(await p.waitFor(`${sizeButton}?.getAttribute('aria-label') === 'Text style: Body 16'`, 3000));
        for (let i = 0; i < 50 && stored() !== 'body'; i++) await new Promise(resolve => setTimeout(resolve, 100));
        assert.equal(stored(), 'body');
        await p.evaluate(`${sizeButton}.focus()`);
        await p.press('ArrowDown');
        assert.ok(await p.waitFor(`document.activeElement?.matches('[data-size-item][aria-pressed="true"]') && document.activeElement.textContent.startsWith('Body')`, 3000), 'focus starts on the checked size');
        await p.press('Escape');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  // A key typed after a click goes into the clicked item; a locked one says so; snap to grid is a board-wide row.
  describe('typing in, locks and snapping', { skip: noBrowser }, () => {
    let board, entry;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const byId = id => `document.querySelector('#wb-${id}')`;
    const said = text => `[...document.querySelectorAll('[aria-live], [data-toast]')].some(node => node.textContent.includes(${JSON.stringify(text)}))`;
    const element = id => `window.__openArtifactsWhiteboard.elements(['${id}'])[0]`;

    before(async () => {
      board = tmpDir('whiteboard-type-in');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const els = {
        first: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 80, color: 'white', text: 'First' },
        second: { type: 'note', x: 260, y: 0, w: 180, h: 180, color: 'yellow', text: 'Second', tilt: 0 },
      };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Type in', order: Object.keys(els) }));
      for (const [id, el] of Object.entries(els)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const at = new URL(url);
      at.searchParams.set('open_artifacts_bench', '1');
      entry = at.href;
    });
    after(async () => { await run.run(['stop', board]); });

    it('types a key into a clicked shape, says a locked one is locked, and turns snap to grid on for everyone from the board menu', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(`${byId('first')} && ${byId('second')}`, 10000));
        const centre = await p.evaluate(`(() => { const r = ${byId('first')}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
        await p.click(...centre);
        assert.ok(await p.waitFor(`JSON.stringify(window.__openArtifactsWhiteboard.state().selection) === '["first"]'`, 5000), 'the click selects the shape');
        await p.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88, text: 'x' });
        await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88 });
        assert.ok(await p.waitFor(`document.activeElement?.isContentEditable === true`, 5000), 'the key opened the shape for typing');
        await p.press('Escape');
        assert.ok(await p.waitFor(`${element('first')}?.text === 'Firstx'`, 5000), `the key went in: ${await p.evaluate(`${element('first')}?.text`)}`);

        await p.press('l', { ...mod, shift: true });
        assert.ok(await p.waitFor(`${element('first')}?.locked === true`, 5000), 'the shape is locked');
        await p.press('Enter');
        assert.ok(await p.waitFor(said('Locked: unlock first'), 3000), 'Enter on a locked shape says it is locked');
        assert.equal(await p.evaluate(`document.activeElement?.isContentEditable === true`), false, 'a locked shape does not open');

        const spot = await p.evaluate(`(() => { const r = document.querySelector('[data-testid="board-surface"]').getBoundingClientRect(); return [r.x + r.width * 0.5, r.y + r.height * 0.8]; })()`);
        await p.rightClick(...spot);
        const row = `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.includes('Snap to grid for everyone'))`;
        assert.ok(await p.waitFor(row, 5000), 'the board menu has Snap to grid for everyone');
        assert.equal(await p.evaluate(`Boolean(${row}.querySelector('svg'))`), false, 'the row is not ticked yet');
        await p.evaluate(`${row}.click()`);
        assert.ok(await p.waitFor(said('Snap to grid is on for everyone'), 3000), 'turning it on is said');
        assert.ok(await p.waitFor(`document.querySelector('.wb-grid')?.hasAttribute('data-snaps') === true`, 3000), 'the grid shows it snaps');
        const grid = path.join(board, 'db/board/grid.json');
        for (let tries = 0; tries < 50 && !fs.existsSync(grid); tries++) await new Promise(resolve => setTimeout(resolve, 100));
        assert.deepEqual(JSON.parse(fs.readFileSync(grid, 'utf8')), { snap: true }, 'the setting is saved with the board');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('types nothing in after another key, selects what an undone delete brings back, snaps a dragged note to the grid, sizes a dragged text and scrolls at the edge', async () => {
      const p = await browser.load(entry, { ready });
      const selection = `JSON.stringify(window.__openArtifactsWhiteboard.state().selection)`;
      const centreOf = id => p.evaluate(`(() => { const r = ${byId(id)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      const surface = () => p.evaluate(`(() => { const r = document.querySelector('[data-testid="board-surface"]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
      try {
        assert.ok(await p.waitFor(`${byId('second')} && document.querySelector('.wb-grid')?.hasAttribute('data-snaps') === true`, 10000), 'the board opens with snap to grid on');
        await p.click(...await centreOf('second'));
        assert.ok(await p.waitFor(`${selection} === '["second"]'`, 5000), 'the click selects the note');
        await p.press('Tab');
        await p.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'y', code: 'KeyY', windowsVirtualKeyCode: 89, text: 'y' });
        await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'y', code: 'KeyY', windowsVirtualKeyCode: 89 });
        await new Promise(resolve => setTimeout(resolve, 300));
        assert.equal(await p.evaluate(`document.activeElement?.isContentEditable === true`), false, 'a key after Tab does not start typing');
        assert.equal(await p.evaluate(`${element('second')}?.text`), 'Second');
        await p.press('Escape');

        await p.click(...await centreOf('second'));
        assert.ok(await p.waitFor(`${selection} === '["second"]'`, 5000));
        // A click on the note while it is still selected opens it for typing: end that, keeping it selected.
        if (await p.evaluate(`document.activeElement?.isContentEditable === true`)) await p.press('Escape');
        assert.ok(await p.waitFor(`${selection} === '["second"]' && document.activeElement?.isContentEditable !== true`, 5000));
        await p.press('Delete');
        assert.ok(await p.waitFor(`!${byId('second')}`, 5000), 'Delete takes the note away');
        await p.press('z', mod);
        assert.ok(await p.waitFor(`${byId('second')} && ${selection} === '["second"]'`, 5000), `undoing the delete selects the note again: ${await p.evaluate(selection)}`);

        const from = await centreOf('second');
        await p.dragMouse(from, [from[0] + 37, from[1] + 211]);
        assert.ok(await p.waitFor(`${element('second')}?.y > 100`, 5000), 'the note moved');
        const moved = await p.evaluate(element('second'));
        assert.deepEqual([moved.x % 48, moved.y % 48], [0, 0], `the dragged note lands on the grid: ${moved.x}, ${moved.y}`);

        const area = await surface();
        await p.evaluate(`document.querySelector('[aria-label="Board tools"] button[aria-label="Text"]').click()`);
        const start = [area.x + area.w * 0.12, area.y + area.h * 0.85];
        await p.dragMouse(start, [start[0] + 240, start[1]]);
        assert.ok(await p.waitFor(`document.activeElement?.isContentEditable === true`, 5000), 'the dragged text opens for typing');
        await p.type('Wide');
        await p.press('Escape');
        const zoom = await p.evaluate(`window.__openArtifactsWhiteboard.state().camera.zoom`);
        const [textId] = JSON.parse(await p.evaluate(selection));
        const text = await p.evaluate(`window.__openArtifactsWhiteboard.elements(['${textId}'])[0]`);
        assert.equal(text?.type, 'text');
        assert.ok(Math.abs(text.wrap - 240 / zoom) <= 2 / zoom, `the drag set the wrap width: ${text?.wrap} at zoom ${zoom}`);

        const camera = await p.evaluate(`window.__openArtifactsWhiteboard.state().camera`);
        const [nx, ny] = await centreOf('second');
        await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: nx, y: ny, buttons: 0 });
        await p.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: nx, y: ny, button: 'left', buttons: 1, clickCount: 1 });
        for (let step = 1; step <= 8; step++) {
          await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: nx + ((area.x + area.w - 6 - nx) * step) / 8, y: ny, button: 'left', buttons: 1 });
        }
        await new Promise(resolve => setTimeout(resolve, 900));
        const scrolled = await p.evaluate(`window.__openArtifactsWhiteboard.state().camera`);
        await p.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: area.x + area.w - 6, y: ny, button: 'left', buttons: 0, clickCount: 1 });
        assert.notDeepEqual(scrolled, camera, 'holding the drag at the edge scrolls the board');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  // A selected arrow dragged by its line lets go of its items; a note typed taller rises over what it grows onto; Tidy up keeps rows.
  describe('arrows lifted, notes growing and tidy rows', { skip: noBrowser }, () => {
    let board, entry;
    const byId = id => `document.querySelector('#wb-${id}')`;
    const rectOf = (p, id) => p.evaluate(`(() => { const r = ${byId(id)}.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const stored = id => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', id + '.json'), 'utf8'));
    const order = () => JSON.parse(fs.readFileSync(path.join(board, 'db/board/meta.json'), 'utf8')).order;
    const selection = `JSON.stringify(window.__openArtifactsWhiteboard.state().selection)`;

    before(async () => {
      board = tmpDir('whiteboard-lift-grow-tidy');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const els = {
        l: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 100, h: 60, color: 'white', text: 'L' },
        r: { type: 'shape', kind: 'rect', x: 400, y: 0, w: 100, h: 60, color: 'white', text: 'R' },
        a: { type: 'arrow', from: 'l', to: 'r', head: 'end', dash: false, color: 'ink' },
        n: { type: 'note', x: 0, y: 200, w: 180, h: 180, color: 'yellow', text: 'Grow', tilt: 0 },
        s: { type: 'shape', kind: 'rect', x: 0, y: 400, w: 180, h: 120, color: 'blue', text: '' },
        t1: { type: 'shape', kind: 'rect', x: 600, y: 200, w: 100, h: 60, color: 'white', text: '1' },
        t2: { type: 'shape', kind: 'rect', x: 760, y: 208, w: 100, h: 60, color: 'white', text: '2' },
        t3: { type: 'shape', kind: 'rect', x: 900, y: 195, w: 100, h: 60, color: 'white', text: '3' },
        t4: { type: 'shape', kind: 'rect', x: 1080, y: 203, w: 100, h: 60, color: 'white', text: '4' },
      };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Lift, grow, tidy', order: Object.keys(els) }));
      for (const [id, el] of Object.entries(els)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const at = new URL(url);
      at.searchParams.set('open_artifacts_bench', '1');
      entry = at.href;
    });
    after(async () => { await run.run(['stop', board]); });

    it('moves a selected arrow whole by its line, letting go of its items, as one undo step', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(`${byId('l')} && ${byId('r')}`, 10000));
        const [l, r] = [await rectOf(p, 'l'), await rectOf(p, 'r')];
        const on = [l.x + l.w + (r.x - l.x - l.w) * 0.25, l.y + l.h / 2];
        await p.click(...on);
        assert.ok(await p.waitFor(`${selection} === '["a"]'`, 5000), 'a click on the line selects the arrow');
        await new Promise(done => setTimeout(done, 600)); // not a double click
        await p.dragMouse(on, [on[0], on[1] - 120]);
        const loose = () => { const a = stored('a'); return Array.isArray(a.from) && Array.isArray(a.to); };
        assert.ok(await until(loose), `the arrow let go of both items: ${JSON.stringify(stored('a'))}`);
        const moved = stored('a');
        assert.ok(moved.from[1] < 0 && moved.to[1] < 0, 'it moved up whole');
        await p.press('z', process.platform === 'darwin' ? { meta: true } : { ctrl: true });
        assert.ok(await until(() => stored('a').from === 'l' && stored('a').to === 'r'), 'one undo joins it to its items again');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('lifts a note typed taller over the shape it grows onto', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(`${byId('n')} && ${byId('s')}`, 10000));
        assert.ok(order().indexOf('n') < order().indexOf('s'), 'the shape starts over the note');
        const n = await rectOf(p, 'n');
        await p.click(n.x + n.w / 2, n.y + 30);
        assert.ok(await p.waitFor(`${selection} === '["n"]'`, 5000));
        await p.press('Enter');
        assert.ok(await p.waitFor(`document.activeElement?.isContentEditable === true`, 5000), 'Return opens the note for typing');
        await p.press('End', process.platform === 'darwin' ? { meta: true } : { ctrl: true });
        for (let line = 0; line < 14; line++) { await p.press('Enter'); await p.type('more'); }
        assert.ok(await p.waitFor(`${byId('n')}.hasAttribute('data-wb-rising')`, 5000), 'while typed into, the note is drawn over the shape it grew onto');
        await p.press('Escape');
        assert.ok(await until(() => order().indexOf('n') > order().indexOf('s')), `the note rose over the shape: ${order()}`);
        assert.ok(await p.waitFor(`!${byId('n')}.hasAttribute('data-wb-rising')`, 5000), 'no longer drawn as rising once typing ends');
        await p.press('z', process.platform === 'darwin' ? { meta: true } : { ctrl: true });
        assert.ok(await until(() => order().indexOf('n') < order().indexOf('s') && stored('n').text === 'Grow'), `one undo takes back the typing and the rise: ${order()}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('tidies a row of items into one row, in their order', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(`${byId('t4')}`, 10000));
        const first = await rectOf(p, 't1');
        await p.click(first.x + first.w / 2, first.y + first.h / 2);
        for (const id of ['t2', 't3', 't4']) {
          const box = await rectOf(p, id);
          await p.click(box.x + box.w / 2, box.y + box.h / 2, { shift: true });
        }
        assert.ok(await p.waitFor(`JSON.parse(${selection}).length === 4`, 5000), 'four items are selected');
        const last = await rectOf(p, 't4');
        await p.rightClick(last.x + last.w / 2, last.y + last.h / 2);
        const row = `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.includes('Tidy up'))`;
        assert.ok(await p.waitFor(row, 5000), 'the menu offers Tidy up');
        await p.evaluate(`${row}.click()`);
        const ys = () => ['t1', 't2', 't3', 't4'].map(id => stored(id).y);
        assert.ok(await until(() => new Set(ys()).size === 1), `one row: ${ys()}`);
        const xs = ['t1', 't2', 't3', 't4'].map(id => stored(id).x);
        assert.deepEqual(xs, [...xs].sort((a, b) => a - b), 'in their order along the row');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  describe('link checks and marks over several items', { skip: noBrowser }, () => {
    let board, entry;
    const byId = id => `document.querySelector('#wb-${id}')`;
    const rectOf = (p, id) => p.evaluate(`(() => { const r = ${byId(id)}.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const stored = id => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', id + '.json'), 'utf8'));
    const selection = `JSON.stringify(window.__openArtifactsWhiteboard.state().selection)`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const barButton = label => `document.querySelector('[data-wb-bar="selection"] button[aria-label="${label}"]')`;

    before(async () => {
      board = tmpDir('whiteboard-links-marks');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const els = {
        w: { type: 'note', x: 0, y: 0, w: 180, h: 180, color: 'yellow', text: 'Words', tilt: 0 },
        b1: { type: 'note', x: 300, y: 0, w: 180, h: 180, color: 'yellow', text: '**Bold**', tilt: 0 },
        b2: { type: 'note', x: 520, y: 0, w: 180, h: 180, color: 'yellow', text: 'Plain', tilt: 0 },
        half: { type: 'note', x: 300, y: 600, w: 180, h: 180, color: 'yellow', text: '**half** done', tilt: 0 },
        t: {
          type: 'table', x: 0, y: 300, head: true, color: 'white',
          cols: { c1: { at: 1, w: 140 }, c2: { at: 2, w: 120 } },
          rows: { r1: { at: 1, c1: 'Region', c2: 'Q1' }, r2: { at: 2, c1: 'North', c2: '' } },
        },
      };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Links and marks', order: Object.keys(els) }));
      for (const [id, el] of Object.entries(els)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const at = new URL(url);
      at.searchParams.set('open_artifacts_bench', '1');
      entry = at.href;
    });
    after(async () => { await run.run(['stop', board]); });

    it('keeps a link field holding no web address open, with the problem under it', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(byId('w'), 10000));
        const w = await rectOf(p, 'w');
        await p.click(w.x + w.w / 2, w.y + w.h / 2);
        assert.ok(await p.waitFor(`${selection} === '["w"]'`, 5000));
        await p.press('Enter');
        assert.ok(await p.waitFor(`document.activeElement?.isContentEditable === true`, 5000), 'Return opens the note for typing');
        await p.press('a', { ...mod, commands: ['selectAll'] });
        await p.press('k', mod);
        const field = `document.querySelector('input[aria-label="Link address"]')`;
        assert.ok(await p.waitFor(field, 5000), 'the link key opens the link field');
        await p.type('hello');
        assert.equal(await p.evaluate(`${field}?.value`), 'hello', 'typing goes into the field');
        await p.press('Enter');
        const hint = `document.getElementById(${field}?.getAttribute('aria-describedby') ?? '')?.textContent`;
        assert.ok(await p.waitFor(`${hint} === 'Enter a web address like https://example.com'`, 5000), `the problem shows under the field: ${await p.evaluate(hint)}`);
        assert.equal(await p.evaluate(`${field}?.getAttribute('aria-invalid')`), 'true');
        await p.evaluate(`${field}.select()`);
        await p.type('example.com');
        assert.equal(await p.evaluate(`${field}?.value`), 'example.com', 'the address is typed in');
        await p.press('Enter');
        assert.ok(await p.waitFor(`!${field}`, 5000), 'a web address closes the field');
        await p.press('Escape');
        assert.ok(await until(() => stored('w').text.includes('](https://example.com)')), `the words link to it: ${stored('w').text}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('bolds several notes unless all of them are bold already', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(`${byId('b1')} && ${byId('b2')}`, 10000));
        const [b1, b2] = [await rectOf(p, 'b1'), await rectOf(p, 'b2')];
        await p.click(b1.x + b1.w / 2, b1.y + b1.h / 2);
        await p.click(b2.x + b2.w / 2, b2.y + b2.h / 2, { shift: true });
        assert.ok(await p.waitFor(`JSON.parse(${selection}).length === 2`, 5000), 'both notes are selected');
        assert.ok(await p.waitFor(`${barButton('Bold')}?.getAttribute('aria-pressed') === 'false'`, 5000), 'Bold shows unpressed while one note is plain');
        await p.evaluate(`${barButton('Bold')}.click()`);
        assert.ok(await until(() => stored('b1').text === '**Bold**' && stored('b2').text === '**Plain**'), `both bold: ${stored('b1').text} / ${stored('b2').text}`);
        assert.ok(await p.waitFor(`${barButton('Bold')}?.getAttribute('aria-pressed') === 'true'`, 5000), 'then Bold shows pressed');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('bolds a typed selection that starts bold all over, keeping the selection', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(byId('half'), 10000));
        const box = await rectOf(p, 'half');
        await p.click(box.x + box.w / 2, box.y + box.h / 2);
        assert.ok(await p.waitFor(`${selection} === '["half"]'`, 5000));
        await p.press('Enter');
        assert.ok(await p.waitFor(`document.activeElement?.isContentEditable === true`, 5000));
        await p.press('a', { ...mod, commands: ['selectAll'] });
        await p.press('b', mod);
        const bolded = `[...document.activeElement.querySelectorAll('b,strong')].map(b => b.textContent).join('|')`;
        assert.ok(await p.waitFor(`${bolded}.replace('|', '') === 'half done'`, 5000), `all of it bold: ${await p.evaluate(bolded)}`);
        assert.equal(await p.evaluate(`document.getSelection().toString()`), 'half done', 'the selection is kept');
        await p.press('b', mod);
        assert.ok(await p.waitFor(`${bolded} === ''`, 5000), `then none of it: ${await p.evaluate(bolded)}`);
        await p.press('Escape');
        assert.ok(await until(() => stored('half').text === 'half done'), `stored: ${stored('half').text}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('bolds every cell with words of a selected table as one undo step', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(byId('t'), 10000));
        const t = await rectOf(p, 't');
        await p.click(t.x + t.w - 6, t.y + t.h - 6);
        assert.ok(await p.waitFor(`${selection} === '["t"]'`, 5000), `the table is selected: ${await p.evaluate(selection)}`);
        await p.press('b', mod);
        const cells = () => stored('t').rows;
        assert.ok(await until(() => cells().r1.c1 === '**Region**' && cells().r2.c1 === '**North**' && cells().r1.c2 === '**Q1**'), `cells: ${JSON.stringify(cells())}`);
        assert.ok(!cells().r2.c2, 'the empty cell stays empty');
        await p.press('z', mod);
        assert.ok(await until(() => cells().r1.c1 === 'Region' && cells().r2.c1 === 'North' && cells().r1.c2 === 'Q1'), `one undo takes it back: ${JSON.stringify(cells())}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  describe('undo while typing and links from typed addresses', { skip: noBrowser }, () => {
    let board, entry;
    const byId = id => `document.querySelector('#wb-${id}')`;
    const rectOf = (p, id) => p.evaluate(`(() => { const r = ${byId(id)}.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const stored = id => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', id + '.json'), 'utf8'));
    const selection = `JSON.stringify(window.__openArtifactsWhiteboard.state().selection)`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const heard = (p, text) => p.waitFor(`(document.querySelector('.wb-announcer')?.textContent ?? '').includes(${JSON.stringify(text)})`, 3000);
    const editing = `document.activeElement?.isContentEditable === true`;
    const editorHtml = `document.activeElement?.innerHTML ?? ''`;

    before(async () => {
      board = tmpDir('whiteboard-typing-undo-links');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const els = {
        s: { type: 'note', x: 0, y: 0, w: 180, h: 180, color: 'yellow', text: 'Plan', tilt: 0 },
        p: { type: 'note', x: 300, y: 0, w: 220, h: 180, color: 'yellow', text: 'read the docs', tilt: 0 },
        a: { type: 'note', x: 600, y: 0, w: 260, h: 180, color: 'yellow', text: '', tilt: 0 },
        l: { type: 'note', x: 0, y: 300, w: 220, h: 180, color: 'yellow', text: '[docs](https://old.example.com) here', tilt: 0 },
        c: { type: 'note', x: 300, y: 300, w: 260, h: 180, color: 'yellow', text: '', tilt: 0 },
        r: { type: 'note', x: 600, y: 300, w: 260, h: 180, color: 'yellow', text: '', tilt: 0 },
        u: { type: 'note', x: 0, y: 600, w: 220, h: 180, color: 'yellow', text: '', tilt: 0 },
      };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Typing undo and links', order: Object.keys(els) }));
      for (const [id, el] of Object.entries(els)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const at = new URL(url);
      at.searchParams.set('open_artifacts_bench', '1');
      entry = at.href;
    });
    after(async () => { await run.run(['stop', board]); });

    const paste = (p, text) => p.evaluate(`(() => { const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(text)}); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d })); })()`);

    const startTyping = async (p, id) => {
      assert.ok(await p.waitFor(byId(id), 10000));
      const r = await rectOf(p, id);
      await p.click(r.x + r.w / 2, r.y + r.h / 2);
      assert.ok(await p.waitFor(`${selection} === '["${id}"]'`, 5000));
      await p.press('Enter');
      assert.ok(await p.waitFor(editing, 5000), 'Return opens the note for typing');
    };

    it('takes back a size change made while typing with Command-Z, and brings it again', async () => {
      const p = await browser.load(entry, { ready });
      try {
        await startTyping(p, 's');
        const bits = (process.platform === 'darwin' ? 4 : 2) | 8;
        await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: '>', code: 'Period', windowsVirtualKeyCode: 190, modifiers: bits });
        await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: '>', code: 'Period', windowsVirtualKeyCode: 190, modifiers: bits });
        const size = "window.__openArtifactsWhiteboard.elements(['s'])[0]?.size ?? null";
        assert.ok(await p.waitFor(`${size} !== null`, 5000), 'the size steps up');
        const grown = await p.evaluate(size);
        await p.press('z', mod);
        assert.ok(await heard(p, 'Undone'), 'Command-Z says the change was taken back');
        assert.equal(await p.evaluate(size), null);
        assert.equal(await p.evaluate(editing), true, 'the note is still being typed in');
        await p.press('z', { ...mod, shift: true });
        assert.ok(await heard(p, 'Redone'));
        assert.equal(await p.evaluate(size), grown);
        assert.equal(await p.evaluate(`document.activeElement.textContent`), 'Plan');
        // Typed words come off first (the browser's undo); once they are back as the change left them, the change goes.
        await p.type('s');
        assert.ok(await p.waitFor(`document.activeElement.textContent === 'Plans'`, 3000));
        await p.press('z', { ...mod, commands: ['undo'] });
        assert.ok(await p.waitFor(`document.activeElement.textContent === 'Plan'`, 3000), 'the typing is undone first');
        assert.equal(await p.evaluate(size), grown, 'the size stays while the typing is undone');
        await p.press('z', { ...mod, commands: ['undo'] });
        assert.ok(await p.waitFor(`${size} === null`, 3000), 'then the size change is taken back');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!(${editing})`, 5000));
        // Undoing the board afterwards never brings back what was taken back while typing.
        for (let press = 0; press < 2; press++) {
          await p.press('z', mod);
          await new Promise(resolve => setTimeout(resolve, 300));
          assert.equal(await p.evaluate(size), null, `board undo ${press + 1} keeps the size taken back`);
        }
      } finally { await p.close(); }
    });

    it('links the selected words when a web address is pasted over them', async () => {
      const p = await browser.load(entry, { ready });
      try {
        await startTyping(p, 'p');
        await p.evaluate(`(() => { const t = document.activeElement.querySelector('div')?.firstChild ?? document.activeElement.firstChild; const r = document.createRange(); r.setStart(t, 9); r.setEnd(t, 13); const s = document.getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
        await p.evaluate(`(() => { const d = new DataTransfer(); d.setData('text/plain', ' https://example.com/docs '); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d })); })()`);
        assert.ok(await heard(p, 'Link added'));
        assert.ok(await p.waitFor(`document.activeElement.querySelector('a')?.textContent === 'docs'`, 3000), 'the words stay, as a link');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!(${editing})`, 5000));
        assert.ok(await until(() => stored('p').text === 'read the [docs](https://example.com/docs)'), `stored: ${stored('p').text}`);
      } finally { await p.close(); }
    });

    it('turns a typed web address into a link once a space follows it', async () => {
      const p = await browser.load(entry, { ready });
      try {
        await startTyping(p, 'a');
        await p.type('see https://example.com');
        assert.equal(await p.evaluate(`document.activeElement.querySelector('a') === null`), true, 'no link while the address is typed');
        await p.type(' ');
        assert.ok(await p.waitFor(`document.activeElement.querySelector('a')?.textContent === 'https://example.com'`, 3000), 'the space links it');
        // Undoing the link leaves the address as typed, with the caret after the space.
        await p.press('z', { ...mod, commands: ['undo'] });
        assert.ok(await p.waitFor(`document.activeElement.querySelector('a') === null`, 3000), 'undo takes the link off');
        assert.equal(await p.evaluate(`(() => { const s = document.getSelection(); const r = document.createRange(); r.selectNodeContents(document.activeElement); r.setEnd(s.anchorNode, s.anchorOffset); return s.isCollapsed && r.toString(); })()`), 'see https://example.com ');
        await p.press('z', { ...mod, shift: true, commands: ['redo'] });
        assert.ok(await p.waitFor(`document.activeElement.querySelector('a')?.textContent === 'https://example.com'`, 3000), 'redo links it again');
        await p.type('now');
        assert.ok(await p.waitFor(`document.activeElement.textContent.endsWith('https://example.com now')`, 3000), 'typing goes on after the link');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!(${editing})`, 5000));
        assert.ok(await until(() => stored('a').text === 'see [https://example.com](https://example.com) now'), `stored: ${stored('a').text}`);
      } finally { await p.close(); }
    });

    it('points a link at a web address pasted over words inside it', async () => {
      const p = await browser.load(entry, { ready });
      try {
        await startTyping(p, 'l');
        await p.evaluate(`(() => { const t = document.activeElement.querySelector('a').firstChild; const r = document.createRange(); r.setStart(t, 1); r.setEnd(t, 3); const s = document.getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
        await paste(p, 'https://example.com/new');
        assert.ok(await heard(p, 'Link changed'));
        await p.press('Escape');
        assert.ok(await p.waitFor(`!(${editing})`, 5000));
        assert.ok(await until(() => stored('l').text === '[docs](https://example.com/new) here'), `stored: ${stored('l').text}`);
      } finally { await p.close(); }
    });

    it('links a web address pasted on its own at the caret, and one typed before Return', async () => {
      const p = await browser.load(entry, { ready });
      try {
        await startTyping(p, 'c');
        await paste(p, 'https://example.net ');
        assert.ok(await p.waitFor(`document.activeElement.querySelector('a')?.textContent === 'https://example.net'`, 3000), 'the pasted address is linked');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!(${editing})`, 5000));
        await startTyping(p, 'r');
        await p.type('go https://example.org');
        await p.press('Enter');
        assert.ok(await p.waitFor(`document.activeElement.querySelector('a')?.textContent === 'https://example.org'`, 3000), 'Return links the typed address');
        await p.press('Escape');
        assert.ok(await until(() => stored('c').text.includes('[https://example.net](https://example.net)')), `stored: ${stored('c').text}`);
        assert.ok(await until(() => stored('r').text.startsWith('go [https://example.org](https://example.org)')), `stored: ${stored('r').text}`);
      } finally { await p.close(); }
    });

    it('undoes typing that started after a pause as a step of its own', async () => {
      const p = await browser.load(entry, { ready });
      try {
        await startTyping(p, 'u');
        await p.type('ab');
        await new Promise(resolve => setTimeout(resolve, 1400));
        await p.type('cd');
        assert.ok(await p.waitFor(`document.activeElement.textContent === 'abcd'`, 3000));
        await p.press('z', { ...mod, commands: ['undo'] });
        assert.ok(await p.waitFor(`document.activeElement.textContent === 'ab'`, 3000), `one undo takes back the words after the pause: ${await p.evaluate('document.activeElement.textContent')}`);
        await p.press('Escape');
      } finally { await p.close(); }
    });
  });

  describe('copying and cutting with arrows and locks', { skip: noBrowser }, () => {
    let board, entry;
    const byId = id => `document.querySelector('#wb-${id}')`;
    const centreOf = (p, id) => p.evaluate(`(() => { const r = ${byId(id)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    const saved = () => Object.fromEntries(fs.readdirSync(path.join(board, 'db/elements')).filter(f => f.endsWith('.json')).map(f => [f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(board, 'db/elements', f), 'utf8'))]));
    const selection = `JSON.stringify(window.__openArtifactsWhiteboard.state().selection)`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const surface = `document.querySelector('[data-testid="board-surface"]')`;
    // Arrows saved between notes with these words.
    const arrowsBetween = (from, to) => {
      const all = saved();
      return Object.values(all).filter(e => e.type === 'arrow' && all[e.from]?.text === from && all[e.to]?.text === to).length;
    };
    const notesSaying = text => Object.values(saved()).filter(e => e.type === 'note' && e.text === text).length;

    before(async () => {
      board = tmpDir('whiteboard-copy-arrows-locks');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const note = (x, y, text, extra = {}) => ({ type: 'note', x, y, w: 180, h: 180, color: 'yellow', text, tilt: 0, ...extra });
      const els = {
        a: note(0, 0, 'A'), b: note(300, 0, 'B'), c: note(600, 0, 'C'),
        ab: { type: 'arrow', from: 'a', to: 'b' }, bc: { type: 'arrow', from: 'b', to: 'c' },
        sec: { type: 'container', x: 0, y: 400, w: 800, h: 400, text: 'Keep' },
        k: note(50, 480, 'Locked', { locked: true }),
        st: { type: 'sticker', x: 100, y: 530, w: 48, h: 48, glyph: '👍' },
        n: note(400, 480, 'Free'),
        x: note(0, 1000, 'X'), y: note(300, 1000, 'Y'), xy: { type: 'arrow', from: 'x', to: 'y' },
        lk: note(600, 1000, 'Held', { locked: true }),
        pic: { type: 'image', x: 900, y: 0, w: 120, h: 120, src: 'data:image/svg+xml;base64,PHN2Zy8+', locked: true },
        plan: { type: 'container', x: 1200, y: 300, w: 500, h: 400, text: 'Plan', groups: ['grp'] },
        p1: note(1240, 380, '- ship [docs](https://example.com/docs)\n- test'),
        p0: note(1200, 0, 'Intro', { groups: ['grp'] }),
      };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Copy with arrows and locks', order: Object.keys(els) }));
      for (const [id, el] of Object.entries(els)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const at = new URL(url);
      at.searchParams.set('open_artifacts_bench', '1');
      entry = at.href;
    });
    after(async () => { await run.run(['stop', board]); });

    const pick = async (p, ...ids) => {
      await p.click(...await centreOf(p, ids[0]));
      for (const id of ids.slice(1)) await p.click(...await centreOf(p, id), { shift: true });
      assert.ok(await p.waitFor(`${selection} === ${JSON.stringify(JSON.stringify(ids))}`, 3000), `selected ${await p.evaluate(selection)}`);
    };
    const clipboardEvent = (p, type) => p.evaluate(`(() => { window.__d = window.__d ?? new DataTransfer(); document.dispatchEvent(new ClipboardEvent('${type}', { bubbles: true, cancelable: true, clipboardData: window.__d })); return true; })()`);

    it('copies and duplicates the arrows running between the copied items, not ones to items left out', async () => {
      const p = await browser.load(entry, { ready: byId('ab') });
      try {
        await pick(p, 'a', 'b');
        await clipboardEvent(p, 'copy');
        await clipboardEvent(p, 'paste');
        assert.ok(await until(() => arrowsBetween('A', 'B') === 2), `pasted arrows A→B: ${arrowsBetween('A', 'B')}`);
        await p.press('d', mod);
        assert.ok(await until(() => arrowsBetween('A', 'B') === 3), `duplicated arrows A→B: ${arrowsBetween('A', 'B')}`);
        // Option-drag (Alt-drag) one of the selected duplicates: the copy takes their arrow too, and the three copies are selected.
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.state().selection.length === 3`, 3000), `selected after Command-D: ${await p.evaluate(selection)}`);
        const dup = await p.evaluate(`window.__openArtifactsWhiteboard.elements(window.__openArtifactsWhiteboard.state().selection).find(e => e?.type === 'note')?.id`);
        const from = await centreOf(p, dup);
        await p.dragMouse(from, [from[0] + 40, from[1] + 260], { alt: true });
        assert.ok(await until(() => arrowsBetween('A', 'B') === 4), `dragged copies of arrows A→B: ${arrowsBetween('A', 'B')}`);
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.state().selection.length === 3`, 3000), `selected after the drag: ${await p.evaluate(selection)}`);
        assert.equal(arrowsBetween('B', 'C'), 1, 'an arrow to an item left out came along');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('leaves a locked note and the sticker on it when its section is deleted', async () => {
      const p = await browser.load(entry, { ready: byId('st') });
      try {
        await p.evaluate(`${surface}.focus(); location.hash = '#element=sec'; 1`);
        assert.ok(await p.waitFor(`${selection} === '["sec"]'`, 3000), `selected ${await p.evaluate(selection)}`);
        await p.press('Delete');
        assert.ok(await until(() => !saved().sec && !saved().n), 'the section and its free note were not deleted');
        assert.ok(saved().k && saved().st, `the locked note or its sticker went: ${Object.keys(saved())}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('cuts around a locked item and joins the hanging arrow again when the cut is pasted', async () => {
      const p = await browser.load(entry, { ready: byId('xy') });
      try {
        await pick(p, 'x', 'lk');
        await clipboardEvent(p, 'cut');
        assert.ok(await until(() => !saved().x && !saved().xy), 'the cut note and its arrow are still there');
        assert.ok(saved().lk, 'the locked note was cut');
        await clipboardEvent(p, 'paste');
        assert.ok(await until(() => notesSaying('X') === 1), 'the cut note was not pasted');
        assert.ok(await until(() => arrowsBetween('X', 'Y') === 1), 'the arrow to the cut note did not come back');
        assert.equal(notesSaying('Held'), 1, 'the locked note was copied with the cut');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('copies words in reading order with list marks and link addresses, and as paragraphs, titles and lists in the HTML', async () => {
      const p = await browser.load(entry, { ready: byId('p1') });
      try {
        await p.evaluate(`${surface}.focus(); location.hash = '#group=grp'; 1`);
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.state().selection.length === 2`, 3000), `selected ${await p.evaluate(selection)}`);
        const copied = await p.evaluate(`(() => { const d = new DataTransfer(); document.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: d })); return { text: d.getData('text/plain'), html: d.getData('text/html') }; })()`);
        assert.equal(copied.text, 'Intro\nPlan\n\u2022 ship docs (https://example.com/docs)\n\u2022 test');
        assert.ok(copied.html.endsWith('"><p>Intro</p><h2>Plan</h2><ul><li>ship <a href="https://example.com/docs">docs</a></li><li>test</li></ul></span>'), copied.html.slice(-200));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('pastes an address over a locked picture as its own item, leaving the picture unlinked', async () => {
      const p = await browser.load(entry, { ready: byId('pic') });
      try {
        await p.evaluate(`${surface}.focus(); location.hash = '#element=pic'; 1`);
        assert.ok(await p.waitFor(`${selection} === '["pic"]'`, 3000));
        const before = Object.keys(saved()).length;
        await p.evaluate(`(() => { const d = new DataTransfer(); d.setData('text/plain', 'https://example.com/pic'); document.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d })); })()`);
        assert.ok(await until(() => Object.keys(saved()).length === before + 1), 'the address was not pasted');
        assert.equal(saved().pic.href, undefined, 'the locked picture took the link');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  describe('find in page', { skip: noBrowser }, () => {
    let board, entry;
    const byId = id => `document.querySelector('#wb-${id}')`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const field = `document.querySelector('.wb-find-bar input')`;
    const count = `document.querySelector('.wb-find-bar [role="status"] [aria-hidden="true"]')?.textContent`;
    const camera = p => p.evaluate('window.__openArtifactsWhiteboard.state().camera');

    before(async () => {
      board = tmpDir('whiteboard-find');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const els = {
        near: { type: 'note', x: 0, y: 0, w: 220, h: 180, color: 'yellow', text: 'Alpha beta gamma', tilt: 0 },
        far: { type: 'note', x: 5000, y: 3000, w: 220, h: 180, color: 'peach', text: 'Distant beta', tilt: 0 },
      };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Find', order: Object.keys(els) }));
      for (const [id, el] of Object.entries(els)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const at = new URL(url);
      at.searchParams.set('open_artifacts_bench', '1');
      entry = at.href;
    });
    after(async () => { await run.run(['stop', board]); });

    it('opens over a selected word with it, starts at the note in view, and goes back into the note with the word selected on Escape', async () => {
      const p = await browser.load(entry, { ready: byId('near') });
      try {
        await p.evaluate(`window.__openArtifactsWhiteboard.setCamera({ x: -200, y: -200, zoom: 1 }); 1`);
        await new Promise(resolve => setTimeout(resolve, 100));
        const edit = `document.querySelector('#wb-near .wb-edit')`;
        const startEditing = async () => {
          await p.click(...await p.evaluate(`(() => { const r = ${byId('near')}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`));
          await p.press('Enter');
          assert.ok(await p.waitFor(`${edit} && document.activeElement === ${edit}`, 3000), 'Enter opens the note for typing');
          assert.ok(await p.evaluate(`(() => { const box = ${edit}; const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT); for (let t = texts.nextNode(); t; t = texts.nextNode()) { const at = t.nodeValue.indexOf('beta'); if (at >= 0) { getSelection().setBaseAndExtent(t, at, t, at + 4); return true; } } return false; })()`), 'the word is selected');
        };
        await startEditing();
        const before = await camera(p);
        await p.press('f', mod);
        assert.ok(await p.waitFor(`${field} && document.activeElement === ${field} && ${field}.value === 'beta'`, 3000), `the field starts with the selected word: ${await p.evaluate(`${field}?.value`)}`);
        assert.ok(await p.waitFor(`${count} === '1/2'`, 3000), `starts at the picked note in view: ${await p.evaluate(count)}`);
        assert.deepEqual(await camera(p), before, 'the note in view does not move the view');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!document.querySelector('.wb-find-bar') && document.activeElement === ${edit}`, 3000), 'Escape goes back into the note');
        assert.equal(await p.evaluate('getSelection().toString()'), 'beta', 'with the word selected again');

        // Pressing somewhere else while the bar is open: no way back into the text.
        await p.press('Escape');
        await startEditing();
        await p.press('f', mod);
        assert.ok(await p.waitFor(`document.activeElement === ${field}`, 3000));
        await p.evaluate(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); ${field}.focus(); 1`);
        await p.press('Escape');
        assert.ok(await p.waitFor(`!document.querySelector('.wb-find-bar')`, 3000));
        assert.equal(await p.evaluate(`!!${edit}`), false, 'the note is not opened again');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('puts a match out of view in the middle of it, ringed while too small to read', async () => {
      const p = await browser.load(entry, { ready: byId('near') });
      try {
        await p.evaluate(`window.__openArtifactsWhiteboard.setCamera({ x: -200, y: -200, zoom: 0.4 }); 1`);
        await new Promise(resolve => setTimeout(resolve, 100));
        await p.press('f', mod);
        assert.ok(await p.waitFor(`document.activeElement === ${field}`, 3000));
        await p.type('distant');
        assert.ok(await p.waitFor(`${count} === '1/1'`, 3000));
        assert.ok(await p.waitFor(`${byId('far')}.hasAttribute('data-wb-find-ring')`, 3000), 'the small match is ringed');
        const placed = await p.evaluate(`(() => { const s = document.querySelector('.wb-surface').getBoundingClientRect(); const r = ${byId('far')}.getBoundingClientRect(); return { dx: r.x + r.width / 2 - (s.x + s.width / 2), dy: r.y + r.height / 2 - (s.y + s.height / 2), ring: parseFloat(getComputedStyle(${byId('far')}).outlineWidth) }; })()`);
        assert.ok(Math.abs(placed.dx) < 40 && Math.abs(placed.dy) < 80, `the match is in the middle of the view: ${JSON.stringify(placed)}`);
        const { zoom } = await camera(p);
        assert.ok(Math.abs(placed.ring * zoom - 3) < 0.5, `the ring is 3px on screen: ${placed.ring} at ${zoom}`);
        await p.evaluate(`(() => { const c = window.__openArtifactsWhiteboard.state().camera; window.__openArtifactsWhiteboard.setCamera({ x: c.x, y: c.y, zoom: 1 }); })(); 1`);
        assert.ok(await p.waitFor(`!${byId('far')}.hasAttribute('data-wb-find-ring')`, 3000), 'readable again: no ring');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!document.querySelector('.wb-find-bar') && !document.querySelector('[data-wb-find-ring]')`, 3000));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('opens from Find in the zoom menu and gives the keyboard back to the zoom button', async () => {
      const p = await browser.load(entry, { ready: byId('near') });
      try {
        const zoomButton = `[...document.querySelectorAll('button')].find(b => /^Zoom /.test(b.getAttribute('aria-label') ?? ''))`;
        await p.click(...await p.evaluate(`(() => { const r = ${zoomButton}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`));
        const item = `[...document.querySelectorAll('[role="menuitem"]')].find(i => i.textContent.trim().startsWith('Find'))`;
        assert.ok(await p.waitFor(`!!${item}`, 3000), 'the zoom menu has Find');
        await p.click(...await p.evaluate(`(() => { const r = ${item}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`));
        assert.ok(await p.waitFor(`document.activeElement === ${field}`, 3000), 'Find opens the bar with the field focused');
        await new Promise(resolve => setTimeout(resolve, 300));
        assert.equal(await p.evaluate(`document.activeElement === ${field}`), true, 'the closing menu does not take the keyboard back');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!document.querySelector('.wb-find-bar') && document.activeElement === ${zoomButton}`, 3000), `the keyboard goes back to the zoom button: ${await p.evaluate('document.activeElement?.outerHTML.slice(0, 120)')}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  describe('pasting from other apps', { skip: noBrowser }, () => {
    let board, entry, fixed;
    const byId = id => `document.querySelector('#wb-${id}')`;
    const saved = () => Object.fromEntries(fs.readdirSync(path.join(board, 'db/elements')).filter(f => f.endsWith('.json')).map(f => [f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(board, 'db/elements', f), 'utf8'))]));
    const said = text => `[...document.querySelectorAll('[aria-live], [data-toast]')].some(node => node.textContent.includes(${JSON.stringify(text)}))`;
    const surface = `document.querySelector('[data-testid="board-surface"]')`;
    const count = `window.__openArtifactsWhiteboard.state().elements`;
    // A 1×1 PNG.
    const dotPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    // Dispatches a paste carrying these flavors (and a PNG file when `picture`) at the focused node.
    const pasteFlavors = (p, { text = '', html = '', own = '', picture = false }) => p.evaluate(`(() => {
      const d = new DataTransfer();
      if (${JSON.stringify(text)} !== '') d.setData('text/plain', ${JSON.stringify(text)});
      if (${JSON.stringify(own)} !== '') d.setData('application/x-whiteboard-text+markdown', ${JSON.stringify(own)});
      if (${JSON.stringify(html)} !== '') d.setData('text/html', ${JSON.stringify(html)});
      if (${picture}) d.items.add(new File([Uint8Array.from(atob('${dotPng}'), c => c.charCodeAt(0))], 'cat.png', { type: 'image/png' }));
      (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d }));
      return true;
    })()`);

    before(async () => {
      board = tmpDir('whiteboard-paste-from-apps');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const els = {
        // Pasted items land in the middle of the view, which is left empty.
        n: { type: 'note', x: 0, y: 0, w: 220, h: 180, color: 'yellow', text: 'start', tilt: 0 },
        m: { type: 'note', x: 300, y: 0, w: 220, h: 180, color: 'yellow', text: 'keep', tilt: 0 },
        s: { type: 'note', x: 600, y: 0, w: 220, h: 180, color: 'yellow', text: '', tilt: 0 },
        t: { type: 'note', x: 900, y: 0, w: 220, h: 180, color: 'yellow', text: 'keep', tilt: 0 },
        r: { type: 'note', x: 0, y: 300, w: 220, h: 180, color: 'yellow', text: '', tilt: 0 },
        q: { type: 'note', x: 900, y: 300, w: 220, h: 180, color: 'yellow', text: 'keep', tilt: 0 },
        u: { type: 'note', x: 0, y: 600, w: 220, h: 180, color: 'yellow', text: '', tilt: 0 },
        v: { type: 'note', x: 300, y: 600, w: 220, h: 180, color: 'yellow', text: '', tilt: 0 },
        w: { type: 'note', x: 600, y: 600, w: 220, h: 180, color: 'yellow', text: '', tilt: 0 },
        pg: { type: 'note', x: 900, y: 600, w: 220, h: 180, color: 'yellow', text: '', tilt: 0 },
      };
      fixed = Object.keys(els);
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Paste from other apps', order: Object.keys(els) }));
      fs.writeFileSync(path.join(board, 'db/board/pages.json'), JSON.stringify({ pages: { p1: { name: 'One', at: 1 }, p2: { name: 'Two', at: 2 } } }));
      for (const [id, el] of Object.entries(els)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const at = new URL(url);
      at.searchParams.set('open_artifacts_bench', '1');
      entry = at.href;
    });
    after(async () => { await run.run(['stop', board]); });

    const typeInto = async (p, id) => {
      const [x, y] = await p.evaluate(`(b => [b.left + b.width / 2, b.top + b.height / 2])(${byId(id)}.getBoundingClientRect())`);
      await p.click(x, y);
      await p.press('Enter');
      assert.ok(await p.waitFor(`document.activeElement?.isContentEditable === true`, 5000), 'Return opens the note for typing');
      await p.press('End', { ...(process.platform === 'darwin' ? { meta: true } : { ctrl: true }) });
    };

    it('says a paste brought nothing usable, and adds nothing', async () => {
      const p = await browser.load(entry, { ready: byId('n') });
      try {
        await p.evaluate(`${surface}.focus(); 1`);
        const before = await p.evaluate(count);
        await pasteFlavors(p, { html: '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b"><span>&nbsp;</span></b>' });
        assert.ok(await p.waitFor(said('That app didn’t share anything to paste. Try a screenshot instead.'), 3000), 'no notice');
        assert.equal(await p.evaluate(count), before);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('turns chat emoji pictures back into emoji when pasting words on the board', async () => {
      const p = await browser.load(entry, { ready: byId('n') });
      try {
        await p.evaluate(`${surface}.focus(); 1`);
        const before = await p.evaluate(`window.__openArtifactsWhiteboard.state().elements`);
        await pasteFlavors(p, { text: 'ship it :rocket:', html: '<span>ship it <img data-stringify-emoji=":rocket:" src="https://emoji.example/1f680.png" alt=":rocket:"></span>' });
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.state().elements === ${before + 1}`, 5000), 'the words were not pasted');
        const added = () => Object.entries(saved()).filter(([id]) => !fixed.includes(id)).map(([, e]) => e.text);
        assert.ok(await until(() => added().length === 1, 4000), 'not saved');
        assert.equal(added()[0], 'ship it \u{1f680}');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('adds a picture written into pasted HTML as a picture, with its description', async () => {
      const p = await browser.load(entry, { ready: byId('n') });
      try {
        await p.evaluate(`${surface}.focus(); 1`);
        // A 16×16 picture of many colors, well past the smallest one worth taking.
        const url = await p.evaluate(`(() => {
          const c = document.createElement('canvas');
          c.width = c.height = 16;
          const g = c.getContext('2d');
          for (let i = 0; i < 256; i++) { g.fillStyle = 'rgb(' + i + ',' + (i * 7) % 256 + ',' + (i * 13) % 256 + ')'; g.fillRect(i % 16, i >> 4, 1, 1); }
          return c.toDataURL('image/png');
        })()`);
        await pasteFlavors(p, { html: `<img src="${url}" alt="A tiny dot">` });
        const pictures = () => Object.values(saved()).filter(e => e.type === 'image');
        assert.ok(await until(() => pictures().length === 1, 6000), 'no picture was added');
        assert.equal(pictures()[0].alt, 'A tiny dot');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('keeps the formatting of words from another app in a note, and pastes a list alone mid-line as its words', async () => {
      const p = await browser.load(entry, { ready: byId('r') });
      try {
        await typeInto(p, 'r');
        await pasteFlavors(p, { text: 'Plan\nship\ntest', html: '<meta charset="utf-8"><p><b>Plan</b></p><ul><li>ship</li><li>test</li></ul>' });
        assert.ok(await p.waitFor(`document.activeElement.querySelectorAll('strong').length === 1 && document.activeElement.querySelectorAll('li').length === 2`, 3000), await p.evaluate(`document.activeElement.innerHTML`));
        await p.press('Escape');
        assert.ok(await until(() => saved().r?.text === '**Plan**\n- ship\n- test', 4000), JSON.stringify(saved().r?.text));
        await typeInto(p, 'q');
        await pasteFlavors(p, { text: 'a\nb', html: '<ul><li>a</li><li>b</li></ul>' });
        await p.press('Escape');
        assert.ok(await until(() => saved().q?.text === 'keepa\nb', 4000), JSON.stringify(saved().q?.text));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('pastes formatting with nothing to show inline as lines: lists, code as its words, and words sent in as stored text', async () => {
      const p = await browser.load(entry, { ready: byId('u') });
      try {
        await typeInto(p, 'u');
        await pasteFlavors(p, { text: 'a\nb', html: '<ul><li>a</li><li>b</li></ul>' });
        await p.press('Escape');
        assert.ok(await until(() => saved().u?.text === '- a\n- b', 4000), JSON.stringify(saved().u?.text));
        await typeInto(p, 's');
        await pasteFlavors(p, { text: 'x and y', own: '`x` and y' });
        await p.press('Escape');
        assert.ok(await until(() => saved().s?.text === 'x and y', 4000), JSON.stringify(saved().s?.text));
        await typeInto(p, 't');
        await pasteFlavors(p, { text: 'one', own: '- **one**' });
        await p.press('Escape');
        assert.ok(await until(() => saved().t?.text === 'keep**one**', 4000), JSON.stringify(saved().t?.text));
        await typeInto(p, 'v');
        await p.evaluate(`document.activeElement.dispatchEvent(new CustomEvent('wb-stored-words', { detail: '- c\\n- d' })), 1`);
        await p.press('Escape');
        assert.ok(await until(() => saved().v?.text === '- c\n- d', 4000), JSON.stringify(saved().v?.text));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('reads Markdown pasted as plain text in a note and on the board, and keeps words copied from a text here', async () => {
      const p = await browser.load(entry, { ready: byId('w') });
      try {
        await typeInto(p, 'w');
        await pasteFlavors(p, { text: '**bold** and [link](https://x.dev/)' });
        await p.press('Escape');
        assert.ok(await until(() => saved().w?.text === '**bold** and [link](https://x.dev/)', 4000), JSON.stringify(saved().w?.text));
        const itemsSaying = text => Object.values(saved()).filter(e => e.type === 'text' && e.text === text).length;
        await p.evaluate(`${surface}.focus(); 1`);
        await pasteFlavors(p, { text: '# Plan\n\n* **a** 2 * 3\n* b' });
        assert.ok(await until(() => itemsSaying('**Plan**\n- **a** 2 \\* 3\n- b') === 1, 4000), JSON.stringify(Object.values(saved()).map(e => e.text)));
        await p.evaluate(`${surface}.focus(); 1`);
        await pasteFlavors(p, { text: 'x y', own: '`x` **y**' });
        assert.ok(await until(() => itemsSaying('`x` **y**') === 1, 4000), JSON.stringify(Object.values(saved()).map(e => e.text)));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('pastes items copied from the board into text as their texts, and a link to a page as a mention of it', async () => {
      const p = await browser.load(entry, { ready: byId('pg') });
      try {
        const items = [{ type: 'note', x: 0, y: 0, w: 200, h: 120, color: 'yellow', text: 'See [@Two](#page-p2)' }];
        const encoded = Buffer.from(JSON.stringify({ openArtifacts: 1, kind: 'whiteboard-elements', data: items })).toString('base64');
        await typeInto(p, 'pg');
        await pasteFlavors(p, { text: 'See Two', html: `<span data-open-artifacts-object="${encoded}"><p>See <a href="#page-p2">Two</a></p></span>` });
        assert.ok(await p.waitFor(`document.activeElement.querySelector('a[data-href="#page-p2"]')?.textContent === '@Two'`, 3000), await p.evaluate(`document.activeElement.innerHTML`));
        // Clicking the mention would open its page: the second paste goes in while still typing.
        await pasteFlavors(p, { text: '#page-p2', html: '<b>#page-p2</b>' });
        await p.press('Escape');
        assert.ok(await until(() => /^See \[@Two\]\(#page-p2\)\s*\[@Two\]\(#page-p2\)$/.test(saved().pg?.text ?? ''), 4000), JSON.stringify(saved().pg?.text));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('keeps the formatting of words from another app on the board, and every character with ⇧⌘V', async () => {
      const p = await browser.load(entry, { ready: byId('n') });
      try {
        const itemsSaying = text => Object.values(saved()).filter(e => e.type === 'text' && e.text === text).length;
        await p.evaluate(`${surface}.focus(); 1`);
        await pasteFlavors(p, { text: 'Read the docs', html: '<p>Read the <a href="https://example.com/docs"><b>docs</b></a></p>' });
        assert.ok(await until(() => itemsSaying('Read the [docs](https://example.com/docs)') === 1, 4000), JSON.stringify(Object.values(saved()).map(e => e.text)));
        await p.evaluate(`${surface}.focus(); 1`);
        await p.press('v', { ...(process.platform === 'darwin' ? { meta: true } : { ctrl: true }), shift: true });
        await pasteFlavors(p, { text: '**not bold**\n- not a list' });
        assert.ok(await until(() => itemsSaying('\\*\\*not bold\\*\\*\n\\- not a list') === 1, 4000), JSON.stringify(Object.values(saved()).map(e => e.text)));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('puts pasted words at the pointer as a text item, a link to a page as its card, and leaves a blank paste alone', async () => {
      const p = await browser.load(entry, { ready: byId('n') });
      try {
        const ids = () => Object.keys(saved());
        const before = ids();
        // Between the notes, away from the middle of the view.
        const [x, y] = await p.evaluate(`(a => (b => [(a.right + b.left) / 2, (a.bottom + b.top) / 2])(${byId('q')}.getBoundingClientRect()))(${byId('m')}.getBoundingClientRect())`);
        await p.hover(x, y);
        await p.evaluate(`${surface}.focus(); 1`);
        await pasteFlavors(p, { text: 'Placed here' });
        assert.ok(await until(() => Object.values(saved()).some(e => e.type === 'text' && e.text === 'Placed here'), 4000), JSON.stringify(Object.values(saved()).map(e => [e.type, e.text])));
        const id = Object.entries(saved()).find(([, e]) => e.text === 'Placed here')[0];
        const box = await p.evaluate(`(b => [b.left, b.top, b.right, b.bottom])(${byId(id)}.getBoundingClientRect())`);
        assert.ok(box[0] - 40 <= x && x <= box[2] + 40 && box[1] - 40 <= y && y <= box[3] + 40, `${JSON.stringify(box)} is not at ${x}, ${y}`);
        await pasteFlavors(p, { text: '#page-p2' });
        assert.ok(await until(() => Object.values(saved()).some(e => e.type === 'link' && e.href === '#page-p2' && e.look === 'page'), 4000), JSON.stringify(Object.values(saved()).filter(e => e.type === 'link')));
        const count = ids().length;
        await pasteFlavors(p, { text: '  \n\t ' });
        await new Promise(resolve => setTimeout(resolve, 400));
        assert.equal(ids().length, count, 'a blank paste added an item');
        assert.equal(ids().length, before.length + 2);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('pastes another app’s table with its header, formatting and fills, a Markdown table as a table, and a copied list as words', async () => {
      const p = await browser.load(entry, { ready: byId('n') });
      try {
        const known = new Set(Object.keys(saved()));
        const added = type => Object.entries(saved()).filter(([id, e]) => !known.has(id) && e.type === type).map(([, e]) => e);
        const grid = t => {
          const cols = Object.keys(t.cols).sort((a, b) => (t.cols[a].at ?? 0) - (t.cols[b].at ?? 0));
          return Object.keys(t.rows).sort((a, b) => (t.rows[a].at ?? 0) - (t.rows[b].at ?? 0)).map(r => cols.map(c => t.rows[r][c] ?? ''));
        };
        await p.evaluate(`${surface}.focus(); 1`);
        await pasteFlavors(p, {
          text: 'Name\tLink\nAnn\tsite\nBo\tnone',
          html: '<meta charset="utf-8"><table><tr><th>Name</th><th>Link</th></tr><tr><td style="background-color:#ffeeaa"><b>Ann</b></td><td><a href="https://example.com/a">site</a></td></tr><tr><td>Bo</td><td style="background:#f8f8f8">none</td></tr></table>',
        });
        assert.ok(await until(() => added('table').length === 1, 4000), JSON.stringify(Object.values(saved()).map(e => e.type)));
        const [fromApp] = added('table');
        assert.deepEqual(grid(fromApp), [['Name', 'Link'], ['**Ann**', '[site](https://example.com/a)'], ['Bo', 'none']]);
        assert.equal(fromApp.head, true);
        assert.deepEqual(Object.values(fromApp.fills ?? {}).flatMap(row => Object.values(row)), ['#ffeeaa']);
        for (const [id, e] of Object.entries(saved())) if (e.type === 'table') known.add(id);
        await p.evaluate(`${surface}.focus(); 1`);
        await pasteFlavors(p, { text: '| Step | Owner |\n|---|---|\n| *Plan* | Ann |' });
        assert.ok(await until(() => added('table').length === 1, 4000), JSON.stringify(Object.values(saved()).map(e => e.type)));
        assert.deepEqual(grid(added('table')[0]), [['Step', 'Owner'], ['*Plan*', 'Ann']]);
        for (const [id, e] of Object.entries(saved())) if (e.type === 'table') known.add(id);
        await p.evaluate(`${surface}.focus(); 1`);
        await pasteFlavors(p, { text: '·\tFirst\n·\tSecond', html: '<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1">First</p><p class="MsoListParagraph" style="mso-list:l0 level1 lfo1">Second</p>' });
        assert.ok(await until(() => added('text').length === 1, 4000), JSON.stringify(Object.values(saved()).map(e => [e.type, e.text])));
        assert.equal(added('table').length, 0);
        // A copy from another kind of artifact pastes its words, as a table when they hold one.
        const encoded = Buffer.from(JSON.stringify({ openArtifacts: 1, kind: 'sheet-cells', data: { cells: 4 } })).toString('base64');
        await p.evaluate(`${surface}.focus(); 1`);
        await pasteFlavors(p, { text: "'=1+1\tB\nC\tD", html: `<span data-open-artifacts-object="${encoded}"><table><tr><td>'=1+1</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table></span>`, picture: true });
        assert.ok(await until(() => added('table').length === 1, 4000), JSON.stringify(Object.values(saved()).map(e => e.type)));
        assert.deepEqual(grid(added('table')[0]), [['=1+1', 'B'], ['C', 'D']]);
        assert.equal(added('image').length, 0);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('stacks words and tables pasted together as separate items, and pastes a table into a text as lines', async () => {
      const p = await browser.load(entry, { ready: byId('n') });
      try {
        const known = new Set(Object.keys(saved()));
        const added = () => Object.entries(saved()).filter(([id]) => !known.has(id)).map(([, e]) => e).sort((a, b) => a.y - b.y);
        await p.evaluate(`${surface}.focus(); 1`);
        await pasteFlavors(p, { text: '# Plan\n\n| Step | Owner |\n|---|---|\n| Ship | Ann |\n\nThen review.' });
        assert.ok(await until(() => added().length === 3, 4000), JSON.stringify(added().map(e => [e.type, e.text])));
        const [title, table, after] = added();
        assert.deepEqual([title.type, title.text, table.type, after.type, after.text], ['text', '**Plan**', 'table', 'text', 'Then review.']);
        assert.equal(new Set([title.x, table.x, after.x]).size, 1, 'the pieces share a left edge');
        for (const id of Object.keys(saved())) known.add(id);
        await p.evaluate(`${surface}.focus(); 1`);
        await pasteFlavors(p, {
          text: 'a b c d\nBetween\ne f g h',
          html: '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table><p><i>Between</i></p><table><tr><td>e</td><td>f</td></tr><tr><td>g</td><td>h</td></tr></table>',
        });
        assert.ok(await until(() => added().length === 3, 4000), JSON.stringify(added().map(e => [e.type, e.text])));
        assert.deepEqual(added().map(e => e.type === 'table' ? 'table' : e.text), ['table', '*Between*', 'table']);
        // As drawn: a long paragraph and a table with cells of several lines, each under the last, a gap apart.
        for (const id of Object.keys(saved())) known.add(id);
        const long = 'This paragraph runs on long enough to wrap over several lines once it is placed on the board. '.repeat(4).trim();
        await p.evaluate(`${surface}.focus(); 1`);
        await pasteFlavors(p, { text: `${long}\n\n| Step | Notes |\n|---|---|\n| One | first<br>second<br>third<br>fourth |\n\nDone.` });
        assert.ok(await until(() => added().length === 3, 4000), JSON.stringify(added().map(e => [e.type, e.text])));
        const ids = Object.entries(saved()).filter(([id]) => !known.has(id)).sort(([, a], [, b]) => a.y - b.y).map(([id]) => id);
        await p.waitFor(ids.map(id => `${byId(id)} !== null`).join(' && '), 4000);
        await new Promise(resolve => setTimeout(resolve, 300));
        const zoom = await p.evaluate('window.__openArtifactsWhiteboard.state().camera.zoom');
        const rects = await p.evaluate(`${JSON.stringify(ids)}.map(id => (r => [r.top, r.bottom])(document.querySelector('#wb-' + id).getBoundingClientRect()))`);
        for (let at = 1; at < rects.length; at++) {
          const gap = (rects[at][0] - rects[at - 1][1]) / zoom;
          assert.ok(gap >= 8 && gap <= 40, `gap ${gap} between pieces ${at - 1} and ${at}: ${JSON.stringify(rects)}`);
        }
        // Words copied from a text here paste as they are, pipes and all, as one item.
        for (const id of Object.keys(saved())) known.add(id);
        await p.evaluate(`${surface}.focus(); 1`);
        await pasteFlavors(p, { text: 'Kept\n\n| a | b |\n|---|---|\n| 1 | 2 |', own: 'Kept\n\n| a | b |\n|---|---|\n| 1 | 2 |' });
        assert.ok(await until(() => added().length === 1, 4000), JSON.stringify(added().map(e => [e.type, e.text])));
        assert.equal(added()[0].type, 'text');
        await typeInto(p, 'u');
        await pasteFlavors(p, { text: 'Intro\na\tb\nc\td', html: '<p><b>Intro</b></p><table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>' });
        // The note holds a list from an earlier paste: these lines come last, as its items.
        assert.ok(await until(() => /\*\*Intro\*\*\n(?:- )?a\tb\n(?:- )?c\td$/.test(saved().u?.text ?? ''), 4000), JSON.stringify(saved().u?.text));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('pastes stickies copied from another whiteboard app as a grid of yellow notes, unless pasted as plain text', async () => {
      const p = await browser.load(entry, { ready: byId('n') });
      try {
        const known = new Set(Object.keys(saved()));
        const added = () => Object.entries(saved()).filter(([id]) => !known.has(id)).map(([, e]) => e).sort((a, b) => a.x - b.x);
        const description = Buffer.from(JSON.stringify({ fileKey: 'k', pasteID: 7, dataType: 'scene', editorType: 'figjam', selectedNodeData: '1:2|7,1:3|7,1:4|7' })).toString('base64');
        const html = `<meta charset="utf-8"><span data-metadata="<!--(figmeta)${description}(/figmeta)-->"></span><span data-buffer="<!--(figma)ZmlnLWtpd2k=(/figma)-->"></span>`;
        await p.evaluate(`${surface}.focus(); 1`);
        await pasteFlavors(p, { text: 'Ideas\nRisks\nAsks', html });
        assert.ok(await until(() => added().length === 3, 4000), JSON.stringify(added().map(e => [e.type, e.text])));
        const notes = added();
        assert.deepEqual(notes.map(e => [e.type, e.text, e.color, e.size, e.tilt, e.w, e.h]), [
          ['note', 'Ideas', 'yellow', 'body', 0, 180, 180],
          ['note', 'Risks', 'yellow', 'body', 0, 180, 180],
          ['note', 'Asks', 'yellow', 'body', 0, 180, 180],
        ]);
        assert.deepEqual(notes.map(e => e.x - notes[0].x), [0, 204, 408]);
        assert.equal(new Set(notes.map(e => e.y)).size, 1, 'the stickies share a row');
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.state().selection.length === 3`, 2000), 'the stickies are selected');
        // Pasted as plain text, the same clipboard is a text.
        for (const id of Object.keys(saved())) known.add(id);
        await p.evaluate(`${surface}.focus(); 1`);
        await p.press('v', { ...(process.platform === 'darwin' ? { meta: true } : { ctrl: true }), shift: true });
        await pasteFlavors(p, { text: 'Ideas\nRisks\nAsks', html });
        assert.ok(await until(() => added().length === 1, 4000), JSON.stringify(added().map(e => [e.type, e.text])));
        assert.equal(added()[0].type, 'text');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it("keeps the Edit menu's Copy, Cut and Paste usable on picked items, and makes its Select all pick every item", async () => {
      const p = await browser.load(entry, { ready: byId('n') });
      try {
        const asks = (type) => p.evaluate(`(() => { const e = new Event('${type}', { bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e.defaultPrevented; })()`);
        const picked = () => p.evaluate('window.__openArtifactsWhiteboard.state().selection.length');
        await p.evaluate(`${surface}.focus(); 1`);
        assert.deepEqual([await asks('beforecopy'), await asks('beforecut'), await asks('beforepaste')], [false, false, true], 'nothing picked: only Paste');
        await p.evaluate(`location.hash = '#element=n'; 1`);
        assert.ok(await p.waitFor('window.__openArtifactsWhiteboard.state().selection[0] === "n"', 3000));
        assert.deepEqual([await asks('beforecopy'), await asks('beforecut')], [true, true], 'a picked item: Copy and Cut');
        await p.evaluate(`getSelection().selectAllChildren(document.querySelector('#wb-n')); 1`);
        assert.equal(await asks('beforecopy'), false, 'selected words on the page keep the browser\'s own Copy');
        await p.evaluate(`getSelection().removeAllRanges(); document.activeElement?.blur(); 1`);
        // Select all from the menu: a selectstart on the body that no key or pointer started.
        const taken = await p.evaluate(`(() => { const e = new Event('selectstart', { bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e.defaultPrevented; })()`);
        assert.equal(taken, true);
        const fromMenu = await picked();
        assert.ok(fromMenu > 1, `picked ${fromMenu}`);
        await p.press('Escape');
        await p.evaluate(`${surface}.focus(); 1`);
        await p.press('a', process.platform === 'darwin' ? { meta: true } : { ctrl: true });
        assert.ok(await until(async () => (await picked()) === fromMenu, 3000), 'the menu picked what the select-all key picks');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('closes the board menu on the paste key, and the paste lands where the menu was opened', async () => {
      const p = await browser.load(entry, { ready: byId('n') });
      try {
        const known = new Set(Object.keys(saved()));
        const added = () => Object.entries(saved()).filter(([id]) => !known.has(id)).map(([, e]) => e);
        const spot = await p.evaluate(`(() => { const r = ${surface}.getBoundingClientRect(); return [Math.round(r.left + r.width * 0.25), Math.round(r.top + r.height * 0.75)]; })()`);
        const spotOnBoard = await p.evaluate(`(() => { const c = window.__openArtifactsWhiteboard.state().camera; const r = ${surface}.getBoundingClientRect(); return { x: (${spot[0]} - r.left) / c.zoom + c.x, y: (${spot[1]} - r.top) / c.zoom + c.y }; })()`);
        await p.rightClick(...spot);
        assert.ok(await p.waitFor(`document.querySelector('[role="menu"]') !== null`, 3000), 'the board menu opened');
        // The pointer rests on the menu, off the board, when the key is pressed.
        const row = await p.evaluate(`(() => { const r = document.querySelector('[role="menu"] [role^="menuitem"]:last-of-type').getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`);
        await p.hover(...row);
        // The browser's own paste of its clipboard is kept out; a paste of known words follows the key.
        await p.evaluate(`window.addEventListener('paste', (e) => { if (e.isTrusted) { e.stopImmediatePropagation(); e.preventDefault(); } }, { capture: true, once: true }); 1`);
        await p.press('v', process.platform === 'darwin' ? { meta: true } : { ctrl: true });
        assert.ok(await p.waitFor(`document.querySelector('[role="menu"]') === null`, 3000), 'the menu closed');
        assert.equal(await p.evaluate(`document.activeElement?.classList.contains('wb-surface') === true`), true, 'the board has the focus back');
        await pasteFlavors(p, { text: 'From the menu' });
        assert.ok(await until(() => added().length === 1, 4000), JSON.stringify(added().map(e => [e.type, e.text])));
        const [item] = added();
        assert.equal(item.text, 'From the menu');
        assert.ok(Math.abs(item.x - spotOnBoard.x) < 260 && Math.abs(item.y - spotOnBoard.y) < 160, `pasted at ${item.x},${item.y}, the menu was at ${JSON.stringify(spotOnBoard)}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('pastes a screenshot at the pointer, the next a step further, and beside the picked picture once the pointer leaves the board', async () => {
      const p = await browser.load(entry, { ready: byId('n') });
      const camera = await p.evaluate(`window.__openArtifactsWhiteboard.state().camera`);
      try {
        // An empty stretch of the board, away from what the other tests paste.
        await p.evaluate(`window.__openArtifactsWhiteboard.setCamera({ x: 20000, y: 20000, zoom: 1 }); 1`);
        const known = new Set(Object.keys(saved()));
        const pictures = () => Object.entries(saved()).filter(([id, e]) => !known.has(id) && e.type === 'image');
        const spot = await p.evaluate(`(() => { const r = ${surface}.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`);
        const view = await p.evaluate(`(() => { const c = window.__openArtifactsWhiteboard.state().camera; const r = ${surface}.getBoundingClientRect(); return { x: (${spot[0]} - r.left) / c.zoom + c.x, y: (${spot[1]} - r.top) / c.zoom + c.y, step: Math.max(24, Math.round(24 / c.zoom)) }; })()`);
        await p.hover(...spot);
        await p.evaluate(`${surface}.focus(); 1`);
        const pasteAnother = async () => {
          const before = new Set(pictures().map(([id]) => id));
          await pasteFlavors(p, { picture: true });
          assert.ok(await until(() => pictures().length === before.size + 1, 6000), 'the picture was not added');
          return pictures().find(([id]) => !before.has(id))[1];
        };
        const first = await pasteAnother();
        assert.ok(Math.abs(first.x + first.w / 2 - view.x) <= 1 && Math.abs(first.y + first.h / 2 - view.y) <= 1, `first at ${first.x},${first.y}, the pointer at ${view.x},${view.y}`);
        const second = await pasteAnother();
        assert.deepEqual([second.x - first.x, second.y - first.y], [view.step, view.step], 'the second paste steps off the first');
        await p.evaluate(`${surface}.dispatchEvent(new PointerEvent('pointerleave')); 1`);
        const third = await pasteAnother();
        assert.deepEqual([third.x - second.x, third.y], [second.w + 40, second.y], 'with no pointer, it goes right of the picked picture, tops lined up, 40 apart');
        // Taken back, so the board the other tests open is as it was.
        const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
        for (let undo = 0; undo < 3; undo += 1) await p.press('z', mod);
        assert.ok(await until(() => pictures().length === 0, 4000), 'the pastes were not undone');
        assert.deepEqual(p.problems, []);
      } finally {
        await p.evaluate(`window.__openArtifactsWhiteboard.setCamera(${JSON.stringify(camera)}); 1`);
        await new Promise((resolve) => setTimeout(resolve, 400));
        await p.close();
      }
    });

    it('places a note with Enter where there is room: in the middle of the view, then beside the picked note, tops lined up', async () => {
      const p = await browser.load(entry, { ready: byId('n') });
      const camera = await p.evaluate(`window.__openArtifactsWhiteboard.state().camera`);
      try {
        await p.evaluate(`window.__openArtifactsWhiteboard.setCamera({ x: 20000, y: 20000, zoom: 1 }); 1`);
        const known = new Set(Object.keys(saved()));
        const notes = () => Object.entries(saved()).filter(([id, e]) => !known.has(id) && e.type === 'note');
        const middle = await p.evaluate(`(() => { const c = window.__openArtifactsWhiteboard.state().camera; const r = ${surface}.getBoundingClientRect(); return { x: c.x + r.width / 2 / c.zoom, y: c.y + r.height / 2 / c.zoom }; })()`);
        const enterWithNoteTool = async () => {
          const before = new Set(notes().map(([id]) => id));
          await p.evaluate(`document.querySelector('[aria-label="Board tools"] button[aria-label="Note"]').click(); ${surface}.focus(); 1`);
          await p.press('Enter');
          assert.ok(await until(() => notes().length === before.size + 1, 4000), 'Enter did not add a note');
          await p.press('Escape');
          return notes().find(([id]) => !before.has(id))[1];
        };
        const first = await enterWithNoteTool();
        // Near the middle of the view (between the bars), which is empty here.
        assert.ok(Math.abs(first.x + first.w / 2 - middle.x) < 80 && Math.abs(first.y + first.h / 2 - middle.y) < 80, `first at ${first.x},${first.y}, the middle at ${middle.x},${middle.y}`);
        const second = await enterWithNoteTool();
        assert.equal(second.y, first.y, 'tops lined up');
        assert.ok(Math.abs(second.x - (first.x + first.w + 40)) <= 12, `second at ${second.x}, expected right of the first at ${first.x + first.w + 40}`);
        const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
        for (let undo = 0; undo < 6 && notes().length > 0; undo += 1) {
          await p.press('z', mod);
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
        assert.equal(notes().length, 0, 'the notes were not undone');
        assert.deepEqual(p.problems, []);
      } finally {
        await p.evaluate(`window.__openArtifactsWhiteboard.setCamera(${JSON.stringify(camera)}); 1`);
        await new Promise((resolve) => setTimeout(resolve, 400));
        await p.close();
      }
    });

    it('keeps the description of a picture copied from a page', async () => {
      const p = await browser.load(entry, { ready: byId('n') });
      try {
        await p.evaluate(`${surface}.focus(); 1`);
        const described = () => Object.values(saved()).filter(e => e.type === 'image' && e.alt === 'A cat on a mat').length;
        await pasteFlavors(p, { text: 'https://example.com/cat.png', html: '<meta charset="utf-8"><img src="https://example.com/cat.png" alt="A cat on a mat">', picture: true });
        assert.ok(await until(() => described() === 1, 6000), `pictures: ${JSON.stringify(Object.values(saved()).filter(e => e.type === 'image').map(e => e.alt))}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('pastes only the words with ⇧⌘V in a text field, tidies other apps’ pastes there, and puts a pasted picture on the board', async () => {
      const p = await browser.load(entry, { ready: byId('m') });
      try {
        await typeInto(p, 'm');
        const pasteFormatted = () => p.evaluate(`(() => {
          const d = new DataTransfer();
          d.setData('text/plain', 'bold words');
          d.setData('application/x-whiteboard-text+markdown', '**bold words**');
          document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d }));
          return true;
        })()`);
        const boldWords = `[...document.activeElement.querySelectorAll('b, strong')].map(e => e.textContent).join('|')`;
        const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
        await p.press('v', { ...mod, shift: true });
        await pasteFormatted();
        assert.ok(await p.waitFor(`document.activeElement.textContent.endsWith('bold words')`, 3000), await p.evaluate(`document.activeElement.innerHTML`));
        assert.equal(await p.evaluate(boldWords), '', 'the words pasted with ⇧⌘V came with their formatting');
        // The same clipboard pasted with ⌘V keeps its formatting.
        await p.press('v', mod);
        await pasteFormatted();
        assert.ok(await p.waitFor(`${boldWords} === 'bold words'`, 3000), `a paste with ⌘V lost the formatting: ${await p.evaluate(`document.activeElement.innerHTML`)}`);
        await pasteFlavors(p, { text: ' go :rocket:', html: '<span> go <img data-stringify-emoji=":rocket:" src="https://emoji.example/1f680.png"></span>' });
        assert.ok(await p.waitFor(`document.activeElement.textContent.endsWith('go \u{1f680}')`, 3000), `the emoji was not tidied: ${await p.evaluate(`document.activeElement.textContent`)}`);
        const pictures = () => Object.values(saved()).filter(e => e.type === 'image').length;
        const before = pictures();
        await pasteFlavors(p, { text: 'cat.png', picture: true });
        assert.ok(await until(() => pictures() === before + 1, 6000), 'the picture did not go on the board');
        assert.ok(!(await p.evaluate(`document.querySelector('#wb-m').textContent.includes('cat.png')`)), 'the file name was typed');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  describe('drawing layers', { skip: noBrowser }, () => {
    let board, boardUrl;
    const file = () => path.join(board, 'db/elements/scene.json');
    const svgOf = () => {
      const src = JSON.parse(fs.readFileSync(file())).src;
      const comma = src.indexOf(',');
      return src.slice(0, comma).endsWith(';base64') ? Buffer.from(src.slice(comma + 1), 'base64').toString() : decodeURIComponent(src.slice(comma + 1));
    };
    const layers = () => [...svgOf().matchAll(/<g\b[^>]*?\bid=["']([^"']+)/g)].map(m => m[1]);
    const heard = (p, text) => p.waitFor(`(document.querySelector('.wb-announcer')?.textContent ?? '').includes(${JSON.stringify(text)})`, 3000);
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };

    const SCENE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 240">'
      + '<g id="sky_wash"><rect width="400" height="240" fill="#bfdbfe" fill-opacity=".5"/></g>'
      + '<g id="green-hill"><path d="M0 240 L0 120 Q200 20 400 120 L400 240 Z" fill="#16a34a"/></g>'
      + '<g id="sun"><circle cx="300" cy="80" r="30" fill="#facc15"/></g></svg>';
    const writeScene = (dir, svg) => fs.writeFileSync(path.join(dir, 'db/elements/scene.json'), JSON.stringify({ type: 'image', x: 0, y: 0, w: 400, h: 240, style: 'watercolor', src: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') }));
    const openScene = async (name) => {
      const dir = tmpDir(name);
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
      fs.writeFileSync(path.join(dir, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Layers', order: ['scene'] }));
      writeScene(dir, SCENE_SVG);
      const { url } = await run.json(['open', dir, '--type', 'whiteboard', '--json']);
      return { dir, url };
    };
    /** Opens the scene and picks its sun with a double-click. */
    const pickSun = async (url) => {
      const p = await browser.load(url, { ready });
      const img = "document.querySelector('[data-wb-id=\"scene\"] img')";
      assert.ok(await p.waitFor(`${img}?.src.startsWith('blob:') && ${img}.naturalWidth > 0`, 15000), 'the watercolor look is painted');
      const r = await p.evaluate(`(() => {const r = document.querySelector('[data-wb-id="scene"]').getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height};})()`);
      await p.clickTimes(r.x + (300 * r.w) / 400, r.y + (80 * r.h) / 240, 2);
      assert.ok(await p.waitFor("document.querySelector('[data-wb-layer-frame]')", 3000), 'the sun is picked');
      return { p, img };
    };
    const center = (p, selector) => p.evaluate(`(() => {const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];})()`);

    before(async () => {
      ({ dir: board, url: boardUrl } = await openScene('whiteboard-layers'));
    });
    after(async () => { await run?.run(['stop', board]); });

    it('picks a layer with a double-click, moves and hides it, keeps the painting meanwhile, and undoes each', async () => {
      const p = await browser.load(boardUrl, { ready });
      const img = "document.querySelector('[data-wb-id=\"scene\"] img')";
      try {
        assert.ok(await p.waitFor(`${img}?.src.startsWith('blob:') && ${img}.naturalWidth > 0`, 15000), 'the watercolor look is painted');
        const r = await p.evaluate(`(() => {const r = document.querySelector('[data-wb-id="scene"]').getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height};})()`);
        const sun = [r.x + (300 * r.w) / 400, r.y + (80 * r.h) / 240];
        await p.clickTimes(...sun, 2);
        assert.ok(await p.waitFor("document.querySelector('[data-wb-layer-frame]')", 3000), 'the picked layer is framed');
        assert.ok(await heard(p, 'Sun\u2069, layer 3 of 3, selected'), 'the picked layer is announced');
        assert.equal(await p.evaluate("document.querySelector('[data-wb-layer-name]')?.getAttribute('aria-label')"), 'Layer: \u2068Sun\u2069');
        assert.equal(await p.evaluate("document.querySelectorAll('.wb-handle:not(.wb-layer-handle), .wb-turn-knob').length"), 0, 'no drawing handles on a picked layer');
        assert.equal(await p.evaluate("document.querySelectorAll('.wb-layer-handle').length"), 4, 'the picked layer has its corner handles');

        await p.evaluate(`(() => {
          const node = ${img};
          window.__flat = [];
          new MutationObserver(() => { if (!node.src.startsWith('blob:')) window.__flat.push(node.src.slice(0, 30)); }).observe(node, { attributes: true, attributeFilter: ['src'] });
          window.__firstPaint = node.src;
        })()`);
        const backward = await p.evaluate(`(() => {const r = document.querySelector('[data-wb-layer-action="backward"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];})()`);
        await p.click(...backward);
        assert.ok(await until(() => layers().join() === 'sky_wash,sun,green-hill'), `saved order ${layers()}`);
        assert.ok(await p.waitFor(`${img}.src !== window.__firstPaint && ${img}.src.startsWith('blob:')`, 15000), 'the new painting arrives');
        assert.deepEqual(await p.evaluate('window.__flat'), [], 'the old painting shows until the new one is ready');
        assert.ok(await p.waitFor("document.querySelector('[data-wb-layer-frame]')", 3000), 'the moved layer stays picked');

        await p.press('z', mod);
        assert.ok(await until(() => layers().join() === 'sky_wash,green-hill,sun'), `undone order ${layers()}`);

        await p.evaluate('document.activeElement?.blur()');
        await p.press('Escape');
        assert.ok(await p.waitFor("!document.querySelector('[data-wb-layer-frame]') && !!document.querySelector('.wb-sel-frame')", 3000), 'the whole drawing stays selected');
        assert.ok(await heard(p, 'Whole drawing selected'));

        await p.press('Enter');
        assert.ok(await p.waitFor("document.querySelector('[data-wb-layer-frame]')", 3000), 'Enter picks a layer');
        const picked = await p.evaluate("document.querySelector('[data-wb-layer-name]')?.getAttribute('aria-label')");
        await p.press('Backspace');
        assert.ok(await until(() => /<g\b[^>]*opacity='0'/.test(svgOf())), 'Delete hides the layer');
        assert.ok(fs.existsSync(file()), 'the drawing is kept');
        assert.ok(await p.waitFor("!document.querySelector('[data-wb-layer-frame]') && !!document.querySelector('.wb-sel-frame')", 3000));
        assert.ok(picked?.startsWith('Layer: '));
        await p.press('Backspace');
        await new Promise(resolve => setTimeout(resolve, 300));
        assert.ok(fs.existsSync(file()), 'the Delete right after a hide does not delete the drawing');
        await p.press('z', mod);
        assert.ok(await until(() => !/opacity='0'/.test(svgOf())), 'undo shows the layer again');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('moves a picked layer with arrow keys and a drag and resizes it from a corner, one undo step each', async () => {
      const { dir, url } = await openScene('whiteboard-layer-place');
      const read = () => {
        const src = JSON.parse(fs.readFileSync(path.join(dir, 'db/elements/scene.json'))).src;
        const comma = src.indexOf(',');
        return src.slice(0, comma).endsWith(';base64') ? Buffer.from(src.slice(comma + 1), 'base64').toString() : decodeURIComponent(src.slice(comma + 1));
      };
      const sunTag = () => read().match(/<g\b[^>]*id="sun"[^>]*>/)?.[0] ?? '';
      const pointer = (type, x, y, buttons) => p.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
      const { p } = await pickSun(url);
      try {
        await p.press('ArrowRight', { shift: true });
        await p.press('ArrowRight', { shift: true });
        assert.equal(sunTag(), '<g id="sun">', 'arrow keys wait for the burst to end before writing');
        assert.ok(await until(() => sunTag() === `<g transform='matrix(1 0 0 1 20 0)' id="sun">`), `moved ${sunTag()}`);
        assert.ok(await heard(p, 'Sun\u2069 moved right'));
        await p.evaluate('document.activeElement?.blur()');
        await p.press('z', mod);
        assert.ok(await until(() => sunTag() === '<g id="sun">'), `the burst undoes as one step: ${sunTag()}`);

        const [x, y] = await center(p, '[data-wb-layer-frame] .wb-sel-layer');
        await pointer('mousePressed', x, y, 1);
        await pointer('mouseMoved', x - 20, y + 2, 1);
        await pointer('mouseMoved', x - 40, y + 4, 1);
        assert.ok(await p.waitFor("document.querySelector('[data-wb-layer-preview]')", 3000), 'the layer shows where it is going');
        assert.equal(sunTag(), '<g id="sun">', 'nothing is written while held');
        await pointer('mouseReleased', x - 40, y + 4, 0);
        assert.ok(await until(() => /matrix\(1 0 0 1 -4\d(\.\d+)? [34](\.\d+)?\)/.test(sunTag())), `dragged ${sunTag()}`);
        assert.ok(await heard(p, 'Sun\u2069 moved'));
        assert.ok(await p.waitFor("!document.querySelector('[data-wb-layer-preview]')", 3000));

        const [hx, hy] = await center(p, '.wb-layer-handle[data-handle="se"]');
        await pointer('mousePressed', hx, hy, 1);
        await pointer('mouseMoved', hx + 30, hy + 10, 1);
        await pointer('mouseReleased', hx + 30, hy + 10, 0);
        assert.ok(await until(() => /matrix\(1\.[1-9]\d* 0 0 1\.[1-9]\d* /.test(sunTag())), `resized ${sunTag()}`);
        assert.ok(await heard(p, 'Sun\u2069 resized'));
        await p.evaluate('document.activeElement?.blur()');
        await p.press('z', mod);
        assert.ok(await until(() => /matrix\(1 0 0 1 -4/.test(sunTag())), `undo takes back the resize alone: ${sunTag()}`);
        assert.deepEqual(p.problems, []);
      } finally {
        await p.close();
        await run.run(['stop', dir]);
      }
    });

    it('undoes a layer move on that layer alone, keeping a change made on disk since', async () => {
      const { dir, url } = await openScene('whiteboard-layer-undo');
      const read = () => {
        const src = JSON.parse(fs.readFileSync(path.join(dir, 'db/elements/scene.json'))).src;
        const comma = src.indexOf(',');
        return src.slice(0, comma).endsWith(';base64') ? Buffer.from(src.slice(comma + 1), 'base64').toString() : decodeURIComponent(src.slice(comma + 1));
      };
      const order = () => [...read().matchAll(/<g\b[^>]*?\bid=["']([^"']+)/g)].map(m => m[1]).join();
      const { p, img } = await pickSun(url);
      try {
        await p.click(...await center(p, '[data-wb-layer-action="backward"]'));
        assert.ok(await until(() => order() === 'sky_wash,sun,green-hill'), `saved order ${order()}`);
        await p.evaluate(`window.__beforeDisk = ${img}.src`);
        // Another hand hides the sky on disk while the move is the page's last step.
        writeScene(dir, read().replace('<g id="sky_wash">', `<g opacity='0' id="sky_wash">`));
        assert.ok(await p.waitFor(`${img}.src !== window.__beforeDisk && ${img}.src.startsWith('blob:')`, 15000), 'the page shows the change from disk');
        await p.evaluate('document.activeElement?.blur()');
        await p.press('z', mod);
        assert.ok(await until(() => order() === 'sky_wash,green-hill,sun'), `undone order ${order()}`);
        assert.match(read(), /<g opacity='0' id="sky_wash">/, 'the sky hidden on disk stays hidden');
        await p.press('z', { ...mod, shift: true });
        assert.ok(await until(() => order() === 'sky_wash,sun,green-hill'), `redone order ${order()}`);
        assert.match(read(), /<g opacity='0' id="sky_wash">/);
        assert.deepEqual(p.problems, []);
      } finally {
        await p.close();
        await run.run(['stop', dir]);
      }
    });

    it('goes back to the picked layer with Escape from the layer buttons, and to the drawing after Hide', async () => {
      const { dir, url } = await openScene('whiteboard-layer-escape');
      const { p } = await pickSun(url);
      const onBoard = "document.activeElement?.classList.contains('wb-surface') === true";
      try {
        await p.click(...await center(p, '[data-wb-layer-action="backward"]'));
        assert.ok(await p.waitFor("document.activeElement?.closest('[data-wb-region=\"selection\"]') != null", 3000), 'Move keeps the keyboard on its button');
        await p.evaluate("document.querySelector('.wb-announcer').textContent = ''");
        await p.press('Escape');
        assert.ok(await p.waitFor(onBoard, 3000), 'Escape goes back to the board');
        assert.ok(await p.waitFor("!!document.querySelector('[data-wb-layer-frame]')", 3000), 'the layer stays picked');
        assert.ok(await heard(p, 'Sun\u2069, layer 2 of 3, selected'), 'the picked layer is said again');
        await p.press('Escape');
        assert.ok(await p.waitFor("!document.querySelector('[data-wb-layer-frame]') && !!document.querySelector('.wb-sel-frame')", 3000), 'a second Escape ends picking, keeping the drawing selected');

        await p.press('Enter');
        assert.ok(await p.waitFor("!!document.querySelector('[data-wb-layer-action=\"hide\"]')", 3000));
        await p.click(...await center(p, '[data-wb-layer-action="hide"]'));
        assert.ok(await p.waitFor("!document.querySelector('[data-wb-layer-frame]')", 3000), 'Hide ends picking');
        assert.ok(await p.waitFor(onBoard, 3000), 'Hide sends the keyboard back to the drawing');
        await p.press('Escape');
        assert.ok(await p.waitFor("!document.querySelector('.wb-sel-frame')", 3000), 'Escape on the board clears the selection');
        assert.deepEqual(p.problems, []);
      } finally {
        await p.close();
        await run.run(['stop', dir]);
      }
    });
  });

  describe('embeds that read the board', { skip: noBrowser }, () => {
    let board, entry;
    const byId = id => `document.querySelector('#wb-${id}')`;
    const sorter = `<!doctype html><title>Sorter</title><style>body{margin:0}button{display:block;width:100%;height:100vh}</style><button id=sort type=button>Sort</button><script>
      document.getElementById('sort').onclick = function () {
        var notes = boardEmbed.read().items.filter(function (i) { return i.type === 'note'; }).sort(function (a, b) { return a.text < b.text ? -1 : 1; });
        var edits = notes.map(function (n, k) { return { id: n.id, x: k * 200, y: 400 }; });
        edits.push({ id: 'tmp', type: 'text', x: 0, y: 340, text: 'Sorted' });
        boardEmbed.change(edits, function (took) { boardEmbed.save({ took: took, after: boardEmbed.read().items.length }); });
      };</script>`;
    const els = {
      n1: { type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'Charlie' },
      n2: { type: 'note', x: 200, y: 0, w: 160, h: 160, color: 'pink', text: 'Alpha' },
      sorter: { type: 'html', x: 0, y: 220, w: 200, h: 100, html: sorter, board: 'change' },
      reader: { type: 'html', x: 400, y: 0, w: 200, h: 100, board: 'read',
        html: `<!doctype html><title>Reader</title><script>boardEmbed.onRead(function (b) { boardEmbed.save({ self: b.self, items: b.items.length, canChange: b.canChange, change: boardEmbed.change([{ id: 'n1', x: 5 }]) }); });</script>` },
      plain: { type: 'html', x: 400, y: 160, w: 200, h: 100,
        html: `<!doctype html><title>Plain</title><script>setTimeout(function () { boardEmbed.save({ read: boardEmbed.read(), show: boardEmbed.show('n1') }); }, 1500);</script>` },
    };
    const saved = (p, id) => p.evaluate(`(s => s ? JSON.parse(s) : null)(window.__openArtifactsWhiteboard.elements(['${id}'])[0]?.state)`);
    const notesAt = p => p.evaluate(`window.__openArtifactsWhiteboard.elements(['n1', 'n2']).map(e => [e.x, e.y])`);

    before(async () => {
      board = tmpDir('whiteboard-embed-board');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Embeds and the board', order: Object.keys(els) }));
      for (const [id, el] of Object.entries(els)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const at = new URL(url);
      at.searchParams.set('open_artifacts_bench', '1');
      entry = at.href;
    });
    after(async () => { await run.run(['stop', board]); });

    it('gives a reading embed the board but no say in it, and an embed without board nothing', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.elements(['reader'])[0]?.state !== undefined`, 10000), 'the reader saved nothing');
        assert.deepEqual(await saved(p, 'reader'), { self: 'reader', items: 5, canChange: false, change: false });
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.elements(['plain'])[0]?.state !== undefined`, 10000), 'the plain embed saved nothing');
        assert.deepEqual(await saved(p, 'plain'), { read: null, show: false });
        assert.equal(await p.evaluate(`${byId('reader')}.getAttribute('aria-describedby')`), null);
        assert.equal(await p.evaluate(`${byId('sorter')}.getAttribute('aria-describedby')`), 'wbcan:sorter');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('takes an embed’s edits after a click in it, says what it did, and undoes them in one step from inside it', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(`${byId('sorter')}?.querySelector('iframe')`, 10000));
        await p.evaluate(`window.__openArtifactsWhiteboard.setCamera({ x: -100, y: -100, zoom: 1 })`);
        await clickOn(p, `${byId('sorter')}.querySelector('.wb-html-tab')`);
        assert.ok(await p.waitFor(`${byId('sorter')}.hasAttribute('data-wb-live')`, 5000));
        await new Promise(resolve => setTimeout(resolve, 500));
        const [left, top, width, height] = await p.evaluate(`(({ left, top, width, height }) => [left, top, width, height])(${byId('sorter')}.querySelector('iframe').getBoundingClientRect())`);
        await p.click(left + width / 2, top + height / 2);
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.elements(['sorter'])[0]?.state !== undefined`, 5000), 'the embed heard no answer');
        assert.deepEqual(await saved(p, 'sorter'), { took: true, after: 6 }, 'the fresh copy came before the answer');
        assert.deepEqual(await notesAt(p), [[200, 400], [0, 400]]);
        assert.ok(await p.waitFor(`document.querySelector('.wb-announcer')?.textContent === 'Web embed “Sorter” added 1 item and changed 2'`, 5000),
          `said ${await p.evaluate(`document.querySelector('.wb-announcer')?.textContent`)}`);
        const mods = (await p.evaluate(`/Mac|iPhone|iPad/.test(navigator.platform)`)) ? 4 : 2;
        assert.equal(await p.evaluate(`document.activeElement?.tagName`), 'IFRAME');
        await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: mods });
        await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: mods });
        assert.ok(await p.waitFor(`JSON.stringify(window.__openArtifactsWhiteboard.elements(['n1', 'n2']).map(e => [e.x, e.y])) === '[[0,0],[200,0]]'`, 5000),
          `one undo left the notes at ${JSON.stringify(await notesAt(p))}`);
        assert.equal(await p.evaluate(`document.querySelectorAll('[data-wb-type="text"]').length`), 0, 'the added text stayed');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  describe('struck and underlined words', { skip: noBrowser }, () => {
    let board, entry;
    const byId = id => `document.querySelector('#wb-${id}')`;
    const rectOf = (p, id) => p.evaluate(`(() => { const r = ${byId(id)}.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const stored = id => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', id + '.json'), 'utf8'));
    const selection = `JSON.stringify(window.__openArtifactsWhiteboard.state().selection)`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const openEditor = async (p, id) => {
      const box = await rectOf(p, id);
      await p.click(box.x + box.w / 2, box.y + box.h / 2);
      assert.ok(await p.waitFor(`${selection} === '["${id}"]'`, 5000), `${id} is selected`);
      await p.press('Enter');
      assert.ok(await p.waitFor(`document.activeElement?.isContentEditable === true`, 5000), 'the text opens for typing');
    };

    before(async () => {
      board = tmpDir('whiteboard-line-marks');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const els = {
        lined: { type: 'note', x: 0, y: 0, w: 200, h: 180, color: 'yellow', text: '~~old~~ plan <u>today</u>', tilt: 0 },
        typed: { type: 'note', x: 300, y: 0, w: 200, h: 180, color: 'yellow', text: 'a', tilt: 0 },
        keyed: { type: 'note', x: 600, y: 0, w: 200, h: 180, color: 'yellow', text: 'plain words', tilt: 0 },
        whole: { type: 'note', x: 0, y: 300, w: 200, h: 180, color: 'yellow', text: 'whole', tilt: 0 },
        s1: { type: 'note', x: 300, y: 300, w: 180, h: 180, color: 'yellow', text: 'one', tilt: 0 },
        s2: { type: 'note', x: 520, y: 300, w: 180, h: 180, color: 'yellow', text: '<u>two</u>', tilt: 0 },
        menu: { type: 'note', x: 0, y: 600, w: 200, h: 180, color: 'yellow', text: 'menu words', tilt: 0 },
        half: { type: 'note', x: 300, y: 600, w: 200, h: 180, color: 'yellow', text: 'plain <u>words</u>', tilt: 0 },
        chip: { type: 'note', x: 600, y: 600, w: 200, h: 180, color: 'yellow', text: '~~see [docs](https://example.com/docs)~~', tilt: 0 },
      };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Struck and underlined', order: Object.keys(els) }));
      for (const [id, el] of Object.entries(els)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const at = new URL(url);
      at.searchParams.set('open_artifacts_bench', '1');
      entry = at.href;
    });
    after(async () => { await run.run(['stop', board]); });

    it('shows and says struck and underlined words, and keeps them through an edit', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(byId('lined'), 10000));
        const lines = root => `[${root}.querySelector('s')?.textContent, ${root}.querySelector('u')?.textContent].join('|')`;
        assert.equal(await p.evaluate(lines(byId('lined'))), 'old|today', 'the note draws the lines');
        const said = `document.getElementById((${byId('lined')}.getAttribute('aria-describedby') ?? '').split(' ').find(id => id.endsWith('-lines')) ?? '')?.getAttribute('aria-label')`;
        assert.equal(await p.evaluate(said), 'Struck through: “old”. Underlined: “today”.', 'the note says which words');
        await openEditor(p, 'lined');
        assert.equal(await p.evaluate(lines('document.activeElement')), 'old|today', 'the lines show while typing');
        await p.press('Escape');
        assert.ok(await p.waitFor(`document.activeElement?.isContentEditable !== true`, 5000));
        assert.equal(stored('lined').text, '~~old~~ plan <u>today</u>', 'the text is kept as it was');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('keeps typed tildes as typed', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(byId('typed'), 10000));
        await openEditor(p, 'typed');
        await p.press('a', { ...mod, commands: ['selectAll'] });
        await p.type('~~x~~');
        await p.press('Escape');
        assert.ok(await until(() => stored('typed').text.replaceAll('\u200c', '') === '~~x~~'), `stored: ${JSON.stringify(stored('typed').text)}`);
        assert.ok(stored('typed').text.includes('\u200c'), 'the tildes are stored so they read back as typed');
        assert.ok(await p.waitFor(`${byId('typed')}.textContent.includes('~~x~~') && !${byId('typed')}.querySelector('s')`, 5000), 'the note shows the tildes, nothing struck');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('underlines with ⌘U and strikes through with ⇧⌘X while typing', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(byId('keyed'), 10000));
        await openEditor(p, 'keyed');
        await p.press('a', { ...mod, commands: ['selectAll'] });
        await p.press('u', mod);
        const lined = sel => `[...document.activeElement.querySelectorAll('${sel}')].map(e => e.textContent).join('')`;
        assert.ok(await p.waitFor(`${lined('u')} === 'plain words'`, 5000), `underlined: ${await p.evaluate(lined('u'))}`);
        await p.press('x', { ...mod, shift: true });
        assert.ok(await p.waitFor(`${lined('s,strike')} === 'plain words'`, 5000), `struck: ${await p.evaluate(lined('s,strike'))}`);
        assert.equal(await p.evaluate(lined('u')), 'plain words', 'the underline stays');
        assert.equal(await p.evaluate(`document.getSelection().toString()`), 'plain words', 'the selection is kept');
        await p.press('Escape');
        assert.ok(await until(() => stored('keyed').text === '~~<u>plain words</u>~~'), `stored: ${stored('keyed').text}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('strikes through typed words from the line menu, and typing goes on in the text', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(byId('menu'), 10000));
        await openEditor(p, 'menu');
        await p.press('a', { ...mod, commands: ['selectAll'] });
        const trigger = `document.querySelector('[data-wb-lines="text-lines-menu"]')`;
        assert.ok(await p.waitFor(`!!${trigger}`, 5000), 'the format bar has the line menu while typing');
        const pressMiddle = async expr => {
          const [x, y] = await p.evaluate(`(b => [b.left + b.width / 2, b.top + b.height / 2])(${expr}.getBoundingClientRect())`);
          await p.click(x, y);
        };
        await pressMiddle(trigger);
        const item = name => `[...document.querySelectorAll('[role^="menuitem"]')].find(e => e.textContent.includes('${name}'))`;
        assert.ok(await p.waitFor(`!!${item('Strikethrough')}`, 5000), 'the menu opens');
        await pressMiddle(item('Strikethrough'));
        const struck = `[...document.querySelector('#wb-menu [contenteditable="true"]')?.querySelectorAll('s,strike') ?? []].map(e => e.textContent).join('')`;
        assert.ok(await p.waitFor(`${struck} === 'menu words'`, 5000), `struck: ${await p.evaluate(struck)}`);
        assert.ok(await p.waitFor(`document.activeElement?.isContentEditable === true && document.activeElement.closest('#wb-menu') !== null`, 5000), 'the text has the focus again');
        assert.equal(await p.evaluate(`document.getSelection().toString()`), 'menu words', 'the selection is kept');
        await p.press('End');
        await p.type('!');
        await p.press('Escape');
        assert.ok(await until(() => stored('menu').text.startsWith('~~menu words') && stored('menu').text.replaceAll('~~', '') === 'menu words!'), `stored: ${stored('menu').text}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('keeps the underline of some words when the rest is struck through, then underlines all of it', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(byId('half'), 10000));
        await openEditor(p, 'half');
        await p.press('a', { ...mod, commands: ['selectAll'] });
        await p.press('x', { ...mod, shift: true });
        const lined = sel => `[...document.activeElement.querySelectorAll('${sel}')].map(e => e.textContent).join('')`;
        assert.ok(await p.waitFor(`${lined('s,strike')} === 'plain words'`, 5000), `struck: ${await p.evaluate(lined('s,strike'))}`);
        assert.equal(await p.evaluate(lined('u')), 'words', 'the underlined word keeps its line');
        await p.press('u', mod);
        assert.ok(await p.waitFor(`${lined('u')} === 'plain words'`, 5000), `underlined: ${await p.evaluate(lined('u'))}`);
        assert.equal(await p.evaluate(lined('s,strike')), 'plain words', 'the strikethrough stays');
        await p.press('Escape');
        assert.ok(await until(() => stored('half').text === '~~<u>plain words</u>~~'), `stored: ${stored('half').text}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('takes a line off a link in the selection too', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(byId('chip'), 10000));
        await openEditor(p, 'chip');
        await p.press('a', { ...mod, commands: ['selectAll'] });
        await p.press('x', { ...mod, shift: true });
        await p.press('Escape');
        assert.ok(await until(() => stored('chip').text === 'see [docs](https://example.com/docs)'), `stored: ${stored('chip').text}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('puts a line on a whole note from the menu beside the underline button', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(byId('whole'), 10000));
        const box = await rectOf(p, 'whole');
        await p.click(box.x + box.w / 2, box.y + box.h / 2);
        assert.ok(await p.waitFor(`${selection} === '["whole"]'`, 5000));
        const menu = `document.querySelector('[data-wb-lines="whole-lines-menu"]')`;
        assert.ok(await p.waitFor(`${menu}?.getAttribute('aria-label') === 'Underline or strikethrough'`, 5000), 'the bar has the line menu');
        assert.equal(await p.evaluate(`document.querySelector('[data-wb-lines="whole-lines-underline"]')?.getAttribute('aria-label')`), 'Underline', 'underline is shown first');
        await p.evaluate(`${menu}.click()`);
        const item = name => `[...document.querySelectorAll('[role^="menuitem"]')].find(e => e.textContent.includes('${name}'))`;
        assert.ok(await p.waitFor(`${item('Underline')} && ${item('Strikethrough')}`, 5000), 'the menu has both lines');
        await p.evaluate(`${item('Strikethrough')}.click()`);
        assert.ok(await until(() => stored('whole').text === '~~whole~~'), `stored: ${stored('whole').text}`);
        const strikeButton = `document.querySelector('[data-wb-lines="whole-lines-strike"]')`;
        assert.ok(await p.waitFor(`${strikeButton}?.getAttribute('aria-pressed') === 'true'`, 5000), 'then the button shows strikethrough, pressed');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('underlines several notes with ⌘U unless all of them are underlined already', async () => {
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(`${byId('s1')} && ${byId('s2')}`, 10000));
        const [a, b] = [await rectOf(p, 's1'), await rectOf(p, 's2')];
        await p.click(a.x + a.w / 2, a.y + a.h / 2);
        await p.click(b.x + b.w / 2, b.y + b.h / 2, { shift: true });
        assert.ok(await p.waitFor(`JSON.parse(${selection}).length === 2`, 5000), 'both notes are selected');
        assert.ok(await p.waitFor(`!!document.querySelector('[data-wb-lines="several-lines"]')`, 5000), 'the bar has the line control for several items');
        await p.press('u', mod);
        assert.ok(await until(() => stored('s1').text === '<u>one</u>' && stored('s2').text === '<u>two</u>'), `both underlined: ${stored('s1').text} / ${stored('s2').text}`);
        await p.press('u', mod);
        assert.ok(await until(() => stored('s1').text === 'one' && stored('s2').text === 'two'), `then neither: ${stored('s1').text} / ${stored('s2').text}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  describe('keys of the board', () => {
    // ⌘0 goes to 100% and says the zoom; ⇧ with the wheel pans sideways; ⌘S is the board's; Delete pressed on the
    // selection bar hands focus back to the board; the pill's Undo or redo menu brings the item back; ⇧⌘. steps the text size.
    it('zooms to 100% on Command-0, pans sideways with Shift and the wheel, keeps Command-S, keeps focus on the board after Delete from the selection bar, undoes from the pill and steps the text size', { skip: noBrowser, timeout: 60000 }, async () => {
      const board = tmpDir('whiteboard-keys');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Keys', order: ['box', 'other'] }));
      fs.writeFileSync(path.join(board, 'db/elements/box.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'blue', text: 'Box' }));
      fs.writeFileSync(path.join(board, 'db/elements/other.json'), JSON.stringify({ type: 'shape', kind: 'rect', x: 900, y: 600, w: 160, h: 100, color: 'white', text: 'Other' }));
      const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const p = await browser.load(url + '?open_artifacts_bench=1', { ready });
      const camera = 'window.__openArtifactsWhiteboard?.state().camera';
      const said = text => `(document.querySelector('.wb-announcer')?.textContent ?? '').includes(${JSON.stringify(text)})`;
      const surface = `document.querySelector('[data-testid="board-surface"]')`;
      try {
        assert.ok(await p.waitFor(`document.querySelector('#wb-box') && ${camera}?.zoom > 0`, 10000));
        assert.notEqual(await p.evaluate(`${camera}.zoom`), 1, 'the board opens fitted, not at 100%');
        await p.evaluate(`${surface}.focus()`);
        const mod = process.platform === 'darwin' ? 4 : 2;
        await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: '0', code: 'Digit0', windowsVirtualKeyCode: 48, modifiers: mod });
        await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: '0', code: 'Digit0', windowsVirtualKeyCode: 48, modifiers: mod });
        assert.ok(await p.waitFor(`${camera}.zoom === 1`, 3000), `Command-0 left the zoom at ${await p.evaluate(`${camera}.zoom`)}`);
        assert.ok(await p.waitFor(said('Zoom 100%'), 3000), 'Command-0 did not say the zoom');

        const before = await p.evaluate(`({ x: ${camera}.x, y: ${camera}.y })`);
        await p.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 400, deltaX: 0, deltaY: 120, modifiers: 8 });
        assert.ok(await p.waitFor(`${camera}.x !== ${before.x}`, 3000), 'Shift with the wheel did not pan');
        assert.equal(await p.evaluate(`${camera}.y`), before.y, 'Shift with the wheel panned up or down');

        await p.evaluate(`window.addEventListener('keydown', event => { if (event.code === 'KeyS') window.__savePrevented = event.defaultPrevented; })`);
        await p.press('s', { meta: true });
        assert.equal(await p.evaluate('window.__savePrevented'), true, 'Command-S went to the browser');

        // Back the other way, then the box is in the open again.
        await p.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 400, deltaX: 0, deltaY: -120, modifiers: 8 });
        assert.ok(await p.waitFor(`${camera}.x === ${before.x}`, 3000), 'Shift with the wheel did not pan back');
        const at = await p.evaluate(`(() => { const r = document.querySelector('#wb-box').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
        assert.ok(await p.evaluate(`!!document.elementFromPoint(${at[0]}, ${at[1]})?.closest('#wb-box')`), `the box is not under ${at}`);
        await p.click(...at);
        const barButton = `document.querySelector('[data-wb-bar="selection"] button')`;
        assert.ok(await p.waitFor(barButton, 3000), 'no selection bar');
        await p.evaluate(`${barButton}.focus()`);
        await p.press('Delete');
        assert.ok(await p.waitFor(`!document.querySelector('#wb-box')`, 3000), 'Delete on the bar did not delete');
        assert.ok(await p.waitFor(`document.activeElement === ${surface}`, 3000), `focus went to ${await p.evaluate('document.activeElement?.outerHTML.slice(0, 80)')}`);

        await clickOn(p, `document.querySelector('[data-testid="wb-undo-menu"]')`, 'Undo or redo');
        const undoItem = `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.trim().startsWith('Undo'))`;
        assert.ok(await p.waitFor(undoItem, 3000), 'the Undo or redo menu has no Undo');
        await clickOn(p, undoItem, 'Undo');
        assert.ok(await p.waitFor(`!!document.querySelector('#wb-box')`, 3000), 'Undo from the pill did not bring the item back');

        // ⇧⌘. makes the selected shape's text one size bigger and says the new size.
        await p.click(...at);
        assert.ok(await p.waitFor(`${barButton}`, 3000), 'no selection bar after selecting again');
        await p.evaluate(`${surface}.focus()`);
        await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: '>', code: 'Period', windowsVirtualKeyCode: 190, modifiers: mod | 8 });
        await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: '>', code: 'Period', windowsVirtualKeyCode: 190, modifiers: mod | 8 });
        const size = "window.__openArtifactsWhiteboard.elements(['box'])[0]?.size";
        assert.ok(await p.waitFor(`${size} === 'body'`, 3000), `the size is ${await p.evaluate(size)}`);
        assert.ok(await p.waitFor(said('Text size Body'), 3000), 'the new size was not said');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    // PageDown / PageUp turn pages; ⇧⌘8 / ⇧⌘7 on a selected note make its text a list; ⇧⌘U opens its link field;
    // ⌥⌘L copies the link to one item or group (and says why not for two loose items); #group= selects the group;
    // the section's menu names its link.
    it('turns pages, lists and links a selected note, copies links to items and groups, and opens a group by its address', { skip: noBrowser, timeout: 60000 }, async () => {
      const board = tmpDir('whiteboard-selection-keys');
      for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Selection keys', order: ['s1', 'n1', 'n2', 'g1', 'g2', 'pic', 'b'] }));
      fs.writeFileSync(path.join(board, '_blobs', pictureId), bytes);
      fs.writeFileSync(path.join(board, '_blobs', pictureId + '.json'), JSON.stringify({ name: 'square.png', contentType: 'image/png', bytes: bytes.length }));
      fs.writeFileSync(path.join(board, 'db/board/pages.json'), JSON.stringify({ pages: { p1: { name: 'One', at: 1 }, p2: { name: 'Two', at: 2 } } }));
      const write = (id, element) => fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(element));
      write('s1', { type: 'container', x: 600, y: 0, w: 500, h: 400, text: 'Ideas' });
      write('n1', { type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'Plan' });
      write('n2', { type: 'note', x: 0, y: 260, w: 160, h: 160, color: 'blue', text: 'Ship' });
      write('g1', { type: 'shape', kind: 'rect', x: 260, y: 0, w: 120, h: 80, color: 'white', text: 'One', groups: ['grp'] });
      write('g2', { type: 'shape', kind: 'rect', x: 260, y: 120, w: 120, h: 80, color: 'white', text: 'Two', groups: ['grp'] });
      write('pic', { type: 'image', x: 260, y: 300, w: 120, h: 120, src: '_blob/' + pictureId });
      write('b', { type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'blue', text: 'other page', page: 'p2' });
      const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const p = await browser.load(url + '?open_artifacts_bench=1', { ready });
      const said = text => `(document.querySelector('.wb-announcer')?.textContent ?? '').includes(${JSON.stringify(text)})`;
      const surface = `document.querySelector('[data-testid="board-surface"]')`;
      const shown = id => `!!document.querySelector('.wb-elements [data-wb-id="${id}"]')`;
      const center = id => p.evaluate(`(() => { const r = document.querySelector('.wb-elements [data-wb-id="${id}"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      const selection = 'window.__openArtifactsWhiteboard.state().selection.join()';
      const text = id => `window.__openArtifactsWhiteboard.elements(['${id}'])[0]?.text`;
      const key = async (key, code, keyCode, modifiers) => {
        await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers });
        await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers });
      };
      const leaveTyping = async () => {
        await p.press('Escape');
        assert.ok(await p.waitFor(`!document.querySelector('[contenteditable="true"]')`, 3000), 'still typing');
      };
      // ⌘ on Apple platforms, Ctrl elsewhere; the link key is ⌥⌘L there and Ctrl+Alt+L elsewhere.
      const apple = process.platform === 'darwin';
      const mod = apple ? 4 : 2;
      const linkKey = () => (apple ? key('¬', 'KeyL', 76, 5) : key('l', 'KeyL', 76, 3));
      try {
        assert.ok(await p.waitFor(shown('n1'), 10000));
        await p.evaluate(`window.__copied = []; navigator.clipboard.writeText = text => { window.__copied.push(text); return Promise.resolve(); }; ${surface}.focus()`);
        await key('PageDown', 'PageDown', 34, 0);
        assert.ok(await p.waitFor(`${shown('b')} && !${shown('n1')}`, 3000), 'PageDown did not open the next page');
        assert.ok(await p.waitFor(said('Page “Two”'), 3000), 'the page was not said');
        await key('PageUp', 'PageUp', 33, 0);
        assert.ok(await p.waitFor(`${shown('n1')} && !${shown('b')}`, 3000), 'PageUp did not go back');

        await p.click(...await center('n1'));
        assert.ok(await p.waitFor(`${selection} === 'n1'`, 3000), 'the note is not selected');
        await p.evaluate(`${surface}.focus()`);
        await key('*', 'Digit8', 56, mod | 8);
        assert.ok(await p.waitFor(`/^[-*] Plan/.test(${text('n1')} ?? '')`, 3000), `Shift-Command-8 left ${await p.evaluate(text('n1'))}`);
        // Page keys while typing stay with the text.
        await key('PageDown', 'PageDown', 34, 0);
        await new Promise(resolve => setTimeout(resolve, 300));
        assert.ok(await p.evaluate(`${shown('n1')} && !${shown('b')}`), 'PageDown while typing turned the page');
        await leaveTyping();
        await p.evaluate(`${surface}.focus()`);
        await key('&', 'Digit7', 55, mod | 8);
        assert.ok(await p.waitFor(`/^1[.)] Plan/.test(${text('n1')} ?? '')`, 3000), `Shift-Command-7 left ${await p.evaluate(text('n1'))}`);
        await leaveTyping();
        await p.evaluate(`${surface}.focus()`);
        await key('U', 'KeyU', 85, mod | 8);
        assert.ok(await p.waitFor(`!!document.querySelector('input[aria-label="Link address"]')`, 3000), 'Shift-Command-U did not open the link field');
        await p.press('Escape');
        await leaveTyping();

        await p.evaluate(`${surface}.focus()`);
        await linkKey();
        assert.ok(await p.waitFor(`window.__copied.some(t => t.endsWith('#element=n1'))`, 3000), `Option-Command-L copied ${await p.evaluate('JSON.stringify(window.__copied)')}`);
        await p.click(...await center('n2'), { shift: true });
        assert.ok(await p.waitFor(`${selection}.split(',').length === 2`, 3000), 'the second note did not join the selection');
        await linkKey();
        assert.ok(await p.waitFor(said('Select one item or group to copy a link to it.'), 3000), 'two loose notes were not refused');
        await p.click(...await center('g1'));
        assert.ok(await p.waitFor(`${selection}.split(',').sort().join() === 'g1,g2'`, 3000), 'the group is not selected');
        await linkKey();
        assert.ok(await p.waitFor(`window.__copied.some(t => t.endsWith('#group=grp'))`, 3000), `the group link is ${await p.evaluate('JSON.stringify(window.__copied)')}`);

        // A copy that fails says so as an error, and not again right away.
        await p.evaluate(`window.__copyFails = true; const write = navigator.clipboard.writeText; navigator.clipboard.writeText = text => window.__copyFails ? Promise.reject(new DOMException('denied', 'NotAllowedError')) : write(text)`);
        const failed = `[...document.querySelectorAll('[data-toast]')].filter(t => t.textContent.includes('Couldn’t copy the link. Try again in a moment.') && !!t.querySelector('.fill-danger')).length`;
        await linkKey();
        assert.ok(await p.waitFor(`${failed} === 1`, 3000), 'a failed copy was not an error toast');
        assert.ok(await p.waitFor(said('Couldn’t copy the link. Try again in a moment.'), 3000), 'a failed copy was not said');
        await linkKey();
        await new Promise(resolve => setTimeout(resolve, 400));
        assert.equal(await p.evaluate(failed), 1, 'the same failure was shown twice');
        await p.evaluate('window.__copyFails = false; 1');

        // On a selected picture the link key opens the picture's link field.
        assert.ok(await p.waitFor(`!!document.querySelector('.wb-elements [data-wb-id="pic"] img')`, 5000), 'the picture did not show');
        await p.click(...await center('pic'));
        assert.ok(await p.waitFor(`${selection} === 'pic'`, 3000), `the picture is not selected: ${await p.evaluate(selection)}`);
        await p.evaluate(`${surface}.focus()`);
        await key('U', 'KeyU', 85, mod | 8);
        assert.ok(await p.waitFor(`!!document.querySelector('input[aria-label="Link address"]') && !document.querySelector('[contenteditable="true"]')`, 3000), 'the link key did not open the picture\'s link field');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!document.querySelector('input[aria-label="Link address"]')`, 3000), 'Escape did not close the picture\'s link field');

        await p.evaluate(`${surface}.focus()`);
        // Closing the field returns focus to Link. Its tooltip takes Escape until it closes.
        assert.ok(await p.waitFor(`document.activeElement === ${surface} && !document.querySelector('[data-popup-open]')`, 3000), 'the board did not regain focus with the link tip closed');
        await p.press('Escape');
        assert.ok(await p.waitFor(`${selection} === ''`, 3000), 'Escape did not clear the selection');
        await p.evaluate("location.hash = '#group=grp'; 1");
        assert.ok(await p.waitFor(`${selection}.split(',').sort().join() === 'g1,g2'`, 3000), `#group= selected ${await p.evaluate(selection)}`);

        // An editor's right-click inside a section picks the section; its menu names the link by what it points at.
        await p.press('Escape');
        const inside = await p.evaluate(`(() => { const r = document.querySelector('.wb-elements [data-wb-id="s1"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
        await p.rightClick(...inside);
        const row = `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Copy link to section'))`;
        assert.ok(await p.waitFor(row, 3000), 'the section\'s menu has no Copy link to section');
        assert.ok(await p.evaluate(`${row}.textContent.includes(${JSON.stringify(apple ? '⌥⌘L' : 'Ctrl+Alt+L')})`), 'the row does not show its key');
        await p.press('Escape');

        // With the hand tool the right-click is the board's menu, with the section's link, and the selection stays.
        await p.click(...await center('n1'));
        assert.ok(await p.waitFor(`${selection} === 'n1'`, 3000), 'the note is not selected again');
        await p.evaluate(`document.querySelector('[aria-label="Board tools"] button[aria-label^="Hand"]').click()`);
        assert.ok(await p.waitFor(`${surface}.classList.contains('wb-tool-hand')`, 3000), 'the Hand button did not pick the hand tool');
        await p.rightClick(...inside);
        const sectionRow = `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Copy link to section') && e.textContent.includes('Ideas'))`;
        assert.ok(await p.waitFor(sectionRow, 3000), 'the hand tool\'s menu has no link to the section');
        assert.equal(await p.evaluate(selection), 'n1', 'the hand tool\'s right-click changed the selection');
        await p.press('Escape');

        // An address to an item on another page opens that page and selects the item.
        await p.evaluate("location.hash = '#element=b'; 1");
        assert.ok(await p.waitFor(`${shown('b')} && ${selection} === 'b'`, 3000), `#element=b selected ${await p.evaluate(selection)}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('fades the board in, keeps the middle of the view when the window narrows, and prints without the editor around it', { skip: noBrowser, timeout: 60000 }, async () => {
      const board = tmpDir('whiteboard-view-steady');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Steady', order: ['left', 'right'] }));
      fs.writeFileSync(path.join(board, 'db/elements/left.json'), JSON.stringify({ type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'Left' }));
      fs.writeFileSync(path.join(board, 'db/elements/right.json'), JSON.stringify({ type: 'note', x: 900, y: 0, w: 160, h: 160, color: 'blue', text: 'Right' }));
      const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const p = await browser.load('about:blank', { ready: 'true' });
      const state = 'window.__openArtifactsWhiteboard.state()';
      try {
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1200, height: 700, deviceScaleFactor: 1, mobile: false });
        await p.cdp('Page.navigate', { url: url + '?open_artifacts_bench=1' });
        assert.ok(await p.waitFor(`!!document.querySelector('.wb-elements [data-wb-id="right"]') && !document.querySelector('[data-wb-veil]')`, 15000), 'the board did not open');
        // The board fades in once it is shown.
        assert.ok(await p.waitFor(`document.querySelector('.wb-surface')?.hasAttribute('data-wb-arrives')`, 3000), 'the board is not marked as arriving');
        assert.equal(await p.evaluate(`getComputedStyle(document.querySelector('.wb-surface')).animationName`), 'wb-arrives');

        // The person's own view, nothing selected.
        await p.evaluate(`window.__openArtifactsWhiteboard.setCamera({ x: -60, y: -200, zoom: 1 })`);
        assert.ok(await p.waitFor(`${state}.camera.x === -60`, 3000));
        const middle = `(() => { const s = ${state}; return s.camera.x + innerWidth / 2 / s.camera.zoom; })()`;
        const before = await p.evaluate(middle);
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1000, height: 700, deviceScaleFactor: 1, mobile: false });
        assert.ok(await p.waitFor(`innerWidth === 1000 && ${state}.camera.x !== -60`, 3000), `the view did not move when the window narrowed: ${await p.evaluate(`JSON.stringify(${state}.camera)`)}`);
        assert.ok(Math.abs(await p.evaluate(middle) - before) < 1, `the middle moved from ${before} to ${await p.evaluate(middle)}`);
        // With the right note wholly in view and selected, narrower still keeps it in view.
        await p.evaluate(`window.__openArtifactsWhiteboard.setCamera({ x: -60, y: -200, zoom: 0.8 })`);
        assert.ok(await p.waitFor(`${state}.camera.zoom === 0.8`, 3000));
        const right = await p.evaluate(`(() => { const r = document.querySelector('.wb-elements [data-wb-id="right"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
        await p.click(...right);
        assert.ok(await p.waitFor(`JSON.stringify(${state}.selection) === '["right"]'`, 3000), `the right note was not selected: ${await p.evaluate(`JSON.stringify(${state}.selection)`)}`);
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 700, height: 700, deviceScaleFactor: 1, mobile: false });
        const rightShows = `(() => { const r = document.querySelector('.wb-elements [data-wb-id="right"]').getBoundingClientRect(); return innerWidth === 700 && r.left >= 0 && r.right <= innerWidth; })()`;
        assert.ok(await p.waitFor(rightShows, 3000), `the selected note left the view: ${await p.evaluate(`JSON.stringify(document.querySelector('.wb-elements [data-wb-id="right"]').getBoundingClientRect())`)}`);

        // Printing: the width it had on screen, and none of the editor around the board.
        await p.evaluate(`window.dispatchEvent(new Event('beforeprint'))`);
        assert.equal(await p.evaluate(`document.documentElement.hasAttribute('data-wb-print-as-shown')`), true);
        assert.match(await p.evaluate(`document.documentElement.style.getPropertyValue('--wb-shown-width')`), /^\d+px$/);
        await p.cdp('Emulation.setEmulatedMedia', { media: 'print' });
        const hidden = selector => `[...document.querySelectorAll(${JSON.stringify(selector)})].every(e => getComputedStyle(e).display === 'none')`;
        assert.ok(await p.evaluate(hidden('.wb-grid')), 'the grid prints');
        assert.ok(await p.evaluate(`document.querySelectorAll('[data-wb-chrome]').length > 0 && ${hidden('[data-wb-chrome]')}`), 'the editor\'s bars print');
        assert.equal(await p.evaluate(`getComputedStyle(document.querySelector('.wb-elements [data-wb-id="right"]')).display === 'none'`), false, 'the notes do not print');
        await p.cdp('Emulation.setEmulatedMedia', { media: '' });
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('lays out its right-click menus: rows by kind, rows that cannot run left out, and a link to the open page', { skip: noBrowser, timeout: 60000 }, async () => {
      const board = tmpDir('whiteboard-menus');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Menus', order: ['n1', 'n2', 'b'] }));
      fs.writeFileSync(path.join(board, 'db/board/pages.json'), JSON.stringify({ pages: { p1: { name: 'One', at: 1 }, p2: { name: 'Two', at: 2 } } }));
      const write = (id, element) => fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(element));
      write('n1', { type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'Plan' });
      write('n2', { type: 'note', x: 300, y: 0, w: 160, h: 160, color: 'blue', text: 'Ship' });
      write('b', { type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'blue', text: 'other page', page: 'p2' });
      const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const p = await browser.load(url + '?open_artifacts_bench=1', { ready });
      const apple = process.platform === 'darwin';
      const surface = `document.querySelector('[data-testid="board-surface"]')`;
      const center = id => p.evaluate(`(() => { const r = document.querySelector('.wb-elements [data-wb-id="${id}"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      // The menu's rows in order, "|" between groups, each by its label (without its key).
      const rows = async () => p.evaluate(`[...document.querySelectorAll('[role=menu] [role=menuitem], [role=menu] [role=menuitemcheckbox], [role=menu] [role=separator]')].map(e => e.getAttribute('role') === 'separator' ? '|' : (e.querySelector('.flex-1 > .truncate') ?? e.querySelector('.flex-1'))?.textContent.trim())`);
      const menuOpen = `document.querySelectorAll('[role=menu] [role=menuitem]').length > 0`;
      const closeMenu = async () => {
        await p.press('Escape');
        assert.ok(await p.waitFor(`!(${menuOpen})`, 3000), 'the menu stayed open');
      };
      try {
        assert.ok(await p.waitFor(`!!document.querySelector('.wb-elements [data-wb-id="n1"]')`, 10000));
        // One note: Lock goes with the clipboard rows, the link sits between Copy and Paste, what cannot run is not there.
        await p.rightClick(...await center('n1'));
        assert.ok(await p.waitFor(menuOpen, 3000), 'no item menu');
        const item = await rows();
        const at = label => item.indexOf(label);
        assert.equal(at('Copy link to item'), at('Copy') + 1, `the link is not after Copy: ${item.join(', ')}`);
        assert.equal(at('Paste'), at('Copy link to item') + 1, `Paste is not after the link: ${item.join(', ')}`);
        assert.equal(at('Lock'), at('Duplicate') + 1, `Lock is not after Duplicate: ${item.join(', ')}`);
        assert.ok(at('Delete') > at('Bring to front'), `Delete is not after the arranging rows: ${item.join(', ')}`);
        assert.equal(at('Ungroup'), -1, `a lone note offers Ungroup: ${item.join(', ')}`);
        if (at('Comment') >= 0) assert.ok(at('Comment') < at('Cut'), `Comment is not first: ${item.join(', ')}`);
        await closeMenu();

        // Two loose notes have no one link: the row is left out, not greyed.
        await p.click(...await center('n2'), { shift: true });
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.state().selection.length === 2`, 3000), 'the second note did not join');
        await p.rightClick(...await center('n1'));
        assert.ok(await p.waitFor(menuOpen, 3000), 'no item menu for two notes');
        assert.ok(!(await rows()).some(label => label?.startsWith('Copy link to')), `two notes offer a link: ${(await rows()).join(', ')}`);
        await closeMenu();

        // The board's menu: comments, clipboard, links, then the view; Fit names ⇧1 only with letter keys on.
        await p.evaluate(`${surface}.focus()`);
        await p.press('Escape');
        const empty = await p.evaluate(`(() => { const r = document.querySelector('[data-testid="board-surface"]').getBoundingClientRect(); return [r.x + r.width * 0.75, r.y + r.height * 0.8]; })()`);
        await p.rightClick(...empty);
        assert.ok(await p.waitFor(menuOpen, 3000), 'no board menu');
        const boardRows = await rows();
        const on = label => boardRows.indexOf(label);
        assert.ok(on('Paste') >= 0 && on('Paste') < on('Copy link to page') && on('Copy link to page') < on('Fit the board'), `the board menu is out of order: ${boardRows.join(', ')}`);
        const pageRow = `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Copy link to page'))`;
        assert.ok(await p.evaluate(`${pageRow}.textContent.includes(${JSON.stringify(apple ? '⌥⌘L' : 'Ctrl+Alt+L')})`), 'Copy link to page does not show its key');
        const fitRow = `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Fit the board'))`;
        assert.equal(await p.evaluate(`${fitRow}.textContent.trim()`), 'Fit the board', 'Fit the board shows a key while letter keys are off');
        await closeMenu();

        // Nothing selected on a board of pages: the copy-link key copies the open page's link.
        await p.evaluate(`window.__copied = []; navigator.clipboard.writeText = text => { window.__copied.push(text); return Promise.resolve(); }; ${surface}.focus()`);
        if (apple) {
          await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: '¬', code: 'KeyL', windowsVirtualKeyCode: 76, modifiers: 5 });
          await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: '¬', code: 'KeyL', windowsVirtualKeyCode: 76, modifiers: 5 });
        } else {
          await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'l', code: 'KeyL', windowsVirtualKeyCode: 76, modifiers: 3 });
          await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'l', code: 'KeyL', windowsVirtualKeyCode: 76, modifiers: 3 });
        }
        assert.ok(await p.waitFor(`window.__copied.some(t => t.endsWith('#page-p1'))`, 3000), `with nothing selected the key copied ${await p.evaluate('JSON.stringify(window.__copied)')}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  describe('whiteboard polish: notes and high contrast', { skip: noBrowser }, () => {
    it('draws the drag box as a Highlight frame over nothing in high contrast, and caps a note at the largest item size', { timeout: 60000 }, async () => {
      const board = tmpDir('whiteboard-high-contrast');
      const elements = { n: { type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'Note', tilt: 0 } };
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Contrast', order: Object.keys(elements) }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const p = await browser.load(boardUrl, { ready });
      try {
        assert.ok(await p.waitFor(`Boolean(document.querySelector('.wb-elements [data-wb-id="n"] .wb-note-paper'))`, 10000));
        assert.equal(await p.evaluate(`getComputedStyle(document.querySelector('.wb-elements [data-wb-id="n"] .wb-note-paper')).maxHeight`), '8000px');
        await p.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
        const [x, y] = await p.evaluate(`(() => { const r = document.querySelector('.wb-elements [data-wb-id="n"]').getBoundingClientRect(); return [r.right + 120, r.bottom + 120]; })()`);
        await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await p.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
        for (let step = 1; step <= 6; step++) await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - step * 40, y: y - step * 40, button: 'left', buttons: 1 });
        assert.ok(await p.waitFor(`Boolean(document.querySelector('.wb-sel-marquee rect'))`, 3000), 'the drag box shows');
        const paints = await p.evaluate(`[...document.querySelectorAll('.wb-sel-marquee rect')].map(r => getComputedStyle(r).fillOpacity)`);
        assert.ok(paints.every(opacity => opacity === '0'), 'the box fills nothing');
        await p.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x - 240, y: y - 240, button: 'left', buttons: 0, clickCount: 1 });
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });
  });

  describe('whiteboard polish: undo around edits made elsewhere', { skip: noBrowser }, () => {
    it('leaves text the agent rewrote since out of an undo and says so', { timeout: 60000 }, async () => {
      const board = tmpDir('whiteboard-undo-elsewhere');
      const file = path.join(board, 'db/elements/idea.json');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Ideas', order: ['idea'] }));
      fs.writeFileSync(file, JSON.stringify({ type: 'text', x: 0, y: 0, text: '', placeholder: 'First idea' }));
      const idea = '[data-wb-id="idea"]';
      const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
      const message = 'The text was edited elsewhere, so your earlier changes to it can\u2019t be undone.';
      const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const p = await browser.load(boardUrl, { ready });
      try {
        assert.ok(await p.waitFor(`Boolean(document.querySelector('${idea} .wb-text-hint'))`, 5000));
        const at = await p.evaluate(`(() => { const r = document.querySelector('${idea}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
        await p.click(...at);
        assert.ok(await p.waitFor(`document.activeElement?.isContentEditable && document.querySelector('${idea}')?.contains(document.activeElement)`, 3000));
        await p.type('Mine');
        await p.press('Escape');
        assert.ok(await until(() => JSON.parse(fs.readFileSync(file)).text === 'Mine'), 'the typed text is saved');
        // The agent rewrites the text on disk.
        fs.writeFileSync(file, JSON.stringify({ type: 'text', x: 0, y: 0, text: 'Theirs', placeholder: 'First idea' }));
        assert.ok(await p.waitFor(`document.querySelector('${idea}')?.textContent.includes('Theirs')`, 10000), 'the rewrite shows');
        await p.press('z', mod);
        assert.ok(await p.waitFor(`[...document.querySelectorAll('[data-toast]')].some(t => t.textContent.includes(${JSON.stringify(message)}))`, 5000), 'the page says why');
        assert.ok(await p.evaluate(`document.querySelector('${idea}').textContent.includes('Theirs')`), 'their text stays');
        await new Promise(resolve => setTimeout(resolve, 600));
        assert.equal(JSON.parse(fs.readFileSync(file)).text, 'Theirs');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });
  });

  describe('whiteboard polish: edits that wait to be saved', { skip: noBrowser }, () => {
    it('says why edits wait while the store cannot be reached, and saves them once it can', { timeout: 60000 }, async () => {
      const board = tmpDir('whiteboard-save-wait');
      const file = path.join(board, 'db/elements/box.json');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Wait', order: ['box'] }));
      fs.writeFileSync(file, JSON.stringify({ type: 'shape', kind: 'rect', x: 0, y: 0, w: 200, h: 100, color: 'yellow', text: 'Box' }));
      const why = 'Not saved yet: the server could not be reached. Keep this page open while it tries again.';
      const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const p = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready, ignore: [/net::ERR_INTERNET_DISCONNECTED/, /Failed to fetch/, /WebSocket connection to .* failed/, /ERR_NETWORK_CHANGED/] });
      try {
        const at = await p.evaluate(`(() => { const r = document.querySelector('#wb-box').getBoundingClientRect(); return [r.x + r.width / 2, r.y + 12]; })()`);
        await p.click(...at);
        assert.ok(await p.waitFor(`JSON.stringify(window.__openArtifactsWhiteboard.state().selection) === '["box"]'`, 5000), 'the box is selected');
        await p.cdp('Network.enable', {});
        await p.cdp('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await p.press('ArrowRight');
        assert.ok(await p.waitFor(`[...document.querySelectorAll('[role="status"]')].some(node => node.getAttribute('aria-label') === ${JSON.stringify(why)})`, 20000), 'the page says why the move waits');
        assert.equal(JSON.parse(fs.readFileSync(file)).x, 0, 'nothing saved yet');
        await p.cdp('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        assert.ok(await until(() => JSON.parse(fs.readFileSync(file)).x !== 0, 20000), 'the move is saved once the store can be reached');
        assert.ok(await p.waitFor(`![...document.querySelectorAll('[role="status"]')].some(node => node.getAttribute('aria-label') === ${JSON.stringify(why)})`, 10000), 'and the reason goes');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });
  });

  describe('whiteboard polish: files and media', { skip: noBrowser }, () => {
    const surface = `document.querySelector('[data-testid="board-surface"]')`;
    const said = text => `[...document.querySelectorAll('[aria-live], [data-toast]')].some(node => node.textContent.includes(${JSON.stringify(text)}))`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const otherPicture = '00112233445566778899aabbccddeeff';
    const openBoard = async (name, elements, { picture = false } = {}) => {
      const board = tmpDir(name);
      for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: name, order: Object.keys(elements) }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      if (picture) {
        fs.writeFileSync(path.join(board, '_blobs', pictureId), bytes);
        fs.writeFileSync(path.join(board, '_blobs', pictureId + '.json'), JSON.stringify({ name: 'diagram.png', contentType: 'image/png', bytes: bytes.length }));
        const other = png([200, 30, 30]);
        fs.writeFileSync(path.join(board, '_blobs', otherPicture), other);
        fs.writeFileSync(path.join(board, '_blobs', otherPicture + '.json'), JSON.stringify({ name: 'other.png', contentType: 'image/png', bytes: other.length }));
      }
      const { url: opened } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const saved = () => Object.fromEntries(fs.readdirSync(path.join(board, 'db/elements')).filter(f => f.endsWith('.json'))
        .map(f => [f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(board, 'db/elements', f), 'utf8'))]));
      return { board, url: opened + '?open_artifacts_bench=1', saved, stop: () => run.run(['stop', board]) };
    };
    // #156: following a link to one picture fetched other pictures across the board.
    it('defers distant pictures until the camera moves to them', async () => {
      const board = await openBoard('whiteboard-distant-pictures', {
        near: { type: 'image', x: 0, y: 0, w: 240, h: 160, src: '_blob/' + pictureId },
        far: { type: 'image', x: 12000, y: 0, w: 240, h: 160, src: '_blob/' + otherPicture },
      }, { picture: true });
      const p = await browser.load(board.url + '#element=near', { ready });
      try {
        assert.ok(await p.waitFor("document.querySelector('#wb-near img')?.naturalWidth === 2"));
        assert.ok(![...p.urls].some(url => url.endsWith('/_blob/' + otherPicture)), 'the distant picture was requested on open');
        await p.evaluate("location.hash = '#element=far'; 1");
        assert.ok(await p.waitFor(`(() => {
          const img = document.querySelector('#wb-far img');
          const box = img?.getBoundingClientRect();
          return img?.naturalWidth === 2 && box.left > 0 && box.right < innerWidth;
        })()`), 'the linked picture loads in view');
        assert.deepEqual(p.problems, []);
      } finally {
        await p.close();
        await board.stop();
      }
    });

    // Dispatches drag events carrying these files at a point of the page: `png` files are drawn, `gif` is a 1×1 GIF over 2 MB, the rest are filler bytes.
    const fileDrag = (p, at, files, { alt = false, types = ['dragenter', 'dragover', 'drop'] } = {}) => p.evaluate(`(async () => {
      const made = await Promise.all(${JSON.stringify(files)}.map(async f => {
        if (f.png) {
          const c = new OffscreenCanvas(f.png[0], f.png[1]);
          const g = c.getContext('2d');
          g.fillStyle = f.color ?? '#3a7';
          g.fillRect(0, 0, f.png[0], f.png[1]);
          return new File([await c.convertToBlob({ type: 'image/png' })], f.name, { type: 'image/png' });
        }
        if (f.gif) {
          const dot = Uint8Array.from(atob('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=='), c => c.charCodeAt(0));
          const blocks = 8500, filler = new Uint8Array(3 + blocks * 256);
          filler.set([0x21, 0xfe]);
          for (let n = 0; n < blocks; n++) filler[2 + n * 256] = 255;
          return new File([dot.slice(0, 19), filler, dot.slice(19)], f.name, { type: 'image/gif' });
        }
        return new File([new Uint8Array(64).fill(7)], f.name, { type: f.type ?? '' });
      }));
      const d = new DataTransfer();
      for (const file of made) d.items.add(file);
      const [x, y] = ${JSON.stringify(at)};
      const node = document.elementFromPoint(x, y);
      for (const type of ${JSON.stringify(types)}) node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: d, clientX: x, clientY: y, altKey: ${alt} }));
      return true;
    })()`);
    const middleOf = (p, selector) => p.evaluate(`(r => [r.left + r.width / 2, r.top + r.height / 2])(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect())`);

    it('puts pictures dropped together in a row beside the first, and keeps the first clear of the top bar', async () => {
      const { url: entry, saved, stop } = await openBoard('whiteboard-drop-rows', { anchor: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 120, h: 80, color: 'white', text: 'Anchor' } });
      const p = await browser.load(entry, { ready });
      const pictures = () => Object.values(saved()).filter(e => e.type === 'image').sort((a, b) => a.x - b.x);
      try {
        await p.evaluate(`window.__openArtifactsWhiteboard.setCamera({ x: -900, y: -500, zoom: 0.5 })`);
        const [left, top, width, height] = await p.evaluate(`(r => [r.left, r.top, r.width, r.height])(${surface}.getBoundingClientRect())`);
        await fileDrag(p, [left + width * 0.3, top + height / 2], [1, 2, 3].map(n => ({ name: `shot-${n}.png`, png: [300, 200] })));
        assert.ok(await until(() => pictures().length === 3 && pictures().every(e => e.src.includes('_blob/')), 10000), `pictures: ${JSON.stringify(pictures())}`);
        const [a, b, c] = pictures();
        assert.deepEqual([b.y, c.y], [a.y, a.y], 'the pictures are in one row');
        assert.equal(b.x, a.x + a.w + 24, 'the second sits 24 to the right of the first');
        assert.equal(c.x, b.x + b.w + 24, 'the third sits 24 to the right of the second');

        await fileDrag(p, [left + width * 0.7, top + 4], [{ name: 'high.png', png: [300, 200] }]);
        assert.ok(await until(() => pictures().length === 4, 10000));
        const high = Object.entries(saved()).find(([, e]) => e.type === 'image' && e.x > c.x)?.[0];
        assert.ok(high, 'the fourth picture landed');
        assert.ok(await p.waitFor(`!!document.querySelector('#wb-${high}')`, 5000));
        const shown = await p.evaluate(`document.querySelector('#wb-${high}').getBoundingClientRect().top`);
        assert.ok(shown >= top + 55, `a picture dropped under the top bar moves below it (top ${shown}, surface ${top})`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await stop(); }
    });

    it('offers to replace a picture a file is dragged over, rings it while Alt is held, and replaces it on an Alt drop', async () => {
      const { url: entry, saved, stop } = await openBoard('whiteboard-drop-replace', {
        pic: { type: 'image', x: 0, y: 0, w: 240, h: 200, src: '_blob/' + pictureId },
      }, { picture: true });
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor("document.querySelector('#wb-pic img')?.naturalWidth > 0", 5000));
        const apple = await p.evaluate(`/Mac|iPhone|iPad/.test(navigator.platform)`);
        const at = await middleOf(p, '#wb-pic');
        const one = [{ name: 'new.png', png: [120, 100], color: '#c33' }];
        await fileDrag(p, at, one, { types: ['dragenter', 'dragover'] });
        assert.ok(await p.waitFor(`document.querySelector('[data-wb-replace-hint]')?.textContent === ${JSON.stringify(apple ? 'Hold \u2325 to replace' : 'Hold Alt to replace')}`, 2000),
          `hint: ${await p.evaluate(`document.querySelector('[data-wb-replace-hint]')?.textContent`)}`);
        assert.ok(await p.evaluate(`${surface}.classList.contains('wb-drop-over')`), 'the board shows it takes the file');
        await fileDrag(p, at, one, { types: ['dragover'], alt: true });
        assert.ok(await p.waitFor(`!!document.querySelector('[data-wb-replace-ring]') && !document.querySelector('[data-wb-replace-hint]')`, 2000), 'holding Alt rings the picture');
        assert.equal(await p.evaluate(`${surface}.classList.contains('wb-drop-over')`), false, 'the board highlight goes while Alt is held');
        await fileDrag(p, at, one, { types: ['drop'], alt: true });
        assert.ok(await until(() => saved().pic.src !== '_blob/' + pictureId, 10000), 'the Alt drop replaced the picture');
        const { x, y, w } = saved().pic;
        assert.deepEqual([x, y, w], [0, 0, 240], 'the picture keeps its place and width');
        assert.equal(Object.keys(saved()).length, 1, 'nothing was added');
        assert.ok(await p.waitFor(`!document.querySelector('[data-wb-replace-ring], [data-wb-replace-hint]')`, 2000), 'the hint goes on the drop');
        await fileDrag(p, at, one);
        assert.ok(await until(() => Object.keys(saved()).length === 2, 10000), 'a drop without Alt adds the file');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await stop(); }
    });

    it('lets a dragged file or link pass over web embeds, and keeps a link dropped outside a text field from opening', async () => {
      const { url: entry, stop } = await openBoard('whiteboard-drag-pass', {
        web: { type: 'html', x: 0, y: 0, w: 402, h: 326, html: '<!doctype html><title>Page</title><p>Hello</p>' },
      });
      const p = await browser.load(entry, { ready });
      const frame = `getComputedStyle(document.querySelector('#wb-web .wb-html-frame')).pointerEvents`;
      const drag = (type, flavor, on = 'document.body') => p.evaluate(`(() => {
        const d = new DataTransfer();
        if (${JSON.stringify(flavor)} === 'file') d.items.add(new File(['x'], 'a.png', { type: 'image/png' }));
        else d.setData('text/uri-list', 'https://example.com/');
        const event = new DragEvent(${JSON.stringify(type)}, { bubbles: true, cancelable: true, composed: true, dataTransfer: d, clientX: 5, clientY: 5 });
        ${on}.dispatchEvent(event);
        return { prevented: event.defaultPrevented, effect: d.dropEffect, marked: document.documentElement.hasAttribute('data-wb-file-drag') };
      })()`);
      try {
        assert.ok(await p.waitFor(`!!document.querySelector('#wb-web .wb-html-frame')`, 5000));
        await clickOn(p, `document.querySelector('#wb-web .wb-html-tab')`);
        assert.ok(await p.waitFor(`document.querySelector('#wb-web').hasAttribute('data-wb-live')`, 5000), 'the embed is live once selected');
        assert.notEqual(await p.evaluate(frame), 'none', 'a live embed takes the pointer');
        assert.equal((await drag('dragenter', 'file')).marked, true, 'a dragged file marks the page');
        assert.equal(await p.evaluate(frame), 'none', 'the embed lets the file pass');
        await drag('drop', 'file');
        assert.equal(await p.evaluate(`document.documentElement.hasAttribute('data-wb-file-drag')`), false, 'the drop clears the mark');
        assert.notEqual(await p.evaluate(frame), 'none');
        const over = await drag('dragover', 'link');
        assert.deepEqual(over, { prevented: true, effect: 'none', marked: true }, 'a link dragged from outside cannot land beside a text field');
        assert.equal((await drag('drop', 'link')).prevented, true, 'a link dropped on the page does not open');
        await p.evaluate(`(() => { const field = document.createElement('div'); field.id = 'field'; field.contentEditable = 'true'; document.body.append(field); })()`);
        assert.equal((await drag('dragover', 'link', `document.getElementById('field')`)).prevented, false, 'a text field still takes the link');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await stop(); }
    });

    it('says when a GIF goes in still, and which HEIC or TIFF files cannot be opened', async () => {
      const { url: entry, saved, stop } = await openBoard('whiteboard-drop-notices', { anchor: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 120, h: 80, color: 'white', text: 'Anchor' } });
      const p = await browser.load(entry, { ready });
      try {
        const at = await p.evaluate(`(r => [r.left + r.width * 0.7, r.top + r.height / 2])(${surface}.getBoundingClientRect())`);
        await fileDrag(p, at, [{ name: 'moving.gif', gif: true }]);
        assert.ok(await p.waitFor(said('GIFs over 2 MB are added as still images.'), 10000), 'the still GIF is not mentioned');
        assert.ok(await until(() => Object.values(saved()).some(e => e.type === 'image'), 10000), 'the GIF went on the board');
        await fileDrag(p, at, [{ name: 'scan.tiff', type: 'image/tiff' }]);
        assert.ok(await p.waitFor(said('TIFF files can\u2019t be opened here. Save as JPEG or PNG and try again.'), 10000), 'the unopened TIFF is not mentioned');
        await fileDrag(p, at, [{ name: 'photo.heic', type: '' }]);
        assert.ok(await p.waitFor(said('HEIC files can\u2019t be opened here. Save as JPEG or PNG and try again.'), 10000), 'a HEIC known by its name is not mentioned');
        assert.equal(Object.values(saved()).filter(e => e.type === 'image').length, 1, 'neither went on the board');
        await p.evaluate(`document.querySelectorAll('[data-toast]').forEach(node => node.setAttribute('data-e2e-earlier', ''))`);
        const newToasts = `[...document.querySelectorAll('[data-toast]:not([data-e2e-earlier])')]`;
        await fileDrag(p, at, [{ name: 'other.heic', type: '' }, { name: 'archive.zip', type: 'application/zip' }]);
        assert.ok(await p.waitFor(`${newToasts}.some(node => node.textContent.includes('HEIC files'))`, 10000), 'the HEIC is mentioned');
        await new Promise(r => setTimeout(r, 600));
        assert.equal(await p.evaluate(`${newToasts}.length`), 1, 'one notice for the drop');
        assert.match(await p.evaluate(`${newToasts}[0].textContent`), /try again\.\s*\S/, 'what became of the other file is said in the same notice');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await stop(); }
    });

    it('lands a picture pasted while typing without ending the typing, and lets Command-Z there take it back until a key is typed', async () => {
      const { url: entry, saved, stop } = await openBoard('whiteboard-landed-undo', { n: { type: 'note', x: 0, y: 0, w: 220, h: 180, color: 'yellow', text: 'start', tilt: 0 } });
      const p = await browser.load(entry, { ready });
      const pictures = () => Object.values(saved()).filter(e => e.type === 'image').length;
      try {
        await p.click(...await middleOf(p, '#wb-n'));
        await p.press('Enter');
        assert.ok(await p.waitFor(`document.activeElement?.isContentEditable === true`, 5000), 'Return opens the note for typing');
        await p.evaluate(`(async () => {
          const c = new OffscreenCanvas(80, 60); c.getContext('2d').fillRect(0, 0, 80, 60);
          const d = new DataTransfer();
          d.items.add(new File([await c.convertToBlob({ type: 'image/png' })], 'pasted.png', { type: 'image/png' }));
          document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d }));
          return true;
        })()`);
        assert.ok(await until(() => pictures() === 1 && Object.values(saved()).find(e => e.type === 'image').src.includes('_blob/'), 10000), 'the picture did not land');
        await new Promise(resolve => setTimeout(resolve, 300));
        assert.equal(await p.evaluate(`document.activeElement?.isContentEditable === true && !!document.activeElement.closest('#wb-n')`), true, 'the typing goes on');
        assert.deepEqual(await p.evaluate(`window.__openArtifactsWhiteboard.state().selection`), ['n'], 'the picture is not selected');
        await p.press('z', mod);
        assert.ok(await until(() => pictures() === 0, 5000), 'Command-Z in the text did not take the picture back');
        assert.equal(await p.evaluate(`document.activeElement?.isContentEditable === true`), true, 'Command-Z ended the typing');
        await p.press('z', { ...mod, shift: true });
        assert.ok(await until(() => pictures() === 1, 5000), 'Shift-Command-Z did not bring the picture again');
        await p.type('x');
        assert.ok(await p.waitFor(`document.activeElement?.textContent.includes('x')`, 2000), 'the key was typed');
        await p.press('z', mod);
        await new Promise(resolve => setTimeout(resolve, 600));
        assert.equal(pictures(), 1, 'after a key is typed, Command-Z is the text\u2019s own');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await stop(); }
    });

    it('takes back a crop when the picture is swapped elsewhere, keeping the swap, and says so', async () => {
      const { board, url: entry, saved, stop } = await openBoard('whiteboard-crop-elsewhere', {
        pic: { type: 'image', x: 0, y: 0, w: 240, h: 200, src: '_blob/' + pictureId },
      }, { picture: true });
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor("document.querySelector('#wb-pic img')?.naturalWidth > 0", 5000));
        await p.clickTimes(...await middleOf(p, '#wb-pic'), 2);
        assert.ok(await p.waitFor("document.querySelector('.wb-crop-handle[data-handle=e]')", 3000), 'a double click crops the picture');
        const [x, y] = await middleOf(p, '.wb-crop-handle[data-handle=e]');
        await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await p.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
        for (const dx of [-20, -40, -60]) await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + dx, y, button: 'left', buttons: 1 });
        await p.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x - 60, y, button: 'left', buttons: 0, clickCount: 1 });
        assert.ok(await until(() => saved().pic.crop !== undefined), 'the crop is saved as it is dragged');
        const cropped = saved().pic;
        fs.writeFileSync(path.join(board, 'db/elements/pic.json'), JSON.stringify({ ...cropped, src: '_blob/' + otherPicture }));
        assert.ok(await p.waitFor(said('The image changed while you were cropping, so the crop was not kept.'), 10000), 'the board did not say why cropping stopped');
        assert.ok(await p.waitFor("!document.querySelector('.wb-crop')", 3000), 'cropping stopped');
        assert.ok(await until(() => saved().pic.crop === undefined, 5000), `the crop stayed: ${JSON.stringify(saved().pic)}`);
        const { x: px, y: py, w, h, src } = saved().pic;
        assert.deepEqual([px, py, w, h], [0, 0, 240, 200], 'the frame is as it was before cropping');
        assert.ok(src.includes(otherPicture), 'the swap from elsewhere stays');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await stop(); }
    });

    it('draws a running web embed into the board picture', async () => {
      const page = '<!doctype html><title>Swatch</title><style>html,body{margin:0;height:100%;background:rgb(10,200,30)}canvas{position:absolute;left:40px;top:40px}</style>'
        + '<canvas id=c width=120 height=80></canvas><script>var g=document.getElementById("c").getContext("2d");g.fillStyle="rgb(200,20,180)";g.fillRect(0,0,120,80);</script>';
      const { url: entry, stop } = await openBoard('whiteboard-embed-picture', { swatch: { type: 'html', x: 0, y: 0, w: 402, h: 326, html: page } });
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(`!!document.querySelector('#wb-swatch .wb-html-frame')`, 5000));
        await new Promise(resolve => setTimeout(resolve, 1500));
        const picture = await p.evaluate(`window.__openArtifactsWhiteboard.picture('png')`, { timeout: 30000 });
        assert.ok(picture, 'no picture');
        const counts = await p.evaluate(`(async () => {
          const img = new Image();
          img.src = 'data:image/png;base64,${picture}';
          await img.decode();
          const ctx = new OffscreenCanvas(img.width, img.height).getContext('2d');
          ctx.drawImage(img, 0, 0);
          const { data } = ctx.getImageData(0, 0, img.width, img.height);
          const near = (i, [r, g, b]) => Math.abs(data[i] - r) < 6 && Math.abs(data[i + 1] - g) < 6 && Math.abs(data[i + 2] - b) < 6;
          let green = 0, pink = 0;
          for (let i = 0; i < data.length; i += 4) { if (near(i, [10, 200, 30])) green++; else if (near(i, [200, 20, 180])) pink++; }
          return { green, pink, size: [img.width, img.height] };
        })()`);
        assert.ok(counts.green > 10000, `the page is not in the picture: ${JSON.stringify(counts)}`);
        assert.ok(counts.pink > 2000, `the page's canvas is not in the picture: ${JSON.stringify(counts)}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await stop(); }
    });
  });

  // Shapes holds the arrow and opens every shape from its caret; Draw takes up the drawing tools, their sizes kept
  // in this browser (opened from the keyboard, the tray takes the focus); a tool dragged off the bar lands where it is
  // dropped; the agent's pictures are stickers; a narrow window folds the bar.
  describe('whiteboard polish: toolbar and pens', { skip: noBrowser }, () => {
    let board, boardUrl;
    const tools = '[aria-label="Board tools"]';
    const stored = () => fs.readdirSync(path.join(board, 'db/elements')).map(name => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', name), 'utf8')));
    const centre = (p, expression) => p.evaluate(`(() => { const r = (${expression}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    const mouse = (p, type, x, y, buttons) => p.cdp('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: 1 });
    const fresh = async () => {
      const p = await browser.load(boardUrl, { ready });
      assert.ok(await p.waitFor(`document.querySelector('#wb-pic')`, 10000));
      return p;
    };

    before(async () => {
      board = tmpDir('whiteboard-polish-toolbar');
      for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, '_blobs', pictureId), bytes);
      fs.writeFileSync(path.join(board, '_blobs', pictureId + '.json'), JSON.stringify({ name: 'dot.png', contentType: 'image/png', bytes: bytes.length }));
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Toolbar', order: ['pic'] }));
      fs.writeFileSync(path.join(board, 'db/elements/pic.json'), JSON.stringify({ type: 'image', x: 0, y: 0, w: 120, h: 100, src: '_blob/' + pictureId, alt: 'A green dot', by: 'agent' }));
      ({ url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });

    it('puts the arrow under Shapes, opens every shape from its caret and hands focus back from the tray', async () => {
      const p = await fresh();
      const item = name => `document.querySelector('[role="dialog"] button[aria-label="${name}"]')`;
      try {
        assert.equal(await p.evaluate(`document.querySelector('${tools} button[aria-label="Arrow"]')`), null, 'no Arrow button of its own');
        assert.ok(await p.evaluate(`document.querySelector('${tools} [data-testid="wb-media"]') !== null`), 'Media has its button');
        await clickOn(p, `document.querySelector('${tools} button[aria-label="More shapes"]')`);
        assert.ok(await p.waitFor(item('Rectangle'), 3000), 'the caret opens the shapes');
        assert.equal(await p.evaluate(`document.querySelector('[role="dialog"] button')?.getAttribute('aria-label')`), 'Rectangle', 'Rectangle comes first');
        assert.equal(await p.evaluate(item('Rounded rectangle')), null, 'no rounded rectangle');
        await clickOn(p, item('Arrow'));
        assert.ok(await p.waitFor(`document.querySelector('.wb-surface')?.classList.contains('wb-tool-arrow')`, 3000), 'the arrow is in hand');
        assert.ok(await p.waitFor(`document.querySelector('.wb-tray[aria-label="Arrow"] [role="radiogroup"][aria-label="Ink color"]')`, 3000), 'the arrow tray offers its colors');
        assert.ok(await p.evaluate(`document.querySelector('${tools} button[aria-label="Shapes"]').getAttribute('aria-pressed') === 'true'`), 'Shapes is on for the arrow');
        await p.evaluate(`document.querySelector('.wb-tray button').focus()`);
        await p.press('Escape');
        assert.ok(await p.waitFor(`document.activeElement?.closest('[data-wb-opener="shapes"]') !== null`, 3000), 'Escape in the tray goes back to Shapes');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('draws with the size picked in the drawing tools and keeps it for the next visit', async () => {
      let p = await fresh();
      try {
        await p.evaluate(`localStorage.removeItem('open-artifacts-whiteboard-pens')`);
        await p.evaluate(`document.querySelector('${tools} button[aria-label="Draw"]').focus()`);
        await p.press('Enter');
        assert.ok(await p.waitFor(`document.querySelector('.wb-case [data-slot="pen"][aria-pressed="true"]')`, 3000), 'the drawing tools stand with the pen in hand');
        assert.ok(await p.waitFor(`document.activeElement?.matches('.wb-case [data-slot="pen"]')`, 3000), 'Draw from the keyboard puts the focus on the pen in hand');
        await p.press('Enter');
        assert.ok(await p.waitFor(`document.activeElement?.closest('[role="radiogroup"][aria-label="Size"]') !== null && document.activeElement?.getAttribute('aria-label') === 'Medium'`, 3000), 'its options open on the size picked');
        await clickOn(p, `document.querySelector('.wb-case [role="radiogroup"][aria-label="Size"] [aria-label="Thick"]')`);
        assert.ok(await p.waitFor(`JSON.parse(localStorage.getItem('open-artifacts-whiteboard-pens') ?? '{}').size?.pen === 2`, 3000), 'the size is kept');
        const before = stored().filter(el => el.type === 'stroke').length;
        const [x, y] = await centre(p, `document.querySelector('[data-testid="board-surface"]')`);
        await mouse(p, 'mousePressed', x - 200, y - 120, 1);
        for (let i = 1; i <= 8; i++) await mouse(p, 'mouseMoved', x - 200 + i * 12, y - 120 + (i % 2) * 6, 1);
        await mouse(p, 'mouseReleased', x - 104, y - 120, 0);
        assert.ok(await until(() => stored().filter(el => el.type === 'stroke').length === before + 1), 'the stroke was saved');
        assert.equal(stored().find(el => el.type === 'stroke' && el.width === 20)?.width, 20, 'the stroke has the picked size');
        await p.close();
        p = await fresh();
        await clickOn(p, `document.querySelector('${tools} button[aria-label="Draw"]')`);
        await clickOn(p, `document.querySelector('.wb-case [data-slot="pen"]')`);
        assert.ok(await p.waitFor(`document.querySelector('.wb-case [role="radiogroup"][aria-label="Size"] [aria-label="Thick"]')?.getAttribute('aria-checked') === 'true'`, 3000), 'the size is picked again');
        await p.evaluate(`localStorage.removeItem('open-artifacts-whiteboard-pens')`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('places a note where one is dragged off the tool bar', async () => {
      const p = await fresh();
      try {
        const noteIds = () => fs.readdirSync(path.join(board, 'db/elements')).filter(name => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', name), 'utf8')).type === 'note').map(name => name.replace(/\.json$/, ''));
        const before = noteIds();
        const [bx, by] = await centre(p, `document.querySelector('${tools} button[aria-label="Note"]')`);
        const [x, y] = await centre(p, `document.querySelector('[data-testid="board-surface"]')`);
        await mouse(p, 'mouseMoved', bx, by, 0);
        await mouse(p, 'mousePressed', bx, by, 1);
        for (let i = 1; i <= 10; i++) await mouse(p, 'mouseMoved', bx + ((x + 150) - bx) * i / 10, by + ((y - 120) - by) * i / 10, 1);
        assert.ok(await p.waitFor(`document.querySelector('.wb-surface')?.classList.contains('wb-tool-note')`, 3000), 'the dragged tool is in hand');
        await mouse(p, 'mouseReleased', x + 150, y - 120, 0);
        assert.ok(await until(() => noteIds().length === before.length + 1), 'a note was placed');
        const id = noteIds().find(each => !before.includes(each));
        const dropped = await centre(p, `document.querySelector('#wb-${id}')`);
        assert.ok(Math.abs(dropped[0] - (x + 150)) < 40 && Math.abs(dropped[1] - (y - 120)) < 40, `the note sits at the drop, not at ${dropped}`);
        assert.ok(await p.waitFor(`document.querySelector('.wb-surface')?.classList.contains('wb-tool-select')`, 3000), 'the tool goes back to Select');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('offers the agent pictures as stickers and places a copy where the board is clicked', async () => {
      const p = await fresh();
      const cell = `document.querySelector('[role="group"][aria-label="On this board"] [data-sticker-picture="pic"]')`;
      try {
        await clickOn(p, `document.querySelector('${tools} button[aria-label="Stickers"]')`);
        assert.ok(await p.waitFor(cell, 5000), 'the picture is in the panel');
        assert.equal(await p.evaluate(`document.querySelector('[aria-label="Upload a picture"]')`), null, 'no upload cell in the panel');
        assert.equal(await p.evaluate(`${cell}.getAttribute('aria-label')`), 'Pick sticker: A green dot');
        await clickOn(p, cell);
        const before = stored().filter(el => el.type === 'image').length;
        const [x, y] = await centre(p, `document.querySelector('[data-testid="board-surface"]')`);
        await p.click(x + 180, y + 140);
        assert.ok(await until(() => stored().filter(el => el.type === 'image').length === before + 1), 'a copy was placed');
        const copy = stored().find(el => el.type === 'image' && el.w !== 120);
        assert.equal(copy?.src, stored().find(el => el.type === 'image' && el.w === 120)?.src, 'the copy shows the same picture');
        assert.equal(Math.max(copy.w, copy.h), 96, 'the copy is twice a sticker');

        // Dragged out of the panel, a copy lands where it is let go.
        await clickOn(p, `document.querySelector('${tools} button[aria-label="Stickers"]')`);
        assert.ok(await p.waitFor(cell, 5000));
        const from = await centre(p, cell);
        await p.dragMouse(from, [x - 220, y - 160], { steps: 12 });
        assert.ok(await until(() => stored().filter(el => el.type === 'image').length === before + 2), 'a dragged copy was placed');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('on a touch screen offers Shapes in a tray, adds a picture from Media at once and drops dividers on a narrow one', async () => {
      const p = await fresh();
      const picture = path.join(tmpDir('whiteboard-touch-pick'), 'dot.png');
      fs.writeFileSync(picture, bytes);
      const dividers = `[...document.querySelectorAll('${tools} .wb-divider')].filter(d => getComputedStyle(d).display !== 'none').length`;
      try {
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 740, deviceScaleFactor: 2, mobile: true });
        await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        assert.ok(await p.waitFor("matchMedia('(pointer: coarse) and (max-width:599px)').matches", 5000));
        await p.cdp('Page.reload', {});
        assert.ok(await p.waitFor(ready, 10000));
        assert.equal(await p.evaluate(`document.querySelector('${tools} button[aria-label="More shapes"]')`), null, 'no caret on a touch screen');
        assert.equal(await p.evaluate(`document.querySelector('${tools} button[aria-label="Section"]')`), null, 'the section moves under Shapes');
        assert.ok(await p.waitFor(`${dividers} > 0`, 3000), 'a 390px window has room for the dividers');
        await clickOn(p, `document.querySelector('${tools} button[aria-label="Shapes"]')`);
        assert.ok(await p.waitFor(`document.querySelector('.wb-tray[aria-label="Shapes"] button[aria-label="Arrow"]') && document.querySelector('.wb-tray[aria-label="Shapes"] button[aria-label="Section"]')`, 3000), 'the tray offers the arrow and the section');
        await p.press('Escape');
        await p.cdp('Page.setInterceptFileChooserDialog', { enabled: true });
        const before = stored().filter(el => el.type === 'image').length;
        await clickOn(p, `document.querySelector('${tools} [data-testid="wb-media"]')`);
        assert.equal(await p.evaluate(`document.querySelector('[role="menu"]')`), null, 'no menu: the picker opens at once');
        const { result } = await p.cdp('Runtime.evaluate', { expression: `document.querySelector('input[type="file"]')` });
        await p.cdp('DOM.setFileInputFiles', { files: [picture], objectId: result.objectId });
        assert.ok(await until(() => stored().filter(el => el.type === 'image').length === before + 1), 'the chosen file lands on the board');
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 300, height: 640, deviceScaleFactor: 2, mobile: true });
        assert.ok(await p.waitFor(`${dividers} === 0`, 3000), 'a 300px window drops the dividers');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('shortens Ask to its icon, then folds tools into More tools on a narrow window', async () => {
      const waiting = await run.start(['wait', board, '--timeout', '30'], { firstLine: false });
      const p = await fresh();
      const bar = `document.querySelector('${tools}')`;
      const ask = `[...document.querySelectorAll('${tools} button')].find(b => /^Ask /.test(b.textContent.trim()))`;
      try {
        assert.ok(await p.waitFor(ask, 15000), 'the Ask button shows for a waiting agent');
        assert.ok(await p.evaluate(`!${bar}.hasAttribute('data-fold-short') && getComputedStyle(${ask}.querySelector('svg')).display === 'none'`), 'a wide window shows Ask in full');
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: false });
        assert.ok(await p.waitFor(`document.querySelector('${tools} button[aria-label="More tools"]')?.getClientRects().length > 0`, 5000), 'More tools shows');
        assert.ok(await p.evaluate(`${bar}.hasAttribute('data-fold-short') && getComputedStyle(${ask}.querySelector('svg')).display !== 'none'`), 'Ask shows only its icon');
        assert.ok(await p.evaluate(`document.querySelector('${tools} [data-fold-row]').contains(${ask})`), 'Ask stays on the bar');
        assert.ok(await p.evaluate(`document.querySelector('${tools} [data-fold-card] button[aria-label="Stickers"]') !== null`), 'Stickers folded first');
        assert.ok(await p.evaluate(`document.querySelector('${tools} [data-fold-row] button[aria-label="Select"]') !== null`), 'Select stays on the bar');
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
        assert.ok(await p.waitFor(`!(document.querySelector('${tools} button[aria-label="More tools"]')?.getClientRects().length > 0) && !${bar}.hasAttribute('data-fold-short')`, 5000), 'a wide window unfolds');
        assert.deepEqual(p.problems, []);
      } finally {
        await p.close();
        waiting.child?.kill('SIGTERM');
        await waiting.exited;
      }
    });
  });

  describe('whiteboard polish: following and presence', { skip: noBrowser }, () => {
    const at = selector => `document.querySelector('${selector}')`;
    const center = selector => `(() => { const r = ${at(selector)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    /** Keeps every announcement: the next one replaces what the live region says. */
    const hear = p => p.evaluate(`(() => {
      window.__heard = [];
      new MutationObserver(() => { const text = document.querySelector('.wb-announcer')?.textContent; if (text) window.__heard.push(text); })
        .observe(document.body, { subtree: true, childList: true, characterData: true });
    })()`);
    const said = text => `window.__heard.some(each => each.startsWith(${JSON.stringify(text)}))`;
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    /** A board of two pages, "First" and "Second", with `elements` (`page: 'p2'` puts one on the second). */
    const pagedBoard = (name, elements) => {
      const board = tmpDir(name);
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Presence', order: Object.keys(elements) }));
      fs.writeFileSync(path.join(board, 'db/board/pages.json'), JSON.stringify({ pages: { p1: { name: 'First', at: 1 }, p2: { name: 'Second', at: 2 } } }));
      for (const [id, element] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(element));
      return board;
    };
    const shape = (text, x, extra = {}) => ({ type: 'shape', kind: 'rect', x, y: 0, w: 160, h: 100, color: 'yellow', text, ...extra });
    /** Says `patch` in the room as another tab, `client`. */
    const presence = (p, client, patch) =>
      p.evaluate(`fetch(new URL('_api/presence', location.href), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify({ client, patch })}) }).then(r => r.status)`);
    const openList = async p => {
      if (!await p.evaluate(`!!${at('[data-wb-pages-list]')}`)) await p.click(...await p.evaluate(center('[data-wb-pages-button]')));
      assert.ok(await p.waitFor(at('[data-wb-page-row="p2"] [data-wb-page-name]'), 3000), 'the pages list did not open');
    };

    it('shows who is on each page, follows a face, hangs the follow tab, and stops when they follow back', { timeout: 60000 }, async () => {
      const board = pagedBoard('whiteboard-presence', { a: shape('first', 0), b: shape('second', 0, { page: 'p2' }) });
      const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const p = await browser.load(boardUrl, { ready });
      const face = '[data-wb-page-row="p1"] [data-wb-page-faces] [data-wb-face="u-ada"]';
      const tab = '.wb-follow .wb-follow-tab';
      try {
        assert.ok(await p.waitFor(`!!${at('.wb-elements [data-wb-id="a"]')}`, 10000));
        const peers = `fetch(new URL('_api/peers', location.href)).then(r => r.json()).then(b => b.peers.map(peer => peer.id))`;
        assert.ok(await p.waitFor(`${peers}.then(ids => ids.length === 1)`, 5000), 'this tab is not in the room');
        const [self] = await p.evaluate(peers);
        // Two tabs of one person count once; this tab is not shown.
        for (const client of ['fake-ada', 'fake-ada-2']) assert.equal(await presence(p, client, { user: 'u-ada', camera: { x: -50, y: -50, zoom: 1 }, viewport: { w: 1000, h: 700 } }), 200);
        assert.equal(await presence(p, 'fake-bo', { user: 'u-bo', page: 'p2' }), 200);

        await openList(p);
        assert.ok(await p.waitFor(`${at(face)} && document.querySelectorAll('[data-wb-page-row="p2"] [data-wb-face]').length === 1`, 5000), 'no faces on the pages people are on');
        assert.equal(await p.evaluate(`document.querySelectorAll('[data-wb-page-row="p1"] [data-wb-face]').length`), 1, 'one person, or this tab, shows twice');
        assert.match(await p.evaluate(`document.getElementById('wb-page-faces-p1').textContent`), /^On this page: \S/);
        assert.ok(await p.evaluate(`${at('[data-wb-page-row="p1"] [data-wb-page-name]')}.getAttribute('aria-describedby').split(' ').includes('wb-page-faces-p1')`), 'the row does not say who is there');

        // A click on the face follows them: the tab hangs from the top edge, with an outline round the board.
        await hear(p);
        await p.click(...await p.evaluate(center(face)));
        assert.ok(await p.waitFor(`!!${at(tab)} && !!${at('.wb-follow[data-framed]')}`, 5000), 'no follow tab after a click on the face');
        assert.match(await p.evaluate(`${at(tab)}.textContent`), /Stop$/);
        assert.ok(await p.waitFor(said('Following '), 3000), `following was not said: ${await p.evaluate('JSON.stringify(window.__heard)')}`);

        // On a phone-sized touch screen the top bars hide while following a person.
        await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 480, height: 800, deviceScaleFactor: 1, mobile: false });
        assert.ok(await p.waitFor(`document.documentElement.hasAttribute('data-wb-bars-hide')`, 3000), 'the bars stay on a small touch screen');
        await p.cdp('Emulation.clearDeviceMetricsOverride');
        await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
        assert.ok(await p.waitFor(`!document.documentElement.hasAttribute('data-wb-bars-hide')`, 3000), 'the bars stay hidden on a wide screen');

        // Following each other would go round in circles: once they follow back, this tab stops.
        await pause(1700);
        assert.equal(await presence(p, 'fake-ada', { follows: self }), 200);
        assert.ok(await p.waitFor(`!${at('.wb-follow')}`, 5000), 'still following someone who follows back');
        assert.ok(await p.waitFor(said('Stopped following '), 3000), 'stopping was not said');

        // They ask everyone to follow: this tab follows; after Escape a note offers to follow again.
        assert.equal(await presence(p, 'fake-ada', { follows: null, leading: 7 }), 200);
        assert.ok(await p.waitFor(`!!${at(tab)}`, 5000), 'a new ask to follow is not followed');
        await p.press('Escape');
        const asked = '.wb-follow [data-wb-follow-asked]';
        assert.ok(await p.waitFor(`!${at(tab)} && !!${at(asked)}`, 5000), 'no note when someone asks everyone to follow');
        assert.equal(await p.evaluate(`${at(asked)}.getAttribute('aria-label')`), 'Asked to follow');
        assert.match(await p.evaluate(`${at(asked)}.textContent`), / asked everyone to followFollow$/);
        assert.equal(await p.evaluate(`!!${at('.wb-follow[data-framed]')}`), false, 'the board is framed while not following');
        await p.click(...await p.evaluate(center(`${asked} button`)));
        assert.ok(await p.waitFor(`!!${at(tab)} && !${at(asked)}`, 5000), 'Follow on the note does not follow');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });

    it('opens a page\'s menu with a right-click and with Shift-F10, keeping the row picked and giving the focus back', { timeout: 60000 }, async () => {
      const board = pagedBoard('whiteboard-page-menu', { a: shape('first', 0), b: shape('second', 0, { page: 'p2' }) });
      const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const p = await browser.load(boardUrl, { ready });
      const name = '[data-wb-page-row="p2"] [data-wb-page-name]';
      const menuOpen = `${at('[data-wb-page-row="p2"] [data-wb-page-menu]')}?.getAttribute('aria-expanded') === 'true'`;
      try {
        await openList(p);
        await p.rightClick(...await p.evaluate(center(name)));
        assert.ok(await p.waitFor(menuOpen, 3000), 'a right-click on the row did not open its menu');
        assert.notEqual(await p.evaluate(`getComputedStyle(${at('[data-wb-page-row="p2"]')}).backgroundColor`), 'rgba(0, 0, 0, 0)', 'the row lost its picked look');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!(${menuOpen})`, 3000));

        await openList(p);
        await p.evaluate(`${at(name)}.focus()`);
        await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 });
        await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 });
        assert.ok(await p.waitFor(menuOpen, 3000), 'Shift-F10 did not open the row\'s menu');
        assert.ok(await p.waitFor(`!!document.activeElement?.closest('[role=menu]')`, 3000), 'the menu did not take the focus');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!(${menuOpen}) && document.activeElement === ${at(name)}`, 3000), `the focus went to ${await p.evaluate('document.activeElement?.outerHTML.slice(0, 80)')}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });

    it('marks what the agent changes, counts changes out of view, dots the pages it changed and says what it did', { timeout: 90000 }, async () => {
      const board = pagedBoard('whiteboard-turn', { a: shape('first', 0), far: shape('far', 9000), b: shape('second', 0, { page: 'p2' }) });
      const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const p = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
      const write = (...ops) => run.json(['write-db', board, JSON.stringify(ops)]);
      const text = (id, value) => ({ op: 'update', path: `elements/${id}`, data: { text: value } });
      const banner = `document.querySelector('[data-wb-follow-agent-banner] [role=group][aria-label="Following the agent"]')`;
      const pill = `document.querySelector('[role=group][aria-label="Changed while the agent works"]')`;
      try {
        assert.ok(await p.waitFor(`!!${at('.wb-elements [data-wb-id="a"]')} && window.__openArtifactsWhiteboard?.state().camera.zoom > 0`, 10000));
        await p.evaluate('window.__openArtifactsWhiteboard.setCamera({ x: -300, y: -200, zoom: 1 })');
        // The first outside write makes the agent busy; what it changes next is marked.
        await write(text('a', 'first again'));
        await pause(1200);
        await write(text('a', 'first, third time'));
        assert.ok(await p.waitFor(`document.querySelectorAll('.wb-turn-mark').length > 0`, 5000), 'what the agent changed is not marked');
        assert.ok(await p.waitFor(`!!${at('.wb-turn-cursor')}`, 3000), 'no agent cursor while it works');

        // A change out of view is work to follow; once following stops, the next one is counted instead.
        await write(text('far', 'far, changed'));
        assert.ok(await p.waitFor(banner, 5000), 'a change out of view is not followed');
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.state().camera.x > 5000`, 5000), 'the view did not go to the change');
        // On a phone-sized touch screen the top bars move down under the tab while following the agent.
        await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 480, height: 800, deviceScaleFactor: 1, mobile: false });
        assert.ok(await p.waitFor(`document.documentElement.hasAttribute('data-wb-bars-drop') && !!${banner}`, 3000), 'the bars do not move down on a small touch screen');
        await p.cdp('Emulation.clearDeviceMetricsOverride');
        await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
        assert.ok(await p.waitFor(`!document.documentElement.hasAttribute('data-wb-bars-drop')`, 3000), 'the bars stay down on a wide screen');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!${banner}`, 3000), 'Escape did not stop following');
        await write(text('a', 'first, fourth time'));
        assert.ok(await p.waitFor(pill, 5000), 'a change out of view is not counted');
        assert.match(await p.evaluate(`${pill}.textContent`), /1 to see/);

        // A change on the other page puts a dot on the pages button and the page's row, until the page opens.
        await write(text('b', 'second, changed'));
        assert.ok(await p.waitFor(`!!${at('[data-wb-pages-button] [data-wb-changed-dot]')}`, 5000), 'no dot on the pages button');
        assert.equal(await p.evaluate(`${at('[data-wb-pages-button]')}.getAttribute('aria-label')`), 'First, 2 pages, changed');
        await openList(p);
        assert.equal(await p.evaluate(`${at('[data-wb-page-row="p2"] [data-wb-page-name]')}.getAttribute('aria-label')`), 'Second, changed');
        assert.ok(await p.evaluate(`!!${at('[data-wb-page-row="p2"] [data-wb-changed-dot]')}`), 'no dot on the page\'s row');
        await p.click(...await p.evaluate(center('[data-wb-page-row="p2"] [data-wb-page-name]')));
        assert.ok(await p.waitFor(`!${at('[data-wb-pages-button] [data-wb-changed-dot]')}`, 3000), 'opening the page left its dot');

        // Once the agent stops, a line says what it did.
        assert.ok(await p.waitFor(`/updated \\d+ items?$/.test(${at('.wb-done')}?.textContent ?? '')`, 20000), 'nothing said what the agent did');
        assert.ok(await p.waitFor(`document.querySelectorAll('.wb-turn-mark').length === 0`, 3000), 'the marks stay after the turn');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });

    it('shows the agent at work on an empty board, and how long it usually takes', { timeout: 60000 }, async () => {
      const board = tmpDir('whiteboard-empty-wait');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Empty', order: [] }));
      const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const p = await browser.load(boardUrl, { ready });
      const label = `${at('.wb-empty-agent .wb-cursor-name')}?.textContent`;
      try {
        await run.json(['write-db', board, JSON.stringify([{ op: 'update', path: 'board/meta', data: { title: 'Empty board' } }])]);
        assert.ok(await p.waitFor(`!!${at('.wb-empty-stage')}`, 5000), 'no agent on the empty board while it works');
        assert.equal(await p.evaluate(`${at('.wb-empty-busy [role=status]')}.textContent`), 'The agent is working\u2026');
        assert.ok(await p.waitFor(`${label} === 'Usually a minute or two'`, 6000), `the line stays ${await p.evaluate(label)}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });
  });

  describe('whiteboard polish: tables', { skip: noBrowser }, () => {
    let board, entry;
    const table = {
      type: 'table', x: 100, y: 100, head: true, color: 'white', aligns: { c3: 'right' },
      cols: { c1: { at: 1 }, c2: { at: 2 }, c3: { at: 3 } },
      rows: { r1: { at: 1, c1: 'Name', c2: 'Qty', c3: 'Cost' }, r2: { at: 2, c1: 'A', c2: '1', c3: '$1' }, r3: { at: 3, c1: 'B', c2: '2', c3: '$2' }, r4: { at: 4, c1: 'C', c2: '3', c3: '$3' } },
    };
    const file = () => path.join(board, 'db/elements/t.json');
    const saved = () => JSON.parse(fs.readFileSync(file(), 'utf8'));
    const rowOrder = () => Object.entries(saved().rows).sort(([, a], [, b]) => a.at - b.at).map(([id]) => id);
    const center = selector => `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const cell = (row, col) => `[data-wb-row="${row}"][data-wb-col="${col}"]`;
    const rowHandle = '[data-testid=table-row-handle]';
    const colHandle = '[data-testid=table-column-handle]';
    const menuRows = `JSON.stringify([...document.querySelectorAll('[role=menu]')].at(-1) ? [...[...document.querySelectorAll('[role=menu]')].at(-1).querySelectorAll('[role^=menuitem]')].map(e => e.textContent.trim()) : [])`;
    const menuItem = label => `[...document.querySelectorAll('[role^=menuitem]')].find(e => e.textContent.trim() === ${JSON.stringify(label)})`;
    const said = text => `(document.querySelector('.wb-announcer')?.textContent ?? '').includes(${JSON.stringify(text)})`;
    const selection = `JSON.stringify(window.__openArtifactsWhiteboard.state().selection)`;
    const restore = () => fs.writeFileSync(file(), JSON.stringify(table));

    /** Opens the board with the table selected and the pointer over a cell, so its handles show. */
    const openOver = async (row, col) => {
      const p = await browser.load(entry, { ready });
      assert.ok(await p.waitFor(`document.querySelector('${cell('r2', 'c1')}')`, 10000));
      await p.click(...await p.evaluate(center(cell('r2', 'c1'))));
      assert.ok(await p.waitFor(`${selection} === '["t"]'`, 5000), 'the table is selected');
      await p.hover(...await p.evaluate(center(cell(row, col))));
      assert.ok(await p.waitFor(`document.querySelector('${rowHandle}') && document.querySelector('${colHandle}')`, 3000), 'the handles show');
      return p;
    };

    before(async () => {
      board = tmpDir('whiteboard-tables');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Tables', order: ['t'] }));
      restore();
      const { url } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const at = new URL(url);
      at.searchParams.set('open_artifacts_bench', '1');
      entry = at.href;
    });
    after(async () => { await run.run(['stop', board]); });

    it('draws each column in its own alignment, rounds the table and keeps the add buttons 13 pixels off it', async () => {
      restore();
      const p = await openOver('r3', 'c2');
      try {
        assert.equal(await p.evaluate(`document.querySelector('${cell('r3', 'c3')}').dataset.wbSide`), 'right', 'the column keeps its alignment');
        assert.equal(await p.evaluate(`getComputedStyle(document.querySelector('${cell('r3', 'c3')}')).textAlign`), 'right');
        assert.equal(await p.evaluate(`getComputedStyle(document.querySelector('${cell('r3', 'c1')}')).textAlign`), 'left', 'the others follow the table');
        assert.equal(await p.evaluate(`getComputedStyle(document.querySelector('#wb-t')).borderTopLeftRadius`), '3px');
        assert.equal(await p.evaluate(`document.querySelector('#wb-t').hasAttribute('data-boxed')`), true);
        assert.equal(await p.evaluate(`getComputedStyle(document.querySelector('.wb-sel-frame')).borderTopLeftRadius`), '3px', 'the selection frame follows the corners');
        const gaps = await p.evaluate(`(() => {
          const t = document.querySelector('#wb-t').getBoundingClientRect();
          const row = document.querySelector('.wb-table-add-row').getBoundingClientRect();
          const col = document.querySelector('.wb-table-add-col').getBoundingClientRect();
          return [Math.round(row.top - t.bottom), Math.round(col.left - t.right), Math.round(row.width), Math.round(col.height)];
        })()`);
        assert.deepEqual(gaps, [13, 13, 24, 24], 'the add buttons sit 13 pixels off and are 24 across');
        assert.equal(await p.evaluate(`document.querySelector('${rowHandle}').getAttribute('aria-label')`), 'Row options');
        assert.equal(await p.evaluate(`document.querySelector('${colHandle}').getAttribute('aria-label')`), 'Column options');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('picks a column with its handle and aligns it from the selection bar', async () => {
      restore();
      const p = await openOver('r3', 'c2');
      try {
        await p.click(...await p.evaluate(center(colHandle)));
        assert.ok(await p.waitFor(`${menuRows} === '["Insert column left","Insert column right","Delete column"]'`, 3000), 'the column menu opens');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!document.querySelector('[role=menu]')`, 3000), 'the menu closes');
        assert.ok(await p.waitFor(`document.querySelector('[data-testid=table-lines-picked]')`, 3000), 'the column stays picked');
        assert.equal(await p.evaluate(selection), '["t"]', 'the table stays selected');
        const align = '[data-wb-bar="selection"] button[aria-label^="Alignment"]';
        assert.equal(await p.evaluate(`document.querySelector('${align}').getAttribute('aria-label')`), 'Alignment: Left', 'the bar shows the column\u2019s alignment');
        await p.click(...await p.evaluate(center(align)));
        assert.ok(await p.waitFor(menuItem('Center'), 3000));
        await p.evaluate(`${menuItem('Center')}.click()`);
        assert.ok(await until(() => saved().aligns?.c2 === 'center'), 'the picked column is aligned');
        assert.deepEqual(saved().aligns, { c2: 'center', c3: 'right' }, 'the other columns keep theirs');
        assert.equal(saved().textAlign, undefined, 'the table keeps its own');
        assert.ok(await p.waitFor(`document.querySelector('${cell('r2', 'c2')}').dataset.wbSide === 'center'`, 3000), 'the column draws centered');
        assert.ok(await p.waitFor(said('Text aligned'), 3000));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('aligns the column of the cell being typed in from the selection bar', async () => {
      restore();
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(`document.querySelector('${cell('r3', 'c1')}')`, 10000));
        await p.clickTimes(...await p.evaluate(center(cell('r3', 'c1'))), 2);
        assert.ok(await p.waitFor(`document.querySelector('${cell('r3', 'c1')} [contenteditable=true]')`, 3000), 'the cell opens for typing');
        const align = '[data-wb-bar="selection"] button[aria-label^="Alignment"]';
        assert.ok(await p.waitFor(`document.querySelector('${align}')?.getAttribute('aria-label') === 'Alignment: Left'`, 3000), 'the bar shows the cell\u2019s alignment');
        // The bar is drawn again for typing (a new button, moved) just after the cell opens: press it once it holds still.
        const steady = () => p.evaluate(`new Promise(resolve => { const button = document.querySelector('${align}'); const at = () => JSON.stringify(button?.getBoundingClientRect()); const was = at(); setTimeout(() => resolve(button !== null && document.querySelector('${align}') === button && was === at()), 150); })`);
        for (let i = 0; i < 20 && !await steady(); i++);
        await p.click(...await p.evaluate(center(align)));
        assert.ok(await p.waitFor(menuItem('Right'), 3000));
        await p.evaluate(`${menuItem('Right')}.click()`);
        assert.ok(await until(() => saved().aligns?.c1 === 'right'), 'the cell\u2019s column is aligned');
        assert.equal(saved().textAlign, undefined, 'not the whole table');
        assert.ok(await p.waitFor(`document.querySelector('${cell('r2', 'c1')}').dataset.wbSide === 'right'`, 3000), 'the whole column draws on the right');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('picks rows with Shift and deletes them with Delete', async () => {
      restore();
      const p = await openOver('r2', 'c1');
      try {
        await p.click(...await p.evaluate(center(rowHandle)));
        assert.ok(await p.waitFor(`${menuRows} === '["Insert row above","Insert row below","Delete row"]'`, 3000));
        await p.press('Escape');
        assert.ok(await p.waitFor(`!document.querySelector('[role=menu]')`, 3000));
        await p.hover(...await p.evaluate(center(cell('r3', 'c1'))));
        assert.ok(await p.waitFor(`(() => { const h = document.querySelector('${rowHandle}').getBoundingClientRect(), c = document.querySelector('${cell('r3', 'c1')}').getBoundingClientRect(); return h.top > c.top && h.bottom < c.bottom; })()`, 3000), 'the handle follows the pointer');
        await p.click(...await p.evaluate(center(rowHandle)), { shift: true });
        assert.ok(await p.waitFor(said('2 rows selected'), 3000), 'the pick is said');
        assert.equal(await p.evaluate(`document.querySelectorAll('[data-testid=table-lines-picked]').length`), 1, 'neighbouring rows are marked as one band');
        await p.press('Delete');
        assert.ok(await until(() => rowOrder().join() === 'r1,r4'), 'both rows are deleted');
        assert.ok(await p.waitFor(said('2 rows deleted'), 3000));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('switches the header row off and adds a row above from the first row\u2019s handle', async () => {
      restore();
      const p = await openOver('r1', 'c1');
      try {
        await p.click(...await p.evaluate(center(rowHandle)));
        assert.ok(await p.waitFor(`${menuRows} === '["Insert row below","Header row","Delete row"]'`, 3000), 'no row goes above the header row');
        assert.equal(await p.evaluate(`${menuItem('Header row')}.querySelector('svg') !== null`), true, 'the header row is checked');
        await p.evaluate(`${menuItem('Header row')}.click()`);
        assert.ok(await until(() => saved().head === false), 'the header row is off');
        assert.ok(await p.waitFor(said('Header row off'), 3000));
        await p.hover(...await p.evaluate(center(cell('r1', 'c2'))));
        await p.click(...await p.evaluate(center(rowHandle)));
        assert.ok(await p.waitFor(menuItem('Insert row above'), 3000));
        await p.evaluate(`${menuItem('Insert row above')}.click()`);
        assert.ok(await until(() => rowOrder().length === 5 && rowOrder()[1] === 'r1'), 'a row is added above the first');
        assert.ok(await p.waitFor(said('Row added'), 3000));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('moves a row by dragging its handle to another edge', async () => {
      restore();
      const p = await openOver('r2', 'c1');
      try {
        const from = await p.evaluate(center(rowHandle));
        const to = await p.evaluate(`(() => { const r = document.querySelector('${cell('r4', 'c1')}').getBoundingClientRect(); return [${from[0]}, r.bottom - 2]; })()`);
        await p.dragMouse(from, to, { steps: 12 });
        assert.ok(await until(() => rowOrder().join() === 'r1,r3,r4,r2'), 'the row lands below the last');
        assert.ok(await p.waitFor(said('Row moved'), 3000));
        assert.equal(await p.evaluate(`document.querySelector('[data-testid=table-drop-line]')`), null, 'the drop line goes');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('offers Insert, Move, Header row and Delete in a cell\u2019s menu, and moves the cell\u2019s row', async () => {
      restore();
      const p = await browser.load(entry, { ready });
      try {
        assert.ok(await p.waitFor(`document.querySelector('${cell('r2', 'c2')}')`, 10000));
        await p.rightClick(...await p.evaluate(center(cell('r2', 'c2'))));
        assert.ok(await p.waitFor(menuItem('Insert'), 3000));
        const top = await p.evaluate(`[...document.querySelector('[role=menu]').children].flatMap(e => e.matches('[role^=menuitem]') ? [e.textContent.trim()] : [...e.querySelectorAll(':scope > [role^=menuitem]')].map(x => x.textContent.trim()))`);
        for (const label of ['Insert', 'Move', 'Move table\u2026', 'Delete']) assert.ok(top.includes(label), `the menu has ${label}: ${top.join(' | ')}`);
        assert.equal(top.includes('Insert row above'), false, 'the line commands are in submenus');
        await p.evaluate(`${menuItem('Move')}.focus()`);
        await p.press('ArrowRight');
        assert.ok(await p.waitFor(`${menuRows} === '["Row down","Column left","Column right"]'`, 3000), 'only the moves the cell\u2019s lines can make, none across the header row');
        await p.evaluate(`${menuItem('Row down')}.click()`);
        assert.ok(await until(() => rowOrder().join() === 'r1,r3,r2,r4'), 'the row moves down');
        assert.ok(await p.waitFor(said('Row moved'), 3000));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    /** Where to press a bar control once the bar holds still (it is drawn again as lines are picked or let go). */
    const steadyAt = async (p, selector) => {
      for (let i = 0; i < 20; i++) {
        const still = await p.evaluate(`new Promise(resolve => { const button = document.querySelector('${selector}'); const at = () => JSON.stringify(button?.getBoundingClientRect()); const was = at(); setTimeout(() => resolve(button !== null && document.querySelector('${selector}') === button && was === at()), 150); })`);
        if (still) break;
      }
      return p.evaluate(center(selector));
    };
    const picked = `document.querySelector('[data-testid=table-lines-picked]')`;
    /** Picks the line under the pointer's cell with its handle, closing the handle menu. */
    const pickWith = async (p, handle, row, col) => {
      await p.hover(...await p.evaluate(center(cell(row, col))));
      assert.ok(await p.waitFor(`document.querySelector('${handle}')`, 3000));
      await p.click(...await p.evaluate(center(handle)));
      assert.ok(await p.waitFor(`${menuRows} !== '[]'`, 3000), 'the handle menu opens');
      await p.press('Escape');
      assert.ok(await p.waitFor(`!document.querySelector('[role=menu]') && ${picked}`, 3000), 'the line stays picked');
    };

    it('colors the cells of a picked row from the bar, its tint hidden once the bar is pressed, and bolds only them', async () => {
      restore();
      const p = await openOver('r3', 'c2');
      try {
        await pickWith(p, rowHandle, 'r3', 'c2');
        const fill = '[data-wb-bar="selection"] button[aria-label^="Fill color"]';
        assert.ok(await p.waitFor(`document.querySelector('${fill}')`, 3000), 'the bar colors the picked cells');
        assert.equal(await p.evaluate(`document.querySelector('[data-wb-bar="selection"] button[aria-label^="Header fill"]')`), null, 'in place of the header fill');
        assert.equal(await p.evaluate(`${picked}.hasAttribute('data-untinted')`), false);
        await p.click(...await steadyAt(p, fill));
        assert.ok(await p.waitFor(`${picked}?.hasAttribute('data-untinted')`, 3000), 'pressing the bar keeps the row picked with its tint hidden');
        const green = '[role=group][aria-label="Fill color"] button[aria-label="Green"]';
        assert.ok(await p.waitFor(`document.querySelector('${green}')`, 3000));
        await p.click(...await p.evaluate(center(green)));
        assert.ok(await until(() => Object.keys(saved().fills?.r3 ?? {}).sort().join() === 'c1,c2,c3'), `every cell of the row is colored: ${JSON.stringify(saved().fills)}`);
        assert.equal(saved().fills?.r2, undefined, 'the other rows are not');
        assert.ok(await p.waitFor(said('Fill color updated to Green'), 3000));
        assert.ok(await p.waitFor(picked, 3000), 'the row stays picked');

        const bold = '[data-wb-bar="selection"] button[aria-label="Bold"]';
        assert.equal(await p.evaluate(`document.querySelector('${bold}').getAttribute('aria-pressed')`), 'false');
        await p.click(...await steadyAt(p, bold));
        assert.ok(await until(() => saved().rows.r3.c1 === '**B**' && saved().rows.r3.c3 === '**$2**'), `the picked row is bold: ${JSON.stringify(saved().rows)}`);
        assert.equal(saved().rows.r2.c1, 'A', 'the others are not');
        assert.ok(await p.waitFor(`document.querySelector('${bold}').getAttribute('aria-pressed') === 'true'`, 3000), 'Bold reads the picked row');
        await pickWith(p, rowHandle, 'r2', 'c2');
        assert.ok(await p.waitFor(`document.querySelector('${bold}').getAttribute('aria-pressed') === 'false'`, 3000), 'and another picked row');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('lets picked lines go from a whole-table control of the bar, pressed or opened from the keys, and keeps them through a menu row', async () => {
      restore();
      const p = await openOver('r3', 'c2');
      try {
        await pickWith(p, colHandle, 'r3', 'c2');
        const wide = `JSON.stringify([...document.querySelectorAll('[data-wb-bar="selection"] [data-table-wide] button')].map(b => b.getAttribute('aria-label').split(':')[0]))`;
        assert.equal(await p.evaluate(wide), '["Text style","Text color"]', 'the size and text color work on the whole table, the alignment on the picked column');
        await p.click(...await steadyAt(p, '[data-wb-bar="selection"] [data-table-wide] button[aria-label^="Text style"]'));
        assert.ok(await p.waitFor(`!${picked}`, 3000), 'pressing one lets the column go');
        assert.ok(await p.waitFor(`document.querySelector('[role=dialog][aria-label="Text size"]')`, 3000), 'and it opens');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!document.querySelector('[role=dialog][aria-label="Text size"]')`, 3000));

        await pickWith(p, colHandle, 'r3', 'c2');
        await p.evaluate(`document.querySelector('[data-wb-bar="selection"] button[aria-label^="Fill color"]').focus()`);
        for (let i = 0; i < 6 && !(await p.evaluate(`!!document.activeElement?.closest('[data-table-wide]')`)); i++) await p.press('ArrowLeft');
        assert.ok(await p.evaluate(`!!document.activeElement?.closest('[data-table-wide]')`), 'the arrows reach a whole-table control');
        assert.ok(await p.evaluate(`!!${picked}`), 'moving along the bar keeps the column');
        await p.press('Enter');
        assert.ok(await p.waitFor(`!${picked}`, 3000), 'Enter on it lets the column go');
        await p.press('Escape');

        await pickWith(p, colHandle, 'r3', 'c2');
        await p.click(...await steadyAt(p, '[data-wb-bar="selection"] button[aria-label^="Alignment"]'));
        assert.ok(await p.waitFor(menuItem('Center'), 3000));
        await p.click(...await p.evaluate(`(() => { const r = ${menuItem('Center')}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`));
        assert.ok(await until(() => saved().aligns?.c2 === 'center'), 'a press on the menu row aligns the picked column');
        assert.equal(saved().textAlign, undefined, 'not the table');
        assert.ok(await p.waitFor(picked, 3000), 'and keeps it picked');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('paints a heat map\u2019s colors like the cell fills, for picked lines and a cell being typed in, whose None takes the heat map off', async () => {
      fs.writeFileSync(file(), JSON.stringify({ ...table, heat: { cols: { c3: 'green' } } }));
      const p = await openOver('r3', 'c2');
      try {
        const swatches = group => `JSON.stringify([...document.querySelectorAll('[role=group][aria-label="${group}"] button[data-swatch]:not([data-swatch=none])')].map(b => [b.getAttribute('aria-label'), getComputedStyle(b.firstElementChild).backgroundColor]))`;
        const open = async label => {
          const button = `[data-wb-bar="selection"] button[aria-label^="${label}"]`;
          assert.ok(await p.waitFor(`document.querySelector('${button}')`, 3000), `the bar has ${label}`);
          await p.click(...await steadyAt(p, button));
          assert.ok(await p.waitFor(`document.querySelectorAll('[role=group][aria-label="${label}"] button[data-swatch]').length > 9`, 3000), `${label} opens with None and nine colors`);
          return p.evaluate(swatches(label));
        };
        await pickWith(p, colHandle, 'r3', 'c2');
        const fills = await open('Fill color');
        await p.press('Escape');
        await pickWith(p, colHandle, 'r3', 'c3');
        assert.equal(await open('Heat map color'), fills, 'the picked heat-mapped column offers the fill colors');
        await p.press('Escape');

        await p.clickTimes(...await p.evaluate(center(cell('r3', 'c3'))), 2);
        assert.ok(await p.waitFor(`document.querySelector('${cell('r3', 'c3')} [contenteditable=true]')`, 3000), 'the cell opens for typing');
        assert.equal(await open('Heat map color'), fills, 'so does the cell being typed in');
        const none = '[role=group][aria-label="Heat map color"] button[data-swatch=none]';
        assert.equal(await p.evaluate(`document.querySelector('${none}').getAttribute('aria-pressed')`), 'false');
        await p.click(...await p.evaluate(center(none)));
        assert.ok(await until(() => saved().heat?.cols?.c3 === undefined), 'None takes the heat map off');
        assert.ok(await p.waitFor(said('Heat map removed'), 3000));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('keeps the bar off the table\u2019s handles above and its add-row button below', async () => {
      restore();
      const p = await openOver('r3', 'c2');
      try {
        const gaps = `(() => { const t = document.querySelector('#wb-t').getBoundingClientRect(); const b = document.querySelector('[data-wb-bar="selection"]').getBoundingClientRect(); const add = document.querySelector('.wb-table-add-row').getBoundingClientRect(); return [Math.round(t.top - b.bottom), Math.round(b.top - t.bottom), Math.round(b.top - add.bottom)]; })()`;
        assert.ok(await p.waitFor(`document.querySelector('[data-wb-bar="selection"]') && document.querySelector('.wb-table-add-row')`, 3000));
        await steadyAt(p, '[data-wb-bar="selection"]');
        const [above] = await p.evaluate(gaps);
        assert.ok(Math.abs(above - 24) <= 1, `above, the usual gap already clears the column handles: ${above}`);
        await p.evaluate(`window.__openArtifactsWhiteboard.setCamera({ x: 0, y: 70, zoom: 1 }); 1`);
        assert.ok(await p.waitFor(`(() => { const t = document.querySelector('#wb-t').getBoundingClientRect(); return document.querySelector('[data-wb-bar="selection"]').getBoundingClientRect().top > t.bottom; })()`, 3000), 'the bar goes below a table at the top');
        await p.hover(...await p.evaluate(center(cell('r2', 'c2'))));
        assert.ok(await p.waitFor(`document.querySelector('.wb-table-add-row')`, 3000));
        await steadyAt(p, '[data-wb-bar="selection"]');
        const [, below, pastPlus] = await p.evaluate(gaps);
        assert.ok(Math.abs(below - 49) <= 1, `below, it leaves the add-row button its room: ${below}`);
        assert.ok(pastPlus >= 11, `clear of the add-row button: ${pastPlus}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  describe('whiteboard polish: video and embeds', { skip: noBrowser }, () => {
    let entry, board;
    before(async () => {
      board = tmpDir('whiteboard-video-icons');
      for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Video', order: ['video'] }));
      fs.writeFileSync(path.join(board, 'db/elements/video.json'), JSON.stringify({ type: 'image', x: 0, y: 0, w: 320, h: 200, src: '_blob/' + pictureId, video: '_blob/' + videoId }));
      fs.writeFileSync(path.join(board, '_blobs', pictureId), bytes);
      fs.writeFileSync(path.join(board, '_blobs', pictureId + '.json'), JSON.stringify({ name: 'poster.png', contentType: 'image/png', bytes: bytes.length }));
      const movie = fs.readFileSync(path.join(fixtures, 'whiteboard/blue.webm'));
      fs.writeFileSync(path.join(board, '_blobs', videoId), movie);
      fs.writeFileSync(path.join(board, '_blobs', videoId + '.json'), JSON.stringify({ name: 'blue.webm', contentType: 'video/webm', bytes: movie.length }));
      ({ url: entry } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });
    after(() => run.run(['stop', board]));

    it('shows a filled pause button while the selected video plays', { timeout: 60000 }, async () => {
      const p = await browser.load(entry + '?open_artifacts_bench=1', { ready });
      try {
        assert.ok(await p.waitFor("document.querySelector('#wb-video [data-video-play]')", 10000));
        const at = await p.evaluate(`(() => { const r = document.querySelector('#wb-video').getBoundingClientRect(); return [r.x + r.width * 0.85, r.y + r.height * 0.8]; })()`);
        await p.click(...at);
        assert.ok(await p.waitFor(`JSON.stringify(window.__openArtifactsWhiteboard.state().selection) === '["video"]'`, 5000), 'the video is selected');
        const button = label => `document.querySelector('button[aria-label="${label}"]')`;
        assert.ok(await p.waitFor(button('Play video'), 5000), 'the selection bar offers Play video');
        assert.notEqual(await p.evaluate(`${button('Play video')}.querySelector('svg').getAttribute('fill')`), 'currentColor', 'the play icon is an outline');
        await p.evaluate(`${button('Play video')}.click()`);
        assert.ok(await p.waitFor(`${button('Pause video')}?.querySelector('svg')?.getAttribute('fill') === 'currentColor'`, 5000), 'while it plays the pause icon is filled');
        await p.evaluate(`${button('Pause video')}.click()`);
        assert.ok(await p.waitFor("document.querySelector('#wb-video video')?.paused === true", 3000));
        assert.ok(await p.waitFor(button('Play video'), 3000));
      } finally { await p.close(); }
    });
  });

  describe('whiteboard polish: shared fields and notices', { skip: noBrowser }, () => {
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const at = selector => `document.querySelector(${JSON.stringify(selector)})`;
    const center = selector => `(() => { const r = ${at(selector)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const sizeButton = 'button[aria-label^="Text style: "]';
    const thickness = 'input[aria-label="Line thickness"]';
    const makeBoard = (name, elements, pages) => {
      const board = tmpDir(name);
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: name, order: Object.keys(elements) }));
      if (pages) fs.writeFileSync(path.join(board, 'db/board/pages.json'), JSON.stringify({ pages }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      return { board, saved: id => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', id + '.json'))) };
    };
    const openBoard = async board => {
      const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      return browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
    };
    const selectBox = async (p, id) => {
      const spot = await p.evaluate(`(() => { const r = document.querySelector('#wb-${id}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + 12]; })()`);
      await p.click(...spot);
      assert.ok(await p.waitFor(`JSON.stringify(window.__openArtifactsWhiteboard.state().selection) === '["${id}"]'`, 5000), `${id} is selected`);
    };
    const openThickness = async p => {
      const hit = await p.evaluate(`(() => { const hit = document.querySelector('#wb-k .wb-hit'); const at = hit.getPointAtLength(hit.getTotalLength() / 2); const m = hit.getScreenCTM(); return [at.x * m.a + at.y * m.c + m.e, at.x * m.b + at.y * m.d + m.f]; })()`);
      await p.click(...hit);
      const button = '[data-wb-bar="selection"] button[aria-label="Line thickness"]';
      assert.ok(await p.waitFor(at(button), 5000), 'a drawing has a Line thickness button');
      await p.click(...await p.evaluate(center(button)));
      assert.ok(await p.waitFor(at(thickness), 3000), 'its popover has the field');
    };
    const typeInto = async (p, selector, text) => {
      await p.evaluate(`(() => { const field = ${at(selector)}; field.focus(); field.select(); })()`);
      await p.type(text);
      await p.press('Enter');
    };

    it('keeps the selection bar carets clear of their icons with a mouse and on touch', async () => {
      const { board } = makeBoard('whiteboard-carets', { box: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 180, h: 90, color: 'gray', size: 'body', text: 'Box' } });
      const p = await openBoard(board);
      const bar = '[data-wb-bar="selection"]';
      const measure = `(() => {
        const strip = ${at(bar)};
        const controls = [...strip.querySelectorAll('button')].filter(b => b.querySelector('svg + [data-caret]'));
        return [strip.offsetHeight, ...controls.map(button => {
          const [icon, caret] = [...button.querySelectorAll('svg')].map(s => s.getBoundingClientRect());
          return [button.getAttribute('aria-label').split(':')[0], button.offsetWidth, caret.left - icon.right,
            (caret.top + caret.bottom - icon.top - icon.bottom) / 2];
        })];
      })()`;
      try {
        await selectBox(p, 'box');
        assert.ok(await p.waitFor(at(bar + ' [data-wb-lines="whole-lines-underline"]')));
        assert.deepEqual(await p.evaluate(measure), [36, ['Kind', 40, 1, 0], ['List', 40, 1, 0], ['Alignment', 40, 1, 0]]);
        await p.click(...await p.evaluate(center(bar + ' button[aria-label^="Kind:"] [data-caret]')));
        assert.ok(await p.waitFor(at('[role=dialog][aria-label="Kind"]')), 'the caret is part of the kind button');
        await p.press('Escape');
        await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        assert.ok(await p.waitFor(`!${at(bar + ' [data-wb-lines="whole-lines-underline"]')} && ${at(bar + ' [data-fold-more]')}`));
        assert.deepEqual(await p.evaluate(measure), [44, ['Kind', 42, 4, 0], ['Underline or strikethrough', 42, 4, 0], ['List', 42, 4, 0], ['Alignment', 42, 4, 0]]);
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 340, height: 640, deviceScaleFactor: 1, mobile: true });
        const row = at(bar + ' [data-fold-row]');
        assert.ok(await p.waitFor(`${row}.clientWidth <= 324 && ${row}.scrollWidth > ${row}.clientWidth && !${at(bar + ' [data-fold-toggle]')}`), 'a narrow touch strip scrolls');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });

    it('sets and clears list styles from the selection bar on a shape and during typing', async () => {
      const { board, saved } = makeBoard('whiteboard-list-picker', { box: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 200, h: 140, color: 'gray', text: 'One\n**Two**' } });
      const p = await openBoard(board);
      const list = '[data-wb-bar="selection"] button[aria-label="List"]';
      const option = name => `[role=dialog][aria-label="List"] button[aria-label="${name}"]`;
      const pick = async name => {
        await clickOn(p, at(list), 'List');
        await clickOn(p, at(option(name)), name);
        assert.ok(await p.waitFor(`!${at(option(name))}`));
      };
      try {
        await selectBox(p, 'box');
        await pick('Numbered list');
        assert.ok(await until(() => saved('box').text === '1. One\n2. **Two**'), saved('box').text);
        assert.ok(await p.waitFor(`${at(list)}?.getAttribute('aria-description') === 'Numbered list'`));
        await pick('Bulleted list');
        assert.ok(await until(() => saved('box').text === '- One\n- **Two**'), saved('box').text);
        await p.evaluate(`${at('[data-testid="board-surface"]')}.focus()`);
        await p.press('Enter');
        assert.ok(await p.waitFor('document.activeElement.isContentEditable'));
        await p.press('a', { ...mod, commands: ['selectAll'] });
        await pick('None');
        assert.ok(await p.waitFor('document.activeElement.isContentEditable && !document.activeElement.querySelector("li")'), 'the editor keeps focus');
        await p.press('Escape');
        assert.ok(await until(() => saved('box').text === 'One\n**Two**'), saved('box').text);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });

    it('picks a custom text size from "Type a size" beside the text size panel', { timeout: 60000 }, async () => {
      const { board, saved } = makeBoard('whiteboard-type-a-size', { box: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 200, h: 100, color: 'yellow', text: 'Box', size: 31 } });
      const p = await openBoard(board);
      const search = 'input[aria-label="Type a size"]';
      const choices = `[...document.querySelectorAll('[data-size-choice]')].map(row => row.textContent + (row.getAttribute('aria-pressed') === 'true' ? '*' : ''))`;
      const said = "document.querySelector('.wb-announcer')?.textContent";
      try {
        await selectBox(p, 'box');
        await p.click(...await p.evaluate(center(sizeButton)));
        assert.ok(await p.waitFor(at('[data-custom-size]'), 3000), 'the panel ends in a Custom row');
        assert.equal(await p.evaluate(`${at('[data-custom-size]')}.getAttribute('aria-label')`), 'Custom: 31', 'it shows the custom size');
        assert.equal(await p.evaluate(`Boolean(${at('input[aria-label="Custom text size"]')})`), false, 'with no field of its own on a desktop');
        await p.click(...await p.evaluate(center('[data-custom-size]')));
        assert.ok(await p.waitFor(`document.activeElement === ${at(search)}`, 3000), 'the row opens "Type a size" with the focus in its search');
        const offered = await p.evaluate(choices);
        assert.equal(offered[0], '10', 'common sizes from the smallest');
        assert.ok(offered.includes('31*'), `the size in use is offered and checked: ${offered}`);
        await p.type('3');
        assert.ok(await p.waitFor(`${choices}[0] === '30' && ${said} === '30'`, 3000), 'typing lists the sizes starting with it and says the first');
        await p.type('9');
        await p.press('Enter');
        assert.ok(await p.waitFor(`${at(sizeButton)}?.getAttribute('aria-label') === 'Text style: Sans 39' && !${at(search)}`, 3000), 'Enter picks the first size and closes both panels');
        assert.ok(await p.waitFor(`document.activeElement === ${at(sizeButton)}`, 3000), 'the focus goes back to the text size button');
        assert.ok(await until(() => saved('box').size === 39), 'the size is saved');

        // From the keyboard: the arrow key toward it opens it; text that is no whole number says what to type.
        await p.press('Enter');
        assert.ok(await p.waitFor(`document.activeElement === ${at('[data-custom-size]')}`, 3000), 'the panel opens on the Custom row');
        await p.press('ArrowRight');
        assert.ok(await p.waitFor(`document.activeElement === ${at(search)}`, 3000));
        await p.type('0');
        const message = 'Enter a whole number from 8 to 400.';
        assert.ok(await p.waitFor(`${choices}.length === 0 && document.body.textContent.includes(${JSON.stringify(message)}) && ${said} === ${JSON.stringify(message)}`, 3000), 'nothing fits, and it says so');
        await p.press('Backspace');
        await p.type('16');
        await p.press('Enter');
        assert.ok(await p.waitFor(`${at(sizeButton)}?.getAttribute('aria-label') === 'Text style: Body 16'`, 3000), '16 is Body');
        assert.ok(await until(() => saved('box').size === 'body'), 'stored by name');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });

    it('keeps a number field for Custom with touch, holding a size past the range and showing that in a toast', { timeout: 60000 }, async () => {
      const { board, saved } = makeBoard('whiteboard-custom-touch', { box: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 200, h: 100, color: 'yellow', text: 'Box' } });
      const p = await openBoard(board);
      const custom = 'input[aria-label="Custom text size"]';
      try {
        await p.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
        assert.ok(await p.waitFor(`matchMedia('(pointer: coarse)').matches`, 3000), 'the page sees a touch screen');
        await selectBox(p, 'box');
        await p.click(...await p.evaluate(center(sizeButton)));
        assert.ok(await p.waitFor(at(custom), 3000), 'the Custom row holds a number field');
        assert.equal(await p.evaluate(`Boolean(${at('[data-custom-size]')})`), false);
        await typeInto(p, custom, '500');
        assert.ok(await until(() => saved('box').size === 400), 'held at the largest size');
        assert.ok(await p.waitFor(`[...document.querySelectorAll('[data-toast]')].some(t => t.textContent.includes('Custom text size can\u2019t go higher.'))`, 3000), 'and a toast says so');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });

    it('works out arithmetic in a number field, reads a comma in a narrow one, and hands undo to the board once committed', { timeout: 60000 }, async () => {
      const { board, saved } = makeBoard('whiteboard-number-fields', { k: { type: 'stroke', x: 100, y: 100, points: [0, 0, 40, 30, 80, 10, 120, 60], color: 'purple', width: 4 } });
      const p = await openBoard(board);
      const limit = 'Line thickness can\u2019t go higher.';
      const limitToasts = `[...document.querySelectorAll('[data-toast]')].filter(t => t.textContent.includes(${JSON.stringify(limit)})).length`;
      try {
        await openThickness(p);
        await typeInto(p, thickness, '2\u00d73');
        assert.ok(await until(() => saved('k').width === 6), `times: ${saved('k').width}`);
        await typeInto(p, thickness, '1,5');
        assert.ok(await until(() => saved('k').width === 1.5), `a decimal comma: ${saved('k').width}`);
        await typeInto(p, thickness, '9');
        assert.ok(await until(() => saved('k').width === 9));
        assert.ok(await p.evaluate(`${at(thickness)}.hasAttribute('data-ui-committed')`), 'the field counts as committed');
        await p.press('z', mod);
        assert.ok(await until(() => saved('k').width === 1.5), `one undo takes back the last commit: ${saved('k').width}`);
        assert.ok(await p.waitFor(`${at(thickness)}.value === '1.5'`, 3000), 'and the field shows it');

        await typeInto(p, thickness, '999');
        assert.ok(await until(() => saved('k').width === 40), 'held at the thickest');
        assert.ok(await p.waitFor(`${limitToasts} === 1`, 3000), 'a toast says the field held it');
        await typeInto(p, thickness, '999');
        await new Promise(resolve => setTimeout(resolve, 500));
        assert.equal(await p.evaluate(limitToasts), 1, 'the same words are not shown again so soon');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });

    it('keeps a popover with a field being typed in above an on-screen keyboard', { timeout: 60000 }, async () => {
      const { board } = makeBoard('whiteboard-keyboard-lift', { k: { type: 'stroke', x: 100, y: 100, points: [0, 0, 40, 30, 80, 10, 120, 60], color: 'purple', width: 4 } });
      const p = await openBoard(board);
      const box = `${at(thickness)}.closest('[role="dialog"]').parentElement`;
      try {
        await openThickness(p);
        await p.evaluate(`${at(thickness)}.focus()`);
        // A keyboard leaves 100px of the window visible (the visual viewport, as a phone reports it).
        await p.evaluate(`(() => { Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => 100 }); visualViewport.dispatchEvent(new Event('resize')); })()`);
        assert.ok(await p.waitFor(`/^0(px)? -\\d+px$/.test(${box}.style.translate)`, 3000), `the popover moves up: ${await p.evaluate(`${box}.style.translate`)}`);
        assert.ok(await p.evaluate(`${at(thickness)}.closest('[role="dialog"]').getBoundingClientRect().bottom <= 93`), 'to end above the keyboard');
        assert.equal(await p.evaluate(`${at(thickness)}.closest('[role="dialog"]').style.maxHeight`), '96px', 'no taller than the room left, and never very short');
        await p.evaluate(`(() => { Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => innerHeight }); visualViewport.dispatchEvent(new Event('resize')); })()`);
        assert.ok(await p.waitFor(`${box}.style.translate === ''`, 3000), 'and back down when the keyboard goes');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });

    it('keeps a page name being typed when the page is left', { timeout: 60000 }, async () => {
      const { board } = makeBoard('whiteboard-rename-leave', { a: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'yellow', text: 'first' } }, { p1: { name: 'One', at: 1 }, p2: { name: 'Two', at: 2 } });
      const pages = () => JSON.parse(fs.readFileSync(path.join(board, 'db/board/pages.json'))).pages;
      const p = await openBoard(board);
      try {
        await p.click(...await p.evaluate(center('[data-wb-pages-button]')));
        assert.ok(await p.waitFor(at('[data-wb-page-row="p2"] [data-wb-page-name]'), 3000));
        await p.hover(...await p.evaluate(center('[data-wb-page-row="p2"]')));
        await p.click(...await p.evaluate(center('[data-wb-page-row="p2"] [data-wb-page-menu]')));
        assert.ok(await p.waitFor(`[...document.querySelectorAll('[role=menuitem]')].some(item => item.textContent.trim() === 'Rename page')`, 3000), 'the row menu offers Rename page');
        await p.click(...await p.evaluate(`(() => { const r = [...document.querySelectorAll('[role=menuitem]')].find(item => item.textContent.trim() === 'Rename page').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`));
        assert.ok(await p.waitFor(`document.activeElement?.matches('[data-wb-page-rename]')`, 3000), 'Rename starts naming the page');
        await p.evaluate(`document.activeElement.select()`);
        await p.type('Plans');
        await p.evaluate(`window.dispatchEvent(new PageTransitionEvent('pagehide'))`);
        assert.ok(await until(() => pages().p2.name === 'Plans'), `the name is kept: ${pages().p2.name}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });
  });

  describe('whiteboard polish: comments', { skip: noBrowser }, () => {
    const at = selector => `document.querySelector('${selector}')`;
    const center = selector => `(() => { const r = ${at(selector)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const layer = "document.querySelector('[data-comment-layer]')?.shadowRoot";
    const composer = `${layer}?.querySelector('textarea')`;
    // The open thread's card (the comment box, before it is posted, sits in the same kind of popover).
    const card = `${layer}?.querySelector('[data-comment-card] article')`;
    const popover = `${layer}?.querySelector('[data-comment-card]')`;
    /** A board with a note, a table and a shape. */
    const commentBoard = name => {
      const board = tmpDir(name);
      const elements = {
        n1: { type: 'note', x: 0, y: 0, w: 200, h: 160, color: 'yellow', text: 'Ship it on Friday', tilt: 0 },
        t1: { type: 'table', x: 300, y: 0, head: true, color: 'white', cols: { c1: { at: 1 }, c2: { at: 2 } }, rows: { r1: { at: 1, c1: 'First', c2: 'Second' }, r2: { at: 2, c1: 'A', c2: 'B' } } },
        box: { type: 'shape', kind: 'rect', x: 0, y: 300, w: 160, h: 100, color: 'white', text: 'Box' },
      };
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Comments', order: Object.keys(elements) }));
      for (const [id, element] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(element));
      return board;
    };
    const threads = board => (fs.existsSync(path.join(board, 'comments.json')) ? JSON.parse(fs.readFileSync(path.join(board, 'comments.json'), 'utf8')).threads : []);
    const thread = (board, text) => threads(board).find(each => each.messages[0]?.text === text);
    /** Types into the open comment box and posts it; returns the saved thread. */
    const post = async (p, board, text, what) => {
      assert.ok(await p.waitFor(`${layer}?.activeElement === ${composer}`, 5000), `${what}: the comment box does not open with the caret in it`);
      await p.type(text);
      await p.press('Enter');
      assert.ok(await until(() => thread(board, text), 10000), `${what}: the comment is not saved (${JSON.stringify(threads(board).map(each => each.messages.map(message => message.text)))}, the box holds ${JSON.stringify(await p.evaluate(`${composer}?.value ?? null`))})`);
      // The new thread's card takes the comment box's place.
      assert.ok(await p.waitFor(`${card}?.textContent.includes(${JSON.stringify(text)})`, 5000), `${what}: the thread's card does not open`);
      return thread(board, text);
    };
    /** Closes the open card, keeping comment mode on. */
    const closeCard = async p => {
      await p.evaluate(`${composer}?.focus()`);
      await p.press('Escape');
      assert.ok(await p.waitFor(`!${popover}`, 5000), 'the card stays open');
      if (!await p.evaluate(`!!${at('.wb-surface.wb-commenting')}`)) await commentMode(p);
    };
    const commentMode = async p => {
      await p.click(...await p.evaluate(center('button[aria-label=Comment]')));
      assert.ok(await p.waitFor(`!!${at('.wb-surface.wb-commenting')}`, 3000), 'comment mode is on');
    };
    const cursorOf = selector => `getComputedStyle(${at(selector)}).cursor`;

    it('comments on words picked in a note and on a table cell, with an own-color pointer that steps aside after a click', { timeout: 60000 }, async () => {
      const board = commentBoard('whiteboard-comment-words');
      const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const p = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
      const note = '.wb-elements [data-wb-id="n1"]';
      try {
        assert.ok(await p.waitFor(`!!${at(note)}`, 10000));
        await p.evaluate('window.__openArtifactsWhiteboard.setCamera({ x: -100, y: -100, zoom: 1 })');
        await p.clickTimes(...await p.evaluate(center(note)), 2);
        assert.ok(await p.waitFor(`!!${at(note + ' .wb-edit')}`, 3000), 'the note opens for typing');
        await p.evaluate(`(() => {
          const walker = document.createTreeWalker(${at(note + ' .wb-edit')}, NodeFilter.SHOW_TEXT);
          let node = walker.nextNode();
          while (node && !node.data.includes('on Friday')) node = walker.nextNode();
          const range = document.createRange();
          range.setStart(node, node.data.indexOf('on Friday'));
          range.setEnd(node, node.data.indexOf('on Friday') + 9);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
        })()`);
        // The agent sees the picked words in the view context.
        assert.ok(await until(async () => {
          const { stdout } = await run.run(['context', board]);
          return /"words": \{\s*"text": "on Friday"\s*\}/.test(stdout) && /"wordsAt": 8/.test(stdout);
        }, 10000), 'the view context does not name the picked words');

        // A click on the note in comment mode comments on those words.
        await commentMode(p);
        const bubble = await p.evaluate(cursorOf('.wb-surface'));
        assert.match(bubble, /^url\("data:image\/svg\+xml,.+"\) 2 26, crosshair$/, 'the pointer is not the comment bubble');
        assert.match(decodeURIComponent(bubble), /fill="#[0-9a-f]{6}" stroke="#fff"/i, 'the bubble is not filled with a color');
        await p.click(...await p.evaluate(center(note)));
        assert.ok(await p.waitFor(`${layer}?.textContent.includes('\u201con Friday\u201d')`, 5000), 'the comment box does not name the words');
        // After the click the plain arrow shows, so the pointer does not cover the comment box; moving off brings the bubble back.
        assert.ok(await p.waitFor(`${cursorOf(note)} === 'default'`, 3000), `the pointer stays ${await p.evaluate(cursorOf(note))}`);
        const [x, y] = await p.evaluate(center(note));
        await p.hover(x - 60, y + 60);
        assert.ok(await p.waitFor(`${cursorOf(note)}.startsWith('url(')`, 3000), 'the bubble does not come back');
        const words = await post(p, board, 'About these words', 'the words');
        assert.equal(words.label, '\u201con Friday\u201d');
        assert.equal(words.detail, 'selected: elements/n1 note "Ship it on Friday"; words: "on Friday" at 8');

        // A click on a table cell comments on that cell.
        await closeCard(p);
        await p.click(...await p.evaluate(center('[data-wb-row="r2"][data-wb-col="c2"]')));
        assert.ok(await p.waitFor(`${layer}?.textContent.includes('Table, row 2, column 2')`, 5000), 'the comment box does not name the cell');
        const cell = await post(p, board, 'About this cell', 'the cell');
        assert.equal(cell.detail, 'selected: elements/t1 table; cell: r2/c2');

        // Comment in the menu of two selected items: named for how many, the agent reads both.
        await closeCard(p);
        // The annotation tools' Close ends comment mode (the board's tools make way for them in it).
        await p.click(...await p.evaluate(`(() => { const r = document.querySelector('[data-annotate-toolbar]').shadowRoot.querySelector('button[aria-label=Close]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`));
        assert.ok(await p.waitFor(`!${at('.wb-surface.wb-commenting')}`, 3000), 'comment mode stays on');
        await p.click(...await p.evaluate(center(note)));
        await p.click(...await p.evaluate(center('.wb-elements [data-wb-id="box"]')), { shift: true });
        assert.ok(await p.waitFor("window.__openArtifactsWhiteboard.state().selection?.length === 2", 3000), `the selection is ${JSON.stringify(await p.evaluate('window.__openArtifactsWhiteboard.state().selection'))}`);
        await p.rightClick(...await p.evaluate(center(note)));
        const menuRow = "[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.trim() === 'Comment')";
        assert.ok(await p.waitFor(menuRow, 3000), 'the menu offers Comment');
        await p.click(...await p.evaluate(`(() => { const r = ${menuRow}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`));
        assert.ok(await p.waitFor(`${layer}?.textContent.includes('2 items')`, 5000), 'the comment box does not say how many items');
        const both = await post(p, board, 'About these two', 'two items');
        assert.equal(both.label, '2 items');
        assert.equal(both.detail, 'selected: elements/n1 note "Ship it on Friday", elements/box shape "Box"');

        const { stdout } = await run.run(['comments', board]);
        assert.match(stdout, /on: selected: elements\/n1 note "Ship it on Friday"; words: "on Friday" at 8/);
        assert.match(stdout, /on: selected: elements\/t1 table; cell: r2\/c2/);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });

    it('keeps comment pins out from under the zoom bar, with no comment pointer over it or the notices', { timeout: 60000 }, async () => {
      const board = commentBoard('whiteboard-comment-zoom-bar');
      const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      const p = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
      const bar = '[data-wb-region="zoom"]';
      try {
        assert.ok(await p.waitFor(`!!${at('.wb-elements [data-wb-id="box"]')} && !!${at(bar)}`, 10000));
        await p.evaluate('window.__openArtifactsWhiteboard.setCamera({ x: -100, y: -100, zoom: 1 })');
        await commentMode(p);
        // A pin on an empty spot.
        await p.click(700, 400);
        const pinned = await post(p, board, 'Under the bar', 'a pin');
        await closeCard(p);
        const pin = `${layer}?.querySelector('[data-comment-pin="${pinned.id}"]')`;
        assert.ok(await p.waitFor(`!!${pin}`, 3000), 'no pin');
        // Moved under the zoom bar, the pin joins the tab at the nearer edge; just beside it, it is a pin again.
        const { x, y } = pinned.location;
        const [left, top, width, height] = await p.evaluate(`(() => { const r = ${at(bar)}.getBoundingClientRect(); const s = ${at('.wb-surface')}.getBoundingClientRect(); return [r.x - s.x, r.y - s.y, r.width, r.height]; })()`);
        const tabbed = `[...${layer}.querySelectorAll('[data-comment-edge-pile]')].some(tab => tab.dataset.commentEdgePileThreads.split(' ').includes('${pinned.id}'))`;
        await p.evaluate(`window.__openArtifactsWhiteboard.setCamera({ x: ${x - left - width / 2}, y: ${y - top - height / 2 + 4}, zoom: 1 })`);
        assert.ok(await p.waitFor(`!${pin} && ${tabbed}`, 3000), `the pin stays under the zoom bar: ${await p.evaluate(`JSON.stringify([${pin}?.getBoundingClientRect(), ${at(bar)}.getBoundingClientRect(), [...${layer}.querySelectorAll('[data-comment-edge-pile]')].map(tab => tab.dataset.commentEdgePile + ':' + tab.dataset.commentEdgePileThreads), !!${card}])`)}`);
        await p.evaluate(`window.__openArtifactsWhiteboard.setCamera({ x: ${x - left + 80}, y: ${y - top - height / 2 + 4}, zoom: 1 })`);
        assert.ok(await p.waitFor(`!!${pin} && !${tabbed}`, 3000), 'the pin beside the zoom bar is not shown');

        // Neither the zoom bar nor the notices show the comment pointer.
        assert.ok(!(await p.evaluate(cursorOf(bar))).startsWith('url('), 'the zoom bar shows the comment pointer');
        assert.ok(await p.evaluate(`(() => {
          const note = document.createElement('div');
          note.style.cssText = 'width: 40px; height: 20px; pointer-events: auto';
          ${at('[data-toast-viewport]')}.append(note);
          const plain = !getComputedStyle(note).cursor.startsWith('url(') && !note.closest('.wb-surface');
          note.remove();
          return plain;
        })()`), 'a notice shows the comment pointer');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); await run.run(['stop', board]); }
    });
  });

  // ⌘/ (or Keyboard shortcuts in the zoom menu) shows the board's keys over a board that takes none of them, Escape
  // gives the focus back; a note being typed in keeps its edit under the sheet and ⌘Z there goes to the text; the arrow
  // keys walk the tool bar only once the keyboard brought the focus to it.
  describe('whiteboard polish: keys, menus and shortcuts', { skip: noBrowser }, () => {
    let board, boardUrl;
    const tools = '[aria-label="Board tools"]';
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const sheet = `document.querySelector('[data-shortcuts-sheet]')`;
    const titles = `[...document.querySelectorAll('[data-shortcuts-sheet] h3')].map(h => h.textContent)`;
    const state = 'window.__openArtifactsWhiteboard.state()';
    const settle = () => new Promise(resolve => setTimeout(resolve, 400));
    const fresh = async () => {
      const entry = new URL(boardUrl);
      entry.searchParams.set('open_artifacts_bench', '1');
      const p = await browser.load(entry.href, { ready });
      assert.ok(await p.waitFor(`document.querySelector('[data-wb-id="n1"]')`, 10000));
      return p;
    };

    before(async () => {
      board = tmpDir('whiteboard-polish-keys');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Keys', order: ['n1'] }));
      fs.writeFileSync(path.join(board, 'db/elements/n1.json'), JSON.stringify({ type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'Keys' }));
      ({ url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });

    it('lists the keys from the keyboard and the zoom menu while the board takes none, and gives the focus back', async () => {
      const p = await fresh();
      try {
        await p.evaluate(`localStorage.removeItem('open-artifacts-whiteboard-letter-keys')`);
        await clickOn(p, `document.querySelector('[data-wb-id="n1"]')`);
        assert.ok(await p.waitFor(`document.activeElement?.classList.contains('wb-surface') && ${state}.selection[0] === 'n1'`, 3000), 'the note is selected on the board');
        await p.press('c', { ...mod, commands: ['copy'] });
        await p.press('/', mod);
        assert.ok(await p.waitFor(sheet, 3000), 'the sheet opens');
        assert.deepEqual(await p.evaluate(titles), ['General', 'Text', 'While typing', 'Objects', 'View'], 'no tools while single keys are off');
        assert.ok(await p.evaluate(`${sheet}.textContent.includes('Underline') && ${sheet}.textContent.includes('Strikethrough') && ${sheet}.textContent.includes('Next page')`));
        await p.evaluate(`document.querySelector('[data-single-keys-switch] [role=switch]').click()`);
        assert.ok(await p.waitFor(`${titles}.includes('Tools') && ${sheet}.textContent.includes('Rectangle')`, 3000), 'the switch brings the tools in');
        await p.press('r');
        await p.press('Backspace');
        await p.press('x', { ...mod, commands: ['cut'] });
        await p.press('v', { ...mod, commands: ['paste'] });
        await settle();
        assert.equal(await p.evaluate(`document.querySelector('.wb-surface').classList.contains('wb-tool-shape')`), false, 'R picked no tool under the sheet');
        assert.deepEqual(await p.evaluate(`[${state}.elements, ${state}.selection]`), [1, ['n1']], 'nothing deleted, cut or pasted under the sheet');
        assert.ok(await p.evaluate(`${sheet} !== null`), 'the sheet stays open');
        await p.press('Escape');
        assert.ok(await p.evaluate(`document.activeElement?.classList.contains('wb-surface')`), 'Escape gives the board the focus at once');
        assert.ok(await p.waitFor(`!${sheet}`, 3000), 'and closes the sheet');
        assert.ok(await p.evaluate(`localStorage.getItem('open-artifacts-whiteboard-letter-keys') === '1'`), 'the switch is kept');
        await p.press('v', { ...mod, commands: ['paste'] });
        assert.ok(await p.waitFor(`${state}.elements === 2`, 3000), 'the same paste on the board adds the copy');
        await p.press('z', mod);
        assert.ok(await p.waitFor(`${state}.elements === 1`, 3000));
        await clickOn(p, `document.querySelector('button[aria-label^="Zoom "]')`);
        const item = `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Keyboard shortcuts'))`;
        assert.ok(await p.waitFor(item, 3000), 'the zoom menu offers the sheet');
        await p.evaluate(`${item}.click()`);
        assert.ok(await p.waitFor(sheet, 3000), 'the menu item opens it');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!${sheet} && document.activeElement?.matches('button[aria-label^="Zoom "]')`, 3000), 'the focus goes back to the zoom button');
        assert.deepEqual(p.problems, []);
      } finally {
        await p.evaluate(`localStorage.removeItem('open-artifacts-whiteboard-letter-keys')`).catch(() => undefined);
        await p.close();
      }
    });

    it('closes back into the find field where its caret was, and pastes there', async () => {
      const p = await fresh();
      const field = `document.querySelector('[data-wb-find] input, [role="search"] input')`;
      try {
        await clickOn(p, `document.querySelector('[data-wb-id="n1"]')`);
        await p.press('c', { ...mod, commands: ['copy'] });
        await p.press('f', mod);
        assert.ok(await p.waitFor(`document.activeElement === ${field}`, 3000), 'Find has the focus');
        await p.type('Ke');
        await p.evaluate(`${field}.setSelectionRange(1, 1)`);
        await p.press('/', mod);
        assert.ok(await p.waitFor(sheet, 3000));
        await p.press('Escape');
        assert.ok(await p.waitFor(`!${sheet} && document.activeElement === ${field} && ${field}.selectionStart === 1`, 3000), 'the caret is back where it was');
        await p.press('/', mod);
        assert.ok(await p.waitFor(sheet, 3000));
        await p.press('v', { ...mod, commands: ['paste'] });
        assert.ok(await p.waitFor(`!${sheet} && document.activeElement === ${field} && ${field}.value !== 'Ke'`, 3000), 'the paste closes the sheet and lands in the field');
        assert.equal(await p.evaluate(`${state}.elements`), 1, 'the board pasted nothing');
        await p.press('Escape');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('keeps a note being typed in under the sheet, and sends the undo key to its text', async () => {
      const p = await fresh();
      const note = `document.querySelector('[data-wb-id="n1"] [contenteditable="true"]')`;
      try {
        await p.clickTimes(...await p.evaluate(`(() => { const r = document.querySelector('[data-wb-id="n1"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`), 2);
        assert.ok(await p.waitFor(`document.activeElement === ${note}`, 3000), 'the note is typed in');
        await p.press('End');
        await p.type(' one');
        await p.press('/', mod);
        assert.ok(await p.waitFor(sheet, 3000), 'the sheet opens over the note');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!${sheet} && document.activeElement === ${note}`, 3000), 'the note is still typed in');
        await p.type(' two');
        assert.ok(await p.waitFor(`${note}.textContent.includes('Keys one two')`, 3000), 'typing goes on where it was');
        await p.press('/', mod);
        assert.ok(await p.waitFor(sheet, 3000));
        await p.press('z', { ...mod, commands: ['undo'] });
        assert.ok(await p.waitFor(`!${sheet} && document.activeElement === ${note}`, 3000), 'the undo key closes the sheet into the note');
        assert.ok(await p.waitFor(`!${note}.textContent.includes('two')`, 3000), 'and takes back the typing');
        await p.press('Escape');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('walks the tool bar with the arrow keys only once the keyboard brought the focus there', async () => {
      const p = await fresh();
      const label = `document.activeElement?.getAttribute('aria-label')`;
      try {
        await p.evaluate(`document.querySelector('.wb-surface').focus()`);
        for (let i = 0; i < 8 && !(await p.evaluate(`document.activeElement?.closest('${tools}') != null`)); i++) await p.press('F6');
        assert.ok(await p.evaluate(`document.activeElement?.closest('${tools}') != null`), 'F6 reaches the tool bar');
        await p.press('Home');
        assert.equal(await p.evaluate(label), 'Select');
        await p.press('ArrowRight');
        assert.equal(await p.evaluate(label), 'Hand', 'the arrow moves along the bar');
        await p.press('ArrowLeft');
        assert.equal(await p.evaluate(label), 'Select');
        await p.press('ArrowLeft');
        assert.notEqual(await p.evaluate(label), 'Select', 'it wraps to the end');
        await clickOn(p, `document.querySelector('${tools} button[aria-label="Text"]')`);
        await p.evaluate(`document.querySelector('${tools} button[aria-label="Text"]').focus()`);
        await p.press('ArrowRight');
        assert.equal(await p.evaluate(label), 'Text', 'after a click the arrows stay put');
        await p.press('Escape');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('opens the text size panel above or below its button in a short window, never beside it', async () => {
      const p = await fresh();
      const button = `document.querySelector('button[aria-label^="Text style: "]')`;
      const panel = `document.querySelector('[role="dialog"][aria-label="Text size"]')`;
      try {
        await clickOn(p, `document.querySelector('[data-wb-id="n1"]')`);
        assert.ok(await p.waitFor(`${button}?.getClientRects().length > 0`, 3000), 'the text size button shows');
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1000, height: 240, deviceScaleFactor: 1, mobile: false });
        await settle();
        assert.ok(await p.waitFor(`${button}?.getClientRects().length > 0`, 3000), 'the button shows in the short window');
        await clickOn(p, button);
        assert.ok(await p.waitFor(panel, 3000), 'the panel opens');
        await settle();
        const place = await p.evaluate(`(() => { const b = ${button}.getBoundingClientRect(), q = ${panel}.getBoundingClientRect(); return { above: q.bottom <= b.top + 1, below: q.top >= b.bottom - 1, across: q.left < b.right && q.right > b.left, inside: q.top >= -1 && q.bottom <= innerHeight + 1 }; })()`);
        assert.ok((place.above || place.below) && place.across, `the panel sits above or below its button: ${JSON.stringify(place)}`);
        assert.ok(place.inside, `and inside the window, scrolling what does not fit: ${JSON.stringify(place)}`);
        await p.press('Escape');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  describe('whiteboard polish: export delivery', { skip: noBrowser }, () => {
    let daemon, downloads, previous;
    const inBoard = expression => `(() => { const found = ${expression}; return found === undefined || found === null ? undefined : found; })()`;
    const read = async (p, expression) => (await p.evaluateAll(inBoard(expression))).find(value => value !== undefined);
    const exportFromShell = async (p, label) => {
      await p.evaluate("document.querySelector('button[aria-label=Share]').click()");
      assert.ok(await p.waitFor("document.body.innerText.includes('Only this computer')"));
      await p.evaluate("[...document.querySelectorAll('button')].find(b => b.textContent === 'Export').click()");
      const row = `document.querySelector('[data-export-row="${label}"]')`;
      assert.ok(await p.waitFor(row + '?.disabled === false'));
      await p.evaluate(row + '.click()');
    };

    before(async () => {
      const home = tmpDir('whiteboard-delivery-home');
      downloads = path.join(home, 'Downloads');
      const env = {
        HOME: home,
        OPEN_ARTIFACTS_HOME: path.join(home, 'daemon'),
        OPEN_ARTIFACTS_USER_TYPES: path.join(home, 'types'),
        OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(home, 'servers'),
      };
      previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
      Object.assign(process.env, env);
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      daemon = await startDaemon({ port: 0, idleMs: 0, quiet: true, browse: null, builtinTypesDir: path.dirname(typePath('whiteboard')) });
    });
    after(async () => {
      try { await daemon?.close(); } finally {
        for (const [key, value] of Object.entries(previous ?? {})) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });

    it('keeps an export the host could not save in Export ready, and saves it from there', { timeout: 60000 }, async () => {
      const boardRoot = tmpDir('whiteboard-delivery-board');
      for (const folder of ['db', '_blobs']) fs.cpSync(path.join(root, folder), path.join(boardRoot, folder), { recursive: true });
      const board = daemon.store.create({ root: boardRoot, type: 'whiteboard', title: 'Launch plan' });
      // A file where the downloads folder should be: the host's save fails.
      fs.rmSync(downloads, { recursive: true, force: true });
      fs.writeFileSync(downloads, '');
      const p = await browser.load(daemon.viewUrl(board.id), { ready });
      try {
        await exportFromShell(p, 'Board file');
        const dialog = `document.querySelector('[data-export-delivery]')`;
        assert.ok(await p.waitFor(`!!${dialog}`, 20000), 'no Export ready dialog for a file the host did not save');
        // Named after what the host calls the board, not the board's own title.
        assert.equal(await read(p, `${dialog}?.closest('[role=dialog]')?.querySelector('h2')?.textContent`), 'Export ready');
        assert.equal(await read(p, `document.querySelector('[data-export-delivery-file]')?.dataset.exportDeliveryFile`), 'Launch plan.json');
        assert.equal(await read(p, `document.querySelector('[data-export-delivery-note]')?.textContent`),
          'The save didn\u2019t go through. Try Download again Drag the file out of this window onto your desktop or a folder instead (Chrome or Edge; may not work in the desktop app).');
        assert.match(await read(p, `document.querySelector('[data-export-delivery-file]')?.textContent`), /\d+ KB/);
        assert.equal(await read(p, `document.querySelector('[data-export-delivery-file] [draggable=true]')?.title`),
          'Drag this out of the window onto your desktop or a folder (Chrome or Edge; may not work in the desktop app).');
        assert.equal(await read(p, `document.querySelector('[data-export-delivery-drag]')?.textContent`), 'Drag out\u2026');

        // A second export while it is open joins the list.
        await exportFromShell(p, 'PNG image');
        assert.ok(await p.waitFor(`document.querySelectorAll('[data-export-delivery-file]').length === 2`, 20000), 'the PNG did not join the list');
        assert.equal(await read(p, `${dialog}?.closest('[role=dialog]')?.querySelector('h2')?.textContent`), '2 exports ready');
        assert.equal(await read(p, `document.body.innerText.includes('Could not export') || undefined`), undefined, 'the Shell reported a failure over the dialog');

        // The folder is back: Download saves the picture, and the dialog stays for the board file.
        fs.rmSync(downloads);
        fs.mkdirSync(downloads);
        const download = name => read(p, `(() => { const button = document.querySelector('[data-export-delivery-file="${name}"] [data-export-delivery-download]'); button?.click(); return button ? true : undefined; })()`);
        assert.equal(await download('Launch plan.png'), true);
        assert.ok(await until(() => fs.existsSync(path.join(downloads, 'Launch plan.png')), 15000), 'Download did not save the picture');
        assert.ok(await p.waitFor(`document.body.innerText.includes('Exported Launch plan.png')`, 5000), 'nothing said where the picture went');
        assert.ok(await p.waitFor(`document.querySelectorAll('[data-export-delivery-file]').length === 2 && document.querySelector('[data-export-delivery-note]')?.textContent === ''`, 5000),
          'the dialog went on speaking of the saved picture');
        assert.equal(await download('Launch plan.json'), true);
        assert.ok(await until(() => fs.existsSync(path.join(downloads, 'Launch plan.json')), 15000), 'Download did not save the board file');
        assert.ok(await p.waitFor(`document.body.innerText.includes('Exported Launch plan.json')`, 5000), 'nothing said where the board file went');
        assert.equal(await read(p, `(() => { const close = document.querySelector('[data-export-delivery]')?.closest('[role=dialog]')?.querySelector('button[aria-label=Close]'); close?.click(); return close ? true : undefined; })()`), true);
        assert.ok(await p.waitFor(`${ready} && !document.querySelector('[data-export-delivery]')`, 5000), 'Close left the dialog open');

        // A single file saved from the dialog closes it.
        fs.rmSync(downloads, { recursive: true });
        fs.writeFileSync(downloads, '');
        await exportFromShell(p, 'Board file');
        assert.ok(await p.waitFor(`document.querySelectorAll('[data-export-delivery-file]').length === 1`, 20000), 'a closed dialog kept its files');
        fs.rmSync(downloads);
        fs.mkdirSync(downloads);
        assert.equal(await download('Launch plan.json'), true);
        assert.ok(await until(() => fs.existsSync(path.join(downloads, 'Launch plan.json')), 15000), 'Download did not save the board file again');
        assert.ok(await p.waitFor(`${ready} && !document.querySelector('[data-export-delivery]')`, 10000), 'the dialog stayed once its only file was saved');
        assert.deepEqual(p.problems.filter(problem => !problem.includes('/_api/downloads')), []);
      } finally { await p.close(); }
    });

    it('keeps the notes of a saved picture in a notice whose Details lists them', { timeout: 60000 }, async () => {
      const boardRoot = tmpDir('whiteboard-delivery-notes');
      const elements = {
        s1: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'yellow', text: 'First' },
        s2: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'blue', text: 'Second', page: 'p2' },
      };
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(boardRoot, sub), { recursive: true });
      fs.writeFileSync(path.join(boardRoot, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Two pages', order: Object.keys(elements) }));
      fs.writeFileSync(path.join(boardRoot, 'db/board/pages.json'), JSON.stringify({ pages: { p1: { name: 'First', at: 1 }, p2: { name: 'Second', at: 2 } } }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(boardRoot, 'db/elements', id + '.json'), JSON.stringify(el));
      const board = daemon.store.create({ root: boardRoot, type: 'whiteboard', title: 'Two pages' });
      fs.rmSync(downloads, { recursive: true, force: true });
      fs.mkdirSync(downloads);
      const p = await browser.load(daemon.viewUrl(board.id), { ready });
      try {
        await exportFromShell(p, 'PNG image');
        assert.ok(await until(() => fs.existsSync(path.join(downloads, 'Two pages.png')), 20000), 'the picture was not saved');
        assert.ok(await p.waitFor(`document.body.innerText.includes('Export notes: The picture shows only this page.')`, 5000), 'no notice of the notes');
        const details = `[...document.querySelectorAll('button')].find(button => button.textContent === 'Details')`;
        await new Promise(resolve => setTimeout(resolve, 6000));
        assert.ok(await p.waitFor(`!!${details} && !document.body.innerText.includes('Exported Two pages.png')`, 1000), 'the notice of the notes went away by itself, or the other stayed');
        assert.equal(await read(p, `(() => { const button = ${details}; button?.click(); return button ? true : undefined; })()`), true);
        assert.ok(await p.waitFor(`document.querySelector('[data-export-notes]')?.closest('[role=dialog]')?.querySelector('h2')?.textContent === 'Export notes'`, 5000), 'Details did not open Export notes');
        assert.deepEqual(await read(p, `(() => { const list = document.querySelector('[data-export-notes]'); return list ? [...list.children].map(item => item.textContent) : undefined; })()`),
          ['The picture shows only this page.']);
        assert.equal(await read(p, `(() => { const done = [...(document.querySelector('[data-export-notes]')?.closest('[role=dialog]')?.querySelectorAll('button') ?? [])].find(button => button.textContent === 'Done'); done?.click(); return done ? true : undefined; })()`), true);
        assert.ok(await p.waitFor(`${ready} && !document.querySelector('[data-export-notes]') && !${details}`, 5000), 'Done left the dialog or the notice open');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  describe('whiteboard polish: board file items', { skip: noBrowser }, () => {
    let board, entry;
    before(async () => {
      board = tmpDir('whiteboard-board-file-items');
      for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Board file', order: [] }));
      ({ url: entry } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });
    after(() => run.run(['stop', board]));

    it('writes each element into the board file as the board draws it', async () => {
      const p = await browser.load(entry + '?open_artifacts_bench=1', { ready });
      try {
        const bench = 'window.__openArtifactsWhiteboard';
        assert.ok(await p.waitFor(bench));
        const photo = 'data:image/png;base64,' + bytes.toString('base64');
        const drawing = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#2F7CC4"/></svg>').toString('base64');
        const elements = [
          { type: 'container', id: 'sec', x: -40, y: -40, w: 900, h: 700, color: 'blue', text: 'Plan' },
          { type: 'note', id: 'n1', x: 0, y: 0, w: 180, h: 120, color: 'yellow', tilt: 2, turn: 10, text: '- **Ship** it\n- read [notes](https://example.org/notes?sk=abcDEF0123456789&x=1)' },
          { type: 'shape', id: 's1', kind: 'rect', x: 300, y: 0, w: 120, h: 80, color: 'white', text: 'A' },
          { type: 'shape', id: 's2', kind: 'rect', x: 600, y: 0, w: 120, h: 80, color: 'white', text: 'B' },
          { type: 'arrow', id: 'a1', from: 's1', to: 's2', head: 'end', dash: false, color: 'ink', bow: 0, label: 'next' },
          { type: 'table', id: 't1', x: 0, y: 200, head: true, color: 'blue', cols: { c1: { at: 1 }, c2: { at: 2 } },
            rows: { r1: { at: 1, c1: 'Name', c2: 'Link' }, r2: { at: 2, c1: 'Ann', c2: '[site](https://example.org/a?b=c)' } } },
          { type: 'image', id: 'pic', x: 400, y: 200, w: 100, h: 80, src: photo, crop: { zoom: 2, x: 0.5, y: 0.5 } },
          { type: 'timer', id: 'tm', x: 0, y: 450, durationMs: 300000, endsAt: null, remainingMs: 125000 },
          { type: 'html', id: 'h1', x: 300, y: 450, w: 200, h: 100, html: '<title>Chart</title><p>x</p>' },
          { type: 'link', id: 'l1', x: 600, y: 450, href: webCardHref + '?q=1', title: 'Diagram', kind: 'whiteboard' },
          { type: 'image', id: 'drw', x: 1000, y: 0, w: 120, h: 120, src: drawing },
          { type: 'image', id: 'sk', x: 1000, y: 200, w: 360, sketch: '<main><h1>Welcome back</h1><button>Sign in</button></main>' },
        ];
        assert.equal(await p.evaluate(`${bench}.show(${JSON.stringify(elements)})`), elements.length);
        const text = await p.evaluate(`${bench}.boardFile()`, { timeout: 30000 });
        assert.doesNotMatch(text, /sk=/, 'sharing keys stay out');
        const file = JSON.parse(text);
        const item = id => file.items.find(each => each.id === id);
        assert.equal(file.items[0].id, 'sec', 'sections come first');
        assert.deepEqual([item('sec').type, item('sec').text], ['section', 'Plan']);
        const n1 = item('n1');
        assert.deepEqual([n1.type, n1.turn, n1.tilt, n1.text], ['note', 10, undefined, '- Ship it\n- read notes']);
        assert.deepEqual(n1.rich.find(run => run.link), { text: 'notes', link: 'https://example.org/notes' });
        assert.match(n1.color, /^#[0-9A-F]{6}$/i);
        const a1 = item('a1');
        assert.deepEqual([a1.type, a1.from, a1.to, a1.route, a1.heads, a1.label], ['arrow', 's1', 's2', 'straight', ['none', 'arrow'], 'next']);
        const t1 = item('t1');
        assert.deepEqual(t1.rows, [['Name', 'Link'], ['Ann', 'site (https://example.org/a)']]);
        assert.equal(t1.heights.length, 2);
        assert.ok(Math.abs(t1.h - t1.heights.reduce((sum, h) => sum + h, 0)) < 0.02, 'the table is as tall as its rows');
        assert.match(t1.color, /^#[0-9A-F]{6}$/i);
        assert.deepEqual([item('tm').type, item('tm').text], ['shape', 'Timer: 02:05 left']);
        assert.equal(item('h1').text, 'Chart');
        assert.deepEqual([item('l1').text, item('l1').link], ['Diagram', webCardHref]);
        const pic = item('pic');
        assert.deepEqual([pic.type, pic.crop], ['image', undefined]);
        assert.ok(pic.src.startsWith('data:image/jpeg;base64,'), 'a photo is embedded as a JPEG as it shows');
        assert.equal(await p.evaluate(`(async () => {
          const img = new Image(); img.src = ${JSON.stringify(pic.src)}; await img.decode(); return img.naturalWidth;
        })()`), 100);
        const width = src => p.evaluate(`(async () => {
          const img = new Image(); img.src = ${JSON.stringify(src)}; await img.decode(); return img.naturalWidth;
        })()`);
        const drw = item('drw');
        assert.ok(drw.type === 'image' && drw.src.startsWith('data:image/png;base64,'), 'a drawing is embedded as a PNG');
        assert.equal(await width(drw.src), 240, 'a drawing is embedded at twice its size');
        const sk = item('sk');
        assert.ok(sk.type === 'image' && sk.src.startsWith('data:image/png;base64,'), 'a screen sketch is embedded as a PNG');
        assert.equal(await width(sk.src), 720, 'a screen sketch is embedded at twice its size');
        const skWords = file.items.filter(each => each.id.startsWith('sk~'));
        assert.ok(skWords.length >= 2 && skWords.every(each => each.type === 'text'), 'a sketch\u2019s words are text items');
        assert.equal(file.items[file.items.indexOf(sk) + 1].id, 'sk~0', 'the words follow their sketch');
        assert.ok(file.outline.includes('Welcome back'));
        assert.equal(file.outline.split('\n')[0], 'Plan');
        assert.ok(file.outline.includes('site (https://example.org/a)'));

        const crowd = Array.from({ length: 800 }, (_, i) => ({ type: 'shape', id: 'x' + i, kind: 'rect', x: (i % 40) * 20, y: 2000 + Math.floor(i / 40) * 20, w: 10, h: 10, color: 'white', text: '' }));
        assert.equal(await p.evaluate(`${bench}.show(${JSON.stringify([...elements, ...crowd])})`), elements.length + crowd.length);
        const crowded = JSON.parse(await p.evaluate(`${bench}.boardFile()`, { timeout: 60000 }));
        assert.equal(crowded.items.some(each => each.id.startsWith('sk~')), false, 'past the word limit a sketch keeps its words');
        const keeping = crowded.items.find(each => each.id === 'sk');
        assert.ok(keeping.type === 'image' && keeping.src !== sk.src, 'the words are drawn into its picture');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  // The undo notice, the note of an ask to follow and the toasts share one place: a column in the end corner, under
  // the bars at the top.
  describe('whiteboard polish: notices', { skip: noBrowser }, () => {
    let entry, board;
    const at = selector => `document.querySelector(${JSON.stringify(selector)})`;
    const box = selector => p => p.evaluate(`(() => { const r = ${at(selector)}?.getBoundingClientRect(); return r ? { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width) } : null; })()`);
    const pill = box('.wb-pill');
    const undoNotice = '[data-notice][data-brief]';
    const asked = '.wb-follow [data-wb-follow-asked]';
    const viewport = '[data-toast-viewport]';
    const surface = `document.querySelector('[data-testid="board-surface"]')`;
    const selection = 'JSON.stringify(window.__openArtifactsWhiteboard.state().selection)';
    const gone = id => `window.__openArtifactsWhiteboard.elements(['${id}'])[0] === null`;
    const settled = p => p.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const open = () => browser.load(entry + '?open_artifacts_bench=1', { ready });
    /** Selects `id` and deletes it, so a two-finger tap has something to undo. */
    const deleteOne = async (p, id) => {
      const spot = await p.evaluate(`(() => { const r = document.querySelector('#wb-${id}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + 12]; })()`);
      await p.click(...spot);
      assert.ok(await p.waitFor(`${selection} === '["${id}"]'`, 5000), `${id} is not selected`);
      await p.press('Backspace');
      assert.ok(await p.waitFor(gone(id), 5000), `${id} was not deleted`);
    };
    const twoFingerTap = async (p, x, y) => {
      await p.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }, { x: x + 60, y, id: 2 }] });
      await p.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    /** Says `patch` in the room as another tab, `client`. */
    const presence = (p, client, patch) =>
      p.evaluate(`fetch(new URL('_api/presence', location.href), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify({ client, patch })}) }).then(r => r.status)`);
    const near = (a, b) => Math.abs(a - b) <= 1;

    before(async () => {
      board = tmpDir('whiteboard-notices');
      for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const elements = {
        a: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'yellow', text: 'First' },
        b: { type: 'shape', kind: 'rect', x: 300, y: 0, w: 160, h: 100, color: 'blue', text: 'Second' },
      };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Notices', order: Object.keys(elements) }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      ({ url: entry } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });
    after(() => run.run(['stop', board]));

    it('shows the undo notice in the end corner under the view bar, and toasts under the notice', { timeout: 60000 }, async () => {
      const p = await open();
      try {
        assert.ok(await p.waitFor(at('#wb-a'), 10000));
        await deleteOne(p, 'a');
        await twoFingerTap(p, 600, 620);
        assert.ok(await p.waitFor(`!(${gone('a')}) && ${at(undoNotice)}?.textContent === 'Last change undone'`, 5000), 'no undo notice after a two-finger tap');
        assert.ok(await p.evaluate(`document.documentElement.hasAttribute('data-notices-in-corner')`), 'the board has no notice corner');
        assert.equal(await p.evaluate(`${at(undoNotice)}.getAttribute('aria-hidden')`), 'true');
        assert.equal(await p.evaluate(`getComputedStyle(${at(undoNotice)}).pointerEvents`), 'none', 'a brief notice catches the pointer');
        await settled(p);
        const bar = await pill(p);
        const notice = await box(undoNotice)(p);
        assert.ok(near(notice.right, bar.right) && near(notice.top, bar.bottom + 12) && notice.width === 360, `the notice is at ${JSON.stringify(notice)}, the view bar at ${JSON.stringify(bar)}`);

        // A toast goes under the notice, as wide; once the notice is gone it moves up to the notice's place.
        await p.evaluate(`${surface}.focus()`);
        await p.press('Escape');
        assert.ok(await p.waitFor(`${selection} === '[]'`, 3000), 'the selection stays');
        const apple = process.platform === 'darwin';
        const key = apple ? { key: '\u00ac', modifiers: 5 } : { key: 'l', modifiers: 3 };
        for (const type of ['rawKeyDown', 'keyUp']) await p.cdp('Input.dispatchKeyEvent', { type, key: key.key, code: 'KeyL', windowsVirtualKeyCode: 76, modifiers: key.modifiers });
        assert.ok(await p.waitFor(`[...document.querySelectorAll('[data-toast]')].some(t => t.textContent.includes('Select one item or group to copy a link to it.'))`, 3000), 'no toast');
        await settled(p);
        const toasts = await box(viewport)(p);
        const still = await box(undoNotice)(p);
        assert.ok(still !== null, 'the notice went before the toast came');
        assert.ok(near(toasts.top, still.bottom + 12) && near(toasts.right, still.right) && toasts.width === 360, `the toasts are at ${JSON.stringify(toasts)}, the notice at ${JSON.stringify(still)}`);
        assert.ok(await p.waitFor(`!${at(undoNotice)}`, 5000), 'the undo notice stays');
        assert.ok(await p.waitFor(`Math.abs(${at(viewport)}.getBoundingClientRect().top - ${bar.bottom + 12}) <= 1`, 3000), `the toasts stay at ${JSON.stringify(await box(viewport)(p))}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('stacks the note of an ask to follow over the undo notice, and both under the find bar while it is open', { timeout: 60000 }, async () => {
      const p = await open();
      try {
        assert.ok(await p.waitFor(at('#wb-b'), 10000));
        const peers = `fetch(new URL('_api/peers', location.href)).then(r => r.json()).then(b => b.peers.map(peer => peer.id))`;
        assert.ok(await p.waitFor(`${peers}.then(ids => ids.length === 1)`, 5000), 'this tab is not in the room');
        assert.equal(await presence(p, 'fake-ada', { user: 'u-ada', camera: { x: -50, y: -50, zoom: 1 }, viewport: { w: 1000, h: 700 } }), 200);
        assert.equal(await presence(p, 'fake-ada', { follows: null, leading: 7 }), 200);
        assert.ok(await p.waitFor(at('.wb-follow .wb-follow-tab'), 5000), 'the ask to follow is not followed');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!${at('.wb-follow .wb-follow-tab')} && !!${at(asked)}`, 5000), 'no note of the ask to follow');
        assert.ok(await p.evaluate(`${at(asked)}.hasAttribute('data-notice') && !${at(asked)}.hasAttribute('data-brief')`), 'the note is not a notice');
        await settled(p);
        let bar = await pill(p);
        let note = await box(asked)(p);
        assert.ok(near(note.right, bar.right) && near(note.top, bar.bottom + 12) && note.width === 360, `the note is at ${JSON.stringify(note)}, the view bar at ${JSON.stringify(bar)}`);

        // The brief undo notice goes last, under the note.
        await deleteOne(p, 'b');
        await twoFingerTap(p, 600, 620);
        assert.ok(await p.waitFor(`!(${gone('b')}) && !!${at(undoNotice)}`, 5000), 'no undo notice');
        await settled(p);
        note = await box(asked)(p);
        const notice = await box(undoNotice)(p);
        assert.ok(near(notice.top, note.bottom + 12) && near(notice.right, note.right), `the undo notice is at ${JSON.stringify(notice)}, the note at ${JSON.stringify(note)}`);

        // The find bar in the corner pushes the column under it.
        await p.evaluate(`${surface}.focus()`);
        await p.press('f', process.platform === 'darwin' ? { meta: true } : { ctrl: true });
        assert.ok(await p.waitFor(at('.wb-find-bar'), 3000), 'no find bar');
        await settled(p);
        const find = await box('.wb-find-bar')(p);
        assert.ok(await p.waitFor(`Math.abs(${at(asked)}.getBoundingClientRect().top - ${find.bottom + 12}) <= 1`, 3000), `the note is at ${JSON.stringify(await box(asked)(p))}, the find bar at ${JSON.stringify(find)}`);
        note = await box(asked)(p);
        assert.ok(near(note.right, find.right), `the note's end ${note.right} is not the find bar's ${find.right}`);
        await p.press('Escape');
        assert.ok(await p.waitFor(`!${at('.wb-find-bar')}`, 3000));
        bar = await pill(p);
        assert.ok(await p.waitFor(`Math.abs(${at(asked)}.getBoundingClientRect().top - ${bar.bottom + 12}) <= 1`, 3000), 'the note stays down after the find bar closed');

        await p.click(...await p.evaluate(`(() => { const r = ${at(asked + ' button')}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`));
        assert.ok(await p.waitFor(`!!${at('.wb-follow .wb-follow-tab')} && !${at(asked)}`, 5000), 'Follow on the note does not follow');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });
  describe('whiteboard polish: copies and links', { skip: noBrowser }, () => {
    let entry, board;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const surface = `document.querySelector('[data-testid="board-surface"]')`;
    const bench = 'window.__openArtifactsWhiteboard';
    const photo = (size, extra = {}) => ({ id: 'pic', type: 'image', x: 0, y: 0, w: 212, h: 162, src: 'data:image/png;base64,' + png([40, 120, 200], size).toString('base64'), ...extra });
    /** Shows `elements` as the board, selects them all and copies them with the keys. */
    const copyAll = async (p, elements) => {
      assert.equal(await p.evaluate(`${bench}.show(${JSON.stringify(elements)})`), elements.length, 'the board did not keep every item');
      const shown = elements.filter(el => el.type !== 'arrow').length;
      assert.ok(await p.waitFor(`${bench}.state().elementViews >= ${shown}`, 5000), 'the items did not show');
      const all = `${bench}.state().selection.length === ${elements.length}`;
      for (let tries = 0; tries < 3 && !(await p.evaluate(all)); tries++) {
        await p.evaluate(`${surface}.focus()`);
        await p.press('a', mod);
        await p.waitFor(all, 1500);
      }
      assert.ok(await p.evaluate(all), `select all did not take every item: ${await p.evaluate(`JSON.stringify(${bench}.state().selection)`)}, focus on ${await p.evaluate('document.activeElement?.outerHTML.slice(0, 120)')}`);
      await p.press('c', { ...mod, commands: ['copy'] });
    };
    /** The clipboard's flavors, and its HTML, read once a PNG is among them or after `ms`. */
    const clipboardAfter = async (p, ms) => {
      const read = `navigator.clipboard.read().then(async items => {
        const types = items.flatMap(item => item.types);
        const html = items.find(item => item.types.includes('text/html'));
        const picture = items.find(item => item.types.includes('image/png'));
        const size = picture ? await picture.getType('image/png').then(createImageBitmap).then(b => [b.width, b.height]) : null;
        const text = items.find(item => item.types.includes('text/plain'));
        return { types, html: html ? await (await html.getType('text/html')).text() : '', text: text ? await (await text.getType('text/plain')).text() : '', size };
      })`;
      const until = Date.now() + ms;
      let seen = await p.evaluate(read);
      while (!seen.types.includes('image/png') && Date.now() < until) {
        await new Promise(resolve => setTimeout(resolve, 150));
        seen = await p.evaluate(read);
      }
      return seen;
    };

    before(async () => {
      board = tmpDir('whiteboard-copies');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Copies', order: ['n'] }));
      fs.writeFileSync(path.join(board, 'db/elements/n.json'), JSON.stringify({ type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'Copies' }));
      ({ url: entry } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });
    after(() => run.run(['stop', board]));

    it('adds a picture of a mostly drawn copy beside its words, and none to words alone', { timeout: 60000 }, async () => {
      const p = await browser.load(entry + '?open_artifacts_bench=1', { ready });
      try {
        await p.cdp('Browser.grantPermissions', { origin: new URL(entry).origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
        assert.ok(await p.waitFor(`!!${bench}`, 10000));
        // Pasting saves the board. Run the read-only checks first so a save
        // reply cannot replace the temporary notes shown by the test.
        await copyAll(p, [
          { id: 'n1', type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'One' },
          { id: 'n2', type: 'note', x: 240, y: 0, w: 160, h: 160, color: 'blue', text: 'Two' },
        ]);
        const words = await clipboardAfter(p, 2500);
        assert.ok(!words.types.includes('image/png'), `words alone got a picture: ${words.types.join(', ')}`);
        assert.ok(words.text.includes('One') && words.text.includes('Two'));

        await copyAll(p, [
          { id: 'a', type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'yellow', text: 'Start' },
          { id: 'b', type: 'shape', kind: 'rect', x: 320, y: 0, w: 160, h: 100, color: 'blue', text: 'End' },
          { id: 'x', type: 'arrow', from: 'a', to: 'b' },
        ]);
        const drawn = await clipboardAfter(p, 8000);
        assert.deepEqual([...drawn.types].sort(), ['image/png', 'text/html', 'text/plain'], `the flavors were ${drawn.types.join(', ')}`);
        assert.ok(drawn.text.includes('Start') && drawn.text.includes('End'), `the words beside the picture: ${JSON.stringify(drawn.text)}`);
        assert.match(drawn.html, /<img [^>]*data-open-artifacts-object="[^"]+"/, 'the picture\u2019s HTML does not carry the copy');
        assert.ok(drawn.size[0] > drawn.size[1] && drawn.size[0] <= 2560, `the picture is ${drawn.size.join('x')}`);
        // Pasted back here, the HTML of the picture gives the items again.
        await p.press('v', { ...mod, commands: ['paste'] });
        const pastedKinds = `${bench}.elements(${bench}.state().selection).map(el => el?.type).sort().join()`;
        assert.ok(await p.waitFor(`!${bench}.state().selection.includes('a') && ${pastedKinds} === 'arrow,shape,shape'`, 5000), `the paste gave ${await p.evaluate(pastedKinds)}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('copies a lone picture as its own file, and pastes a cropped one kept in the board back as itself', { timeout: 60000 }, async () => {
      const p = await browser.load(entry + '?open_artifacts_bench=1', { ready });
      try {
        await p.cdp('Browser.grantPermissions', { origin: new URL(entry).origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
        assert.ok(await p.waitFor(`!!${bench}`, 10000));
        await copyAll(p, [photo({ width: 40, height: 30 }, { alt: 'Blue square' })]);
        const lone = await clipboardAfter(p, 8000);
        assert.deepEqual([...lone.types].sort(), ['image/png', 'text/html'], `the flavors were ${lone.types.join(', ')}`);
        assert.deepEqual(lone.size, [40, 30], 'the picture is not its file\u2019s own size');
        assert.match(lone.html, /<img [^>]*alt="Blue square"/);

        const crop = { zoom: 2, x: 0.5, y: 0.5 };
        const cropped = photo({ width: 80, height: 60 }, { crop });
        await copyAll(p, [cropped]);
        const kept = await clipboardAfter(p, 8000);
        assert.ok(kept.types.includes('image/png'), `no picture: ${kept.types.join(', ')}`);
        assert.match(kept.html, /data-open-artifacts-copy="[^"]+"/, 'the picture carries no mark');
        assert.doesNotMatch(kept.html, /data-open-artifacts-object/, 'a picture that stands alone carries the items');
        assert.ok(kept.size[0] < 80, `the crop was not cut from the file: ${kept.size.join('x')}`);
        await p.press('v', { ...mod, commands: ['paste'] });
        assert.ok(await p.waitFor(`${bench}.state().selection.length === 1 && ${bench}.state().selection[0] !== 'pic'`, 5000), 'the picture did not paste');
        const pasted = await p.evaluate(`(() => { const [el] = ${bench}.elements(${bench}.state().selection); return el && { type: el.type, crop: el.crop, same: el.src === ${JSON.stringify(cropped.src)} }; })()`);
        assert.deepEqual(pasted, { type: 'image', crop, same: true }, 'the paste is not the picture itself');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    describe('in the Shell', () => {
      let daemon, previous;
      /** A board of its own with `elements`, opened through the Shell; resolves the page. */
      const openInShell = async (label, elements) => {
        const root = tmpDir(label);
        for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(root, sub), { recursive: true });
        fs.writeFileSync(path.join(root, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Copies', order: Object.keys(elements) }));
        for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(root, 'db/elements', id + '.json'), JSON.stringify(el));
        const shown = daemon.store.create({ root, type: 'whiteboard', title: 'Copies' });
        return { shown, p: await browser.load(daemon.viewUrl(shown.id), { ready }) };
      };
      const toasts = p => p.evaluateAll(`[...document.querySelectorAll('[data-toast]')].map(t => t.textContent).join(' | ')`).then(all => all.filter(Boolean));

      before(async () => {
        const home = tmpDir('whiteboard-copies-home');
        const env = {
          HOME: home,
          OPEN_ARTIFACTS_HOME: path.join(home, 'daemon'),
          OPEN_ARTIFACTS_USER_TYPES: path.join(home, 'types'),
          OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(home, 'servers'),
        };
        previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
        Object.assign(process.env, env);
        const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
        daemon = await startDaemon({ port: 0, idleMs: 0, quiet: true, browse: null, builtinTypesDir: path.dirname(typePath('whiteboard')) });
      });
      after(async () => {
        try { await daemon?.close(); } finally {
          for (const [key, value] of Object.entries(previous ?? {})) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
          }
        }
      });

      it('adds the picture to a copy in the framed board, and says nothing when a newer copy drops one', { timeout: 60000 }, async () => {
        const { shown, p } = await openInShell('whiteboard-copies-framed', {
          a: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'yellow', text: 'Start' },
          b: { type: 'shape', kind: 'rect', x: 320, y: 0, w: 160, h: 100, color: 'blue', text: 'End' },
          x: { type: 'arrow', from: 'a', to: 'b' },
        });
        try {
          const inBoard = expression => p.evaluateAll(`document.querySelector('[data-testid="board-surface"]') ? (${expression}) : undefined`).then(values => values.find(value => value !== undefined));
          assert.ok(await p.waitFor(`document.querySelector('[data-wb-id="a"]')`, 10000), 'the framed board shows no items');
          for (const origin of new Set([new URL(daemon.viewUrl(shown.id)).origin, await inBoard('location.origin')])) {
            await p.cdp('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
          }
          const inner = await inBoard(`(r => [r.x + r.width / 2, r.y + r.height / 2])(document.querySelector('[data-wb-id="a"]').getBoundingClientRect())`);
          const frame = await p.evaluate(`(r => [r.left, r.top])(document.querySelector('iframe').getBoundingClientRect())`);
          await p.click(frame[0] + inner[0], frame[1] + inner[1]);
          await inBoard(`(document.querySelector('[data-testid="board-surface"]').focus(), true)`);
          await p.press('a', mod);
          await p.press('c', { ...mod, commands: ['copy'] });
          const drawn = await clipboardAfter(p, 8000);
          assert.ok(drawn.types.includes('image/png') && drawn.text.includes('Start') && drawn.text.includes('End'), `the framed copy gave ${drawn.types.join(', ')}: ${JSON.stringify(drawn.text)}`);
          // Two copies in a row: the first one's picture is dropped without a word.
          await p.press('c', { ...mod, commands: ['copy'] });
          await p.press('c', { ...mod, commands: ['copy'] });
          assert.ok((await clipboardAfter(p, 8000)).types.includes('image/png'), 'the last copy got no picture');
          await new Promise(resolve => setTimeout(resolve, 1500));
          assert.deepEqual(await toasts(p), [], 'a dropped picture was reported');
          assert.deepEqual(p.problems, []);
        } finally { await p.close(); }
      });

      it('says so when the Shell could not copy the link', { timeout: 60000 }, async () => {
        const { shown, p } = await openInShell('whiteboard-copies-link', {
          n: { type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'Copies' },
        });
        try {
          const options = `document.querySelector('button[aria-label="Artifact options"]')`;
          const copyRow = `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.trim() === 'Copy artifact address')`;
          assert.ok(await p.waitFor(options, 10000), 'no options menu in the Shell');
          // Neither the clipboard nor the copy command takes the link.
          await p.evaluate(`navigator.clipboard.writeText = () => Promise.reject(new DOMException('Refused', 'NotAllowedError')); document.execCommand = () => false; 1`);
          await p.evaluate(`${options}.click()`);
          assert.ok(await p.waitFor(copyRow, 5000), 'no Copy link in the menu');
          await p.evaluate(`${copyRow}.click()`);
          const failed = `[...document.querySelectorAll('[data-toast]')].find(t => t.textContent.includes('Couldn\u2019t copy the link. Try again in a moment.'))`;
          assert.ok(await p.waitFor(failed, 5000), `no failure said: ${(await toasts(p)).join(' / ')}`);
          assert.equal(await p.evaluate(`${failed}.getAttribute('data-type')`), 'error');
          assert.ok(!(await toasts(p)).some(text => /Link copied/.test(text)), 'the Shell said the link was copied');

          // The board's own copy-link key on a picked item: the Shell copies it, and says it could not.
          await p.evaluate(`document.querySelectorAll('[data-toast]').forEach(t => t.setAttribute('data-seen', '')); 1`);
          const inBoard = expression => p.evaluateAll(`document.querySelector('[data-testid="board-surface"]') ? (${expression}) : undefined`).then(values => values.find(value => value !== undefined));
          const inner = await inBoard(`(r => [r.x + r.width / 2, r.y + 20])(document.querySelector('[data-wb-id="n"]').getBoundingClientRect())`);
          const frame = await p.evaluate(`(r => [r.left, r.top])(document.querySelector('iframe').getBoundingClientRect())`);
          await p.click(frame[0] + inner[0], frame[1] + inner[1]);
          await inBoard(`(document.querySelector('[data-testid="board-surface"]').focus(), true)`);
          const key = process.platform === 'darwin' ? { key: '\u00ac', modifiers: 5 } : { key: 'l', modifiers: 3 };
          await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key, code: 'KeyL', windowsVirtualKeyCode: 76 });
          await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...key, code: 'KeyL', windowsVirtualKeyCode: 76 });
          const failedAgain = `[...document.querySelectorAll('[data-toast]:not([data-seen])')].find(t => t.textContent.includes('Couldn\u2019t copy the link. Try again in a moment.'))`;
          assert.ok(await p.waitFor(failedAgain, 5000), `the copy-link key said: ${(await toasts(p)).join(' / ')}`);
          assert.ok(!(await toasts(p)).some(text => /Link copied/.test(text)), 'a frame said the link was copied');

          const sharing = await p.evaluate(`fetch('/api/open-artifacts.artifact.share?id=${shown.id}').then(r => r.json())`);
          // Copying the address must never open sharing on the network.
          assert.equal(sharing.lan, false, 'a link that was not copied opened sharing on the network');
          assert.deepEqual(p.problems, []);
        } finally { await p.close(); }
      });
    });
  });

  describe('whiteboard polish: words', { skip: noBrowser }, () => {
    let board, boardUrl;
    const apple = process.platform === 'darwin';
    const enter = apple ? 'Return' : 'Enter';
    const mod = apple ? { meta: true } : { ctrl: true };
    const bench = 'window.__openArtifactsWhiteboard';
    const surface = `document.querySelector('[data-testid="board-surface"]')`;
    const at = id => `document.querySelector('.wb-elements [data-wb-id="${id}"]')`;
    const center = selector => `(() => { const r = (${selector}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const menuRow = start => `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.trim().startsWith(${JSON.stringify(start)}))`;
    /** Everything the board says from now on, in order. */
    const listen = `(() => {
      window.__said = [];
      new MutationObserver(() => {
        const text = document.querySelector('.wb-announcer')?.textContent.trim() ?? '';
        if (text !== '' && window.__said.at(-1) !== text) window.__said.push(text);
      }).observe(document.body, { childList: true, characterData: true, subtree: true });
      return true;
    })()`;
    const heard = text => `window.__said.includes(${JSON.stringify(text)})`;
    const lastSaid = 'window.__said.at(-1)';
    const items = {
      n1: { type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'Words', author: 'Ada' },
      pic: { type: 'image', x: -400, y: 0, w: 200, h: 150, src: '_blob/' + pictureId },
      s1: { type: 'container', x: 0, y: 400, w: 300, h: 200, text: 'Area' },
      t1: { type: 'table', x: 400, y: 400, head: false, color: 'white', cols: { c1: { at: 1, w: 140 } }, rows: { r1: { at: 1, c1: 'Only' } } },
      a1: { type: 'arrow', from: 's1', to: 't1', head: 'end', dash: false, color: 'ink' },
      a2: { type: 'arrow', from: 'n1', to: 's1', head: 'end', dash: false, color: 'ink' },
    };
    /** A page with these settings stored, listening to what it says. */
    const fresh = async (flags) => {
      const entry = new URL(boardUrl);
      entry.searchParams.set('open_artifacts_bench', '1');
      const first = await browser.load(entry.href, { ready });
      await first.evaluate(`${JSON.stringify(Object.entries(flags))}.forEach(([name, value]) => localStorage.setItem('open-artifacts-whiteboard-' + name, value)); 1`);
      await first.close();
      const p = await browser.load(entry.href, { ready });
      assert.ok(await p.waitFor(`!!${bench} && !!${at('n1')} && ${at('pic')}?.querySelector('img')?.naturalWidth === 2`, 10000));
      await p.evaluate(`${bench}.setCamera({ x: -460, y: -60, zoom: 0.6 }); 1`);
      await p.evaluate(listen);
      return p;
    };
    const pick = async (p, id) => {
      await p.click(...await p.evaluate(center(at(id))));
      assert.ok(await p.waitFor(`${bench}.state().selection.join() === ${JSON.stringify(id)}`, 3000), `${id} is not selected`);
      await p.evaluate(`${surface}.focus()`);
    };

    before(async () => {
      board = tmpDir('whiteboard-polish-words');
      for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Words', order: Object.keys(items) }));
      for (const [id, item] of Object.entries(items)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(item));
      fs.writeFileSync(path.join(board, '_blobs', pictureId), bytes);
      fs.writeFileSync(path.join(board, '_blobs', pictureId + '.json'), JSON.stringify({ name: 'diagram.png', contentType: 'image/png', bytes: bytes.length }));
      ({ url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });
    after(() => run.run(['stop', board]));

    it('tips the zoom readout as Zoom with how the wheel zooms and pans, and spells its keys out in its description', async () => {
      const zoomButton = `document.querySelector('button[aria-label^="Zoom "]')`;
      const p = await fresh({ 'letter-keys': '0', 'page-zoom': '0' });
      try {
        const keysOff = apple ? 'Zoom: Command 0 to 100%, Command + / Command \u2212 step' : 'Zoom: Ctrl+0 to 100%, Ctrl and + / \u2212 step';
        assert.equal(await p.evaluate(`${zoomButton}?.getAttribute('aria-description')`), keysOff);
        await p.hover(...await p.evaluate(center(zoomButton)));
        assert.ok(await p.waitFor(`[...document.querySelectorAll('[role=tooltip], [data-side]')].some(e => e.textContent.trim().startsWith('Zoom') && e.textContent.includes('Pan') && !e.textContent.includes('Zoom in') && e.getClientRects().length)`, 5000), 'the readout\u2019s tip is not Zoom with the wheel rows');
      } finally { await p.close(); }
      const q = await fresh({ 'letter-keys': '1', 'page-zoom': '1' });
      try {
        const browserZooms = await q.evaluate('Math.min(screen.width, screen.height) >= 600');
        const fit = apple ? 'Shift 1 fit, Shift 2 zoom to selection' : 'Shift+1 fit, Shift+2 zoom to selection';
        const keysOn = browserZooms ? `Zoom: ${fit}` : apple ? `Zoom: Command 0 to 100%, ${fit}, Command + / Command \u2212 step` : `Zoom: Ctrl+0 to 100%, ${fit}, Ctrl and + / \u2212 step`;
        assert.equal(await q.evaluate(`${zoomButton}?.getAttribute('aria-description')`), keysOn);
      } finally { await q.close(); }
    });

    it('says turns as rotations and names what cannot turn, reads the author as Written by, and offers Delete table on a one-cell table', async () => {
      const p = await fresh({ 'letter-keys': '0' });
      try {
        assert.equal(await p.evaluate(`${at('n1')}.querySelector('.wb-note-author .wb-sr')?.textContent`), 'Written by ');
        await pick(p, 'n1');
        await p.press('ArrowRight', { alt: true });
        assert.ok(await p.waitFor(heard('Rotated to 15 degrees right'), 3000), `turning said ${await p.evaluate('JSON.stringify(window.__said)')}`);
        await p.press('ArrowLeft', { alt: true });
        assert.ok(await p.waitFor(heard('Rotated to 0 degrees'), 3000), `turning back said ${await p.evaluate('JSON.stringify(window.__said)')}`);
        await p.press('a', { ...mod, commands: ['selectAll'] });
        assert.ok(await p.waitFor(`${bench}.state().selection.length === 6`, 3000), `select all took ${await p.evaluate(`JSON.stringify([${bench}.state().selection, document.activeElement?.className])`)}`);
        await p.press('ArrowRight', { alt: true });
        assert.ok(await p.waitFor(heard('Sections and tables can\u2019t be rotated.'), 3000), `the refusal said ${await p.evaluate('JSON.stringify(window.__said)')}`);

        // Arrows held at both ends turn with nothing said (one lone arrow takes the keys for its route); with a section, only the section is named.
        await p.press('Escape');
        const middle = id => `(() => { const path = document.querySelector('#wb-${id} .wb-hit'); const at = path.getPointAtLength(path.getTotalLength() / 2); const m = path.getScreenCTM(); return [at.x * m.a + at.y * m.c + m.e, at.x * m.b + at.y * m.d + m.f]; })()`;
        await p.click(...await p.evaluate(middle('a1')));
        await p.click(...await p.evaluate(middle('a2')), { shift: true });
        assert.ok(await p.waitFor(`${bench}.state().selection.slice().sort().join() === 'a1,a2'`, 3000), `the arrows are selected: ${await p.evaluate(`${bench}.state().selection.join()`)}`);
        await p.evaluate(`${surface}.focus()`);
        await new Promise(resolve => setTimeout(resolve, 400));
        const before = await p.evaluate('window.__said.length');
        await p.press('ArrowRight', { alt: true });
        await new Promise(resolve => setTimeout(resolve, 600));
        assert.deepEqual(await p.evaluate(`window.__said.slice(${before})`), [], 'turning only held arrows said something');
        await p.click(...await p.evaluate(center(`${at('s1')}.querySelector('.wb-container-title-text')`)), { shift: true });
        assert.ok(await p.waitFor(`${bench}.state().selection.slice().sort().join() === 'a1,a2,s1'`, 3000), `the arrows and the section are selected: ${await p.evaluate(`${bench}.state().selection.join()`)}`);
        await p.evaluate(`${surface}.focus()`);
        await p.press('ArrowRight', { alt: true });
        assert.ok(await p.waitFor(`${lastSaid} === 'Sections can\u2019t be rotated.'`, 3000), `the arrows and the section said ${await p.evaluate('JSON.stringify(window.__said)')}`);

        await p.press('Escape');
        await p.rightClick(...await p.evaluate(center(`document.querySelector('[data-wb-row="r1"][data-wb-col="c1"]')`)));
        assert.ok(await p.waitFor(menuRow('Insert'), 3000), 'the cell menu opened');
        assert.ok(await p.evaluate(`!!${menuRow('Delete table')}`), `the one-cell table\u2019s menu has no Delete table: ${await p.evaluate(`JSON.stringify([...document.querySelectorAll('[role=menuitem]')].map(e => e.textContent.trim()))`)}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('says how to use a picture\u2019s link field, saves with Save link and removes with Remove link, and tips the crop\u2019s Done with its key', async () => {
      const p = await fresh({ 'letter-keys': '0' });
      const barButton = label => `document.querySelector('[data-wb-bar="selection"] button[aria-label="${label}"]')`;
      const field = `document.querySelector('input[aria-label="Link address"]')`;
      try {
        await pick(p, 'pic');
        assert.ok(await p.waitFor(barButton('Link'), 3000), 'the picture has a Link button');
        await p.evaluate(`${barButton('Link')}.click()`);
        assert.ok(await p.waitFor(field, 3000), 'Link opens the field');
        assert.ok(await p.waitFor(heard(`Type the address, then press ${enter}`), 3000), `opening said ${await p.evaluate('JSON.stringify(window.__said)')}`);
        assert.equal(await p.evaluate(`!!document.querySelector('button[aria-label="Remove link"]')`), false, 'a picture with no link offers Remove link');
        const save = `document.querySelector('button[aria-label="Save link"]')`;
        assert.equal(await p.evaluate(`${save}.disabled`), true, 'Save link is on with no address');
        await p.evaluate(`${field}.focus()`);
        await p.type('hello');
        assert.equal(await p.evaluate(`${save}.disabled`), false, 'Save link is off with an address typed');
        await p.press('Enter');
        assert.ok(await p.waitFor(`${field}?.getAttribute('aria-invalid') === 'true'`, 3000), 'Return on no link does not show the problem');
        assert.equal(await p.evaluate(`${save}.disabled`), true, 'Save link is on while the problem shows');
        await p.press('Enter');
        assert.ok(await p.waitFor(`${lastSaid} === 'Enter a web address like https://example.com'`, 3000), `a second Return said ${await p.evaluate('JSON.stringify(window.__said)')}`);
        await p.evaluate(`${field}.select()`);
        await p.type('example.com');
        assert.ok(await p.waitFor(`${save}.disabled === false`, 3000), 'Save link stays off once the address changes');
        await p.evaluate(`${save}.click()`);
        assert.ok(await p.waitFor(`!${field} && /^https:\\/\\/example\\.com\\/?$/.test(${bench}.elements(['pic'])[0]?.href ?? '')`, 3000), `Save link did not link the picture: ${await p.evaluate(`JSON.stringify([${bench}.elements(['pic'])[0]?.href, ${field}?.value, document.querySelector('[aria-invalid]')?.outerHTML])`)}`);
        await p.evaluate(`${barButton('Link')}.click()`);
        assert.ok(await p.waitFor(heard(`Change the address, then press ${enter}`), 3000), `opening on a link said ${await p.evaluate('JSON.stringify(window.__said)')}`);
        await p.evaluate(`document.querySelector('button[aria-label="Remove link"]').click()`);
        assert.ok(await p.waitFor(`${bench}.elements(['pic'])[0]?.href === undefined`, 3000), 'Remove link kept the link');

        await p.evaluate(`${surface}.focus()`);
        assert.ok(await p.waitFor(barButton('Crop'), 3000), 'the picture has a Crop button');
        await p.evaluate(`${barButton('Crop')}.click()`);
        const done = `[...document.querySelectorAll('button[data-primary]')].find(b => b.textContent.trim() === 'Done')`;
        assert.ok(await p.waitFor(done, 3000), 'cropping shows Done');
        assert.equal(await p.evaluate(`${done}.title`), `Done cropping (or press ${enter})`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('asks the agent from the cursor chat line about what it points at or what is selected, saying how Return sends it', { timeout: 90000 }, async () => {
      const waiting = await run.start(['wait', board, '--timeout', '60'], { firstLine: false });
      const p = await fresh({ 'letter-keys': '0', 'line-asks': '0' });
      const line = `document.querySelector('.wb-own-chat-field')`;
      const hint = `document.querySelector('.wb-own-chat-hint')`;
      const sends = `${enter} sends this to the agent as a comment.`;
      const open = async ([x, y]) => {
        await p.hover(x, y);
        await p.evaluate(`${surface}.focus()`);
        await p.press('/');
        assert.ok(await p.waitFor(line, 3000), 'slash opens the line');
        await p.press('Tab');
        assert.ok(await p.waitFor(`${line}?.getAttribute('aria-label') === 'Ask the agent'`, 3000), `Tab did not ask the agent: ${await p.evaluate(`document.getElementById(${line}?.getAttribute('aria-describedby') ?? '')?.textContent`)}`);
      };
      try {
        assert.ok(await until(() => fs.existsSync(path.join(board, '_agent', 'waiting')), 10000), 'wait wrote no heartbeat');
        const [px, py] = await p.evaluate(center(at('pic')));
        await open([px, py + 200]);
        assert.equal(await p.evaluate(`${line}.placeholder`), 'Point at something and ask');
        assert.deepEqual(await p.evaluate(`[${hint}?.textContent, ${hint}?.hidden, ${hint}?.id === ${line}.getAttribute('aria-describedby')]`), [sends, false, true]);
        assert.ok(await p.waitFor(`window.__said.some(text => text.includes(${JSON.stringify(sends)}))`, 3000), `turning to the agent said ${await p.evaluate('JSON.stringify(window.__said)')}`);
        await p.press('Escape');
        assert.ok(await p.waitFor(`!${line}`, 3000), 'Escape closes the line');

        await open(await p.evaluate(center(at('n1'))));
        assert.equal(await p.evaluate(`${line}.placeholder`), 'Ask about this');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!${line}`, 3000), 'Escape closes the line');

        await p.click(...await p.evaluate(center(at('n1'))));
        await p.click(px, py, { shift: true });
        assert.ok(await p.waitFor(`${bench}.state().selection.slice().sort().join() === 'n1,pic'`, 3000), 'the note and the picture are selected');
        await open([px, py + 200]);
        assert.equal(await p.evaluate(`${line}.placeholder`), 'Ask about these');
        await p.type('Line these up');
        await p.press('Enter');
        assert.ok(await p.waitFor(`!${line}`, 3000), 'Return sends the line');
        const { code } = await waiting.exited;
        assert.equal(code, 0, waiting.stdout());
        assert.match(waiting.stdout(), /Line these up/);
        assert.match(waiting.stdout(), /"scope":\{"kind":"selection","ids":\["n1","pic"\]/, 'the request is not about the two selected items');
        assert.equal(await p.evaluate(`localStorage.getItem('open-artifacts-whiteboard-line-asks')`), '1', 'the sent request is not counted');
        assert.deepEqual(p.problems, []);
      } finally {
        await p.close();
        waiting.child?.kill('SIGTERM');
        await waiting.exited;
      }
    });

    it('says an arrow made with the keys and how to add at its free end as one line, and ends a move with the tool key it took', { timeout: 60000 }, async () => {
      const p = await fresh({ 'letter-keys': '1' });
      const choose = async (label) => {
        await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 });
        await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 });
        assert.ok(await p.waitFor(`document.activeElement?.getAttribute('role')?.startsWith('menuitem') === true`, 5000), `Shift+F10 opens the menu for ${label}`);
        const on = `document.activeElement?.textContent?.startsWith(${JSON.stringify(label)}) === true`;
        for (let i = 0; i < 40 && !await p.evaluate(on); i++) await p.press('ArrowDown');
        assert.ok(await p.evaluate(on), `${label} is in the menu`);
        await p.press('Enter');
      };
      try {
        await pick(p, 'n1');
        await choose('Connect to\u2026');
        assert.ok(await p.waitFor(`!!document.querySelector('[data-wb-aim-bar]')`, 3000), 'aiming starts');
        await p.press('ArrowRight');
        await p.press('Enter');
        assert.ok(await p.waitFor(`!document.querySelector('[data-wb-aim-bar]')`, 3000), 'Return places the arrow');
        const added = `Arrow added. Press ${enter} to add a sticky note at the arrow\u2019s free end`;
        assert.ok(await p.waitFor(heard(added), 3000), `placing said ${await p.evaluate('JSON.stringify(window.__said)')}`);
        assert.ok(await p.waitFor(`!!document.querySelector('[data-wb-offer]')`, 3000), 'the next item is offered');

        await pick(p, 'n1');
        await choose('Move');
        const within = `document.activeElement?.textContent?.startsWith('Within this page') === true`;
        if (!await p.waitFor(within, 1000)) await p.press('ArrowRight');
        assert.ok(await p.waitFor(within, 3000), 'Move offers Within this page\u2026');
        await p.press('Enter');
        assert.ok(await p.waitFor(`!!document.querySelector('[data-wb-aim-bar]')`, 3000), 'moving starts');
        await p.press('r');
        assert.ok(await p.waitFor(`!document.querySelector('[data-wb-aim-bar]')`, 3000), 'the tool key ends the move');
        assert.ok(await p.waitFor(`/^Move canceled\\. .+ tool$/.test(${lastSaid} ?? '')`, 3000), `the tool key said ${await p.evaluate('JSON.stringify(window.__said)')}`);
        await new Promise(resolve => setTimeout(resolve, 1200));
        assert.equal(await p.evaluate(`window.__said.includes('Canceled')`), false, 'Canceled was said over the tool');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  // The arrow tray: the shape new arrows take (a curve follows the drag), their own color laid out with Any color, and
  // their thickness; a straight or curved arrow curves with Alt and Up or Down and from the handle at its middle.
  describe('whiteboard draw tools: arrows', { skip: noBrowser }, () => {
    let board, boardUrl;
    const tools = '[aria-label="Board tools"]';
    const tray = '.wb-tray[aria-label="Arrow"]';
    const saved = id => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', id + '.json'), 'utf8'));
    const drawnArrows = () => fs.readdirSync(path.join(board, 'db/elements')).filter(name => name !== 'bent.json' && name !== 'far.json').map(name => JSON.parse(fs.readFileSync(path.join(board, 'db/elements', name), 'utf8'))).filter(el => el.type === 'arrow');
    const said = text => `(document.querySelector('.wb-announcer')?.textContent ?? '').includes(${JSON.stringify(text)})`;
    const prefs = p => p.evaluate(`JSON.parse(localStorage.getItem('open-artifacts-whiteboard-pens') ?? '{}')`);
    const mouse = (p, type, x, y, buttons) => p.cdp('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && buttons === 0 ? 'none' : 'left', buttons, clickCount: 1 });
    const surfaceAt = async (p, x, y) => {
      const [left, top] = await p.evaluate(`(() => { const r = document.querySelector('[data-testid="board-surface"]').getBoundingClientRect(); return [r.left, r.top]; })()`);
      return [left + x, top + y];
    };
    const fresh = async () => {
      const p = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
      assert.ok(await p.waitFor(`document.querySelector('#wb-bent')`, 10000));
      await p.evaluate(`localStorage.removeItem('open-artifacts-whiteboard-pens')`);
      await p.evaluate('window.__openArtifactsWhiteboard.setCamera({ x: -200, y: -200, zoom: 1 })');
      return p;
    };
    const takeArrow = async p => {
      await clickOn(p, `document.querySelector('${tools} button[aria-label="More shapes"]')`, 'More shapes');
      await clickOn(p, `document.querySelector('[role="dialog"] button[aria-label="Arrow"]')`, 'Arrow');
      assert.ok(await p.waitFor(`document.querySelector('${tray}')`, 3000), 'the arrow tray is open');
    };
    const drag = async (p, from, to, bulge = 0) => {
      await mouse(p, 'mouseMoved', ...from, 0);
      await mouse(p, 'mousePressed', ...from, 1);
      for (let i = 1; i <= 24; i++) {
        const t = i / 24;
        await mouse(p, 'mouseMoved', from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t + bulge * Math.sin(Math.PI * t), 1);
        await p.evaluate('new Promise(done => requestAnimationFrame(() => done()))');
      }
      await mouse(p, 'mouseReleased', ...to, 0);
    };

    before(async () => {
      board = tmpDir('whiteboard-draw-arrows');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const elements = {
        bent: { type: 'arrow', from: [0, 0], to: [300, 0], bow: 0, head: 'end', dash: false, color: 'ink' },
        far: { type: 'shape', kind: 'rect', x: 0, y: 500, w: 100, h: 60, color: 'white', text: 'Far' },
      };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Arrows', order: Object.keys(elements) }));
      fs.writeFileSync(path.join(board, 'db/board/inks.json'), JSON.stringify({ colors: { '3366cc': 1, 'aa5500': 2 } }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      ({ url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });
    after(async () => {
      await run.run(['stop', board]);
    });

    it('lays out the shape, the colors, Any color and the thickness, and draws in the shape and color picked', { timeout: 60000 }, async () => {
      const p = await fresh();
      try {
        await takeArrow(p);
        const parts = await p.evaluate(`[...document.querySelector('${tray}').children].map(el => el.getAttribute('aria-label') ?? el.querySelector('button')?.getAttribute('aria-label') ?? (el.getAttribute('aria-hidden') === 'true' ? '|' : el.tagName)).filter(part => part !== 'Remove color (pick a color you added first)')`);
        assert.deepEqual(parts, ['Arrow shape', '|', 'Ink color', 'Any color', '|', 'Line thickness'], `the tray is ${JSON.stringify(parts)}`);
        assert.equal(await p.evaluate(`document.querySelector('${tray} button[aria-label="Add a color for everyone"]')`), null, 'no Add a color for everyone');
        const shapes = `[...document.querySelectorAll('${tray} [role="radiogroup"][aria-label="Arrow shape"] [role="radio"]')]`;
        assert.deepEqual(await p.evaluate(`${shapes}.map(b => b.getAttribute('aria-label') + (b.getAttribute('aria-checked') === 'true' ? '*' : '') + b.tabIndex)`), ['Elbow*0', 'Straight-1', 'Curved-1'], 'Elbow is picked and the only Tab stop');
        await p.evaluate(`${shapes}[0].focus()`);
        await p.press('ArrowLeft');
        assert.ok(await p.waitFor(`${shapes}[2].getAttribute('aria-checked') === 'true' && document.activeElement === ${shapes}[2]`, 3000), 'Left from the first wraps to Curved');
        const inks = `[...document.querySelectorAll('${tray} [role="radiogroup"][aria-label="Ink color"] [role="radio"]')]`;
        assert.deepEqual(await p.evaluate(`${inks}.map(b => b.getAttribute('aria-label')).slice(-3)`), ['Pink', '#3366CC', '#AA5500'], 'the board\u2019s colors follow the palette');
        await clickOn(p, `${inks}.find(b => b.getAttribute('aria-label') === 'Blue')`, 'Blue');
        assert.ok(await p.waitFor(`${inks}.find(b => b.getAttribute('aria-label') === 'Blue')?.getAttribute('aria-checked') === 'true'`, 3000), 'Blue is picked');
        const kept = await prefs(p);
        assert.ok(kept.arrowInk && kept.arrowInk !== 'ink' && kept.ink === undefined, `the arrow color is kept apart from the pen's: ${JSON.stringify(kept)}`);

        await drag(p, await surfaceAt(p, 300, 330), await surfaceAt(p, 600, 330), -60);
        assert.ok(await until(() => drawnArrows().length === 1), 'an arrow is drawn');
        const up = drawnArrows()[0];
        assert.ok(up.bow < -0.04 && up.bow >= -0.7, `a drag bulging up curves it up: ${up.bow}`);
        assert.equal(up.color, kept.arrowInk, 'it takes the arrow color');
        assert.equal(up.weight, undefined, 'at the default thickness');

        await takeArrow(p);
        await drag(p, await surfaceAt(p, 300, 430), await surfaceAt(p, 600, 430), 60);
        assert.ok(await until(() => drawnArrows().length === 2), 'a second arrow is drawn');
        const down = drawnArrows().find(el => el.bow !== up.bow);
        assert.ok(down && down.bow > 0.04 && down.bow <= 0.7, `a drag bulging down curves it down: ${down?.bow}`);

        await takeArrow(p);
        await clickOn(p, `${shapes}[1]`, 'Straight');
        await drag(p, await surfaceAt(p, 300, 600), await surfaceAt(p, 600, 600), -40);
        assert.ok(await until(() => drawnArrows().some(el => el.bow === 0)), `a straight arrow stays straight: ${JSON.stringify(drawnArrows().map(el => el.bow))}`);
        assert.ok(await p.waitFor(`document.querySelector('${tools} button[aria-label="Shapes"] svg path')?.getAttribute('d') === 'M5 19 19 5'`, 3000), 'the Shapes button shows the straight arrow');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('takes a color from Any color and removes the board\u2019s color with Delete', { timeout: 60000 }, async () => {
      const p = await fresh();
      try {
        await takeArrow(p);
        const any = `document.querySelector('${tray} button[aria-label="Any color"]')`;
        await p.evaluate(`${any}.focus()`);
        await p.press('Enter');
        const field = `document.querySelector('[role="dialog"] input[aria-label="Color value"]')`;
        assert.ok(await p.waitFor(`${field} && document.activeElement?.closest('[role="dialog"]')`, 3000), 'opened from the keyboard, the picker takes the focus');
        await p.evaluate(`(() => { const f = ${field}; f.focus(); f.select(); })()`);
        await p.type('#12ab34');
        await p.press('Enter');
        if (await p.evaluate(`!!${field}`)) await p.press('Escape');
        assert.ok(await p.waitFor(`!${field}`, 3000), 'the picker closes');
        assert.ok(await until(async () => (await prefs(p)).arrowInk === '#12ab34'), `the color is taken on close: ${JSON.stringify(await prefs(p))}`);
        assert.deepEqual((await prefs(p)).ownInks, ['#12ab34'], 'and kept among one\u2019s own colors');
        const inks = `[...document.querySelectorAll('${tray} [role="radiogroup"][aria-label="Ink color"] [role="radio"]')]`;
        assert.ok(await p.waitFor(`${inks}.find(b => b.getAttribute('aria-label') === '#12AB34')?.getAttribute('aria-checked') === 'true'`, 3000), 'the color shows among the swatches, picked');

        const added = `${inks}.find(b => b.getAttribute('aria-label') === '#3366CC')`;
        assert.equal(await p.evaluate(`${added}.getAttribute('aria-keyshortcuts')`), 'Delete');
        await clickOn(p, added, 'the board\u2019s color');
        assert.ok(await until(async () => (await prefs(p)).arrowInk === '#3366cc'));
        const cross = (hex) => `getComputedStyle(${inks}.find(b => b.getAttribute('aria-label') === '${hex}').parentElement.querySelector('button[aria-label="Remove color ${hex} for everyone"]').parentElement).display`;
        assert.notEqual(await p.evaluate(cross('#3366CC')), 'none', 'the picked board color shows its cross');
        assert.equal(await p.evaluate(cross('#AA5500')), 'none', 'another board color hides its cross until pointed at or focused');
        await p.evaluate(`${added}.focus()`);
        await p.press('Delete');
        assert.ok(await p.waitFor(`!${added}`, 3000), 'Delete removes the board\u2019s color');
        assert.ok(await p.waitFor(said('Removed #3366CC from the board\u2019s colors. The arrow is back to Default.'), 3000), 'and says so');
        assert.ok(await until(() => !fs.readFileSync(path.join(board, 'db/board/inks.json'), 'utf8').includes('3366cc')), 'the board no longer has it');
        assert.ok(await p.waitFor(`${inks}[0].getAttribute('aria-checked') === 'true'`, 3000), 'Default is picked again');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('curves an arrow with Alt and Up or Down, saying how, from the handle at its middle and with Bend arrow', { timeout: 60000 }, async () => {
      const p = await fresh();
      try {
        assert.equal(await p.evaluate(`document.querySelector('#wb-bent g > path').getAttribute('stroke-width')`), '3', 'an arrow without a weight is 3 pixels');
        await p.evaluate("document.querySelector('[data-testid=\"board-surface\"]').focus()");
        const onArrow = "document.querySelector('[data-wb-id=bent]')?.hasAttribute('aria-describedby')";
        for (let i = 0; i < 6 && !await p.evaluate(onArrow); i++) await p.press('Tab');
        const hints = await p.evaluate("document.querySelector('[data-wb-id=bent]')?.getAttribute('aria-describedby')");
        assert.ok(hints?.includes('wb-item-hint-bend') && !hints.includes('legs'), `the arrow names the keys that curve it: ${hints}`);
        assert.ok(await p.waitFor(`document.getElementById('wb-item-hint-bend')?.textContent === 'Press Alt or Option with Up or Down to curve it.'`, 3000));
        await p.press('ArrowUp', { alt: true });
        assert.ok(await p.waitFor(said('Curved up 10%'), 3000), 'Up curves it up');
        assert.ok(await until(() => saved('bent').bow === -0.1), `saved: ${saved('bent').bow}`);
        await p.press('ArrowDown', { alt: true });
        assert.ok(await p.waitFor(said('Arrow shape: Straight'), 3000), 'back to straight');
        assert.ok(await until(() => saved('bent').bow === 0));
        await p.press('ArrowDown', { alt: true, shift: true });
        assert.ok(await p.waitFor(said('Curved down 2%'), 3000), 'Shift takes a small step');
        assert.ok(await until(() => saved('bent').bow === 0.02));

        const handle = "document.querySelector('.wb-arrow-leg')";
        assert.ok(await p.waitFor(handle, 3000), 'the curved arrow has a handle at its middle');
        const start = await p.evaluate(`(() => { const r = ${handle}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
        await drag(p, start, [start[0], start[1] + 60]);
        assert.ok(await until(() => Math.abs(saved('bent').bow - 0.42) <= 0.02), `the middle follows the handle: ${saved('bent').bow}`);
        assert.ok(await p.waitFor(said('Arrow route moved'), 3000));

        assert.ok(await p.waitFor(handle, 3000));
        const back = await p.evaluate(`(() => { const r = ${handle}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
        await drag(p, back, [back[0], back[1] - 61]);
        assert.ok(await until(() => saved('bent').bow === 0), `near the line it snaps straight: ${saved('bent').bow}`);

        await p.evaluate("document.querySelector('[data-testid=\"board-surface\"]').focus()");
        for (let i = 0; i < 6 && !await p.evaluate(onArrow); i++) await p.press('Tab');
        assert.ok(await p.evaluate(onArrow), 'the keys are on the arrow again');
        const bend = async () => {
          await p.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 });
          await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 });
          assert.ok(await p.waitFor(`document.activeElement?.getAttribute('role')?.startsWith('menuitem') === true`, 5000), 'Shift+F10 opens the menu');
          const reshape = `document.activeElement?.textContent?.startsWith('Reshape arrow') === true`;
          for (let i = 0; i < 40 && !await p.evaluate(reshape); i++) await p.press('ArrowDown');
          assert.ok(await p.evaluate(reshape), 'the menu offers Reshape arrow');
          await p.press('ArrowRight');
          const on = `document.activeElement?.textContent?.startsWith('Bend arrow') === true`;
          assert.ok(await p.waitFor(`document.activeElement?.closest('[role="menu"]')?.textContent.includes('Bend arrow')`, 3000), `a straight arrow can be bent from the menu: ${await p.evaluate("JSON.stringify([...document.querySelectorAll('[role^=menuitem]')].map(n => n.textContent))")}`);
          for (let i = 0; i < 5 && !await p.evaluate(on); i++) await p.press('ArrowDown');
          assert.ok(await p.evaluate(on));
          await p.press('Enter');
          assert.ok(await p.waitFor("document.querySelector('[data-wb-aim-bar]') && !document.querySelector('[role=\"menu\"]')", 3000), 'bending starts');
        };
        await bend();
        await p.press('ArrowLeft');
        assert.ok(await p.waitFor(said('The arrow can\u2019t bend further that way'), 3000), 'along the line it does not bend');
        await p.press('ArrowDown');
        assert.ok(await until(() => saved('bent').bow > 0), `Down curves it: ${saved('bent').bow}`);
        await p.press('Escape');
        assert.ok(await until(() => saved('bent').bow === 0), `Escape puts it back: ${saved('bent').bow}`);
        await bend();
        await p.press('ArrowDown');
        await p.press('ArrowDown');
        await p.press('Enter');
        assert.ok(await p.waitFor("!document.querySelector('[data-wb-aim-bar]')", 3000), 'Return ends bending');
        assert.ok(await until(() => saved('bent').bow > 0), `and keeps the curve: ${saved('bent').bow}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });
  describe('whiteboard polish: messages', { skip: noBrowser }, () => {
    let board, boardUrl;
    const apple = process.platform === 'darwin';
    const enter = apple ? 'Return' : 'Enter';
    const mod = apple ? { meta: true } : { ctrl: true };
    const bench = 'window.__openArtifactsWhiteboard';
    const surface = `document.querySelector('[data-testid="board-surface"]')`;
    const at = id => `document.querySelector('.wb-elements [data-wb-id="${id}"]')`;
    const center = selector => `(() => { const r = (${selector}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const listen = `(() => {
      window.__said = [];
      new MutationObserver(() => {
        const text = document.querySelector('.wb-announcer')?.textContent.trim() ?? '';
        if (text !== '' && window.__said.at(-1) !== text) window.__said.push(text);
      }).observe(document.body, { childList: true, characterData: true, subtree: true });
      return true;
    })()`;
    const heard = text => `window.__said.some(said => said.includes(${JSON.stringify(text)}))`;
    const saidSoFar = 'JSON.stringify(window.__said)';
    const isolated = words => `\u2068${words}\u2069`;
    const items = {
      n1: { type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'Start' },
      n2: { type: 'note', x: 500, y: 0, w: 160, h: 160, color: 'yellow', text: 'End' },
      r1: { type: 'arrow', from: 'n1', to: 'n2', bow: 0, head: 'end', dash: false, color: 'ink' },
      sk: { type: 'image', x: 0, y: 320, w: 360, by: 'agent', sketch: '<main><h1>Welcome back</h1><button>Sign in</button></main>' },
      q1: { type: 'text', x: 0, y: 900, w: 240, text: 'Your name?', groups: ['form', 'page'] },
      q2: { type: 'text', x: 0, y: 960, w: 240, text: '', placeholder: 'Jane', groups: ['form', 'page'] },
      q3: { type: 'text', x: 0, y: 1040, w: 240, text: 'Notes', groups: ['page'] },
      pic: { type: 'image', x: 800, y: 320, w: 240, h: 240, src: '_blob/' + pictureId },
    };
    /** A page with these settings stored, listening to what it says. */
    const fresh = async (flags) => {
      const entry = new URL(boardUrl);
      entry.searchParams.set('open_artifacts_bench', '1');
      const first = await browser.load(entry.href, { ready });
      await first.evaluate(`${JSON.stringify(Object.entries(flags))}.forEach(([name, value]) => localStorage.setItem('open-artifacts-whiteboard-' + name, value)); 1`);
      await first.close();
      const p = await browser.load(entry.href, { ready });
      assert.ok(await p.waitFor(`!!${bench} && !!${at('n1')} && !!${at('sk')}?.querySelector('img') && ${at('pic')}?.querySelector('img')?.naturalWidth === 2`, 10000));
      await p.evaluate(`${bench}.setCamera({ x: -60, y: -60, zoom: 0.5 }); 1`);
      await p.evaluate(listen);
      return p;
    };
    /** From the first item, Tabs until `id` is the item the keyboard is on. */
    const tabTo = async (p, id) => {
      const on = `document.querySelector('[data-wb-id="${id}"]')?.hasAttribute('aria-describedby') === true && ${bench}.state().selection[0] === ${JSON.stringify(id)}`;
      await p.press('Home');
      for (let i = 0; i < 12 && !await p.evaluate(on); i++) await p.press('Tab');
      assert.ok(await p.waitFor(on, 3000), `Tab did not reach ${id}: ${await p.evaluate(`JSON.stringify(${bench}.state().selection)`)}`);
    };

    before(async () => {
      board = tmpDir('whiteboard-polish-messages');
      for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Messages', order: Object.keys(items) }));
      for (const [id, item] of Object.entries(items)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(item));
      fs.writeFileSync(path.join(board, '_blobs', pictureId), bytes);
      fs.writeFileSync(path.join(board, '_blobs', pictureId + '.json'), JSON.stringify({ name: 'diagram.png', contentType: 'image/png', bytes: bytes.length }));
      ({ url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });
    after(() => run.run(['stop', board]));

    it('says a straight arrow\u2019s route, a screen sketch\u2019s parts with the key to its words, a group with the key that goes in, and a form answer\u2019s question as Tab reaches them', { timeout: 60000 }, async () => {
      const p = await fresh({ 'letter-keys': '0' });
      try {
        await p.evaluate(`${surface}.focus()`);
        await tabTo(p, 'r1');
        assert.ok(await p.waitFor(`window.__said.some(said => /^Arrow from .+, straight/.test(said))`, 3000), `the arrow said ${await p.evaluate(saidSoFar)}`);

        await tabTo(p, 'sk');
        const parts = `Heading: ${isolated('Welcome back')}. Button: ${isolated('Sign in')}.`;
        assert.ok(await p.waitFor(heard(parts), 3000), `the sketch said ${await p.evaluate(saidSoFar)}`);
        assert.ok(await p.waitFor(heard('To change its words, ask the agent.'), 3000), `the sketch said no hint: ${await p.evaluate(saidSoFar)}`);
        const describedBy = await p.evaluate(`${at('sk')}.getAttribute('aria-describedby')`);
        assert.match(describedBy, /^wb-sk-parts /, 'the parts come first in its description');
        assert.match(describedBy, /wb-item-hint-sketch/);
        assert.equal(await p.evaluate(`document.getElementById('wb-sk-parts')?.textContent`), parts);

        await tabTo(p, 'q1');
        assert.ok(await p.waitFor(heard(`In a group of 3. Press ${enter} to go in.`), 3000), `the group said ${await p.evaluate(saidSoFar)}`);
        assert.deepEqual(await p.evaluate(`${bench}.state().selection.slice().sort()`), ['q1', 'q2', 'q3'], 'the whole group is selected');
        await p.press('Tab');
        assert.ok(await p.waitFor(`${bench}.state().selection[0] === 'q2'`, 3000), `Tab went on from the item, not past the group: ${await p.evaluate(`JSON.stringify(${bench}.state().selection)`)}`);
        const answer = 'Not answered yet: \u201cYour name?\u201d';
        assert.ok(await p.waitFor(heard(answer), 3000), `the answer said ${await p.evaluate(saidSoFar)}`);
        assert.equal(await p.evaluate(`document.getElementById('wb-q2-answers')?.textContent`), answer);
        assert.match(await p.evaluate(`${at('q2')}.getAttribute('aria-describedby')`), /^wb-q2-answers/);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('describes typing in a note by its keys and the minutes of the shared timer by where focus goes', async () => {
      const p = await fresh({ 'letter-keys': '0' });
      try {
        await p.click(...await p.evaluate(center(at('n1'))));
        assert.ok(await p.waitFor(`${bench}.state().selection.join() === 'n1'`, 3000));
        await p.evaluate(`${surface}.focus()`);
        await p.press('Enter');
        assert.ok(await p.waitFor(`document.activeElement?.getAttribute('aria-describedby')?.split(' ').includes('wb-item-hint-typing') === true`, 3000), `the note editor is described by ${await p.evaluate(`document.activeElement?.getAttribute('aria-describedby')`)}`);
        const typing = apple
          ? 'Return starts a new line and Tab indents. Press Escape to finish, or Command Return to finish and add the next one.'
          : 'Enter starts a new line and Tab indents. Press Escape to finish, or Ctrl+Enter to finish and add the next one.';
        assert.equal(await p.evaluate(`document.getElementById('wb-item-hint-typing')?.textContent`), typing);
        await p.press('Escape');
        assert.ok(await p.waitFor(`!document.activeElement?.closest('[contenteditable], textarea')`, 3000), 'Escape finishes typing');

        await p.evaluate(`document.querySelector('[data-wb-timer] button[aria-label="Shared timer"]').click()`);
        const minutes = `document.querySelector('.wb-timer-half[aria-label="Minutes"]')`;
        assert.ok(await p.waitFor(minutes, 3000), 'the timer opens with its minutes field');
        assert.equal(await p.evaluate(`document.getElementById(${minutes}.getAttribute('aria-describedby'))?.textContent`), 'After two digits, focus moves to Seconds.');
        assert.equal(await p.evaluate(`document.querySelector('.wb-timer-half[aria-label="Seconds"]').hasAttribute('aria-describedby')`), false);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('says what a crop kept as it ends, nothing for a crop left as it was, and ignores a character a field never takes', async () => {
      const p = await fresh({ 'letter-keys': '0' });
      const cropButton = "document.querySelector('[data-wb-bar=\"selection\"] button[aria-label=\"Crop\"]')";
      const fields = "document.querySelector('[data-wb-size-fields]')";
      const focused = "document.activeElement?.getAttribute('aria-label')";
      const cropFromKeys = async () => {
        assert.ok(await p.waitFor(cropButton, 3000), 'the picture has a Crop button');
        await p.evaluate(`void ${cropButton}.focus()`);
        await p.press('Enter');
        assert.ok(await p.waitFor(`${fields} && ${focused} === 'Left, percent cropped'`, 3000), 'Crop opens the Exact crop fields');
      };
      try {
        await clickOn(p, at('pic'), 'the picture');
        await cropFromKeys();
        await p.press('Enter');
        assert.ok(await p.waitFor(`!document.querySelector('.wb-crop') && !${fields}`, 3000), 'Return ends cropping');
        await new Promise((done) => setTimeout(done, 300));
        assert.ok(!await p.evaluate(heard('Cropped.')), `a crop left as it was said ${await p.evaluate(saidSoFar)}`);

        await cropFromKeys();
        await p.type('#');
        assert.ok(await p.waitFor(`(document.body.textContent ?? '').includes('Character ignored. Left, percent cropped takes only numbers.')`, 3000), 'a character the field never takes is said to be ignored');
        assert.notEqual(await p.evaluate('document.activeElement.value'), '#', 'and not typed');
        await p.evaluate('document.activeElement.select()');
        await p.type('25');
        await p.press('Tab');
        await p.press('Enter');
        assert.ok(await p.waitFor(`!document.querySelector('.wb-crop') && !${fields}`, 3000), 'Return ends cropping');
        assert.ok(await p.waitFor(heard('Cropped.'), 3000), `the kept crop said ${await p.evaluate(saidSoFar)}`);
        await p.press('z', mod);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('says comment mode is off when a tool is picked in it, and a hidden part of a screen sketch with the whole selected again', async () => {
      const p = await fresh({ 'letter-keys': '1' });
      try {
        await p.evaluate(`${surface}.focus()`);
        await p.press('c');
        assert.ok(await p.waitFor("!!document.querySelector('.wb-surface.wb-commenting')", 3000), 'C turns comment mode on');
        await p.press('s');
        assert.ok(await p.waitFor("!document.querySelector('.wb-surface.wb-commenting')", 3000), 'S picks the note tool');
        assert.ok(await p.waitFor(`window.__said.at(-1) === 'Comment mode off'`, 3000), `picking a tool said ${await p.evaluate(saidSoFar)}`);
        await p.press('v');

        await p.click(...await p.evaluate(center(at('sk'))));
        assert.ok(await p.waitFor(`${bench}.state().selection.join() === 'sk'`, 3000));
        await p.evaluate(`${surface}.focus()`);
        await p.press('Enter');
        assert.ok(await p.waitFor(heard('Welcome back'), 3000), 'Enter picks the first part');
        await p.press('Delete');
        assert.ok(await p.waitFor(`window.__said.some(said => /Welcome back.* hidden\\. Whole screen sketch selected$/.test(said))`, 3000), `hiding said ${await p.evaluate(saidSoFar)}`);
        await p.press('z', mod);
        assert.ok(await until(() => !JSON.parse(fs.readFileSync(path.join(board, 'db/elements/sk.json'))).sketch.includes('hidden')), 'undo shows the part again');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('keeps the cursor chat line when the keyboard leaves it: slash goes back, Escape closes it and Return sends it, and left alone it closes and says so', { timeout: 90000 }, async () => {
      const line = `document.querySelector('.wb-own-chat-field')`;
      const p = await fresh({ 'letter-keys': '0' });
      const openLine = async () => {
        await p.hover(...await p.evaluate(center(at('n2'))));
        await p.evaluate(`${surface}.focus()`);
        await p.press('/');
        assert.ok(await p.waitFor(`document.activeElement === ${line}`, 3000), 'slash opens the line');
      };
      try {
        await openLine();
        assert.equal(await p.evaluate(`${line}.placeholder`), 'Say something');
        await p.type('ping @Agent');
        await p.press('Enter');
        assert.ok(await p.waitFor(`(document.body.textContent ?? '').includes('Not sent to the agent. You can\u2019t ask the agent from here.')`, 3000), 'naming the agent where it cannot be asked says so');

        await openLine();
        await p.type('hello');
        await p.evaluate(`${surface}.focus()`);
        await new Promise((done) => setTimeout(done, 200));
        assert.ok(await p.evaluate(`!!${line}`), 'the line stays when the keyboard leaves it');
        await p.press('/');
        assert.ok(await p.waitFor(`document.activeElement === ${line} && ${line}.value === 'hello'`, 3000), 'slash goes back to the line');
        await p.evaluate(`${surface}.focus()`);
        await p.press('Escape');
        assert.ok(await p.waitFor(`!${line}`, 3000), 'Escape on the board closes the line');

        await openLine();
        await p.type('sent from the board');
        await p.evaluate(`${surface}.focus()`);
        await p.press('Enter');
        assert.ok(await p.waitFor(`!${line} && (document.querySelector('.wb-own-chat .wb-cursor-chat-text')?.textContent ?? '') === 'sent from the board'`, 3000), 'Return on the board sends the line');

        await new Promise((done) => setTimeout(done, 6000));
        await openLine();
        assert.ok(await p.waitFor(`!${line}`, 9000), 'left alone the line closes');
        assert.ok(await p.waitFor(heard('Cursor chat closed'), 3000), `closing by itself said ${await p.evaluate(saidSoFar)}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('offers to ask the agent in the cursor chat line, says what a request is about, and shows how to get back to it once the keyboard leaves', { timeout: 90000 }, async () => {
      const waiting = await run.start(['wait', board, '--timeout', '60'], { firstLine: false });
      const line = `document.querySelector('.wb-own-chat-field')`;
      const away = `document.querySelector('.wb-own-chat-away')`;
      const sendHint = `document.querySelector('.wb-own-chat-hint')`;
      const shows = selector => `(${selector} ? getComputedStyle(${selector}).display !== 'none' && !${selector}.hidden : false)`;
      const p = await fresh({ 'letter-keys': '0', 'line-asks': '0' });
      try {
        assert.ok(await until(() => fs.existsSync(path.join(board, '_agent', 'waiting')), 10000), 'wait wrote no heartbeat');
        await p.hover(...await p.evaluate(center(at('n1'))));
        await p.evaluate(`${surface}.focus()`);
        await p.press('/');
        assert.ok(await p.waitFor(`document.activeElement === ${line}`, 3000), 'slash opens the line');
        assert.ok(await p.waitFor(`${line}.placeholder === 'Say something or ask @Agent'`, 5000), `the placeholder is ${await p.evaluate(`${line}.placeholder`)}`);
        await p.press('Tab');
        assert.ok(await p.waitFor(`${line}?.getAttribute('aria-label') === 'Ask the agent'`, 3000), 'Tab asks the agent');
        assert.ok(await p.waitFor(heard('Your comment is about Yellow sticky note'), 3000), `asking said ${await p.evaluate(saidSoFar)}`);
        assert.match(await p.evaluate(`${sendHint}.textContent`), /^Your comment is about Yellow sticky note.*\. .+ sends this to the agent as a comment\.$/);
        assert.ok(await p.evaluate(shows(sendHint)) && !await p.evaluate(shows(away)), 'what Return does shows while typing');
        await p.type('Make it blue');
        await p.evaluate(`${surface}.focus()`);
        assert.ok(await p.waitFor(`${shows(away)} && !${shows(sendHint)}`, 3000), 'once the keyboard leaves, how to get back shows instead');
        assert.equal(await p.evaluate(`${away}.textContent`), 'Press / to type');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!${line}`, 3000), 'Escape on the board closes the line');
        assert.deepEqual(p.problems, []);
      } finally {
        await p.close();
        waiting.child?.kill('SIGTERM');
        await waiting.exited;
      }
    });

    it('moves the keyboard to the item a comment is on once the comments list closes, and says so', { timeout: 60000 }, async () => {
      const home = tmpDir('whiteboard-comment-shown-home');
      const env = {
        HOME: home,
        OPEN_ARTIFACTS_HOME: path.join(home, 'daemon'),
        OPEN_ARTIFACTS_USER_TYPES: path.join(home, 'types'),
        OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(home, 'servers'),
      };
      const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
      Object.assign(process.env, env);
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      const daemon = await startDaemon({ port: 0, idleMs: 0, quiet: true, browse: null, builtinTypesDir: path.dirname(typePath('whiteboard')) });
      const shown = tmpDir('whiteboard-comment-shown');
      const notes = {
        a1: { type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'Alpha' },
        b1: { type: 'note', x: 1400, y: 900, w: 160, h: 160, color: 'yellow', text: 'Beta' },
      };
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(shown, sub), { recursive: true });
      fs.writeFileSync(path.join(shown, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Comment shown', order: Object.keys(notes) }));
      for (const [id, item] of Object.entries(notes)) fs.writeFileSync(path.join(shown, 'db/elements', id + '.json'), JSON.stringify(item));
      const entry = daemon.store.create({ root: shown, type: 'whiteboard', title: 'Comment shown' });
      const p = await browser.load(daemon.viewUrl(entry.id), { ready });
      const inBoard = async expression => (await p.evaluateAll(`document.querySelector('.wb-surface') ? (${expression}) : null`)).find(value => value !== null);
      try {
        assert.ok(await p.waitFor(`!!${at('a1')}`, 10000));
        await inBoard(listen);
        const frame = await p.evaluate("(() => { const r = document.querySelector('iframe').getBoundingClientRect(); return [r.left, r.top]; })()");
        await p.evaluate("document.querySelector('[data-comments-button] button[aria-pressed]').click()");
        assert.ok(await p.waitFor("document.querySelector('.wb-surface.wb-commenting')", 5000));
        const alpha = await inBoard(center(at('a1')));
        await p.click(frame[0] + alpha[0], frame[1] + alpha[1]);
        const layer = "document.querySelector('[data-comment-layer]')?.shadowRoot";
        assert.ok(await p.waitFor(`${layer}?.querySelector('textarea')`, 5000));
        await p.type('About alpha');
        await p.press('Enter');
        assert.ok(await until(() => fs.existsSync(path.join(shown, 'comments.json')) && fs.readFileSync(path.join(shown, 'comments.json'), 'utf8').includes('About alpha')));
        await p.evaluate("document.querySelector('[data-comments-button] button[aria-pressed]').click()");
        assert.ok(await p.waitFor("!!document.querySelector('.wb-surface') && !document.querySelector('.wb-surface.wb-commenting')", 5000));

        await inBoard(`(${surface}.focus(), true)`);
        await p.press('End');
        assert.ok(await p.waitFor(heard('\u201cBeta\u201d'), 3000), `the keyboard did not reach Beta: ${await inBoard(saidSoFar)}`);
        await p.evaluate("document.querySelector('button[aria-label=\"More comment options\"]').click()");
        const list = "[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Show all comments'))";
        assert.ok(await p.waitFor(list, 5000));
        await p.evaluate(list + '.click()');
        const panel = "document.querySelector('[data-comments-panel-layer]')?.shadowRoot";
        const card = `[...${panel}.querySelectorAll('article')].find(e => e.textContent.includes('About alpha'))`;
        assert.ok(await p.waitFor(`!!${panel} && !!(${card})`, 5000), 'the list shows the comment');
        const row = await inBoard(`(() => { const r = (${card}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + 12]; })()`);
        await p.click(frame[0] + row[0], frame[1] + row[1]);
        assert.ok(await p.waitFor(`${layer}?.querySelector('[data-comment-card]')`, 5000), 'the comment opens on the board');
        assert.equal(await inBoard(heard('Now on the item with this comment.')), false, 'nothing moves while the keyboard is in the list');

        await p.press('Escape');
        assert.ok(await p.waitFor(`!${panel}?.textContent.includes('About alpha')`, 5000), 'Escape closes the list');
        assert.ok(await p.waitFor(`window.__said?.some(said => said.startsWith('Yellow sticky note, \u201cAlpha\u201d') && said.endsWith('Now on the item with this comment.'))`, 3000), `said ${await inBoard(saidSoFar)}`);
        assert.ok(await p.waitFor(`!!document.querySelector('.wb-surface') && document.querySelector('[data-wb-id="a1"]')?.hasAttribute('aria-describedby') === true`, 3000), 'the keyboard is on Alpha');
        assert.deepEqual(p.problems, []);
      } finally {
        await p.close();
        try { await daemon.close(); } finally {
          for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
          }
        }
      }
    });
  });
  describe('whiteboard draw tools: brush format', { skip: noBrowser }, () => {
    let board, boardUrl;
    const recipe = { points: '0,0,1e,0 1jk,0,0,0 0,1jk,0,0', size: 8, seed: 12345, zoom: 1, box: [0, 0, 100, 100], count: 3 };
    const file = rel => path.join(board, 'db', rel + '.json');
    const saved = rel => JSON.parse(fs.readFileSync(file(rel), 'utf8'));
    const paintFiles = () => fs.readdirSync(path.join(board, 'db/paint')).sort();
    const bench = 'window.__openArtifactsWhiteboard';
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const fresh = async () => {
      const p = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
      assert.ok(await p.waitFor(`!!document.querySelector('#wb-mk[data-wb-brush="marker"]')`, 10000));
      await p.evaluate(`${bench}.setCamera({ x: -100, y: -100, zoom: 1 })`);
      return p;
    };
    const pick = async (p, id) => {
      await clickOn(p, `document.querySelector('.wb-hit[data-wb-id="${id}"]')`, id);
      assert.ok(await p.waitFor(`${bench}.state().selection.join() === '${id}'`, 3000), `${id} is selected`);
    };

    before(async () => {
      board = tmpDir('whiteboard-draw-brushes');
      for (const sub of ['db/elements', 'db/board', 'db/paint']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const elements = {
        hl: { type: 'stroke', x: 0, y: 0, points: [0, 0, 300, 0], color: 'ink', width: 60, brush: 'highlighter' },
        pc: { type: 'stroke', x: 0, y: 150, points: [0, 0, 300, 0], color: 'ink', width: 8, brush: 'pencil', paint: { k1: true } },
        wc: { type: 'stroke', x: 0, y: 250, points: [0, 0, 300, 0], color: 'blue', width: 20, brush: 'watercolor', wet: recipe },
        mk: { type: 'stroke', x: 0, y: 350, points: [0, 0, 300, 0], color: 'red', width: 10, brush: 'marker' },
      };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Brushes', order: Object.keys(elements) }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      fs.writeFileSync(file('paint/pc~k1'), JSON.stringify({ wet: recipe }));
      ({ url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });
    after(async () => {
      await run.run(['stop', board]);
    });

    it('checks brushes, replay recipes and paint documents without a finding', async () => {
      const out = await run.run(['check', board, '--type', 'whiteboard', '--json']);
      assert.equal(out.code, 0, out.stdout + out.stderr);
      assert.deepEqual(out.json.findings.filter(f => /elements|paint/.test(f.file)), []);
    });

    it('draws each brush in its own look and reads a recipe from its paint document', async () => {
      const p = await fresh();
      try {
        const looks = await p.evaluate(`['hl', 'pc', 'wc', 'mk'].map(id => {
          const svg = document.querySelector('#wb-' + id);
          return [svg.dataset.wbBrush, [...svg.querySelectorAll('.wb-stroke-ink')].map(path => (path.style.fill && path.style.fill !== 'none' ? 'fill' : 'line') + ':' + path.style.opacity)];
        })`);
        assert.deepEqual(looks, [
          ['highlighter', ['fill:0.9']],
          ['pencil', ['line:0.95', 'line:0.3']],
          ['watercolor', ['line:0.5']],
          ['marker', ['line:0.85']],
        ]);
        assert.ok(await p.evaluate(`!!document.querySelector('#wb-pc pattern image')?.getAttribute('href')?.startsWith('data:image/png')`), 'the pencil grain is a picture pattern');
        const [pencil, watercolor] = await p.evaluate(`${bench}.elements(['pc', 'wc'])`);
        assert.deepEqual([pencil.wet, watercolor.wet], [recipe, recipe]);
        assert.equal(pencil.paint, undefined, 'the element the page holds does not name paint documents');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('keeps brush, recipe and paint document through a nudge, a delete and its undo', { timeout: 60000 }, async () => {
      const p = await fresh();
      try {
        await pick(p, 'pc');
        await p.press('ArrowRight', { shift: true });
        assert.ok(await until(() => saved('elements/pc').x === 10), 'the nudge is saved');
        assert.deepEqual(saved('elements/pc'), { type: 'stroke', x: 10, y: 150, points: [0, 0, 300, 0], color: 'ink', width: 8, brush: 'pencil', paint: { k1: true } });
        assert.deepEqual(saved('paint/pc~k1'), { wet: recipe }, 'the recipe stays in its paint document');
        await pick(p, 'wc');
        await p.press('ArrowRight', { shift: true });
        assert.ok(await until(() => saved('elements/wc').x === 10));
        assert.deepEqual(saved('elements/wc').wet, recipe, 'a recipe written in the element stays there');
        assert.deepEqual(paintFiles(), ['pc~k1.json']);

        await pick(p, 'pc');
        await p.press('Delete');
        assert.ok(await until(() => !fs.existsSync(file('elements/pc'))), 'the stroke is deleted');
        assert.ok(await until(() => paintFiles().length === 0), 'and its paint document with it');
        await p.press('z', mod);
        assert.ok(await until(() => fs.existsSync(file('elements/pc')) && paintFiles().length === 1), 'undo brings both back');
        const back = saved('elements/pc');
        const key = Object.keys(back.paint ?? {})[0];
        assert.match(key ?? '', /^[a-z\d]{1,8}$/);
        assert.deepEqual(paintFiles(), [`pc~${key}.json`]);
        assert.deepEqual(saved(`paint/pc~${key}`), { wet: recipe });
        assert.equal(back.brush, 'pencil');
        const check = await run.run(['check', board, '--type', 'whiteboard', '--json']);
        assert.deepEqual(check.json.findings.filter(f => /elements|paint/.test(f.file)), []);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('exports each brush in the board file and paints it in the PNG', { timeout: 60000 }, async () => {
      const p = await fresh();
      try {
        const items = JSON.parse(await p.evaluate(`${bench}.boardFile()`, { timeout: 30000 })).items.filter(item => item.type === 'stroke');
        assert.deepEqual(items.map(item => [item.id, item.brush, item.color]).sort(), [
          ['hl', 'highlighter', '#ffe45c'],
          ['mk', 'marker', '#dc3c3d'],
          ['pc', 'pencil', '#2b2b2b'],
          ['wc', 'watercolor', '#2F7CC4'],
        ]);
        const picture = await p.evaluate(`${bench}.picture('png')`, { timeout: 30000 });
        assert.ok(picture, 'no picture');
        const counts = await p.evaluate(`(async () => {
          const img = new Image();
          img.src = 'data:image/png;base64,${picture}';
          await img.decode();
          const ctx = new OffscreenCanvas(img.width, img.height).getContext('2d');
          ctx.drawImage(img, 0, 0);
          const { data } = ctx.getImageData(0, 0, img.width, img.height);
          const near = (i, [r, g, b], d) => Math.abs(data[i] - r) < d && Math.abs(data[i + 1] - g) < d && Math.abs(data[i + 2] - b) < d;
          let yellow = 0, gray = 0;
          for (let i = 0; i < data.length; i += 4) { if (near(i, [255, 230, 105], 24)) yellow++; else if (data[i] < 200 && near(i, [data[i], data[i], data[i]], 6)) gray++; }
          return { yellow, gray, size: [img.width, img.height] };
        })()`, { timeout: 30000 });
        assert.ok(counts.yellow > 5000, `the highlighter is not in the picture: ${JSON.stringify(counts)}`);
        assert.ok(counts.gray > 300, `the pencil is not in the picture: ${JSON.stringify(counts)}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('shows another tab\u2019s brush edits and brush strokes written to the board', { timeout: 60000 }, async () => {
      const a = await fresh();
      const b = await fresh();
      try {
        await pick(a, 'mk');
        await a.press('ArrowRight', { shift: true });
        assert.ok(await b.waitFor(`${bench}.elements(['mk'])[0]?.x === 10`, 10000), 'the other tab sees the nudge');
        assert.equal(await b.evaluate(`document.querySelector('#wb-mk').dataset.wbBrush`), 'marker');
        // An editor can store the texture record together with its stroke.
        // Authoring commands only read these records.
        const { DbStore } = await import('../packages/server-sdk/src/frame/db.ts');
        new DbStore(board).writeDb([
          { op: 'set', path: 'paint/nw~n1', data: { wet: recipe } },
          { op: 'set', path: 'elements/nw', data: { type: 'stroke', x: 0, y: 500, points: [0, 0, 300, 40], color: 'green', width: 16, brush: 'watercolor', paint: { n1: true } } },
          { op: 'update', path: 'board/meta', data: { order: ['hl', 'pc', 'wc', 'mk', 'nw'] } },
        ]);
        for (const p of [a, b]) {
          assert.ok(await p.waitFor(`document.querySelector('#wb-nw')?.dataset.wbBrush === 'watercolor'`, 10000), 'both tabs draw the new stroke');
          assert.deepEqual(await p.evaluate(`${bench}.elements(['nw'])[0].wet`), recipe);
        }
        assert.deepEqual([a.problems, b.problems], [[], []]);
      } finally { await a.close(); await b.close(); }
    });
  });

  describe('whiteboard polish: board entry, pages and pins', { skip: noBrowser }, () => {
    let board, boardUrl;
    const apple = process.platform === 'darwin';
    const enter = apple ? 'Return' : 'Enter';
    const mod = apple ? { meta: true } : { ctrl: true };
    const bench = 'window.__openArtifactsWhiteboard';
    const stop = "document.getElementById('wb-board-stop')";
    const hint = `(id => id ? document.getElementById(id)?.textContent : null)(${stop}?.getAttribute('aria-describedby'))`;
    const surface = `document.querySelector('[data-testid="board-surface"]')`;
    const at = id => `document.querySelector('.wb-elements [data-wb-id="${id}"]')`;
    const center = selector => `(() => { const r = (${selector}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
    const menuRow = text => `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.trim() === ${JSON.stringify(text)})`;
    const menuRows = "[...document.querySelectorAll('[role=menuitem]')].map(e => e.textContent.trim())";
    const said = text => `(document.querySelector('.wb-announcer')?.textContent ?? '').includes(${JSON.stringify(text)})`;
    const selection = `${bench}.state().selection.join()`;
    const pins = "(document.querySelector('[data-comment-layer]')?.shadowRoot?.querySelectorAll('[data-comment-pin]').length ?? 0)";
    const elementsDir = () => path.join(board, 'db/elements');
    const stored = id => JSON.parse(fs.readFileSync(path.join(elementsDir(), id + '.json'), 'utf8'));
    const storedAll = () => fs.readdirSync(elementsDir()).filter(f => f.endsWith('.json')).map(f => ({ id: f.slice(0, -5), ...JSON.parse(fs.readFileSync(path.join(elementsDir(), f), 'utf8')) }));
    const pages = () => JSON.parse(fs.readFileSync(path.join(board, 'db/board/pages.json'), 'utf8')).pages;
    const threads = () => (fs.existsSync(path.join(board, 'comments.json')) ? JSON.parse(fs.readFileSync(path.join(board, 'comments.json'), 'utf8')).threads : []);
    const items = {
      n1: { type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'First', tilt: 0 },
      n2: { type: 'note', x: 200, y: 0, w: 160, h: 160, color: 'yellow', text: 'Second', tilt: 0 },
      n3: { type: 'note', x: 900, y: 0, w: 160, h: 160, color: 'yellow', text: 'Third', tilt: 0 },
      h1: { type: 'html', x: 0, y: 400, w: 300, h: 200, html: '' },
      t2: { type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'blue', text: 'Other page', tilt: 0, page: 'p2' },
    };
    /** Opens Align items once the selection's bar takes presses (it fades in after a pick). */
    const openAlign = async p => {
      const align = `document.querySelector('[data-wb-bar="selection"] button[aria-label="Align items"]')`;
      const open = `!!document.querySelector('[role=group][aria-label="Align items"]')`;
      for (let tries = 0; tries < 5 && !await p.evaluate(open); tries++) {
        await p.click(...await p.evaluate(center(align)));
        await p.waitFor(open, 600);
      }
      assert.ok(await p.evaluate(open), 'Align items does not open');
    };
    const fresh = async () => {
      const p = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
      assert.ok(await p.waitFor(`!!${bench} && !!${at('n1')} && !!${at('h1')}`, 10000));
      await p.evaluate(`${bench}.setCamera({ x: -100, y: -100, zoom: 0.6 }); 1`);
      return p;
    };

    before(async () => {
      board = tmpDir('whiteboard-polish-entry');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Entry', order: Object.keys(items) }));
      fs.writeFileSync(path.join(board, 'db/board/pages.json'), JSON.stringify({ pages: { p1: { name: 'One', at: 1 }, p2: { name: 'Two', at: 2 } } }));
      for (const [id, item] of Object.entries(items)) fs.writeFileSync(path.join(elementsDir(), id + '.json'), JSON.stringify(item));
      ({ url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });
    after(() => run.run(['stop', board]));

    it('stops the tab order once at the board: Tab passes it by, Return goes onto the item the keyboard was last on, Escape comes back, and the hint says what Return does', { timeout: 60000 }, async () => {
      const p = await fresh();
      const gone = id => `${bench}.elements([${JSON.stringify(id)}])[0] === null`;
      try {
        assert.equal(await p.evaluate(`${stop}?.getAttribute('role')`), 'region');
        assert.equal(await p.evaluate(`${stop}.tabIndex`), 0);
        assert.match(await p.evaluate(`${stop}.getAttribute('aria-label')`), /^Whiteboard, One, \d+ items$/);
        assert.equal(await p.evaluate(`${surface}.getAttribute('role')`), null, 'the surface is no region of its own');
        assert.equal(await p.evaluate(hint), `Press ${enter} to go onto the board, or Tab to skip it.`);

        await p.evaluate(`${stop}.focus(); 1`);
        await p.press('Tab');
        assert.ok(await p.waitFor(`document.activeElement !== ${stop} && !document.activeElement?.closest('.wb-elements')`, 3000), 'Tab stays on the board');
        assert.equal(await p.evaluate(selection), '', 'Tab picked an item');

        await p.evaluate(`${stop}.focus(); 1`);
        // The tip Tab opened on the control after the board takes an Escape until it has gone.
        assert.ok(await p.waitFor(`!document.querySelector('[data-popup-open]')`, 3000), 'a tip stays open');
        await p.press('Enter');
        assert.ok(await p.waitFor(`${selection} === 'n1'`, 3000), `Return did not go onto the first item: ${await p.evaluate(selection)}`);
        assert.ok(await p.waitFor(`document.activeElement === ${surface}`, 3000), 'the keyboard did not go onto the board');
        assert.equal(await p.evaluate(hint), null, 'the hint is said until Return has been used');
        // Escape on an item goes straight back to the stop, and Return there goes back to that item.
        await p.press('Tab');
        assert.ok(await p.waitFor(`${selection} === 'n2'`, 3000), `Tab did not walk on: ${await p.evaluate(selection)}`);
        await p.press('Escape');
        assert.ok(await p.waitFor(`document.activeElement === ${stop} && ${selection} === ''`, 3000), `Escape left the keyboard on ${await p.evaluate('document.activeElement?.id || document.activeElement?.className')}, selected: ${await p.evaluate(selection)}`);
        assert.equal(await p.evaluate(hint), null, 'the hint stays away once Return has gone onto the board');
        await p.press('Enter');
        assert.ok(await p.waitFor(`${selection} === 'n2'`, 3000), `Return did not go back to the item the keyboard was on: ${await p.evaluate(selection)}`);
        // Once that item is gone, Return goes to the one after it.
        await p.press('Delete');
        assert.ok(await p.waitFor(gone('n2'), 3000), 'Delete left the note');
        await p.evaluate(`${stop}.focus(); 1`);
        await p.press('Enter');
        assert.ok(await p.waitFor(`${selection} === 'n3'`, 3000), `Return did not go on past the deleted item: ${await p.evaluate(selection)}`);
        await p.press('z', mod);
        assert.ok(await p.waitFor(`!(${gone('n2')})`, 3000), 'the deleted note is not undone');
        assert.ok(await until(() => fs.existsSync(path.join(elementsDir(), 'n2.json')), 5000), 'the note is not stored again');

        // Walking the items from the board, Tab past the last one leaves the board without stopping at the stop again.
        await p.evaluate(`${surface}.focus(); 1`);
        for (let i = 0; i < 8 && await p.evaluate(`document.activeElement === ${surface}`); i++) await p.press('Tab');
        assert.ok(await p.evaluate(`document.activeElement !== ${stop} && !${surface}.contains(document.activeElement)`), `Tab past the last item went to ${await p.evaluate('document.activeElement?.id || document.activeElement?.tagName')}`);
        // With the focus on the page's body, Tab and End are the browser's.
        await p.evaluate('document.activeElement?.blur(); 1');
        await p.press('End');
        assert.equal(await p.evaluate(selection), '', 'End on the body picked an item');
        await p.evaluate('document.activeElement?.blur(); 1');
        await p.press('Tab');
        assert.equal(await p.evaluate(selection), '', 'Tab on the body walked the board');

        // A placing tool: the hint comes back and Return places.
        await p.evaluate(`document.querySelector('[aria-label="Board tools"] button[aria-label="Note"]').click(); ${stop}.focus(); 1`);
        assert.ok(await p.waitFor(`${hint} === 'Press ${enter} to add a sticky note here, or Tab to skip the board.'`, 3000), `with the note tool: ${await p.evaluate(hint)}`);
        const before = storedAll().length;
        await p.press('Enter');
        assert.ok(await until(() => storedAll().length === before + 1, 5000), 'Return with the note tool added no note');
        await p.press('Escape');
        await p.evaluate(`${surface}.focus(); 1`);
        await p.press('z', mod);
        assert.ok(await until(() => storedAll().length === before, 5000), 'the added note is not undone');
        // A press on an item takes the keyboard off the stop and onto the board.
        await p.evaluate(`${stop}.focus(); 1`);
        await p.click(...await p.evaluate(center(at('n1'))));
        assert.ok(await p.waitFor(`${selection} === 'n1' && document.activeElement === ${surface}`, 3000), `after the press the keyboard is on ${await p.evaluate('document.activeElement?.id || document.activeElement?.className')}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('spreads three or more items at equal gaps from Align items', { timeout: 60000 }, async () => {
      const p = await fresh();
      try {
        await p.click(...await p.evaluate(center(at('n1'))));
        await p.click(...await p.evaluate(center(at('n2'))), { shift: true });
        assert.ok(await p.waitFor(`${selection} === 'n1,n2'`, 3000), `two notes: ${await p.evaluate(selection)}`);
        await openAlign(p);
        assert.equal(await p.evaluate(`!!document.querySelector('[data-distribute]')`), false, 'two items offer a spread');
        await p.press('Escape');

        await p.click(...await p.evaluate(center(at('n3'))), { shift: true });
        assert.ok(await p.waitFor(`${selection} === 'n1,n2,n3'`, 3000), `three notes: ${await p.evaluate(selection)}`);
        await openAlign(p);
        const across = `document.querySelector('[data-distribute="x"]')`;
        assert.ok(await p.waitFor(across, 3000), 'three items offer no spread');
        assert.equal(await p.evaluate(`${across}.getAttribute('aria-label')`), 'Distribute horizontally');
        assert.equal(await p.evaluate(`document.querySelector('[data-distribute="y"]')?.getAttribute('aria-label')`), 'Distribute vertically');
        await p.click(...await p.evaluate(center(across)));
        assert.ok(await until(() => stored('n2').x === 450, 5000), `the middle note sits between: ${stored('n2').x}`);
        assert.equal(stored('n1').x, 0);
        assert.equal(stored('n3').x, 900);
        assert.ok(await p.waitFor(said('Distributed horizontally'), 3000));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('shows an empty HTML embed as a place to paste HTML', async () => {
      const p = await fresh();
      try {
        assert.equal(await p.evaluate(`${at('h1')}.querySelector('.wb-html-empty')?.textContent`), `Double-click or press ${enter} to paste HTML`);
        assert.equal(await p.evaluate(`!!${at('h1')}.querySelector('iframe')`), false);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('duplicates a page after itself from its menu, opens the copy, and undo takes it away', { timeout: 60000 }, async () => {
      const p = await fresh();
      const label = `document.querySelector('[data-wb-pages-button]')?.getAttribute('aria-label')`;
      try {
        await p.click(...await p.evaluate(center(`document.querySelector('[data-wb-pages-button]')`)));
        assert.ok(await p.waitFor(`!!document.querySelector('[data-wb-page-row="p1"] [data-wb-page-menu]')`, 3000));
        await p.evaluate(`document.querySelector('[data-wb-page-row="p1"] [data-wb-page-menu]').click(); 1`);
        assert.ok(await p.waitFor(menuRow('Duplicate page'), 3000), `the row menu: ${await p.evaluate(`JSON.stringify(${menuRows})`)}`);
        const rows = await p.evaluate(menuRows);
        assert.deepEqual(rows.slice(0, 3), ['Rename page', 'Duplicate page', 'Copy link to page'], rows.join(', '));
        assert.equal(rows.at(-1), 'Delete page', rows.join(', '));
        await p.click(...await p.evaluate(center(menuRow('Duplicate page'))));
        assert.ok(await p.waitFor(`${label} === 'One copy, 3 pages'`, 5000), `the copy is not open: ${await p.evaluate(label)}`);
        assert.ok(await p.waitFor(said('Page \u201cOne\u201d duplicated'), 3000));
        const copy = () => Object.entries(pages()).find(([, page]) => page.name === 'One copy' && !page.gone);
        assert.ok(await until(copy, 5000), `the copy is not saved: ${JSON.stringify(pages())}`);
        const [copyId, copyPage] = copy();
        assert.ok(copyPage.at > pages().p1.at && copyPage.at < pages().p2.at, `the copy is not right after One: ${JSON.stringify(pages())}`);
        const texts = () => storedAll().filter(item => item.page === copyId).map(item => item.text ?? item.type).sort();
        assert.ok(await until(() => texts().length === 4, 5000), `the copy holds ${JSON.stringify(texts())}`);
        assert.deepEqual(texts(), ['First', 'Second', 'Third', 'html']);

        await p.evaluate(`${surface}.focus(); 1`);
        await p.press('z', mod);
        assert.ok(await p.waitFor(`${label} === 'One, 2 pages'`, 5000), `undo did not take the copy away: ${await p.evaluate(label)}`);
        assert.ok(await until(() => !copy() && storedAll().every(item => item.page !== copyId), 5000), `the copy stays saved: ${JSON.stringify(pages())}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('keeps comment pins hidden outside comment mode when this browser hid them for the board', { timeout: 60000 }, async () => {
      const p = await fresh();
      const key = "'wb-pins-hidden:' + (location.pathname.replace(/\\/v1\\.[^/]*(?=\\/|$)/, '') || '/')";
      try {
        const comment = `document.querySelector('button[aria-label=Comment]')`;
        // In comment mode the annotation tools stand in the board tools' place: their Close ends it.
        const close = `document.querySelector('[data-annotate-toolbar]')?.shadowRoot?.querySelector('button[aria-label=Close]')`;
        await p.click(...await p.evaluate(center(comment)));
        assert.ok(await p.waitFor(`!!document.querySelector('.wb-surface.wb-commenting')`, 3000), 'comment mode is on');
        await p.click(...await p.evaluate(center(at('n3'))));
        const layer = "document.querySelector('[data-comment-layer]')?.shadowRoot";
        assert.ok(await p.waitFor(`${layer}?.activeElement?.matches('textarea')`, 5000), 'the comment box opens');
        await p.type('Pin stays put');
        await p.press('Enter');
        assert.ok(await until(() => threads().some(thread => thread.messages[0]?.text === 'Pin stays put'), 10000), 'the comment is not saved');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!${layer}?.querySelector('[data-comment-card]')`, 5000), 'the card stays open');
        await p.click(...await p.evaluate(center(close)));
        assert.ok(await p.waitFor(`!document.querySelector('.wb-surface.wb-commenting') && ${pins} === 1`, 5000), `the pin shows: ${await p.evaluate(pins)}`);

        await p.evaluate(`localStorage.setItem(${key}, '1'); 1`);
        const q = await fresh();
        try {
          assert.ok(await q.waitFor(`!!document.querySelector('[data-wb-pins-hidden]')`, 5000), 'the board does not keep the choice');
          await new Promise(resolve => setTimeout(resolve, 1000));
          assert.equal(await q.evaluate(pins), 0, 'a hidden pin shows');
          await q.click(...await q.evaluate(center(comment)));
          assert.ok(await q.waitFor(`${pins} === 1`, 5000), 'comment mode shows every pin');
          await q.click(...await q.evaluate(center(close)));
          assert.ok(await q.waitFor(`${pins} === 0`, 5000), 'the pin hides again after comment mode');
          await q.evaluate(`localStorage.removeItem(${key}); 1`);
          assert.deepEqual(q.problems, []);
        } finally { await q.close(); }
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('offers Show and Hide comment pins in the Shell\u2019s comment menu, off in comment mode, and says why view-only access cannot comment', { timeout: 90000 }, async () => {
      const home = tmpDir('whiteboard-polish-pins-home');
      const env = {
        HOME: home,
        OPEN_ARTIFACTS_HOME: path.join(home, 'daemon'),
        OPEN_ARTIFACTS_USER_TYPES: path.join(home, 'types'),
        OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(home, 'servers'),
      };
      const previous = Object.fromEntries(Object.keys(env).map(name => [name, process.env[name]]));
      Object.assign(process.env, env);
      let daemon, p;
      const caret = "document.querySelector('button[aria-label=\"More comment options\"]')";
      const toggle = "document.querySelector('header [data-comments-button] button[aria-pressed]')";
      const framePins = n => `!!document.querySelector('.wb-elements') && ${pins} === ${n}`;
      const openMenu = async () => {
        await p.evaluate(`${caret}.click(); 1`);
        assert.ok(await p.waitFor(`document.querySelectorAll('[role=menuitem]').length > 0`, 3000), 'the comment menu does not open');
      };
      const closeMenu = async () => {
        await p.press('Escape');
        assert.ok(await p.waitFor(`document.querySelectorAll('[role=menuitem]').length === 0`, 3000), 'the comment menu stays open');
      };
      try {
        const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
        daemon = await startDaemon({ port: 0, idleMs: 0, quiet: true, browse: null, builtinTypesDir: path.dirname(typePath('whiteboard')) });
        const shellRoot = tmpDir('whiteboard-polish-pins-board');
        fs.cpSync(path.join(board, 'db'), path.join(shellRoot, 'db'), { recursive: true });
        const artifact = daemon.store.create({ root: shellRoot, type: 'whiteboard', title: 'Pins' });
        p = await browser.load(daemon.viewUrl(artifact.id), { ready });
        assert.ok(await p.waitFor(`!!document.querySelector('.wb-elements [data-wb-id="n3"]')`, 15000), 'the framed board does not draw');
        /** Clicks the middle of an item of the framed board. */
        const clickItem = async id => {
          const frameAt = await p.evaluate(`(r => [r.x, r.y])(document.querySelector('iframe').getBoundingClientRect())`);
          const spot = (await p.evaluateFrames(`window.parent !== window && !!document.querySelector('.wb-elements') ? (r => [r.x + r.width / 2, r.y + r.height / 2])(document.querySelector('.wb-elements [data-wb-id="${id}"]').getBoundingClientRect()) : undefined`)).values.find(Boolean);
          await p.click(frameAt[0] + spot[0], frameAt[1] + spot[1]);
        };
        const commentBox = `document.querySelector('[data-comment-layer]')?.shadowRoot?.activeElement?.matches('textarea')`;
        await p.evaluate(`${toggle}.click(); 1`);
        assert.ok(await p.waitFor(`!!document.querySelector('.wb-surface.wb-commenting')`, 5000), 'the Shell does not turn comment mode on');
        await clickItem('n3');
        assert.ok(await p.waitFor(commentBox, 5000), 'the comment box does not open');
        await p.type('Pin in the Shell');
        await p.press('Enter');
        const saved = () => fs.existsSync(path.join(shellRoot, 'comments.json')) && fs.readFileSync(path.join(shellRoot, 'comments.json'), 'utf8').includes('Pin in the Shell');
        assert.ok(await until(saved, 10000), 'the comment is not saved');
        await p.press('Escape');
        await p.evaluate(`${toggle}.click(); 1`);
        assert.ok(await p.waitFor(`!document.querySelector('.wb-surface.wb-commenting') && ${framePins(1)}`, 5000), 'the framed board does not show its pin');

        await openMenu();
        assert.ok(await p.evaluate(`!!${menuRow('Hide comment pins')}`), `the menu: ${await p.evaluate(`JSON.stringify(${menuRows})`)}`);
        assert.equal(await p.evaluate(`${menuRow('Hide comment pins')}.hasAttribute('aria-description')`), false, 'a row that is on says no reason');
        await p.evaluate(`${menuRow('Hide comment pins')}.click(); 1`);
        assert.ok(await p.waitFor(framePins(0), 5000), 'Hide comment pins leaves the pin');
        await openMenu();
        assert.ok(await p.evaluate(`!!${menuRow('Show comment pins')}`), `the menu after hiding: ${await p.evaluate(`JSON.stringify(${menuRows})`)}`);
        await closeMenu();

        await p.evaluate(`${toggle}.click(); 1`);
        assert.ok(await p.waitFor(`!!document.querySelector('.wb-surface.wb-commenting') && ${pins} === 1`, 5000), 'comment mode does not show every pin');
        await openMenu();
        const locked = menuRow('Hide comment pins');
        assert.ok(await p.evaluate(`!!${locked} && (${locked}.hasAttribute('data-disabled') || ${locked}.getAttribute('aria-disabled') === 'true')`), `in comment mode the row is not Hide, off: ${await p.evaluate(`JSON.stringify(${menuRows})`)}`);
        // Why it is off is read and shown on hover.
        assert.equal(await p.evaluate(`${locked}.getAttribute('aria-description')`), 'Pins always show in comment mode.');
        assert.equal(await p.evaluate(`${locked}.getAttribute('title')`), 'Pins always show in comment mode.');
        await closeMenu();
        // While a comment is being written the choice waits for it.
        await clickItem('n2');
        assert.ok(await p.waitFor(commentBox, 5000), 'the comment box does not open');
        await openMenu();
        assert.ok(await p.waitFor(`${locked}?.getAttribute('aria-description') === 'Finish your comment first.'`, 3000), `while writing: ${await p.evaluate(`${locked}?.getAttribute('aria-description')`)}`);
        await closeMenu();
        await p.evaluate(`${toggle}.click(); 1`);
        assert.ok(await p.waitFor(`!document.querySelector('.wb-surface.wb-commenting') && ${pins} === 0`, 5000), 'the pin does not hide again after comment mode');

        const loaded = await p.evaluate('performance.timeOrigin');
        await p.cdp('Page.reload', {});
        assert.ok(await p.waitFor(`performance.timeOrigin !== ${loaded}`, 10000));
        assert.ok(await p.waitFor(`!!document.querySelector('[data-wb-pins-hidden]') && ${framePins(0)}`, 15000), 'the choice is not kept across a reload');
        await openMenu();
        assert.ok(await p.evaluate(`!!${menuRow('Show comment pins')}`), `the menu after a reload: ${await p.evaluate(`JSON.stringify(${menuRows})`)}`);
        await p.evaluate(`${menuRow('Show comment pins')}.click(); 1`);
        assert.ok(await p.waitFor(framePins(1), 5000), 'Show comment pins does not bring the pin back');

        // A page that says its viewer may only read the comments: the button and its caret are off, saying why.
        const why = 'Commenting isn\u2019t available with view-only access.';
        assert.equal(await p.evaluate(`${toggle}.disabled`), false);
        const told = await p.evaluateFrames(`window.parent !== window && !!document.querySelector('.wb-elements') ? (window.parent.postMessage({ openArtifacts: 'chrome_report', report: { comments: { available: true, on: false, open: false, count: 1, pageButton: false, viewOnly: true } } }, '*'), true) : undefined`);
        assert.ok(told.values.includes(true), 'no framed board to report from');
        assert.ok(await p.waitFor(`${toggle}?.disabled === true && ${caret}?.disabled === true`, 5000), 'view-only access leaves the button on');
        assert.equal(await p.evaluate(`${toggle}.getAttribute('aria-description')`), why);
        assert.deepEqual(p.problems, []);
      } finally {
        await p?.close();
        try { await daemon?.close(); } finally {
          for (const [name, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
          }
        }
      }
    });
  });

  describe('whiteboard polish: Shell toasts in the notice corner', { skip: noBrowser }, () => {
    let daemon, previous, board, design;
    const surface = `document.querySelector('[data-testid="board-surface"]')`;
    const near = (a, b) => Math.abs(a - b) <= 1;
    const meet = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const round = r => ({ left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width) });
    /** The box of `selector` in the framed board, on the Shell's page; null while it has none. */
    const onBoard = async (p, selector) => {
      const inner = (await p.evaluateAll(`${surface} ? (r => r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width } : null)(document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect()) : undefined`))
        .find(value => value !== undefined);
      if (!inner) return null;
      const [x, y] = await p.evaluate(`(r => [r.left, r.top])(document.querySelector('iframe').getBoundingClientRect())`);
      return round({ left: inner.left + x, top: inner.top + y, right: inner.right + x, bottom: inner.bottom + y, width: inner.width });
    };
    /** The Shell's own toasts: whether the page placed them, how many, their words and their column's box. */
    const shellToasts = p => p.evaluate(`(v => v && {
      placed: v.style.getPropertyValue('--toast-top') !== '',
      count: v.querySelectorAll('[data-toast]').length,
      words: v.textContent,
      box: (r => ({ left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width) }))(v.getBoundingClientRect()),
    })(document.querySelector('[data-toast-viewport]'))`);
    const settled = p => p.evaluateAll('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    /** Copy link in the Shell's artifact options; resolves once its toast shows. */
    const copyLink = async p => {
      await clickOn(p, `document.querySelector('header [aria-label="Artifact options"]')`, 'the artifact options');
      const item = `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.trim() === 'Copy artifact address')`;
      assert.ok(await until(() => p.evaluate(`!!${item}`), 5000), 'no Copy link in the artifact options');
      await clickOn(p, item, 'Copy link');
      assert.ok(await until(async () => (await shellToasts(p))?.words.includes('Link copied'), 5000), `Copy link showed no toast: ${JSON.stringify(await shellToasts(p))}`);
    };
    const deleteOne = async (p, id) => {
      const shape = await onBoard(p, `#wb-${id}`);
      await p.click((shape.left + shape.right) / 2, shape.top + 12);
      assert.ok(await p.waitFor(`${surface} && document.querySelector('[role="toolbar"][data-wb-bar="selection"]')`, 5000), `${id} is not selected`);
      await p.press('Backspace');
      assert.ok(await p.waitFor(`${surface} && !document.querySelector('#wb-${id}')`, 5000), `${id} was not deleted`);
    };
    const twoFingerTap = async (p, x, y) => {
      await p.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }, { x: x + 60, y, id: 2 }] });
      await p.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const undoNotice = '[data-notice][data-brief]';
    /** Opens `artifact` in the Shell, with the clipboard granted to the Shell and its frame. */
    const open = async (artifact, ready) => {
      const p = await browser.load(daemon.viewUrl(artifact.id), { ready });
      const frame = (await p.evaluateAll(`window.parent !== window ? location.origin : undefined`)).find(Boolean);
      for (const origin of new Set([new URL(daemon.viewUrl(artifact.id)).origin, frame].filter(Boolean))) {
        await p.cdp('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
      }
      return p;
    };

    before(async () => {
      const home = tmpDir('whiteboard-shell-toasts-home');
      const env = {
        HOME: home,
        OPEN_ARTIFACTS_HOME: path.join(home, 'daemon'),
        OPEN_ARTIFACTS_USER_TYPES: path.join(home, 'types'),
        OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(home, 'servers'),
      };
      previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
      Object.assign(process.env, env);
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      daemon = await startDaemon({ port: 0, idleMs: 0, quiet: true, browse: null, builtinTypesDir: path.dirname(typePath('whiteboard')) });
      const boardRoot = tmpDir('whiteboard-shell-toasts-board');
      for (const sub of ['db/elements', 'db/board', '_blobs']) fs.mkdirSync(path.join(boardRoot, sub), { recursive: true });
      const elements = {
        a: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'yellow', text: 'First' },
        b: { type: 'shape', kind: 'rect', x: 300, y: 0, w: 160, h: 100, color: 'blue', text: 'Second' },
      };
      fs.writeFileSync(path.join(boardRoot, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Toasts', order: Object.keys(elements) }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(boardRoot, 'db/elements', id + '.json'), JSON.stringify(el));
      board = daemon.store.create({ root: boardRoot, type: 'whiteboard', title: 'Toasts' });
      const designRoot = tmpDir('whiteboard-shell-toasts-design');
      fs.cpSync(path.join(fixtures, 'design'), designRoot, { recursive: true });
      design = daemon.store.create({ root: designRoot, type: 'design', title: 'Canvas' });
    });
    after(async () => {
      try { await daemon?.close(); } finally {
        for (const [key, value] of Object.entries(previous ?? {})) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });

    it('puts a Shell toast at the top of the board\'s column, then under the undo notice, never over the zoom', { timeout: 60000 }, async () => {
      const p = await open(board, ready);
      try {
        assert.ok(await p.waitFor(`${surface} && document.querySelector('#wb-a')`, 10000), 'the framed board shows no items');
        assert.ok(await until(async () => (await shellToasts(p))?.placed, 5000), 'the board never said where the Shell\'s toasts go');
        await deleteOne(p, 'a');
        const zoom = await onBoard(p, '.wb-corner-zoom');
        assert.ok(zoom, 'the board shows no zoom');

        // No notice: the toast hangs where the notices would start, under the view bar, at its end.
        await copyLink(p);
        await settled(p);
        const bar = await onBoard(p, '.wb-pill');
        let toasts = (await shellToasts(p)).box;
        assert.ok(near(toasts.top, bar.bottom + 12) && near(toasts.right, bar.right) && toasts.width === 360, `the Shell's toasts are at ${JSON.stringify(toasts)}, the view bar at ${JSON.stringify(bar)}`);
        assert.ok(!meet(toasts, zoom), `the Shell's toast at ${JSON.stringify(toasts)} covers the zoom at ${JSON.stringify(zoom)}`);

        // The undo notice takes the top of the column: the toast moves under it.
        await twoFingerTap(p, 600, 620);
        assert.ok(await p.waitFor(`${surface} && document.querySelector('#wb-a') && document.querySelector('${undoNotice}')?.textContent === 'Last change undone'`, 5000), 'no undo notice after a two-finger tap');
        await settled(p);
        assert.ok(await until(async () => {
          const notice = await onBoard(p, undoNotice);
          toasts = (await shellToasts(p)).box;
          return notice && near(toasts.top, notice.bottom + 12);
        }, 3000), `the Shell's toasts stay at ${JSON.stringify(toasts)}`);
        const notice = await onBoard(p, undoNotice);
        const shown = await shellToasts(p);
        assert.equal(shown.count, 1, 'the Shell\'s toast went before the notice came');
        assert.ok(near(shown.box.right, notice.right) && shown.box.width === notice.width && !meet(shown.box, notice), `the Shell's toasts at ${JSON.stringify(shown.box)}, the notice at ${JSON.stringify(notice)}`);
        assert.ok(!meet(shown.box, zoom), `the Shell's toast at ${JSON.stringify(shown.box)} covers the zoom at ${JSON.stringify(zoom)}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('stacks a Shell toast under the board\'s own toasts, and keeps it still while the pointer rests on it', { timeout: 60000 }, async () => {
      const p = await open(board, ready);
      try {
        assert.ok(await p.waitFor(`${surface} && document.querySelector('#wb-b')`, 10000), 'the framed board shows no items');
        assert.ok(await until(async () => (await shellToasts(p))?.placed, 5000), 'the board never said where the Shell\'s toasts go');
        await deleteOne(p, 'b');
        // A toast of the board's own: copy a link with nothing selected.
        const apple = process.platform === 'darwin';
        const key = apple ? { key: '\u00ac', modifiers: 5 } : { key: 'l', modifiers: 3 };
        for (const type of ['rawKeyDown', 'keyUp']) await p.cdp('Input.dispatchKeyEvent', { type, key: key.key, code: 'KeyL', windowsVirtualKeyCode: 76, modifiers: key.modifiers });
        assert.ok(await p.waitFor(`${surface} && [...document.querySelectorAll('[data-toast]')].some(t => t.textContent.includes('Select one item or group to copy a link to it.'))`, 3000), 'no toast of the board\'s');
        await copyLink(p);
        await settled(p);
        const own = await onBoard(p, '[data-toast-viewport]');
        let toasts = (await shellToasts(p)).box;
        assert.ok(near(toasts.top, own.bottom + 12) && near(toasts.right, own.right) && toasts.width === own.width, `the Shell's toasts are at ${JSON.stringify(toasts)}, the board's at ${JSON.stringify(own)}`);

        // The pointer on the Shell's toast holds it there while the undo notice pushes the column down; off it, it moves.
        const held = { ...toasts };
        await p.hover((toasts.left + toasts.right) / 2, (toasts.top + toasts.bottom) / 2);
        await twoFingerTap(p, 600, 620);
        assert.ok(await p.waitFor(`${surface} && document.querySelector('#wb-b') && document.querySelector('${undoNotice}')`, 5000), 'no undo notice after a two-finger tap');
        await settled(p);
        assert.ok(await until(async () => {
          const moved = await onBoard(p, '[data-toast-viewport]');
          return moved && moved.top > own.top;
        }, 3000), 'the board\'s toasts did not move under the notice');
        await settled(p);
        assert.deepEqual((await shellToasts(p)).box, held, 'the Shell\'s toast moved from under the pointer');
        await p.hover(200, 300);
        assert.ok(await until(async () => {
          const ownNow = await onBoard(p, '[data-toast-viewport]');
          toasts = (await shellToasts(p)).box;
          return ownNow && near(toasts.top, ownNow.bottom + 12);
        }, 3000), `the Shell's toast stays at ${JSON.stringify(toasts)} once the pointer left it`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('moves the Shell\'s toasts beside the Share panel while it is open, and to the corner under a dialog', { timeout: 60000 }, async () => {
      const p = await open(board, ready);
      try {
        assert.ok(await until(async () => (await shellToasts(p))?.placed, 10000), 'the board never said where the Shell\'s toasts go');
        const bar = await onBoard(p, '.wb-pill');
        const column = async () => (await shellToasts(p)).box;
        await clickOn(p, `[...document.querySelectorAll('header button')].find(b => b.textContent.trim().startsWith('Share'))`, 'Share');
        assert.ok(await p.waitFor(`document.querySelector('[data-share-pop]')`, 5000), 'the Share panel did not open');
        const panel = await p.evaluate(`(r => ({ left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) }))(document.querySelector('[data-share-pop]').getBoundingClientRect())`);
        let box;
        assert.ok(await until(async () => {
          box = await column();
          return near(box.right, panel.left - 16) && box.width === 360;
        }, 3000), `the Shell's toasts at ${JSON.stringify(box)} are not beside the Share panel at ${JSON.stringify(panel)}`);
        assert.ok(near(box.top, bar.bottom + 12), 'beside the panel, the toasts keep their top');
        await p.press('Escape');
        assert.ok(await p.waitFor(`!document.querySelector('[data-share-pop]')`, 5000), 'the Share panel did not close');
        assert.ok(await until(async () => near((await column()).right, bar.right), 3000), `the Shell's toasts stay at ${JSON.stringify(await column())} once the panel closed`);

        // A dialog of the Shell's over the board (Delete asks first): its toasts go back to the corner until it closes.
        await clickOn(p, `document.querySelector('header [aria-label="Artifact options"]')`, 'the artifact options');
        const remove = `[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.trim() === 'Delete')`;
        assert.ok(await until(() => p.evaluate(`!!${remove}`), 5000), 'no Delete in the artifact options');
        await clickOn(p, remove, 'Delete');
        assert.ok(await p.waitFor(`[...document.querySelectorAll('[role=dialog]')].some(d => !d.hasAttribute('data-share-pop'))`, 5000), 'Delete asked nothing');
        assert.ok(await until(async () => (await shellToasts(p)).placed === false, 3000), 'the Shell\'s toasts stayed in the board\'s column under the dialog');
        await p.press('Escape');
        assert.ok(await until(async () => (await shellToasts(p)).placed && near((await column()).right, bar.right), 3000), 'the Shell\'s toasts did not come back to the board\'s column');
        assert.ok(fs.existsSync(board.root), 'Escape deleted the board');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('keeps a Shell toast in its corner over another editor', { timeout: 60000 }, async () => {
      const p = await open(design, `document.querySelector('[data-board-title]')`);
      try {
        await copyLink(p);
        const [width, height] = await p.evaluate('[document.documentElement.clientWidth, document.documentElement.clientHeight]');
        const shown = await shellToasts(p);
        assert.equal(shown.placed, false, 'a design canvas placed the Shell\'s toasts');
        assert.ok(near(shown.box.right, width - 16) && near(shown.box.bottom, height - 16), `the Shell's toasts are at ${JSON.stringify(shown.box)} in a ${width} by ${height} window`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  // The drawing tools: the case's pens and their options, colors and Any color, the wheel and the bracket keys, the
  // single keys and the Draw button's face, brush strokes, mouse lines that swell, the eraser's two ways, what the tab
  // and the browser keep, and a double click that does nothing while the pen is in hand.
  describe('whiteboard draw tools: pencil case', { skip: noBrowser }, () => {
    let board, boardUrl;
    const tools = '[aria-label="Board tools"]';
    const draw = `document.querySelector('${tools} button[aria-label="Draw"]')`;
    const slot = name => `document.querySelector('.wb-case [data-slot="${name}"]')`;
    const option = (group, name) => `document.querySelector('.wb-case [role="radiogroup"][aria-label="${group}"] [aria-label="${name}"]')`;
    const kept = `JSON.parse(localStorage.getItem('open-artifacts-whiteboard-pens') ?? '{}')`;
    const said = text => `(document.querySelector('.wb-announcer')?.textContent ?? '').includes(${JSON.stringify(text)})`;
    const zoom = 'window.__openArtifactsWhiteboard.state().camera.zoom';
    const stored = () => fs.readdirSync(path.join(board, 'db/elements')).map(name => ({ id: name.replace(/\.json$/, ''), ...JSON.parse(fs.readFileSync(path.join(board, 'db/elements', name), 'utf8')) }));
    const strokes = () => stored().filter(el => el.type === 'stroke');
    const centre = (p, expression) => p.evaluate(`(() => { const r = (${expression}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    const mouse = (p, type, x, y, buttons) => p.cdp('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1 });
    const item = id => `document.querySelector('.wb-layer [data-wb-id="${id}"]')`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    /** Drags across the board from one point to another in `steps` moves, waiting `ms` between them. */
    const drag = async (p, [x0, y0], [x1, y1], steps = 12, ms = 0) => {
      await mouse(p, 'mouseMoved', x0, y0, 0);
      await mouse(p, 'mousePressed', x0, y0, 1);
      for (let i = 1; i <= steps; i++) {
        await mouse(p, 'mouseMoved', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, 1);
        if (ms > 0) await new Promise(done => setTimeout(done, ms));
      }
      await mouse(p, 'mouseReleased', x1, y1, 0);
    };
    const fresh = async () => {
      const p = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
      assert.ok(await p.waitFor(`${item('s1')} !== null && window.__openArtifactsWhiteboard !== undefined`, 10000));
      return p;
    };
    /** Takes up the drawing tools with the mouse and waits for the case. */
    const takeDraw = async p => {
      await clickOn(p, draw);
      assert.ok(await p.waitFor(`document.querySelector('.wb-case[aria-label="Drawing tools"] [aria-pressed="true"]') !== null`, 3000), 'the drawing tools stand above the bar');
    };
    const pickSlot = async (p, name) => {
      await clickOn(p, slot(name));
      assert.ok(await p.waitFor(`${slot(name)}?.getAttribute('aria-pressed') === 'true'`, 3000), `${name} is in hand`);
    };
    const openOptions = async p => {
      await clickOn(p, `document.querySelector('.wb-case [aria-pressed="true"]')`);
      assert.ok(await p.waitFor(`document.querySelector('.wb-case [aria-pressed="true"]')?.getAttribute('aria-expanded') === 'true'`, 3000), 'the options open');
    };

    before(async () => {
      board = tmpDir('whiteboard-draw-tools');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const elements = {
        s1: { type: 'stroke', x: -300, y: -40, points: [0, 0, 100, 0, 200, 0, 300, 0], color: 'ink', width: 6 },
        s2: { type: 'stroke', x: -300, y: 60, points: [0, 0, 150, 0, 300, 0], color: 'blue', width: 6 },
        n1: { type: 'note', x: 120, y: -80, w: 120, h: 80, color: 'yellow', text: 'One' },
        n2: { type: 'note', x: 120, y: 120, w: 120, h: 80, color: 'green', text: 'Two' },
        a1: { type: 'arrow', from: 'n1', to: 'n2', head: 'end', dash: false, color: 'ink' },
      };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Pencil case', order: Object.keys(elements) }));
      fs.writeFileSync(path.join(board, 'db/board/inks.json'), JSON.stringify({ colors: { '3366cc': 1, 'aa5500': 2 } }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      ({ url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });

    after(async () => {
      await run?.run(['stop', board]);
    });

    it('stands five pens in the case and opens the options of the one in hand from a second press', async () => {
      const p = await fresh();
      try {
        assert.equal(await p.evaluate(`${draw}.getAttribute('aria-description')`), 'Shows the drawing tools');
        await p.evaluate("location.hash = '#element=n2'; 1");
        assert.ok(await p.waitFor(`!!document.querySelector('[data-wb-jump-back]')`, 5000), 'Back shows after a jump');
        await takeDraw(p);
        assert.deepEqual(await p.evaluate(`[...document.querySelectorAll('.wb-case [data-slot]')].map(b => b.getAttribute('aria-label'))`), ['Pen', 'Crayon', 'Marker', 'Brush', 'Eraser']);
        const clear = `document.querySelector('[data-wb-jump-back]').getBoundingClientRect().bottom <= Math.min(...[...document.querySelectorAll('.wb-case-tool')].map(t => t.getBoundingClientRect().top))`;
        assert.ok(await p.waitFor(clear, 3000), 'Back sits above the pens in hand');
        const pen = slot('pen');
        assert.equal(await p.evaluate(`${pen}.getAttribute('aria-expanded')`), 'false');
        assert.equal(await p.evaluate(`document.getElementById(${pen}.getAttribute('aria-describedby'))?.textContent`), 'Press again for its options');
        assert.equal(await p.evaluate(`${slot('pencil')}.hasAttribute('aria-expanded')`), false, 'only the pen in hand opens options');
        await openOptions(p);
        assert.equal(await p.evaluate(`document.getElementById(${pen}.getAttribute('aria-controls'))?.hasAttribute('inert')`), false, 'the options it controls are live');
        assert.ok(await p.evaluate(`${option('Size', 'Medium')}?.getAttribute('aria-checked') === 'true'`), 'Medium is the size');
        assert.ok(await p.evaluate(`document.querySelector('.wb-case [role="radiogroup"][aria-label="Color"]') !== null && document.querySelector('.wb-case [data-testid="wb-case-ink"]') !== null`), 'the colors and Any color are there');
        await p.press('Escape');
        assert.ok(await p.waitFor(`${pen}.getAttribute('aria-expanded') === 'false'`, 3000), 'Escape closes the options');
        assert.ok(await p.evaluate(`document.querySelector('.wb-surface').classList.contains('wb-tool-pen')`), 'the pen stays in hand');
        await pickSlot(p, 'pencil');
        assert.equal(await p.evaluate(`${pen}.getAttribute('aria-pressed')`), 'false');
        assert.ok(await p.waitFor(`${draw}.querySelector('.wb-case-face .lucide-pencil') !== null`, 3000), 'the Draw button shows the crayon');
        await pickSlot(p, 'eraser');
        await openOptions(p);
        assert.ok(await p.evaluate(`${option('What it erases', 'Rub out')}?.getAttribute('aria-checked') === 'true'`), 'the eraser rubs out');
        await clickOn(p, option('What it erases', 'Whole line'));
        assert.ok(await p.waitFor(`[...document.querySelectorAll('.wb-case [role="radiogroup"][aria-label="Size"] [role="radio"]')].every(r => r.getAttribute('aria-checked') === 'false')`, 3000), 'no size while it takes whole lines');
        await clickOn(p, option('Size', 'Thick'));
        assert.ok(await p.waitFor(`${option('What it erases', 'Rub out')}?.getAttribute('aria-checked') === 'true'`, 3000), 'a size makes it rub out');
        assert.ok(await p.waitFor(`${kept}.size?.eraser === 2`, 3000), 'the eraser size is kept');
        await pickSlot(p, 'pen');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('steps the size with the wheel over the case, leaving the camera, and with the bracket keys', async () => {
      const p = await fresh();
      try {
        await p.evaluate(`localStorage.setItem('open-artifacts-whiteboard-letter-keys', '1'); localStorage.removeItem('open-artifacts-whiteboard-pens')`);
        await p.cdp('Page.reload', {});
        assert.ok(await p.waitFor(`${item('s1')} !== null && window.__openArtifactsWhiteboard !== undefined`, 10000));
        await takeDraw(p);
        const before = await p.evaluate(zoom);
        const [x, y] = await centre(p, `document.querySelector('.wb-case-box')`);
        await p.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y: y + 4, deltaX: 0, deltaY: -60 });
        assert.ok(await p.waitFor(`${kept}.size?.pen === 2`, 3000), 'rolling up makes the pen thicker');
        assert.ok(await p.waitFor(said('Thick'), 3000), 'it says the size');
        assert.equal(await p.evaluate(zoom), before, 'the camera did not zoom');
        await p.evaluate(`document.querySelector('[data-testid="board-surface"]').focus()`);
        await p.press('[');
        assert.ok(await p.waitFor(`${kept}.size?.pen === undefined`, 3000), '[ steps back to Medium');
        await p.press('[');
        assert.ok(await p.waitFor(`${kept}.size?.pen === 0 && ${said('Thin')}`, 3000), '[ steps to Thin and says so');
        await p.press(']');
        assert.ok(await p.waitFor(`${kept}.size?.pen === undefined`, 3000), '] steps thicker');
        await p.press('w');
        assert.ok(await p.waitFor(`${slot('eraser')}?.getAttribute('aria-pressed') === 'true'`, 3000), 'W takes the eraser');
        await p.press('p');
        assert.ok(await p.waitFor(`${slot('pen')}?.getAttribute('aria-pressed') === 'true'`, 3000), 'P takes the pen back from the eraser');
        await p.press('x');
        assert.ok(await p.waitFor(`document.querySelector('.wb-case') === null && document.querySelector('.wb-tray[aria-label="Arrow"]') !== null`, 200), 'the arrow\u2019s tray takes the room at once');
        await p.press('p');
        assert.ok(await p.waitFor(`${slot('pen')}?.getAttribute('aria-pressed') === 'true'`, 3000), 'P takes the pen up again');
        await p.press('p');
        assert.ok(await p.waitFor(`document.querySelector('.wb-surface').classList.contains('wb-tool-select')`, 3000), 'P again puts the pen down');
        assert.ok(await p.waitFor(`document.querySelector('.wb-case') === null`, 3000), 'the case goes once its pens have dropped');
        await p.evaluate(`localStorage.removeItem('open-artifacts-whiteboard-letter-keys'); localStorage.removeItem('open-artifacts-whiteboard-pens')`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('picks a color for the pen in hand, its own for each pen', async () => {
      const p = await fresh();
      try {
        await p.evaluate(`localStorage.removeItem('open-artifacts-whiteboard-pens')`);
        await takeDraw(p);
        await openOptions(p);
        const shown = await p.evaluate(`document.querySelectorAll('.wb-case [role="radiogroup"][aria-label="Color"] [role="radio"]').length`);
        const wide = await p.evaluate(`document.querySelector('.wb-case-box').getAttribute('data-line') === 'wide'`);
        assert.equal(shown, wide ? 10 : 5, 'the whole palette when wide, five colors when short');
        assert.equal(await p.evaluate(`document.querySelector('.wb-case-any').hasAttribute('data-worn')`), false, 'Any color is not worn while the color is laid out');
        await clickOn(p, option('Color', 'Blue'));
        assert.ok(await p.waitFor(`${kept}.color?.pen !== undefined`, 3000), 'the pen\u2019s color is kept');
        await pickSlot(p, 'watercolor');
        assert.equal(await p.evaluate(`${kept}.color?.watercolor`), undefined, 'the brush keeps its own color');
        assert.deepEqual(p.problems, []);
      } finally {
        await p.evaluate(`localStorage.removeItem('open-artifacts-whiteboard-pens')`);
        await p.close();
      }
    });

    it('removes one of the board\u2019s colors from the case and keeps a color of one\u2019s own', async () => {
      const p = await fresh();
      try {
        await p.evaluate(`localStorage.removeItem('open-artifacts-whiteboard-pens')`);
        await takeDraw(p);
        await openOptions(p);
        const trash = `document.querySelector('.wb-case-options button[aria-label^="Remove color"], .wb-case-options button[aria-label="Pick a color you added to remove it"]')`;
        assert.equal(await p.evaluate(`${trash}?.getAttribute('aria-label')`), 'Pick a color you added to remove it', 'the trash waits for a color the board added');
        assert.equal(await p.evaluate(`${trash}.disabled`), true);
        const any = `document.querySelector('.wb-case-any button[aria-label="Any color"]')`;
        await clickOn(p, any);
        const row = hex => `document.querySelector('[role="dialog"] [data-swatch="${hex}"]')`;
        assert.ok(await p.waitFor(`${row('#3366cc')} !== null && ${row('#aa5500')} !== null`, 3000), 'Any color offers the board\u2019s colors');
        await clickOn(p, row('#3366cc'));
        assert.ok(await p.waitFor(`${kept}.color?.pen === '#3366cc'`, 3000), 'the pen takes the board\u2019s color');
        assert.ok(await p.waitFor(`${trash}?.getAttribute('aria-label') === 'Remove color #3366CC for everyone' && !${trash}.disabled`, 3000), 'the trash names it');
        assert.ok(await p.evaluate(`document.querySelector('.wb-case-any').hasAttribute('data-worn')`), 'Any color wears a color not laid out');
        await clickOn(p, trash);
        assert.ok(await p.waitFor(`document.activeElement === ${any}`, 3000), 'the focus goes to Any color');
        assert.ok(await p.waitFor(said('Removed #3366CC from the board\u2019s colors. The pen is back to Default.'), 3000), 'it says so');
        assert.ok(await p.waitFor(`${kept}.color?.pen === undefined`, 3000), 'the pen is back to its own color');
        assert.ok(await until(() => !fs.readFileSync(path.join(board, 'db/board/inks.json'), 'utf8').includes('3366cc')), 'the board no longer has it');

        await p.evaluate(`${any}.focus()`);
        await p.press('Enter');
        const tab = `[...document.querySelectorAll('[role="dialog"] [role="tab"]')].find(t => t.textContent === 'Custom')`;
        assert.ok(await p.waitFor(`${tab} !== undefined`, 3000), 'Any color opens');
        await clickOn(p, tab);
        const field = `document.querySelector('[role="dialog"] input[aria-label="Color value"]')`;
        assert.ok(await p.waitFor(`${field} !== null`, 3000));
        await p.evaluate(`(() => { const f = ${field}; f.focus(); f.select(); })()`);
        await p.type('#12ab34');
        await p.press('Enter');
        if (await p.evaluate(`!!${field}`)) await p.press('Escape');
        assert.ok(await p.waitFor(`!${field}`, 3000), 'the picker closes');
        assert.ok(await until(async () => (await p.evaluate(kept)).color?.pen === '#12ab34'), 'the pen takes the color');
        assert.deepEqual((await p.evaluate(kept)).ownInks, ['#12ab34'], 'kept among one\u2019s own colors once the picker closes');
        assert.ok(await p.evaluate(`document.querySelector('.wb-case-any').hasAttribute('data-worn')`));
        assert.deepEqual(p.problems, []);
      } finally {
        await p.evaluate(`localStorage.removeItem('open-artifacts-whiteboard-pens')`);
        await p.close();
      }
    });

    it('draws a crayon stroke with a replay recipe and no pen widths', async () => {
      const p = await fresh();
      try {
        await takeDraw(p);
        await pickSlot(p, 'pencil');
        const before = strokes().length;
        const [x, y] = await centre(p, item('s1'));
        await drag(p, [x - 80, y - 120], [x + 80, y - 90]);
        assert.ok(await until(() => strokes().length === before + 1), 'the stroke was saved');
        const drawn = strokes().find(el => el.brush === 'pencil');
        assert.ok(drawn, 'the stroke carries its brush');
        assert.equal(drawn.width, 14);
        assert.equal(drawn.color, 'green');
        assert.ok(Object.keys(drawn.paint ?? {}).length, 'the crayon names a paint document');
        assert.equal(drawn.widths, undefined, 'no widths');
        await p.press('z', mod);
        assert.ok(await until(() => strokes().length === before), 'one undo takes it back');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('swells a mouse line with how it moves', async () => {
      const p = await fresh();
      try {
        await takeDraw(p);
        await pickSlot(p, 'pen');
        const before = strokes().length;
        const [x, y] = await centre(p, item('s1'));
        await drag(p, [x - 120, y - 150], [x + 120, y - 130], 16, 8);
        assert.ok(await until(() => strokes().length === before + 1), 'the stroke was saved');
        const drawn = strokes().find(el => el.widths !== undefined && el.brush === undefined);
        assert.ok(drawn, 'the line has widths');
        assert.equal(drawn.widths.length, drawn.points.length / 2, 'one width per point');
        assert.ok(/[^c]/.test(drawn.widths), 'not all of it is the plain width');
        await p.press('z', mod);
        assert.ok(await until(() => strokes().length === before));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('takes whole lines and the arrows it passes with the eraser, in one step', async () => {
      const p = await fresh();
      try {
        await takeDraw(p);
        await pickSlot(p, 'eraser');
        await openOptions(p);
        await clickOn(p, option('What it erases', 'Whole line'));
        await p.press('Escape');
        const [sx, sy] = await centre(p, item('s2'));
        const line = await p.evaluate(`(l => l && [l.x1, l.y1, l.x2, l.y2])(window.__openArtifactsWhiteboard.arrowLine('a1'))`);
        assert.ok(line, 'the arrow is drawn');
        const [ax, ay] = await centre(p, item('n1'));
        const [, by] = await centre(p, item('n2'));
        await drag(p, [sx, sy - 30], [sx, sy + 30], 6);
        assert.ok(await until(() => !stored().some(el => el.id === 's2')), 'the line is gone');
        assert.ok(await p.waitFor(said('deleted'), 3000), 'it says what went');
        await drag(p, [ax - 40, (ay + by) / 2], [ax + 40, (ay + by) / 2], 8);
        assert.ok(await until(() => !stored().some(el => el.id === 'a1')), 'the arrow it passed is gone');
        assert.ok(stored().some(el => el.id === 'n1') && stored().some(el => el.id === 'n2'), 'the notes stay');
        await p.press('z', mod);
        await p.press('z', mod);
        assert.ok(await until(() => stored().some(el => el.id === 's2') && stored().some(el => el.id === 'a1')), 'two undos bring both back');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('rubs out the part of a line the eraser passes, in one step', async () => {
      const p = await fresh();
      try {
        await takeDraw(p);
        await pickSlot(p, 'eraser');
        await openOptions(p);
        await clickOn(p, option('What it erases', 'Rub out'));
        await p.press('Escape');
        const before = strokes().length;
        const original = stored().find(el => el.id === 's1');
        const [x, y] = await centre(p, item('s1'));
        await drag(p, [x - 40, y - 40], [x - 40, y + 40], 8);
        assert.ok(await until(() => strokes().length === before + 1), 'the line is cut in two');
        assert.ok(await p.waitFor(said('Rubbed out'), 3000), 'it says so');
        const zoomNow = await p.evaluate(zoom);
        const cutAt = -150 - 40 / zoomNow;
        const span = el => { const xs = el.points.filter((_, i) => i % 2 === 0).map(x => el.x + x); return [Math.min(...xs), Math.max(...xs)]; };
        const pieces = strokes().filter(el => el.id !== 's2' && el.color === 'ink' && el.width === 6);
        assert.equal(pieces.length, 2, 'two pieces of the line');
        for (const piece of pieces) {
          const [left, right] = span(piece);
          assert.ok(right < cutAt || left > cutAt, `no piece reaches over where the eraser passed: ${left}..${right} around ${cutAt}`);
        }
        const [keptLeft, keptRight] = span(stored().find(el => el.id === 's1'));
        assert.ok(keptLeft > cutAt && Math.abs(keptRight) < 0.5, `the larger piece, right of the cut, keeps the line\u2019s id: ${keptLeft}..${keptRight}`);
        await p.press('z', mod);
        assert.ok(await until(() => strokes().length === before && JSON.stringify(stored().find(el => el.id === 's1')?.points) === JSON.stringify(original.points)), 'one undo puts the line back');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('keeps the pen in hand and the eraser\u2019s way for the tab across a reload', async () => {
      const p = await fresh();
      try {
        await takeDraw(p);
        await pickSlot(p, 'eraser');
        await openOptions(p);
        await clickOn(p, option('What it erases', 'Whole line'));
        assert.ok(await p.waitFor(`Object.keys(sessionStorage).some(k => k.startsWith('wb-pens:') && JSON.parse(sessionStorage.getItem(k)).rubs === false)`, 3000), 'the tab keeps it');
        await pickSlot(p, 'pencil');
        const loaded = await p.evaluate('performance.timeOrigin');
        await p.cdp('Page.reload', {});
        assert.ok(await p.waitFor(`performance.timeOrigin !== ${loaded} && ${item('s1')} !== null`, 10000));
        assert.ok(await p.waitFor(`${draw}.querySelector('.wb-case-face .lucide-pencil') !== null`, 3000), 'the Draw button still shows the crayon');
        await takeDraw(p);
        assert.equal(await p.evaluate(`${slot('pencil')}.getAttribute('aria-pressed')`), 'true', 'the crayon is in hand again');
        await pickSlot(p, 'eraser');
        await openOptions(p);
        assert.ok(await p.evaluate(`${option('What it erases', 'Whole line')}?.getAttribute('aria-checked') === 'true'`), 'the eraser still takes whole lines');
        await clickOn(p, option('What it erases', 'Rub out'));
        await pickSlot(p, 'pen');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('does nothing on a double click while the pen is in hand', async () => {
      const p = await fresh();
      try {
        await takeDraw(p);
        await pickSlot(p, 'pen');
        const before = stored().filter(el => el.type !== 'stroke').length;
        const [nx, ny] = await centre(p, item('n2'));
        const twice = async (x, y) => {
          for (const clickCount of [1, 2]) {
            await p.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount });
            await p.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount });
          }
        };
        await twice(nx, ny);
        await twice(nx + 220, ny);
        await new Promise(done => setTimeout(done, 400));
        assert.equal(await p.evaluate(`document.querySelector('.wb-layer [contenteditable="true"], .wb-layer textarea')`), null, 'nothing is being edited');
        assert.ok(await p.evaluate(`document.querySelector('.wb-surface').classList.contains('wb-tool-pen')`), 'the pen stays in hand');
        assert.equal(stored().filter(el => el.type !== 'stroke').length, before, 'no text or other item was added');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  describe('whiteboard draw tools: wet brushes', { skip: noBrowser }, () => {
    let board, boardUrl;
    const tools = '[aria-label="Board tools"]';
    const draw = `document.querySelector('${tools} button[aria-label="Draw"]')`;
    const slot = name => `document.querySelector('.wb-case [data-slot="${name}"]')`;
    const stroke = id => `document.querySelector('.wb-layer [data-wb-id="${id}"]')?.closest('svg')`;
    const strokes = () => fs.readdirSync(path.join(board, 'db/elements')).map(name => ({ id: name.replace(/\.json$/, ''), ...JSON.parse(fs.readFileSync(path.join(board, 'db/elements', name), 'utf8')) })).filter(el => el.type === 'stroke');
    const mouse = (p, type, x, y, buttons) => p.cdp('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1 });
    const frame = p => p.evaluate('new Promise(done => requestAnimationFrame(() => done(1)))');
    /** Opaque pixels of a stroke's wet painting (`null` without one). */
    const wetPixels = (p, id) => p.evaluate(`(async () => {
      const image = ${stroke(id)}?.querySelector('image.wb-wet');
      if (!image) return null;
      const img = new Image();
      img.src = image.getAttribute('href');
      await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
      return n;
    })()`);
    /** Opaque pixels on the drawing layer, and whether the vector paint of the stroke in hand shows. */
    const live = p => p.evaluate(`(() => {
      const c = document.querySelector('.wb-wet-ink canvas');
      let n = 0;
      if (c) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; }
      return { canvases: document.querySelectorAll('.wb-wet-ink canvas').length, pixels: n, vector: document.querySelector('.wb-sel-brush') !== null };
    })()`);
    const fresh = async (query = '') => {
      const p = await browser.load(boardUrl + '?open_artifacts_bench=1' + query, { ready });
      assert.ok(await p.waitFor(`${stroke('mk')} != null && window.__openArtifactsWhiteboard !== undefined`, 10000));
      return p;
    };
    const pick = async (p, name) => {
      if (await p.evaluate(`${slot(name)} === null`)) await clickOn(p, draw);
      await clickOn(p, slot(name));
      assert.ok(await p.waitFor(`${slot(name)}?.getAttribute('aria-pressed') === 'true'`, 3000), `${name} is in hand`);
    };
    /** Draws a wavy line, giving what the drawing layer showed halfway, and the new stroke. */
    const scribble = async (p, y) => {
      const before = new Set(strokes().map(el => el.id));
      await mouse(p, 'mouseMoved', 250, y, 0);
      await mouse(p, 'mousePressed', 250, y, 1);
      let halfway;
      for (let i = 1; i <= 20; i++) {
        await mouse(p, 'mouseMoved', 250 + i * 25, y + Math.sin(i / 3) * 20, 1);
        await frame(p);
        if (i === 12) halfway = await live(p);
      }
      await mouse(p, 'mouseReleased', 750, y, 0);
      let made;
      assert.ok(await until(() => (made = strokes().find(el => !before.has(el.id))) !== undefined, 5000), 'the stroke is stored');
      return { halfway, made };
    };
    const wave = Array.from({ length: 31 }, (_, i) => [i * 15, Math.round(Math.sin(i / 5) * 16)]).flat();

    before(async () => {
      board = tmpDir('whiteboard-wet-brushes');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const elements = {
        pc: { type: 'stroke', x: -250, y: -150, points: wave, color: 'ink', width: 10, brush: 'pencil' },
        mk: { type: 'stroke', x: -250, y: -60, points: wave, color: 'purple', width: 18, brush: 'marker' },
        wc: { type: 'stroke', x: -250, y: 40, points: wave, color: 'blue', width: 30, brush: 'watercolor' },
        hl: { type: 'stroke', x: -250, y: 140, points: wave, color: '#ffd43b', width: 28, brush: 'highlighter' },
        pn: { type: 'stroke', x: -250, y: 230, points: wave, color: 'green', width: 6 },
      };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Wet brushes', order: Object.keys(elements) }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      ({ url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });

    after(async () => {
      await run?.run(['stop', board]);
    });

    it('paints crayon, marker and brush strokes in wet paint, the highlighter and the plain pen in vector paint', async () => {
      const p = await fresh();
      try {
        for (const id of ['pc', 'mk', 'wc']) {
          assert.ok(await p.waitFor(`${stroke(id)}?.querySelector('.wb-wet-vector')?.dataset.wbWet === 'painted'`, 10000), `${id} shows wet paint`);
          assert.ok((await wetPixels(p, id)) > 2000, `${id} has paint`);
          assert.equal(await p.evaluate(`getComputedStyle(${stroke(id)}.querySelector('.wb-wet-vector')).visibility`), 'hidden', `${id} hides its vector paint`);
        }
        for (const id of ['hl', 'pn']) {
          assert.equal(await p.evaluate(`${stroke(id)}.querySelector('image.wb-wet, .wb-wet-vector')`), null, `${id} draws vector paint`);
          assert.ok(await p.evaluate(`${stroke(id)}.querySelectorAll('.wb-stroke-ink').length > 0`));
        }
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('lays wet paint as a marker, a brush or a crayon draws, and keeps it until the stroke shows its own', { timeout: 60000 }, async () => {
      const p = await fresh();
      try {
        for (const [name, y] of [['marker', 470], ['watercolor', 540], ['pencil', 610]]) {
          await pick(p, name);
          const { halfway, made } = await scribble(p, y);
          assert.equal(halfway.canvases, 1, `${name}: the stroke in hand has a canvas`);
          assert.ok(halfway.pixels > 1500, `${name}: wet paint as it draws: ${JSON.stringify(halfway)}`);
          assert.equal(halfway.vector, false, `${name}: no vector paint as it draws`);
          assert.equal(made.brush, name);
          const [key] = Object.keys(made.paint ?? {});
          assert.ok(key, `${name}: the stroke names a paint document`);
          const file = path.join(board, 'db/paint', `${made.id}~${key}.json`);
          assert.ok(await until(() => fs.existsSync(file)), `${name}: the paint was saved`);
          const recipe = JSON.parse(fs.readFileSync(file, 'utf8')).wet;
          assert.equal(recipe.count * 2, made.points.length);
          assert.ok(recipe.points.split(' ').length > 1);
          assert.equal(recipe.size, made.width);
          assert.ok(await p.waitFor(`${stroke(made.id)}?.querySelector('.wb-wet-vector')?.dataset.wbWet === 'painted'`, 10000), `${name}: the stroke shows wet paint`);
          assert.ok(await p.waitFor(`document.querySelectorAll('.wb-wet-ink canvas').length === 0`, 5000), `${name}: the drawing layer lets it go`);
        }
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('replays stylus pressure and tilt after undo, redo and reload', { timeout: 60000 }, async () => {
      const p = await fresh();
      const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
      const pen = (type, step) => p.cdp('Input.dispatchMouseEvent', {
        type, x: 430 + 20 * step, y: 405, pointerType: 'pen', button: 'left',
        buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
        force: type === 'mouseReleased' ? 0 : 0.1 + step * 0.05, tiltX: step * 3, tiltY: -step * 2,
      });
      const readPaint = id => {
        const line = strokes().find(el => el.id === id);
        const [key] = Object.keys(line?.paint ?? {});
        if (!key) return;
        const file = path.join(board, 'db/paint', `${id}~${key}.json`);
        if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')).wet;
      };
      const pixels = async id => {
        assert.ok(await p.waitFor(`${stroke(id)}?.querySelector('image.wb-wet') && !document.querySelector('.wb-wet-ink canvas')`, 10000), 'the stroke has settled');
        return p.evaluate(`(async () => {
          const image = new Image();
          image.src = ${stroke(id)}.querySelector('image.wb-wet').getAttribute('href');
          await image.decode();
          const { width, height } = image;
          const context = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d');
          context.drawImage(image, 0, 0);
          const data = context.getImageData(0, 0, width, height).data;
          let painted = 0;
          for (let i = 3; i < data.length; i += 4) if (data[i]) painted++;
          return { width, height, painted, hash: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))) };
        })()`);
      };
      try {
        await pick(p, 'marker');
        const before = new Set(strokes().map(el => el.id));
        await pen('mousePressed', 0);
        for (let i = 1; i <= 16; i++) {
          await pen('mouseMoved', i);
          await frame(p);
        }
        await pen('mouseReleased', 16);
        let id;
        assert.ok(await until(() => (id = strokes().find(el => !before.has(el.id))?.id) && readPaint(id), 5000), 'the marker has a saved recipe');
        const recipe = readPaint(id);
        assert.equal(recipe.pen, true);
        const sample = [0, 0, 0, 0, 0, 0];
        const path = recipe.points.split(' ').map(row => {
          row.split(',').forEach((part, index) => { sample[index] += parseInt(part, 36); });
          return sample.slice();
        });
        assert.ok(path[0][2] <= 15 && path.at(-1)[2] >= 85, 'pressure rises from light to firm');
        assert.ok(path.at(-1)[3] > 0, 'the recorded stroke takes time');
        assert.ok(path.at(-1)[4] >= 45 && path.at(-1)[5] <= -30, 'the nib tilts on both axes');
        const first = await pixels(id);
        assert.ok(first.painted > 500, 'the marker left visible paint');
        await p.press('z', mod);
        assert.ok(await until(() => !strokes().some(el => el.id === id), 5000), 'undo removes the stroke');
        await p.press('z', { ...mod, shift: true });
        assert.ok(await until(() => readPaint(id), 5000), 'redo brings back the paint document');
        assert.deepEqual(readPaint(id), recipe);
        const loaded = await p.evaluate('performance.timeOrigin');
        await p.cdp('Page.reload', {});
        assert.ok(await p.waitFor(`performance.timeOrigin !== ${loaded} && ${stroke(id)} != null`, 10000));
        assert.deepEqual(await pixels(id), first, 'the same saved contact reproduces every pixel');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('lets watercolor spread briefly after release unless reduced motion is requested', async () => {
      const p = await fresh();
      try {
        const motion = value => p.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
        await motion('no-preference');
        await pick(p, 'watercolor');
        await p.evaluate(`window.washes = 0;
          new MutationObserver(changes => {
            for (const change of changes) for (const child of change.addedNodes)
              if (child.matches?.('.wb-watercolor-bloom')) window.washes++;
          }).observe(document.querySelector('.wb-wet-ink'), { childList: true }); 1`);
        await scribble(p, 460);
        assert.ok(await p.waitFor('window.washes === 1', 3000));
        await motion('reduce');
        assert.ok(await p.waitFor("!document.querySelector('.wb-watercolor-bloom') && matchMedia('(prefers-reduced-motion: reduce)').matches", 3000));
        await scribble(p, 470);
        assert.equal(await p.evaluate('window.washes'), 1, 'the next stroke settles without a bloom');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('lets go of the wet paint in hand on Escape, and of a drying stroke that is undone', { timeout: 60000 }, async () => {
      const p = await fresh();
      try {
        await pick(p, 'watercolor');
        const before = strokes().length;
        await mouse(p, 'mouseMoved', 250, 470, 0);
        await mouse(p, 'mousePressed', 250, 470, 1);
        for (let i = 1; i <= 8; i++) { await mouse(p, 'mouseMoved', 250 + i * 30, 470 + i * 4, 1); await frame(p); }
        assert.equal((await live(p)).canvases, 1);
        await p.press('Escape');
        assert.ok(await p.waitFor(`document.querySelectorAll('.wb-wet-ink canvas').length === 0`, 2000), 'Escape drops the paint in hand');
        await mouse(p, 'mouseReleased', 490, 502, 0);
        await new Promise(done => setTimeout(done, 300));
        assert.equal(strokes().length, before, 'no stroke is made');
        await pick(p, 'marker');
        const { made } = await scribble(p, 540);
        await p.press('z', process.platform === 'darwin' ? { meta: true } : { ctrl: true });
        assert.ok(await until(() => !strokes().some(el => el.id === made.id), 5000), 'the stroke is undone');
        assert.ok(await p.waitFor(`document.querySelectorAll('.wb-wet-ink canvas').length === 0 && ${stroke(made.id)} == null`, 3000), 'nothing of it stays');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('draws brush strokes in vector paint while pictures are paused, but a marker still draws wet', { timeout: 60000 }, async () => {
      const p = await fresh();
      try {
        await p.evaluate("sessionStorage.setItem('wb-load:' + location.pathname + ':paused', '1'); 1");
        await p.cdp('Page.reload', {});
        assert.ok(await p.waitFor(`document.querySelector('.wb-recovery') !== null && ${stroke('mk')} != null`, 10000), 'pictures are paused');
        await new Promise(done => setTimeout(done, 500));
        for (const id of ['pc', 'mk', 'wc']) {
          assert.equal(await p.evaluate(`${stroke(id)}.querySelector('image.wb-wet, .wb-wet-vector')`), null, `${id} draws vector paint`);
          assert.ok(await p.evaluate(`${stroke(id)}.querySelectorAll('.wb-stroke-ink').length > 0`));
        }
        await pick(p, 'pencil');
        const crayon = await scribble(p, 470);
        assert.deepEqual([crayon.halfway.canvases, crayon.halfway.vector], [0, true], 'a crayon draws vector paint');
        await pick(p, 'marker');
        const marker = await scribble(p, 540);
        assert.deepEqual([marker.halfway.canvases, marker.halfway.vector], [1, false], 'a marker draws wet paint');
        assert.ok(await p.waitFor(`document.querySelectorAll('.wb-wet-ink canvas').length === 0`, 1000), 'its paint goes once it is down');
        assert.equal(await p.evaluate(`${stroke(marker.made.id)}.querySelector('image.wb-wet')`), null, 'and the stroke draws vector paint');
        await p.evaluate("document.querySelector('.wb-recovery button').click(); 1");
        assert.ok(await p.waitFor(`${stroke('mk')}?.querySelector('.wb-wet-vector')?.dataset.wbWet === 'painted'`, 10000), 'wet paint is back with the pictures');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('paints brush strokes in wet paint in the PNG', { timeout: 60000 }, async () => {
      const p = await fresh();
      try {
        const picture = await p.evaluate(`window.__openArtifactsWhiteboard.picture('png')`, { timeout: 30000 });
        assert.ok(picture, 'no picture');
        // Vector paint fills a stroke with a few flat shades (one per layer); wet paint varies across it.
        const shades = await p.evaluate(`(async () => {
          const img = new Image();
          img.src = 'data:image/png;base64,${picture}';
          await img.decode();
          const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const d = ctx.getImageData(0, 0, c.width, c.height).data;
          const kinds = { blue: (r, g, b) => b > r + 40 && b > g + 15, purple: (r, g, b) => r > g + 25 && b > g + 25 };
          const out = {};
          for (const [name, is] of Object.entries(kinds)) {
            const inside = i => i >= 0 && i < d.length && is(d[i], d[i + 1], d[i + 2]);
            const values = [];
            for (let y = 3; y < c.height - 3; y++) for (let x = 3; x < c.width - 3; x++) {
              const i = (y * c.width + x) * 4;
              if ([0, -3, 3].every(dy => [0, -3, 3].every(dx => inside(i + (dy * c.width + dx) * 4)))) values.push(0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]);
            }
            out[name] = { count: values.length, levels: new Set(values.map(Math.round)).size };
          }
          return out;
        })()`);
        for (const name of ['blue', 'purple']) {
          assert.ok(shades[name].count > 500, `the ${name} stroke is in the picture: ${JSON.stringify(shades)}`);
          assert.ok(shades[name].levels > 10, `the ${name} stroke is wet paint: ${JSON.stringify(shades)}`);
        }
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });
  describe('whiteboard draw tools: highlighter', { skip: noBrowser }, () => {
    let board, boardUrl;
    const shots = screenshots();
    const tools = '[aria-label="Board tools"]';
    const draw = `document.querySelector('${tools} button[aria-label="Draw"]')`;
    const slot = name => `document.querySelector('.wb-case [data-slot="${name}"]')`;
    const item = id => `document.querySelector('.wb-layer [data-wb-id="${id}"]')`;
    const stored = () => fs.readdirSync(path.join(board, 'db/elements')).map(name => ({ id: name.replace(/\.json$/, ''), ...JSON.parse(fs.readFileSync(path.join(board, 'db/elements', name), 'utf8')) }));
    const highlights = () => stored().filter(el => el.type === 'stroke' && el.brush === 'highlighter');
    const selection = p => p.evaluate('window.__openArtifactsWhiteboard.state().selection');
    const mouse = (p, type, x, y, buttons) => p.cdp('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1 });
    const click = async (p, [x, y]) => {
      await mouse(p, 'mouseMoved', x, y, 0);
      await mouse(p, 'mousePressed', x, y, 1);
      await mouse(p, 'mouseReleased', x, y, 0);
    };
    const drag = async (p, [x0, y0], [x1, y1], steps = 16) => {
      await mouse(p, 'mouseMoved', x0, y0, 0);
      await mouse(p, 'mousePressed', x0, y0, 1);
      for (let i = 1; i <= steps; i++) await mouse(p, 'mouseMoved', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, 1);
      await mouse(p, 'mouseReleased', x1, y1, 0);
    };
    /** The first line of a note's words, as a client rect. */
    const firstLine = (p, id) =>
      p.evaluate(`(() => {
        const walker = document.createTreeWalker(${item(id)}.querySelector('.wb-note-paper'), NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (node.textContent.trim() === '' || node.parentElement.closest('.wb-note-author')) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          const r = range.getClientRects()[0];
          return [r.left, r.top, r.width, r.height];
        }
        return null;
      })()`);
    const fresh = async () => {
      const first = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
      await first.evaluate("localStorage.setItem('open-artifacts-whiteboard-letter-keys', '1'); 1");
      await first.close();
      const p = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
      assert.ok(await p.waitFor(`${item('n1')} !== null && window.__openArtifactsWhiteboard !== undefined`, 10000));
      return p;
    };
    /** Draws a highlight along the first line of a note's words, a little off it and not quite level. */
    const highlightLine = async (p, id) => {
      const [x, y, w, h] = await firstLine(p, id);
      const count = highlights().length;
      await drag(p, [x + 6, y + h * 0.6], [x + w - 6, y + h * 0.7]);
      assert.ok(await until(() => highlights().length === count + 1), 'the highlight is saved');
      return highlights().find(el => el.on?.[0] === id) ?? highlights().at(-1);
    };

    before(async () => {
      board = tmpDir('whiteboard-highlighter');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const elements = {
        n1: { type: 'note', x: -300, y: -140, w: 260, h: 110, color: 'yellow', text: 'Ship it on Friday', tilt: 0 },
        n2: { type: 'note', x: 40, y: -140, w: 260, h: 110, color: 'blue', text: 'Plan the launch', tilt: 0 },
        s1: { type: 'stroke', x: -300, y: 120, points: [0, 0, 200, 0], color: 'ink', width: 4 },
        m1: { type: 'stroke', x: 40, y: 100, points: [0, 0, 200, 0], color: 'blue', width: 8, brush: 'marker' },
        p1: { type: 'stroke', x: 40, y: 160, points: [0, 0, 200, 0], color: 'ink', width: 6, brush: 'pencil' },
        n3: { type: 'note', x: -300, y: 200, w: 260, h: 110, color: 'green', text: 'Read [the plan](#element=n2)', tilt: 0 },
      };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Highlighter', order: Object.keys(elements) }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      ({ url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });

    after(async () => {
      await run?.run(['stop', board]);
    });

    it('takes the see-through marker with U and from the marker\u2019s options', async () => {
      const p = await fresh();
      try {
        await p.press('u');
        assert.ok(await p.waitFor(`document.querySelector('.wb-surface').classList.contains('wb-tool-pen')`, 3000), 'U takes a pen');
        assert.ok(await p.waitFor(`${slot('marker')}?.getAttribute('aria-pressed') === 'true' && ${slot('marker')}.getAttribute('aria-keyshortcuts') === 'U'`, 3000), 'the marker\u2019s place holds it, under U');
        await p.press('u');
        assert.ok(await p.waitFor(`document.querySelector('.wb-surface').classList.contains('wb-tool-select')`, 3000), 'U again puts it down');
        await clickOn(p, draw);
        assert.ok(await p.waitFor(`${slot('marker')}?.getAttribute('aria-pressed') === 'true'`, 3000), 'the Draw button takes it up again');
        await clickOn(p, slot('marker'));
        assert.ok(await p.waitFor(`${slot('marker')}.getAttribute('aria-expanded') === 'true'`, 3000), 'a second press opens its options');
        const toggle = `document.querySelector('.wb-case button[aria-label="See-through marker"]')`;
        assert.ok(await p.waitFor(`${toggle}?.getAttribute('aria-pressed') === 'true'`, 3000), 'the switch shows the see-through marker in hand');
        assert.ok(await p.evaluate(`[...document.querySelectorAll('.wb-case [role="radiogroup"][aria-label="Color"] [role="radio"]')].map(r => r.getAttribute('aria-label')).includes('Yellow')`), 'its light tones');
        await clickOn(p, toggle);
        assert.ok(await p.waitFor(`${toggle}?.getAttribute('aria-pressed') === 'false' && ${slot('marker')}.getAttribute('aria-keyshortcuts') !== 'U'`, 3000), 'pressed again, the opaque marker');
        await clickOn(p, toggle);
        assert.ok(await p.waitFor(`${toggle}?.getAttribute('aria-pressed') === 'true'`, 3000));
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('lays a highlight onto the line of words it was drawn along, on the note it rides', async () => {
      const p = await fresh();
      try {
        await p.press('u');
        assert.ok(await p.waitFor(`document.querySelector('.wb-surface').classList.contains('wb-tool-pen')`, 3000));
        const laid = await highlightLine(p, 'n1');
        const ys = laid.points.filter((_, index) => index % 2 === 1);
        assert.ok(Math.max(...ys) - Math.min(...ys) < 0.01, `level: ${ys.join(', ')}`);
        assert.equal(laid.on?.[0], 'n1', 'it rides the note');
        assert.ok(await p.waitFor(`(() => { const r = ${item(laid.id)}?.getBoundingClientRect(); return r !== undefined && r.width > 0; })()`, 3000), 'it is drawn');
        const out = await run.run(['check', board, '--type', 'whiteboard', '--json']);
        assert.equal(out.code, 0, out.stdout + out.stderr);
        assert.deepEqual(out.json.findings.filter(f => /elements/.test(f.file)), []);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('picks the note under a highlight first, the highlight on a second press, and carries it with the note', async () => {
      const p = await fresh();
      try {
        const laid = highlights().find(el => el.on?.[0] === 'n1');
        assert.ok(laid, 'the highlight drawn before');
        const [x, y, w, h] = await firstLine(p, 'n1');
        const on = [x + w / 2, y + h * 0.53];
        await click(p, on);
        assert.ok(await p.waitFor(`JSON.stringify(window.__openArtifactsWhiteboard.state().selection) === '["n1"]'`, 3000), 'the note');
        await new Promise(done => setTimeout(done, 700));
        await click(p, on);
        assert.ok(await p.waitFor(`JSON.stringify(window.__openArtifactsWhiteboard.state().selection) === ${JSON.stringify(JSON.stringify([laid.id]))}`, 3000), `then the highlight: ${JSON.stringify(await selection(p))}`);
        const note = () => stored().find(el => el.id === 'n1');
        const was = note();
        const box = await p.evaluate(`(() => { const r = ${item('n1')}.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`);
        const grip = [box[0] + 12, box[1] + box[3] - 12];
        await drag(p, grip, [grip[0] + 80, grip[1] + 40], 10);
        assert.ok(await until(() => note().x !== was.x), 'the note moved');
        const moved = () => highlights().find(el => el.id === laid.id);
        const by = () => [moved().x - laid.x - (note().x - was.x), moved().y - laid.y - (note().y - was.y)];
        assert.ok(await until(() => Math.abs(by()[0]) < 0.01 && Math.abs(by()[1]) < 0.01), `it went with the note: ${by()}`);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('offers the line thickness for a highlight, a plain line and a crayon line, not for a marker', async () => {
      const p = await fresh();
      try {
        const button = '[data-wb-bar="selection"] button[aria-label="Line thickness"]';
        const laid = highlights().find(el => el.on?.[0] === 'n1');
        assert.ok(laid, 'the highlight drawn before');
        for (const [id, offered] of [[laid.id, true], ['s1', true], ['m1', false], ['p1', true]]) {
          await p.press('Escape');
          const [x, y] = await p.evaluate(`(() => { const r = ${item(id)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
          await click(p, [x, y]);
          if (id === laid.id) {
            await new Promise(done => setTimeout(done, 700));
            await click(p, [x, y]);
          }
          assert.ok(await p.waitFor(`JSON.stringify(window.__openArtifactsWhiteboard.state().selection) === ${JSON.stringify(JSON.stringify([id]))}`, 3000), `${id} is picked: ${JSON.stringify(await selection(p))}`);
          await new Promise(done => setTimeout(done, 300));
          assert.equal(await p.evaluate(`document.querySelector('${button}') !== null`), offered, `${id}: ${offered ? 'a' : 'no'} Line thickness`);
        }
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('leaves a press on a highlight to the words being typed under it', async () => {
      const p = await fresh();
      try {
        const laid = highlights().find(el => el.on?.[0] === 'n1');
        assert.ok(laid, 'the highlight drawn before');
        const [x, y, w, h] = await firstLine(p, 'n1');
        const on = [x + w / 2, y + h / 2];
        for (const clickCount of [1, 2]) {
          await p.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: on[0], y: on[1], button: 'left', buttons: 1, clickCount });
          await p.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: on[0], y: on[1], button: 'left', buttons: 0, clickCount });
        }
        const typing = `document.activeElement?.closest('${'.wb-layer [data-wb-id="n1"]'}') !== null && document.activeElement?.isContentEditable === true`;
        assert.ok(await p.waitFor(typing, 3000), 'the note\u2019s words are being typed');
        await new Promise(done => setTimeout(done, 600));
        await click(p, [x + w - 4, y + h / 2]);
        await new Promise(done => setTimeout(done, 400));
        assert.ok(await p.evaluate(typing), 'still typing');
        const caret = await p.evaluate(`(() => { const s = getSelection(); return s.rangeCount === 0 ? null : [s.isCollapsed, s.getRangeAt(0).getBoundingClientRect().x]; })()`);
        assert.ok(caret?.[0] === true && Math.abs(caret[1] - (x + w)) < 16, `the caret went to the end of the line: ${JSON.stringify(caret)}`);
        assert.notDeepEqual(await selection(p), [laid.id], 'the highlight is not picked');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('leaves a link under a highlight to be shown and opened', async () => {
      const p = await fresh();
      try {
        const link = `document.querySelector('.wb-layer [data-wb-id="n3"] [data-wb-link]')`;
        const [lx, ly, lw, lh] = await p.evaluate(`(() => { const r = ${link}.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
        const [nx] = await p.evaluate(`(() => { const r = ${item('n3')}.querySelector('.wb-note-paper').getBoundingClientRect(); return [r.x]; })()`);
        await p.press('u');
        assert.ok(await p.waitFor(`document.querySelector('.wb-surface').classList.contains('wb-tool-pen')`, 3000));
        const count = highlights().length;
        await drag(p, [nx + 14, ly + lh * 0.6], [lx + lw - 2, ly + lh * 0.65]);
        assert.ok(await until(() => highlights().length === count + 1), 'the highlight is saved');
        const laid = highlights().at(-1);
        await p.press('u');
        assert.ok(await p.waitFor(`document.querySelector('.wb-surface').classList.contains('wb-tool-select')`, 3000));
        await new Promise(done => setTimeout(done, 400));
        const at = [lx + lw / 2, ly + lh / 2];
        await p.hover(at[0] - 4, at[1]);
        await p.hover(...at);
        assert.ok(await p.waitFor("document.querySelector('[data-wb-link-card]') !== null", 3000), 'the link shows its card through the highlight');
        await click(p, at);
        assert.ok(await p.waitFor("!!document.querySelector('[data-wb-jump-back]')", 4000), 'a click opens the link');
        assert.notDeepEqual(await selection(p), [laid.id], 'the highlight is not picked');
        await p.press('Escape');
        await p.evaluate(`location.hash = '#element=n3'; 1`);
        await new Promise(done => setTimeout(done, 800));
        const [hx, hy] = await p.evaluate(`(() => { const r = ${item(laid.id)}.getBoundingClientRect(); return [r.x + 20, r.y + r.height / 2]; })()`);
        await p.rightClick(hx, hy);
        assert.ok(await p.waitFor(`JSON.stringify(window.__openArtifactsWhiteboard.state().selection) === ${JSON.stringify(JSON.stringify([laid.id]))}`, 3000), `a right-click is for the highlight: ${JSON.stringify(await selection(p))}`);
        await p.press('Escape');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('paints a highlight under the words of a note of another color, on light and dark boards', async () => {
      const p = await fresh();
      try {
        await p.press('u');
        assert.ok(await p.waitFor(`document.querySelector('.wb-surface').classList.contains('wb-tool-pen')`, 3000));
        await highlightLine(p, 'n2');
        const fills = id => `[...(${item(id)}?.querySelectorAll('.wb-underlay path') ?? [])].map(path => path.getAttribute('fill'))`;
        assert.ok(await p.waitFor(`${fills('n2')}.length === 1 && ${fills('n2')}[0] === '#fff'`, 3000), 'a white patch on the blue note');
        assert.deepEqual(await p.evaluate(fills('n1')), [], 'none on the yellow note under its own yellow');
        await shots(p, 'highlighter-light.png');
        await p.evaluate("document.documentElement.dataset.theme = 'dark'; 1");
        assert.ok(await p.waitFor(`${fills('n1')}[0] === '#fff' && ${fills('n2')}[0] === '#ffe45c'`, 3000), 'on a dark board: white under its own color, the highlight under another');
        await shots(p, 'highlighter-dark.png');
        await p.evaluate("delete document.documentElement.dataset.theme; 1");
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('rubs a highlight on a note out with the eraser and leaves the note', async () => {
      const p = await fresh();
      try {
        const onNote = () => highlights().filter(el => el.on?.[0] === 'n2');
        const [laid] = onNote();
        assert.ok(laid, 'the highlight drawn before');
        const [x, y, w, h] = await p.evaluate(`(() => { const r = ${item(laid.id)}.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
        await p.press('w');
        assert.ok(await p.waitFor(`${slot('eraser')}?.getAttribute('aria-pressed') === 'true'`, 3000), 'W takes the eraser');
        const count = highlights().length;
        await drag(p, [x + w / 2, y - 20], [x + w / 2, y + h + 20], 10);
        assert.ok(await until(() => highlights().length === count + 1), `cut in two: ${highlights().length - count + 1}`);
        assert.ok(stored().some(el => el.id === 'n2' && el.type === 'note'), 'the note stays');
        await p.press('w');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });

  describe('whiteboard draw tools: paint on drawings', { skip: noBrowser }, () => {
    let board, boardUrl;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const item = id => `document.querySelector('.wb-layer [data-wb-id="${id}"]')`;
    const tray = '.wb-brush-tray';
    const slot = name => `document.querySelector('${tray} [data-slot="${name}"]')`;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 240" stroke="currentColor" fill="none" stroke-width="3">'
      + '<g id="sky"><rect width="400" height="120" fill="#bfdbfe"/></g>'
      + '<g id="hill"><path d="M0 240 L0 140 Q200 40 400 140 L400 240 Z" fill="#16a34a"/></g>'
      + '<g id="sun"><circle cx="300" cy="70" r="30" fill="#facc15"/></g></svg>';
    const paintDocs = () => {
      const dir = path.join(board, 'db/paint');
      return fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => name.startsWith('d1~')).map(name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))) : [];
    };
    const paint = () => Object.assign({}, ...paintDocs());
    const strokes = () => Object.values(paint().brushed ?? {});
    const stored = () => JSON.parse(fs.readFileSync(path.join(board, 'db/elements/d1.json'), 'utf8'));
    const mouse = (p, type, x, y, buttons) => p.cdp('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1 });
    const tap = async (p, [x, y]) => {
      await mouse(p, 'mouseMoved', x, y, 0);
      await mouse(p, 'mousePressed', x, y, 1);
      await mouse(p, 'mouseReleased', x, y, 0);
    };
    const drag = async (p, [x0, y0], [x1, y1], steps = 16) => {
      await mouse(p, 'mouseMoved', x0, y0, 0);
      await mouse(p, 'mousePressed', x0, y0, 1);
      for (let i = 1; i <= steps; i++) await mouse(p, 'mouseMoved', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, 1);
      await mouse(p, 'mouseReleased', x1, y1, 0);
    };
    const box = p => p.evaluate(`(() => { const r = ${item('d1')}.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
    const at = ([x, y, w, h], u, v) => [x + w * u, y + h * v];
    const fresh = async () => {
      fs.rmSync(path.join(board, 'db/paint'), { recursive: true, force: true });
      const first = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
      await first.evaluate("localStorage.setItem('open-artifacts-whiteboard-letter-keys', '1'); 1");
      await first.close();
      const p = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
      assert.ok(await p.waitFor(`${item('d1')} !== null && window.__openArtifactsWhiteboard !== undefined`, 10000));
      return p;
    };
    /** Selects the drawing and opens it for drawing from the selection bar. */
    const openDrawing = async p => {
      const rect = await box(p);
      await tap(p, at(rect, 0.2, 0.2));
      assert.ok(await p.waitFor(`document.querySelector('[data-testid="wb-brush"]') !== null`, 5000), 'the selection bar offers Draw');
      assert.equal(await p.evaluate(`document.querySelector('[data-testid="wb-brush"]').getAttribute('aria-label')`), 'Draw on this drawing');
      await clickOn(p, `document.querySelector('[data-testid="wb-brush"]')`);
      assert.ok(await p.waitFor(`document.querySelector('${tray}') !== null`, 5000), 'the tray shows');
      return rect;
    };

    before(async () => {
      board = tmpDir('whiteboard-paint-on-drawings');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      const elements = {
        d1: { type: 'image', x: -200, y: -120, w: 400, h: 240, style: 'comic', src: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') },
        s1: { type: 'stroke', x: -260, y: 0, points: [0, 0, 520, 0], color: 'ink', width: 4 },
        a1: { type: 'arrow', from: [-260, 60], to: [260, 60], head: 'end', dash: true, flow: true, color: 'ink' },
        s2: { type: 'stroke', x: -260, y: 260, points: [0, 0, 200, 0], color: 'ink', width: 4 },
      };
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Paint on drawings', order: Object.keys(elements) }));
      for (const [id, el] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(el));
      ({ url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']));
    });

    after(async () => {
      await run?.run(['stop', board]);
    });

    it('opens a drawing from the selection bar, keeps a crayon stroke in its own document and leaves when pressed outside', async () => {
      const p = await fresh();
      try {
        const rect = await openDrawing(p);
        assert.deepEqual(await p.evaluate(`[...document.querySelectorAll('${tray} [data-slot]')].map(b => b.getAttribute('aria-label'))`), ['Pen', 'Crayon', 'Marker', 'Eraser']);
        assert.equal(await p.evaluate(`${slot('fill')}.getAttribute('aria-pressed')`), 'true', 'the marker is in hand at first');
        assert.ok(await p.evaluate(`[...document.querySelectorAll('${tray} [role="radiogroup"][aria-label="Color"] [role="radio"]')].map(r => r.getAttribute('aria-label')).includes('Green')`), 'the drawing\u2019s own colors');
        assert.equal(await p.evaluate(`document.querySelector('.wb-brush-frame-label')?.textContent`), 'Edits');
        await clickOn(p, slot('pencil'));
        await drag(p, at(rect, 0.15, 0.6), at(rect, 0.7, 0.75));
        assert.ok(await until(() => strokes().length === 1), 'the stroke is saved');
        const [laid] = strokes();
        assert.equal(laid.tool, 'pencil');
        assert.equal(laid.style, 'comic');
        assert.ok(laid.color.startsWith('#') && laid.color.length === 7, `a color of the drawing: ${laid.color}`);
        const element = stored();
        assert.equal(element.brushed, undefined, 'the strokes are not on the element\u2019s own document');
        assert.ok(element.paint && Object.keys(element.paint).length > 0, 'it names its paint document');
        assert.equal(element.edits?.[0]?.did, 'drew', 'the summary of its edits');
        assert.ok(await p.waitFor(`document.getElementById('d1-edits')?.textContent === 'Edits: 1 stroke. At the bottom.'`, 3000), 'a screen reader hears the edits');
        await tap(p, [rect[0] + rect[2] + 120, rect[1] + rect[3] + 60]);
        assert.ok(await p.waitFor(`document.querySelector('${tray}') === null && document.querySelector('.wb-surface').classList.contains('wb-tool-select')`, 3000), 'pressing outside ends drawing');
        assert.deepEqual(await p.evaluate('window.__openArtifactsWhiteboard.state().selection'), ['d1']);
        await p.press('z', mod);
        assert.ok(await until(() => strokes().length === 0), 'undo takes the stroke away');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('paints a fine line on a drawing and keeps its texture through a reload and a PNG', { timeout: 60000 }, async t => {
      const root = tmpDir('whiteboard-pen-texture');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(root, sub), { recursive: true });
      const drawing = { type: 'image', x: -200, y: -120, w: 400, h: 240, style: 'watercolor', src: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') };
      fs.writeFileSync(path.join(root, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Pen texture', order: ['d1'] }));
      fs.writeFileSync(path.join(root, 'db/elements/d1.json'), JSON.stringify(drawing));
      // The other tests in this group share a server. Stop only this one.
      const env = { OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('whiteboard-pen-server') };
      const { url } = await run.json(['open', root, '--type', 'whiteboard', '--json'], { env });
      t.after(() => run.run(['stop'], { env }));
      const p = await browser.load(url + '?open_artifacts_bench=1', { ready });
      const ink = "document.querySelector('#wb-d1 .wb-brushed image.wb-wet')";
      const png = () => p.evaluate("window.__openArtifactsWhiteboard.picture('png')", { timeout: 20000 });
      try {
        assert.ok(await p.waitFor(`${item('d1')} && window.__openArtifactsWhiteboard !== undefined`, 10000));
        const plain = await png();
        const rect = await openDrawing(p);
        await clickOn(p, slot('line'));
        await drag(p, at(rect, 0.16, 0.68), at(rect, 0.86, 0.68));
        assert.ok(await p.waitFor(ink + "?.getAttribute('href')?.startsWith('blob:')", 10000), 'the pen laid down a textured stroke');
        const folder = path.join(root, 'db/paint');
        assert.ok(await until(() => fs.existsSync(folder) && fs.readdirSync(folder).some(file => {
          const data = JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'));
          return Object.values(data.brushed ?? {}).some(part => part.tool === 'line' && part.style === 'watercolor');
        }), 5000));
        await p.press('Escape');
        const edited = await png();
        assert.ok(edited.length > 1000 && edited !== plain, 'the PNG includes the stroke');
        const origin = await p.evaluate('performance.timeOrigin');
        await p.cdp('Page.reload', {});
        assert.ok(await p.waitFor(`performance.timeOrigin !== ${origin} && ${ink} && window.__openArtifactsWhiteboard !== undefined`, 10000));
        assert.equal((await png()) === edited, true, 'the saved paint renders the same PNG');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('previews a mark on the drawing before release and discards it on Escape', async () => {
      const p = await fresh();
      try {
        const rect = await openDrawing(p);
        await clickOn(p, slot('line'));
        const end = at(rect, 0.8, 0.7);
        await mouse(p, 'mousePressed', ...at(rect, 0.2, 0.7), 1);
        await mouse(p, 'mouseMoved', ...end, 1);
        const line = "document.querySelector('#wb-d1 .wb-brushed .wb-edit-line')";
        assert.ok(await p.waitFor(line + "?.getAttribute('d')?.includes('L')", 3000), 'the line follows the pointer before release');
        assert.equal(strokes().length, 0);
        await p.press('Escape');
        await mouse(p, 'mouseReleased', ...end, 0);
        assert.ok(await p.waitFor(line + ' === null', 3000), 'the preview is gone');
        assert.equal(strokes().length, 0, 'the cancelled mark was never written');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('recolors a shape with a tap of the marker and from the list of shapes', async () => {
      const p = await fresh();
      try {
        const rect = await openDrawing(p);
        await tap(p, at(rect, 0.75, 0.29));
        assert.ok(await until(() => Object.keys(paint().recolored ?? {}).length === 1), 'a tap recolors the sun');
        const [change] = Object.values(paint().recolored);
        const [before, now] = change.split(' ');
        assert.equal(before, '#facc15', 'the sun\u2019s own yellow is kept');
        assert.ok(now.startsWith('#') && now !== before, `its new fill: ${now}`);
        await p.evaluate(`document.querySelector('[data-testid="wb-brush-shapes"]').focus(); 1`);
        assert.ok(await p.waitFor(`document.querySelector('[data-testid="wb-brush-shapes"] [aria-selected="true"]')?.textContent.startsWith('Shape in ')`, 3000), 'the list names the shapes by layer');
        assert.ok(await p.waitFor(`document.querySelector('.wb-brush-frame-label')?.textContent.includes('arrow keys')`, 3000), 'the frame says what the keys do');
        const picked = `document.querySelector('[data-testid="wb-brush-shapes"] [aria-selected="true"]').textContent`;
        await p.press('Home');
        for (let i = 0; i < 5 && (await p.evaluate(picked)).endsWith(', Green'); i++) await p.press('ArrowDown');
        assert.ok(!(await p.evaluate(picked)).endsWith(', Green'), 'a shape in another color');
        await p.press('Enter');
        assert.ok(await until(() => Object.keys(paint().recolored ?? {}).length === 2), 'Enter recolors the shape picked');
        await p.press('z', mod);
        assert.ok(await until(() => Object.keys(paint().recolored ?? {}).length === 1), 'undo puts its color back');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('takes the eraser with W, clears the edits, and ends drawing on another pen key', async () => {
      const p = await fresh();
      try {
        const rect = await openDrawing(p);
        await clickOn(p, slot('line'));
        await drag(p, at(rect, 0.2, 0.5), at(rect, 0.8, 0.5));
        assert.ok(await until(() => strokes().length === 1));
        await p.evaluate(`${slot('line')}.focus(); 1`);
        await p.press('w');
        assert.ok(await p.waitFor(`${slot('away')}.getAttribute('aria-pressed') === 'true' && document.activeElement === ${slot('away')}`, 3000), 'W takes the tray\u2019s eraser, and the focus in the tray goes with it');
        await drag(p, at(rect, 0.5, 0.3), at(rect, 0.5, 0.7));
        assert.ok(await until(() => strokes().some(s => s.tool === 'away')), 'the eraser stroke is kept');
        assert.ok(await p.waitFor(`!document.querySelector('[data-testid="wb-brush-clear"]').disabled`, 3000));
        await clickOn(p, `document.querySelector('[data-testid="wb-brush-clear"]')`);
        assert.ok(await until(() => strokes().length === 0), 'Clear edits takes them all');
        await p.press('p');
        assert.ok(await p.waitFor(`document.querySelector('${tray}') === null && document.querySelector('.wb-case') !== null`, 3000), 'P ends drawing and takes the pen');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('hides and shows a drawing\u2019s edits from its Layers menu', async () => {
      const p = await fresh();
      try {
        const rect = await openDrawing(p);
        await clickOn(p, slot('pencil'));
        await drag(p, at(rect, 0.15, 0.6), at(rect, 0.7, 0.75));
        assert.ok(await until(() => strokes().length === 1));
        await tap(p, [rect[0] + rect[2] + 120, rect[1] + rect[3] + 60]);
        assert.ok(await p.waitFor(`document.querySelector('[data-wb-layers]') !== null`, 3000), 'the drawing is selected again, with its layers');
        await clickOn(p, `document.querySelector('[data-wb-layers]')`);
        const rows = `[...document.querySelectorAll('[role="menu"] [role="menuitem"], [role="menu"] [role="menuitemradio"], [role="menu"] [role="menuitemcheckbox"]')]`;
        assert.ok(await p.waitFor(`${rows}.some(r => r.textContent.trim() === 'Hide edits')`, 3000), 'the menu offers Hide edits');
        assert.equal(await p.evaluate(`${rows}[0].textContent.trim()`), 'Edits');
        await clickOn(p, `${rows}.find(r => r.textContent.trim() === 'Hide edits')`);
        assert.ok(await until(() => paint().brushedOff === true), 'the edits are hidden');
        assert.ok(await p.waitFor(`document.querySelector('#wb-d1 .wb-brushed') === null`, 3000), 'and not drawn');
        await clickOn(p, `document.querySelector('[data-wb-layers]')`);
        await clickOn(p, `${rows}.find(r => r.textContent.trim() === 'Show edits')`);
        assert.ok(await until(() => paint().brushedOff === undefined), 'shown again');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('opens a picked layer with P, keeps its strokes on the layer under the ones above, and rubs out that layer alone', async () => {
      const p = await fresh();
      try {
        const rect = await box(p);
        await tap(p, at(rect, 0.2, 0.2));
        await p.clickTimes(...at(rect, 0.25, 0.85), 2);
        assert.ok(await p.waitFor("document.querySelector('[data-wb-layer-frame]') !== null", 3000), 'the hill is picked');
        await p.press('p');
        assert.ok(await p.waitFor(`document.querySelector('${tray}') !== null`, 3000), 'P opens the picked layer for drawing');
        assert.equal(await p.evaluate(`document.querySelector('.wb-brush-frame-label')?.textContent`), 'Edits on hill');
        assert.equal(await p.evaluate(`document.activeElement?.closest('${tray}') ?? null`), null, 'the focus stays where it was');
        const sizeNow = `document.querySelector('[data-testid="wb-brush-size"] [aria-checked="true"]')?.getAttribute('aria-label')`;
        const before = await p.evaluate(sizeNow);
        await p.press(']');
        assert.ok(await p.waitFor(`${sizeNow} !== ${JSON.stringify(before)}`, 3000), '] takes a thicker size');
        await clickOn(p, slot('pencil'));
        await drag(p, at(rect, 0.62, 0.05), at(rect, 0.88, 0.9));
        assert.ok(await until(() => strokes().some(s => s.tool === 'pencil' && s.layer === 'hill')), 'the stroke is kept on the hill');
        assert.ok(await p.waitFor(`document.querySelector('#wb-d1 [data-wb-edits-layer="hill"]')?.getAttribute('mask')?.startsWith('url(#wb-cover-') === true`, 5000), 'the sun above covers it');
        await clickOn(p, slot('away'));
        await drag(p, at(rect, 0.6, 0.85), at(rect, 0.95, 0.85));
        assert.ok(await until(() => strokes().some(s => s.tool === 'away' && s.layer === 'hill')), 'the eraser stroke is kept on the hill');
        assert.ok(await p.waitFor(`document.querySelectorAll('#wb-d1 .wb-under').length === 1`, 5000), 'the rest of the drawing shows where the hill was rubbed out');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('keeps the paint and the erased area in a cropped drawing in the board file and on the clipboard', async () => {
      const p = await fresh();
      try {
        const bench = 'window.__openArtifactsWhiteboard';
        // Three horizontal strokes from x=120 to x=280 in the drawing's units.
        const stroke = (tool, y) => ({
          tool, style: 'comic', size: 1, color: '#000000', unit: 0.5, zoom: 1, seed: 1,
          points: `${(120 * 20).toString(36)},${(y * 20).toString(36)},0,0 ${(160 * 20).toString(36)},0,0,a`,
        });
        const image = {
          type: 'image', id: 'painted', x: -200, y: -120, w: 400, h: 240, turn: 30, style: 'comic',
          src: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'),
          crop: { zoom: 2, x: 0.5, y: 0.5 },
          brushed: { '000000000001': stroke('line', 96), '000000000002': stroke('away', 144), '000000000003': { ...stroke('line', 84), color: '#ffffff' } },
        };
        assert.equal(await p.evaluate(`${bench}.show([${JSON.stringify(image)}])`), 1);
        assert.ok(await p.waitFor(`${item('painted')} !== null`, 5000));
        await p.evaluate(`navigator.clipboard.write = async ([item]) => { window.copiedDrawing = await item.getType('image/png'); };
          document.querySelector('[data-testid="board-surface"]').focus(); 1`);
        await p.press('a', mod);
        assert.ok(await p.waitFor(`${bench}.state().selection.includes('painted')`, 3000));
        await p.press('c', { ...mod, commands: ['copy'] });
        assert.ok(await p.waitFor('window.copiedDrawing instanceof Blob', 8000), 'the copy includes a PNG');
        const result = await p.evaluate(`(async () => {
          const [picture] = JSON.parse(await ${bench}.boardFile()).items;
          const img = new Image();
          img.src = picture.src;
          await img.decode();
          const inspect = source => {
            const ctx = Object.assign(document.createElement('canvas'), { width: 800, height: 480 }).getContext('2d');
            ctx.drawImage(source, 0, 0, 800, 480);
            const at = y => ctx.getImageData(240, y, 1, 1).data;
            return { sky: at(72)[3], white: [...at(96)], line: [...at(144)], cut: at(336)[3] };
          };
          return { turn: picture.turn, file: inspect(img), clipboard: inspect(await createImageBitmap(window.copiedDrawing)) };
        })()`, { timeout: 30000 });
        assert.equal(result.turn, 30, 'the board file keeps rotation separate from the image pixels');
        const expected = { sky: 255, white: [255, 255, 255, 255], line: [0, 0, 0, 255], cut: 0 };
        assert.deepEqual(result.file, expected, 'the embedded image includes both edits');
        assert.deepEqual(result.clipboard, expected, 'copying the drawing alone includes both edits');
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });

    it('edges lines over a styled drawing with the paper on a dark board only', async () => {
      const p = await fresh();
      try {
        assert.equal(await p.evaluate(`document.querySelectorAll('.wb-line-edge').length`), 0, 'none on a light board');
        await p.evaluate(`document.documentElement.dataset.theme = 'dark'; 1`);
        assert.ok(await p.waitFor(`document.querySelectorAll('.wb-layer .wb-line-edge').length === 2`, 3000), 'the stroke and the arrow over the drawing');
        assert.equal(await p.evaluate("document.querySelectorAll('#wb-a1 .wb-arrow-flow').length"), 2, 'the edge follows the flowing dashes');
        const rect = await box(p);
        await p.press('p');
        assert.ok(await p.waitFor(`document.querySelector('.wb-case') !== null`, 3000), 'the pen is in hand');
        await mouse(p, 'mouseMoved', ...at(rect, 0.3, 0.3), 0);
        await mouse(p, 'mousePressed', ...at(rect, 0.3, 0.3), 1);
        for (let i = 1; i <= 6; i++) await mouse(p, 'mouseMoved', ...at(rect, 0.3 + i * 0.05, 0.3), 1);
        assert.ok(await p.waitFor(`document.querySelector('.wb-sel-marks .wb-line-edge')?.getAttribute('d')?.length > 0`, 3000), 'the line being drawn has one too');
        await mouse(p, 'mouseReleased', ...at(rect, 0.6, 0.3), 0);
        assert.equal(await p.evaluate(`document.querySelector('#wb-s2 .wb-line-edge')`), null, 'not the stroke beside it');
        assert.equal(await p.evaluate(`getComputedStyle(document.querySelector('.wb-line-edge')).stroke !== 'none'`), true);
        assert.deepEqual(p.problems, []);
      } finally { await p.close(); }
    });
  });
  /**
   * Drawing on the board in comment mode with the shared annotation tools, with real pointer and key events: the
   * toolbar in the board's tools' place, the marks, the composer, what is stored (marks in board units naming the
   * board's items, the picture), the pins, posted marks shown again and following an item moved in its file, leaving
   * with marks, a picture that cannot be taken, what the agent is sent, and marks drawn at 10%, 100% and 400%, panned
   * and on a sharper screen. With E2E_SHOTS set to a folder, it saves screenshots of what it sees there.
   */
  describe('whiteboard comment marks', { skip: noBrowser }, () => {
    const TOOLS = `document.querySelector('[data-annotate-toolbar]')?.shadowRoot`;
    /** Everything matching a selector in the page, inside open shadow roots too. */
    const deep = sel => `((sel) => { const out = []; const walk = r => { for (const el of r.querySelectorAll('*')) { if (el.matches(sel)) out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(document); return out; })(${JSON.stringify(sel)})`;
    const named = (label, sel = 'button') => `${deep(sel)}.find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)})`;
    const toolNames = `[...(${TOOLS}?.querySelectorAll('button') ?? [])].map(b => b.getAttribute('aria-label') || b.textContent.trim())`;
    const toolPressed = `[...(${TOOLS}?.querySelectorAll('[data-annotate-tools] button[aria-pressed="true"]') ?? [])].map(b => (b.dataset.annotateMenu ? b.getAttribute('aria-description') : b.getAttribute('aria-label'))).join()`;
    const toolButton = label => `[...(${TOOLS}?.querySelectorAll('button') ?? [])].find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)})`;
    const commenting = `!!document.querySelector('.wb-surface.wb-commenting')`;
    const boardTools = `document.querySelector('[aria-label="Board tools"]')`;
    const boardPressed = `${boardTools}?.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label') ?? ''`;
    const composerField = `${deep('[data-comment-layer]')}.flatMap(l => [...(l.shadowRoot?.querySelectorAll('textarea') ?? [])]).find(t => t.closest('[data-comment-marks-line]') === null)`;
    const markButton = `${deep('[data-comment-mark]')}[0]?.textContent.trim()`;
    const shots = process.env.E2E_SHOTS;
    const elements = {
      n1: { type: 'note', x: 0, y: 200, w: 200, h: 160, color: 'yellow', text: 'Ship it', tilt: 0 },
      box: { type: 'shape', kind: 'rect', x: 400, y: 200, w: 200, h: 120, color: 'blue', text: 'Box' },
      a1: { type: 'arrow', from: 'n1', to: 'box', head: 'end', dash: false, color: 'ink' },
      s1: { type: 'container', x: 0, y: 600, w: 700, h: 300, text: 'Later' },
      n2: { type: 'note', x: 40, y: 680, w: 160, h: 120, color: 'green', text: 'Maybe', tilt: 0 },
      far: { type: 'note', x: 6000, y: 3000, w: 200, h: 160, color: 'pink', text: 'Far away', tilt: 0 },
    };
    let board, p, mac;

    before(async () => {
      board = tmpDir('whiteboard-marks');
      for (const sub of ['db/elements', 'db/board']) fs.mkdirSync(path.join(board, sub), { recursive: true });
      fs.writeFileSync(path.join(board, 'db/board/meta.json'), JSON.stringify({ v: 1, title: 'Marks', order: Object.keys(elements) }));
      for (const [id, element] of Object.entries(elements)) fs.writeFileSync(path.join(board, 'db/elements', id + '.json'), JSON.stringify(element));
      const { url: boardUrl } = await run.json(['open', board, '--type', 'whiteboard', '--json']);
      p = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
      // Letter keys on, so a board tool's key can be pressed in comment mode.
      await p.evaluate(`localStorage.setItem('open-artifacts-whiteboard-letter-keys', '1'); 1`);
      await p.close();
      p = await browser.load(boardUrl + '?open_artifacts_bench=1', { ready });
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      assert.ok(await p.waitFor(`!!document.querySelector('.wb-elements [data-wb-id="box"]') && !!window.__openArtifactsWhiteboard`, 10000));
      mac = await p.evaluate("navigator.platform.includes('Mac')");
      await camera(-100, -100, 1);
    });
    after(async () => {
      await p?.close();
      await run.run(['stop', board]);
    });

    const threads = () => {
      const file = path.join(board, 'comments.json');
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).threads : [];
    };
    const threadWith = text => threads().find(t => t.messages.some(m => m.text === text));
    async function camera(x, y, zoom) {
      // A window that changed width reaches the board at its next resize observation, and the board then keeps the
      // middle of the view where it was: a camera set before that moves by half the change (a press measured from it
      // lands elsewhere). An observer made now is called after the board's, so once it is called the board has the size.
      const sized = `new Promise(done => { const o = new ResizeObserver(() => { o.disconnect(); done(true); }); o.observe(document.querySelector('.wb-surface')); setTimeout(() => done(false), 3000); })`;
      assert.ok(await p.evaluate(sized), 'the board took no resize observation');
      // Set again until it holds: a board just opened may still be settling its first view.
      const holds = `(() => { const c = window.__openArtifactsWhiteboard.state().camera; return c.x === ${x} && c.y === ${y} && c.zoom === ${zoom}; })()`;
      for (let n = 0; n < 10; n++) {
        await p.evaluate(`window.__openArtifactsWhiteboard.setCamera({ x: ${x}, y: ${y}, zoom: ${zoom} }); 1`);
        if (await p.waitFor(holds, 300)) return;
      }
      assert.fail(`the camera did not move: ${JSON.stringify(await p.evaluate('window.__openArtifactsWhiteboard.state().camera'))}`);
    }
    /** A board point in the window. */
    const onBoard = (x, y) => p.evaluate(`(() => { const c = window.__openArtifactsWhiteboard.state().camera; const r = document.querySelector('.wb-surface').getBoundingClientRect(); return [r.left + (${x} - c.x) * c.zoom, r.top + (${y} - c.y) * c.zoom]; })()`);
    /** A window point on the board. */
    const toBoard = ([x, y]) => p.evaluate(`(() => { const c = window.__openArtifactsWhiteboard.state().camera; const r = document.querySelector('.wb-surface').getBoundingClientRect(); return [(${x} - r.left) / c.zoom + c.x, (${y} - r.top) / c.zoom + c.y]; })()`);
    const centre = el => p.evaluate(`(() => { const r = (${el}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    const clickOn = async el => {
      assert.ok(await p.waitFor(`!!(${el})`, 4000), `nothing to click: ${el.slice(0, 160)}`);
      // Where it rests (a bar may still be sliding into place).
      let at = await centre(el);
      for (let n = 0; n < 20; n++) {
        await new Promise(resolve => setTimeout(resolve, 50));
        const now = await centre(el);
        if (now[0] === at[0] && now[1] === at[1]) break;
        at = now;
      }
      await p.click(...at);
    };
    /** A pointer drag in small steps, as a mouse moves; `shift` held throughout. */
    const drag = async (from, to, { shift = false } = {}) => {
      const modifiers = shift ? 8 : 0;
      await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0], y: from[1], modifiers });
      await p.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: from[0], y: from[1], button: 'left', buttons: 1, clickCount: 1, modifiers });
      for (let n = 1; n <= 8; n++) {
        await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0] + (to[0] - from[0]) * n / 8, y: from[1] + (to[1] - from[1]) * n / 8, button: 'left', buttons: 1, modifiers });
      }
      await p.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to[0], y: to[1], button: 'left', buttons: 0, clickCount: 1, modifiers });
    };
    const dragOnBoard = async (from, to, options) => drag(await onBoard(...from), await onBoard(...to), options);
    /**
     * Whether a canvas of the marks (the ones being drawn, or posted marks shown again) shows the mark colour (#e03131)
     * within a few pixels of a board point.
     */
    const inkAt = async (x, y) => {
      const [cx, cy] = await onBoard(x, y);
      return p.evaluate(`(() => {
        for (const canvas of ${deep('canvas')}) {
          if (!canvas.closest('.wb-annotate-layer, [data-comment-marks]')) continue;
          const r = canvas.getBoundingClientRect();
          if (!r.width || ${cx} < r.left || ${cx} > r.right || ${cy} < r.top || ${cy} > r.bottom) continue;
          const fx = canvas.width / r.width, fy = canvas.height / r.height;
          const px = Math.round((${cx} - r.left) * fx), py = Math.round((${cy} - r.top) * fy), reach = Math.ceil(4 * fx);
          const d = canvas.getContext('2d').getImageData(Math.max(0, px - reach), Math.max(0, py - reach), reach * 2 + 1, reach * 2 + 1).data;
          for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128 && d[i] > 180 && d[i + 1] < 110 && d[i + 2] < 110) return true;
        }
        return false;
      })()`);
    };
    const key = (k, options) => p.press(k, options);
    const undo = () => key('z', { meta: mac, ctrl: !mac });
    const redo = () => key('z', { meta: mac, ctrl: !mac, shift: true });
    const near = (actual, expected, slack = 4) => assert.ok(Math.abs(actual - expected) <= slack, `${actual} is not within ${slack} of ${expected}`);
    const shot = async name => { if (shots) await p.screenshot(path.join(shots, name + '.png')); };
    /** Comment mode on with the board's Comment button, or off with the toolbar's Close. */
    const setComments = async on => {
      if ((await p.evaluate(commenting)) === on) return;
      const button = `[...(${boardTools}?.querySelectorAll('button[aria-label=Comment]') ?? [])].find(b => b.checkVisibility({ visibilityProperty: true }) && b.getBoundingClientRect().width > 0)`;
      // The board's Comment button, or its key when a narrow board folds the button away.
      if (!on) await clickOn(toolButton('Close'));
      else if (await p.evaluate(`!!${button}`)) await clickOn(button);
      else {
        await p.evaluate(`document.querySelector('.wb-surface').focus(); 1`);
        await key('c');
      }
      if (!await p.waitFor(on ? `${commenting} && !!${TOOLS}` : `!${commenting}`, 5000)) {
        await shot('fail-comments-' + on);
        assert.fail(`comment mode did not turn ${on ? 'on' : 'off'}`);
      }
    };
    /**
     * Closes the open comment card with its close button, and goes back to the tools. `n`: a thread just posted. The
     * board opens its card once the post's answer is back, a moment after `comments.json` has the thread: its card is
     * waited for and closed, so it does not open over the next case's drawing.
     */
    const closeCard = async n => {
      const close = `${deep('button')}.find(b => b.getAttribute('aria-label') === 'Close' && b.getRootNode() !== ${TOOLS})`;
      if (n !== undefined && !await p.waitFor(`${deep('[data-comment-card]')}.some(card => /#${n}(?!\\d)/.test(card.textContent))`, 6000)) {
        await shot(`fail-card-${n}`);
        assert.fail(`the card of #${n} did not open after its post`);
      }
      if (await p.evaluate(`!!${close}`)) await clickOn(close);
      assert.ok(await p.waitFor(`!${close}`, 3000), 'the card stayed open');
      await setComments(true);
      await clickOn(toolButton('Comment'));
    };
    /**
     * The view and the tools as each case below expects them, whatever the case before left: the camera at (-100, -100)
     * and 100%, no toolbar menu open, comment mode on with the Comment tool.
     */
    const atRest = async () => {
      await camera(-100, -100, 1);
      const menuOpen = `${deep('[role="menu"]')}.some(menu => menu.getBoundingClientRect().height > 0)`;
      if (await p.evaluate(menuOpen)) {
        await key('Escape');
        assert.ok(await p.waitFor(`!${menuOpen}`, 3000), 'a toolbar menu stayed open');
      }
      await setComments(true);
    };
    /** Fails unless a press at the board point reaches the board, not a pin, a card, a menu or the toolbar. */
    const clearAt = async (x, y) => assertClearStart(p, await onBoard(x, y));
    const pin = n => `${deep('[data-comment-number]')}.find(el => el.getAttribute('data-comment-number') === '${n}')`;
    const picture = message => readPng(fs.readFileSync(path.join(board, '_comments', message.id, message.annotation.picture.file)));

    it('takes the board tools\' place, takes the tool keys, and gives back the board tool that was in hand', async () => {
      await p.evaluate(`document.querySelector('.wb-surface').focus(); 1`);
      await key('h');
      assert.ok(await p.waitFor(`(${boardPressed}).startsWith('Hand')`, 3000), `the hand is not in hand: ${await p.evaluate(boardPressed)}`);
      await setComments(true);
      assert.equal(await p.evaluate(`!!${boardTools}`), false, 'the board tools show beside the annotation tools');
      const names = await p.evaluate(toolNames);
      for (const name of ['Comment', 'Pen', 'Shapes', 'Text', 'Close']) assert.ok(names.includes(name), `${name} missing from ${names}`);
      for (const name of ['Undo', 'Write comment']) assert.equal(names.includes(name), false, `${name} shows before anything is drawn`);
      assert.equal(await p.evaluate(toolPressed), 'Comment');
      await shot('toolbar-resting-light');
      await key('p');
      assert.equal(await p.evaluate(toolPressed), 'Pen');
      await key('p');
      assert.equal(await p.evaluate(toolPressed), 'Comment', 'P again puts the pen down');
      await key('r');
      assert.equal(await p.evaluate(toolPressed), 'Rectangle');
      await key('a');
      assert.equal(await p.evaluate(toolPressed), 'Arrow');
      await key('v');
      assert.equal(await p.evaluate(toolPressed), 'Comment');
      // With nothing drawn or selected, Escape ends comment mode, and the hand is back.
      await key('Escape');
      assert.ok(await p.waitFor(`!${commenting} && !!${boardTools}`, 4000), 'Escape left comment mode on');
      assert.ok((await p.evaluate(boardPressed)).startsWith('Hand'), `the board tool is now ${await p.evaluate(boardPressed)}`);
      await key('v');
      // At a narrow window the toolbar fits, over the board and clear of the zoom bar.
      const fits = `(() => { const r = ${TOOLS}.querySelector('[data-annotate-tools]').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.top > innerHeight / 2; })()`;
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 420, height: 760, deviceScaleFactor: 1, mobile: false });
      try {
        await setComments(true);
        assert.ok(await p.waitFor(fits, 4000), 'the toolbar does not fit a narrow window');
        await shot('toolbar-resting-narrow-light');
        await p.evaluate(`document.documentElement.dataset.theme = 'dark'; 1`);
        await shot('toolbar-resting-narrow-dark');
        await p.evaluate(`delete document.documentElement.dataset.theme; 1`);
      } finally {
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      }
      assert.ok(await p.waitFor(fits, 4000));
      await camera(-100, -100, 1);
    });

    it('draws a box round an item and an arrow to it, selects, undoes, moves and resizes them', async () => {
      await setComments(true);
      await key('r');
      assert.equal(await p.evaluate(toolPressed), 'Rectangle');
      // Round "Box" (400, 200, 200×120).
      await dragOnBoard([380, 180], [620, 340]);
      assert.equal(await p.evaluate(toolPressed), 'Comment', 'the tool goes back to pick with the box selected');
      const names = await p.evaluate(toolNames);
      for (const name of ['Ink color', 'Line width', 'Undo', 'Redo', 'Clear all', 'Write comment']) assert.ok(names.includes(name), `${name} missing from ${names}`);
      assert.ok(await inkAt(380, 220), 'no box drawn');
      await shot('mark-selected-light');
      await undo();
      assert.equal(await inkAt(380, 220), false, 'undo left the box');
      await redo();
      assert.ok(await inkAt(380, 220), 'redo did not bring the box back');
      // Select it by its edge, move it 20 left, then pull its bottom-right corner 30 right and 20 down.
      await p.click(...await onBoard(380, 220));
      await dragOnBoard([380, 220], [360, 220]);
      assert.ok(await inkAt(360, 220), 'the box did not move');
      assert.equal(await inkAt(380, 220), false, 'the box stayed');
      await dragOnBoard([600, 340], [630, 360]);
      assert.ok(await inkAt(630, 300), 'the box did not grow');
      // Escape drops the selection and keeps comment mode on; the board's own selection is untouched.
      await key('Escape');
      assert.ok(await p.evaluate(commenting));
      assert.deepEqual(await p.evaluate('window.__openArtifactsWhiteboard.state().selection'), []);
      // An arrow from the note into the box.
      await key('a');
      await dragOnBoard([150, 300], [420, 300]);
      assert.equal(await p.evaluate(toolPressed), 'Comment');
      assert.ok(await inkAt(250, 300), 'no arrow');
      // Nothing was added to the board.
      assert.deepEqual(fs.readdirSync(path.join(board, 'db/elements')).sort(), Object.keys(elements).map(id => id + '.json').sort());
    });

    it('types a text label and stamps steps that number themselves again after a delete', async () => {
      await key('t');
      await p.click(...await onBoard(700, 150));
      assert.ok(await p.waitFor(`${deep('[data-annotate-text-field]')}.length === 1`, 4000), 'no text field');
      await p.type('Bigger');
      await shot('text-editor-light');
      await key('Enter', { meta: mac, ctrl: !mac });
      assert.ok(await p.waitFor(`${deep('[data-annotate-text-field]')}.length === 0`, 4000), 'the label was not committed');
      assert.equal(await p.evaluate(toolPressed), 'Comment', 'a typed label leaves the pick tool');
      await clickOn(toolButton('Shapes'));
      await clickOn(`${deep('[role="menuitemcheckbox"]')}.find(item => item.textContent.includes('Step'))`);
      assert.ok(await p.waitFor(`!${deep('[role="menu"]')}.some(menu => menu.getBoundingClientRect().height > 0)`, 3000), 'the shapes menu stayed open');
      assert.equal(await p.evaluate(toolPressed), 'Step');
      await p.click(...await onBoard(700, 260));
      await p.click(...await onBoard(760, 260));
      await key('v');
      await p.click(...await onBoard(700, 260));
      await key('Delete');
      await shot('marks-every-kind-light');
      await p.evaluate(`document.documentElement.dataset.theme = 'dark'; 1`);
      await shot('marks-every-kind-dark');
      await p.evaluate(`delete document.documentElement.dataset.theme; 1`);
    });

    let first;
    it('posts the marks with the words, and keeps them with the comment in board units naming the box', async () => {
      await clickOn(toolButton('Write comment'));
      assert.ok(await p.waitFor(`${markButton} === 'Marks · 4'`, 4000), `Mark button: ${await p.evaluate(markButton)}`);
      // The composer sits beside the marks, not on them.
      const card = await p.evaluate(`(() => { const r = ${deep('[data-comment-card]')}[0]?.getBoundingClientRect(); return r && { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()`);
      const [left, top] = await onBoard(360, 180);
      const [right, bottom] = await onBoard(630, 360);
      assert.ok(card && (card.left >= right || card.right <= left || card.top >= bottom || card.bottom <= top), `the composer covers the marks: ${JSON.stringify({ card, left, top, right, bottom })}`);
      await shot('composer-beside-marks-light');
      await p.type('Make the box bigger');
      await key('Enter');
      assert.ok(await until(() => threadWith('Make the box bigger'), 10000), 'not posted');
      first = threadWith('Make the box bigger');
      const message = first.messages[0];
      const annotation = message.annotation;
      assert.ok(annotation, 'no annotation');
      assert.deepEqual(annotation.space, { kind: 'board', unit: 'units', at: { page: 'p1' } });
      assert.ok(annotation.frame.w > 0 && annotation.frame.h > 0);
      assert.deepEqual(annotation.marks.map(m => m.kind), ['rect', 'arrow', 'text', 'step']);
      const index = id => annotation.targets.findIndex(t => t.id === id);
      assert.deepEqual(annotation.targets[index('box')], { id: 'box', kind: 'shape', label: 'Box', bounds: [400, 200, 200, 120] });
      assert.equal(annotation.targets[index('n1')].label, 'Ship it');
      const [rect, arrow, text, step] = annotation.marks;
      assert.ok(rect.covers?.includes(index('box')), JSON.stringify(rect));
      assert.equal(arrow.from, index('n1'), JSON.stringify({ arrow, targets: annotation.targets }));
      assert.equal(arrow.to, index('box'), JSON.stringify({ arrow, targets: annotation.targets }));
      near(rect.x1, 360, 1);
      near(rect.y1, 180, 1);
      near(rect.x2, 630, 1);
      near(rect.y2, 360, 1);
      assert.equal(text.text, 'Bigger');
      near(text.x, 700, 2);
      assert.equal(step.value, '1');
      near(step.x, 760, 2);
      // The connector between the two is named for its ends.
      const connector = annotation.targets.find(t => t.id === 'a1');
      if (connector) assert.match(connector.label ?? '', /Ship it → Box/);
      // Where the comment is, for the agent.
      assert.equal(first.location.space.kind, 'board');
      assert.ok(first.location.target?.id, JSON.stringify(first.location));
      // The picture: what was in view with the box and the marks, nothing of the board's chrome, within the limits; and its thumbnail.
      const folder = path.join(board, '_comments', message.id);
      const png = picture(message);
      assert.deepEqual([png.width, png.height], [annotation.picture.width, annotation.picture.height]);
      assert.ok(Math.max(png.width, png.height) <= 1600);
      const red = pixelsLike(png, [224, 49, 49]);
      assert.ok(red && red.n > 100, 'no marks in the picture');
      // What was in view, not the marks alone: they take a part of the picture, with the board round them.
      assert.ok(red.x2 - red.x1 < png.width * 0.6 && red.y2 - red.y1 < png.height * 0.6, `the picture is cut to the marks: marks ${red.x2 - red.x1}×${red.y2 - red.y1} of ${png.width}×${png.height}`);
      const middle = png.pixel(Math.round((red.x1 + red.x2) / 2), Math.round((red.y1 + red.y2) / 2));
      assert.ok(middle.some(v => v < 200) && !(middle[0] > 180 && middle[1] < 110), `the box is not inside the marks in the picture: ${middle}`);
      assert.equal(fs.readFileSync(path.join(folder, 'thumb.webp')).subarray(0, 4).toString(), 'RIFF');
      // Marks are comment data: the board's files are as they were.
      assert.deepEqual(fs.readdirSync(path.join(board, 'db/elements')).sort(), Object.keys(elements).map(id => id + '.json').sort());
      if (shots) fs.copyFileSync(path.join(folder, annotation.picture.file), path.join(shots, 'stored-marked-1.png'));
    });

    it('numbers the pins, redraws the marks while their thread is open, and keeps numbers after a resolve', async () => {
      assert.ok(await p.waitFor(`!!${pin(first.n)}`, 4000), 'no numbered pin');
      await shot('card-with-marks-light');
      // A plain comment on the note in the section, numbered next.
      await closeCard();
      await atRest();
      await clearAt(120, 760);
      await p.click(...await onBoard(120, 760));
      if (!await p.waitFor(`!!${composerField}`, 4000)) {
        await shot('fail-plain');
        assert.fail(`no composer on the note: ${await p.evaluate(`[${commenting}, ${toolPressed === '' ? 0 : 1}, document.activeElement?.className]`)}`);
      }
      await p.type('Plain words');
      await key('Enter');
      assert.ok(await until(() => threadWith('Plain words'), 10000), `not posted: ${JSON.stringify(threads().map(t => t.messages.map(m => m.text)))}`);
      const plain = threadWith('Plain words');
      assert.deepEqual(plain.location.target, { id: 'n2', kind: 'note', label: 'Maybe', bounds: [40, 680, 160, 120] });
      assert.equal(plain.n, first.n + 1);
      assert.equal(plain.messages[0].annotation, undefined);
      await closeCard(plain.n);
      // Opening the first thread draws its marks; closing it hides them.
      assert.equal(await inkAt(360, 220), false, 'marks show with no thread open');
      await clickOn(pin(first.n));
      assert.ok(await until(() => inkAt(360, 220), 4000), 'the open thread shows no marks');
      // The card shows the picture as an attachment under the words, which opens full size; Escape closes it, not the card.
      await assertCardPicture({ run: expr => p.evaluate(expr), wait: (expr, ms) => p.waitFor(expr, ms), deep, close: () => key('Escape') });
      await shot('card-picture-light');
      // A reply that carries marks shows its own picture too.
      const replied = await p.evaluate(`(async () => {
        const png = await new Promise(done => { const c = document.createElement('canvas'); c.width = 40; c.height = 30; const g = c.getContext('2d'); g.fillStyle = '#e03131'; g.fillRect(0, 0, 40, 30); c.toBlob(b => b.arrayBuffer().then(a => done(btoa(String.fromCharCode(...new Uint8Array(a))))), 'image/png'); });
        const response = await fetch(new URL('_api/comments/reply', location.href), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ threadId: ${JSON.stringify(first.id)}, text: 'And here', annotation: { version: 1, space: ${JSON.stringify(first.messages[0].annotation.space)}, frame: { x: 0, y: 0, w: 400, h: 300 }, marks: [{ kind: 'rect', color: '#e03131', x1: 10, y1: 10, x2: 200, y2: 150, width: 4 }], picture: { png, width: 40, height: 30 } } }) });
        return [response.status, await response.text()];
      })()`);
      assert.equal(replied[0], 200, replied[1]);
      assert.ok(await p.waitFor(`${deep('[data-annotation-picture]')}.length === 2`, 8000), 'the reply with marks shows no picture');
      assert.ok(await p.waitFor(`${deep('[data-annotation-picture] img')}.length === 2 && ${deep('[data-annotation-picture] img')}.every(img => img.naturalWidth > 0)`, 8000), 'the reply\'s picture did not load');
      const card = `${deep('*')}.find(el => el.textContent.trim().startsWith('You') && el.textContent.includes('#${first.n}'))`;
      assert.ok(await p.evaluate(`!!${card}`), `the card does not say #${first.n}`);
      await closeCard();
      assert.ok(await until(async () => !(await inkAt(360, 220)), 4000), 'the marks stayed after closing');
      await shot('numbered-pins-light');
      await clickOn(pin(first.n));
      await clickOn(named('Resolve'));
      assert.ok(await until(() => threadWith('Make the box bigger').status === 'resolved', 8000), 'not resolved');
      assert.equal(threadWith('Plain words').n, first.n + 1);
      await closeCard();
    });

    let boxThread;
    it('keeps marks round the box with the box, follows it when someone moves it, and shows the picture once it is gone', async () => {
      await atRest();
      await key('r');
      assert.equal(await p.evaluate(toolPressed), 'Rectangle');
      await clearAt(390, 190);
      await dragOnBoard([390, 190], [610, 330]);
      await clickOn(toolButton('Write comment'));
      assert.ok(await p.waitFor(`${markButton} === 'Marks · 1'`, 4000));
      await key('Enter');
      assert.ok(await until(() => threads().find(t => t.messages[0]?.text === '' && t.messages[0]?.annotation), 10000), 'marks alone were not posted');
      boxThread = threads().find(t => t.messages[0]?.text === '' && t.messages[0]?.annotation);
      assert.equal(boxThread.location.target.id, 'box', JSON.stringify(boxThread.location));
      assert.equal(boxThread.label, 'Shape "Box"');
      // Someone moves the box 400 right in its file while the thread is open: the marks go with it.
      fs.writeFileSync(path.join(board, 'db/elements/box.json'), JSON.stringify({ ...elements.box, x: 800 }));
      assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.elements(['box'])[0]?.x === 800`, 8000), 'the move did not reach the page');
      assert.ok(await until(() => inkAt(790, 250), 4000), 'the marks did not follow the box');
      assert.equal(await inkAt(390, 250), false);
      await closeCard();
      // Gone: a faded pin where the marks were opens a card with the picture as it was posted, and says so.
      fs.rmSync(path.join(board, 'db/elements/box.json'));
      try {
        assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.elements(['box'])[0] === null`, 8000), 'the box is still on the board');
        await clickOn(pin(boxThread.n));
        assert.ok(await p.waitFor(`${deep('[data-annotation-picture] img')}.length === 1`, 6000), 'no picture in the card');
        assert.match(await p.evaluate(`${deep('[data-annotation-picture] figcaption')}[0].textContent`), /changed/);
        await shot('fallback-picture-light');
        await closeCard();
      } finally {
        fs.writeFileSync(path.join(board, 'db/elements/box.json'), JSON.stringify(elements.box));
      }
      assert.ok(await p.waitFor(`window.__openArtifactsWhiteboard.elements(['box'])[0]?.x === 400`, 8000));
    });

    it('adds marks to a comment on an item and keeps the item as its place', async () => {
      await atRest();
      await clickOn(toolButton('Comment'));
      await clearAt(100, 320);
      await p.click(...await onBoard(100, 320));
      assert.ok(await p.waitFor(`${markButton} === 'Add marks'`, 4000), 'no Add marks button');
      await assertMarkInHeader({ run: expr => p.evaluate(expr), deep: deep });
      await shot('composer-mark-light');
      await clickOn(named('Add marks'));
      await key('o');
      await dragOnBoard([-40, 380], [120, 460]);
      await clickOn(toolButton('Write comment'));
      assert.ok(await p.waitFor(`${markButton} === 'Marks · 1'`, 4000));
      await assertMarkInHeader({ run: expr => p.evaluate(expr), deep: deep });
      await p.type('About the note');
      await shot('composer-marks-light');
      await key('Enter');
      assert.ok(await until(() => threadWith('About the note'), 10000));
      await assertCardPicture({ run: expr => p.evaluate(expr), wait: (expr, ms) => p.waitFor(expr, ms), deep, close: () => key('Escape') });
      await shot('posted-with-picture-light');
      const thread = threadWith('About the note');
      assert.equal(thread.location.target.id, 'n1');
      assert.equal(thread.messages[0].annotation.marks[0].kind, 'ellipse');
      await closeCard();
    });

    it('asks before leaving with marks that are not posted, from Close, Escape and a board tool key', async () => {
      await atRest();
      await key('r');
      await clearAt(800, 500);
      await dragOnBoard([800, 500], [900, 560]);
      const question = `${deep('[data-annotate-discard]')}[0]`;
      // A board tool's key asks, and the board tool waits.
      await key('n');
      assert.ok(await p.waitFor(`!!${question}`, 4000), 'a board tool key left with the marks');
      await clickOn(named('Keep editing'));
      assert.ok(await p.waitFor(`!${question} && ${commenting}`, 4000));
      assert.ok(await inkAt(800, 530), 'Keep editing lost the marks');
      assert.equal(await p.evaluate(`(${boardPressed})`), '', 'the note tool was picked');
      await clickOn(toolButton('Close'));
      assert.ok(await p.waitFor(`!!${question}`, 4000), 'no question');
      await clickOn(named('Keep editing'));
      assert.ok(await p.evaluate(commenting));
      await clickOn(toolButton('Close'));
      await clickOn(named('Discard'));
      assert.ok(await p.waitFor(`!${commenting} && !!${boardTools}`, 4000), 'Discard left comment mode on');
      await setComments(true);
      assert.equal((await p.evaluate(toolNames)).includes('Write comment'), false, 'the marks came back');
    });

    it('offers to try again or post without a picture when the picture cannot be taken', async () => {
      const encode = 'HTMLCanvasElement.prototype';
      await p.evaluate(`${encode}.__toBlob = ${encode}.toBlob; ${encode}.toBlob = function (done) { setTimeout(() => done(null)); }; 1`);
      try {
        await atRest();
        await key('r');
        await clearAt(800, 500);
        await dragOnBoard([800, 500], [900, 560]);
        await clickOn(toolButton('Write comment'));
        await p.type('Picture refused');
        await key('Enter');
        assert.ok(await p.waitFor(`!!${named('Try again')}`, 8000), 'no Try again');
        await p.evaluate(`${encode}.toBlob = ${encode}.__toBlob; 1`);
        await clickOn(named('Try again'));
        assert.ok(await until(() => threadWith('Picture refused')?.messages[0].annotation?.picture, 10000), 'Try again did not post the picture');
        await p.evaluate(`${encode}.toBlob = function () {}; 1`);
        await closeCard();
        await key('r');
        await clearAt(1000, 500);
        await dragOnBoard([1000, 500], [1100, 560]);
        await clickOn(toolButton('Write comment'));
        await p.type('Picture stuck');
        await key('Enter');
        assert.ok(await p.waitFor(`!!${named('Post without picture')}`, 10000), 'no Post without picture after the wait');
        await clickOn(named('Post without picture'));
        assert.ok(await until(() => threadWith('Picture stuck'), 10000));
        const stuck = threadWith('Picture stuck').messages[0];
        assert.equal(stuck.annotation?.marks.length, 1);
        assert.equal(stuck.annotation.picture, undefined);
        assert.equal(fs.existsSync(path.join(board, '_comments', stuck.id)), false);
      } finally {
        await p.evaluate(`${encode}.toBlob = ${encode}.__toBlob ?? ${encode}.toBlob; 1`);
      }
      await closeCard();
    });

    it('sends the agent the number, the box, the marks naming the item and the picture', { timeout: 60000 }, async () => {
      const waiter = await run.start(['wait', board, '--timeout', '60'], { firstLine: false });
      try {
        assert.ok(await until(() => fs.existsSync(path.join(board, '_agent', 'waiting')), 10000), 'the agent is not waiting');
        await atRest();
        await key('r');
        await clearAt(-20, 180);
        await dragOnBoard([-20, 180], [220, 380]);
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
        assert.match(text, /Target box: x [-\d.]+, y [-\d.]+, w [\d.]+, h [\d.]+, in board units/);
        assert.match(text, /Marks \(1\)[^\n]*\n {2}1\. [^\n]*box[^\n]*around[^\n]*"Ship it"/);
        const file = /Picture: (.+)/.exec(text)?.[1]?.trim();
        assert.ok(file && fs.existsSync(file), `no picture file: ${file}`);
        if (shots) fs.copyFileSync(file, path.join(shots, 'stored-marked-2.png'));
      } finally {
        waiter.child.kill();
      }
      const { threads: read } = await run.json(['comments', board, '--json']);
      assert.equal(read.find(t => t.messages.some(m => m.text === 'Say it louder')).messages[0].annotation.marks[0].kind, 'rect');
      await closeCard(threadWith('Say it louder').n);
    });

    for (const [zoom, cam, ratio] of [[1, [-140, -60], 1], [4, [380, 180], 1], [0.1, [-1000, -800], 2], [4, [420, 210], 2]]) {
      it(`keeps a box drawn at ${zoom * 100}% (camera ${cam}, ${ratio}× pixels) where the pointer was, and its picture in line`, async () => {
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: ratio, mobile: false });
        try {
          assert.ok(await p.waitFor(`devicePixelRatio === ${ratio}`, 3000), `the window is not at ${ratio}×`);
          await camera(cam[0], cam[1], zoom);
          // No card open and no marks left by a case before.
          await closeCard();
          if (await p.evaluate(`(${toolButton('Write comment')})?.getAttribute('aria-disabled') === null`)) {
            await shot('fail-marks-left');
            assert.fail('marks from an earlier case are still drawn and not posted');
          }
          await key('r');
          assert.ok(await p.waitFor(`${toolPressed} === 'Rectangle'`, 3000), `R took ${await p.evaluate(toolPressed)}, not the box`);
          // Far apart at 10%: from the note to the one far away. A press on a pin (an earlier case's thread) opens that
          // thread rather than drawing: the box starts clear of them.
          const [from, to] = await clearDrag(p, (zoom < 1 ? await onBoard(-40, 160) : [600, 300]).map(Math.round), (zoom < 1 ? await onBoard(6260, 3200) : [760, 420]).map(Math.round));
          await drag(from, to);
          await drawnAt(p, `[...document.querySelectorAll('.wb-annotate-layer canvas')]`, ratio, async () => {
            await shot(`fail-no-box-${zoom}-${ratio}`);
            return `tool ${await p.evaluate(toolPressed)}, cards ${await p.evaluate(`${deep('[data-comment-card]')}.length`)}, at the start ${await pressLandsOn(p, from)}`;
          });
          const [x1, y1] = await toBoard(from);
          const [x2, y2] = await toBoard(to);
          // What shows of the board: the marks layer, in board units.
          const layer = await p.evaluate(`(r => [r.left, r.top, r.right, r.bottom])(document.querySelector('.wb-annotate-layer').getBoundingClientRect())`);
          const [viewLeft, viewTop] = await toBoard([layer[0], layer[1]]);
          const [viewRight] = await toBoard([layer[2], layer[3]]);
          await clickOn(toolButton('Write comment'));
          const words = `Drawn at ${zoom} ${ratio} ${cam}`;
          await p.type(words);
          await key('Enter');
          assert.ok(await until(() => threadWith(words), 10000), 'not posted');
          const posted = threadWith(words);
          const message = posted.messages[0];
          const [rect] = message.annotation.marks;
          const slack = zoom >= 1 ? 1 : 1 / zoom;
          near(rect.x1, x1, slack);
          near(rect.y1, y1, slack);
          near(rect.x2, x2, slack);
          near(rect.y2, y2, slack);
          // The picture: at most 1600 on its longest side, showing what was in view and the marks with 80 screen pixels
          // round them where they reach past it; the box where the marks put it.
          const png = picture(message);
          assert.ok(Math.max(png.width, png.height) <= 1600, `picture ${png.width}×${png.height}`);
          const half = rect.width / 2;
          const frame = message.annotation.frame;
          const pad = 80 / zoom;
          const left = Math.min(viewLeft, Math.min(frame.x, rect.x1 - half) - pad);
          const top = Math.min(viewTop, Math.min(frame.y, rect.y1 - half) - pad);
          const right = Math.max(viewRight, Math.max(frame.x + frame.w, rect.x2 + half) + pad);
          const scale = png.width / (right - left);
          const red = pixelsLike(png, [224, 49, 49]);
          assert.ok(red, 'no marks in the picture');
          near(red.x1, (rect.x1 - half - left) * scale, 3);
          near(red.y1, (rect.y1 - half - top) * scale, 3);
          if (zoom < 1) {
            // Far apart and zoomed out, the far note still shows in the picture.
            const sample = png.pixel(Math.round((6100 - left) * scale), Math.round((3080 - top) * scale));
            assert.ok(sample.some(v => v < 235), `white where the far note should be: ${sample}`);
            const pink = pixelsLike(png, sample, 10);
            assert.ok(pink && pink.n > 20, 'the far note is not in the picture');
            if (shots) await shot('zoomed-out-marks-light');
          }
          await closeCard(posted.n);
        } finally {
          await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
        }
      });
    }

    it('ends with the board as it was and no problems in the page', async () => {
      await setComments(false);
      assert.deepEqual(fs.readdirSync(path.join(board, 'db/elements')).sort(), Object.keys(elements).map(id => id + '.json').sort());
      assert.deepEqual(p.problems, []);
    });
    it('reaches the annotation tools, Write comment and the comment field with the keyboard, and goes back', async () => {
      await setComments(true);
      const doc = 'document';
      const seen = await walkAnnotateKeys(p, { doc, frame: null, artifact: `${doc}.querySelector('.wb-surface')` });
      if (process.env.E2E_ANNOTATE_KEYS) console.log('annotate keys', JSON.stringify(seen));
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
