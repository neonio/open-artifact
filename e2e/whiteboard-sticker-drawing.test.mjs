// End-to-end test of the agent drawing a sticker on a whiteboard, in Chrome: a real daemon (in this process, from
// source, in a temporary home) with one model source, a fake model server, and a whiteboard made the way an agent
// makes one.
//
// The person opens the sticker picker and types a word no sticker matches; the picker offers to make it. Enter asks
// the model (after the Shell's consent dialog), the drawing streams onto the stage, and the picker offers Use it and
// Try again. A typed change redraws it from the last answer. Use it arms the Sticker tool, a click places the drawn
// sticker, and it is saved with its strokes. Back in the picker it leads the grid and is found by its title. A word
// the model will not draw says so.
//
// Then the picker's keys and the touch screen: Escape stops a drawing, a held Enter and an input method's Enter do not
// use or redraw one, a closed picker keeps its drawing, and on a touch screen a drawing leaves the focus alone.
//
// OA_E2E_SHOTS=<folder> saves screenshots (01-offer.png, 02-drawn.png, 03-redrawn.png, 04-placed.png, 05-cannot.png,
// 06-pixels.png, 07-touch.png).
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { byText, clickOn } from './lib/host-page.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir, typePath } from './lib/target.mjs';

const T = { timeout: 120000 };
const TYPE = 'whiteboard';
const KEY = 'sk-e2e-whiteboard-3b7e19c4a0';
const WORD = 'zorblax';
const CHANGE = 'give it a hat';
const shots = screenshots();

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  if (!fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'shell', 'index.html'))) return 'the Shell is not built (npm run build)';
  return fs.existsSync(path.join(typePath(TYPE), 'scripts', 'editors', TYPE, 'index.html')) ? false : `${TYPE} is not built (npm run build)`;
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

/** Each message of a model request, as text. */
const messagesOf = body => (body?.messages ?? []).map(m => (typeof m.content === 'string' ? m.content : (m.content ?? []).map(p => p.text ?? '').join('')));

const LINES = ['hue blue\n', 'f M20 75 C20 35 80 35 80 75 Z\n', '- M38 55 L44 55\n', '- M56 55 L62 55\n'];
const PIXELS = ['move hop\n', ...Array.from({ length: 16 }, (_, i) => `${i >= 4 && i < 12 ? '....kkggggggkk..' : '................'}\n`)];
const HAT = ['hue red\n', 'f M20 75 C20 35 80 35 80 75 Z\n', 'p M30 30 L70 30 L60 10 L40 10 Z\n', '- M38 55 L44 55\n'];

describe('the agent draws a sticker on a whiteboard', { skip: skip() }, () => {
  const ctx = { grantAsks: [] };
  const BOARD = "!!document.querySelector('[aria-label=\"Board tools\"]')";
  const inBoard = async (page, expression) => (await page.evaluateAll(`(${BOARD}) ? (${expression}) : undefined`).catch(() => [])).find(v => v !== undefined && v !== null);
  const STILL = "!document.querySelector('[data-starting-style], [data-ending-style]') && document.getAnimations().every(a => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)";
  const button = label => `[...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(label)}) && b.getBoundingClientRect().width > 0)`;
  const search = "document.querySelector('input[role=searchbox]')";
  const announced = "document.querySelector('.wb-announcer')?.textContent ?? ''";

  /** Where an element of the board page is on the tab (its centre, moved by each frame above it), or null. */
  async function pointOf(page, selector) {
    const rects = await page.evaluateAll(`(() => {
      if (${BOARD}) {
        const el = ${selector}; const r = el?.getBoundingClientRect();
        if (!r?.width) return { board: null };
        const x = r.x + r.width / 2, y = r.y + r.height / 2, hit = document.elementFromPoint(x, y);
        return { board: hit && (hit === el || el.contains(hit)) ? [x, y] : null };
      }
      const f = document.querySelector('iframe'); if (!f) return undefined;
      const r = f.getBoundingClientRect(); return { frame: [r.x + f.clientLeft, r.y + f.clientTop] };
    })()`);
    const inner = rects.find(r => r && 'board' in r)?.board;
    if (!inner) return null;
    return rects.filter(r => r?.frame).reduce(([x, y], f) => [x + f.frame[0], y + f.frame[1]], inner);
  }
  /** Clicks an element of the board page with the real mouse, once it holds still and nothing covers it. */
  async function clickBoard(page, selector, what = selector) {
    let was = null;
    const at = await until(async () => {
      const now = await pointOf(page, selector);
      const steady = now && was && now[0] === was[0] && now[1] === was[1];
      was = now;
      return steady ? now : null;
    }, 10000, `${what} to hold still`);
    await page.click(...at);
  }
  const savedStickers = () =>
    fs.readdirSync(path.join(ctx.root, 'db', 'elements')).map(f => JSON.parse(fs.readFileSync(path.join(ctx.root, 'db', 'elements', f), 'utf8'))).filter(e => e.type === 'sticker');

  before(async () => {
    const tmp = tmpDir('whiteboard-sticker-drawing');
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
    const { modelsFile, writeModels } = await import('../packages/daemon/src/models/config.ts');
    writeModels({ default: 'fake', providers: { fake: { kind: 'openai', baseUrl: ctx.fake.baseUrls.openai, apiKey: KEY, models: { default: 'fake-default', quick: 'fake-quick' } } } }, modelsFile());
    const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
    ctx.daemon = await startDaemon({ port: await freePort(), idleMs: 0, quiet: true, browse: null, builtinTypesDir: path.dirname(typePath(TYPE)), harnessCli: async () => [] });
    const libraryEvent = ctx.daemon.libraryEvent.bind(ctx.daemon);
    ctx.daemon.libraryEvent = event => {
      if (event.type === 'grant/ask') ctx.grantAsks.push(event);
      return libraryEvent(event);
    };
    const caller = { harness: 'dsh', session: 'e2e-whiteboard-sticker', workspace };
    const made = await ctx.daemon.tools.call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/whiteboard', title: 'Stickers', open: 'never' }, caller);
    assert.equal(made.error, undefined, JSON.stringify(made.error));
    const note = { type: 'note', x: 0, y: 0, text: 'Plan the party', color: 'yellow' };
    const wrote = await ctx.daemon.tools.call('Artifact', { action: 'publish', url: made.url, files: { 'db/board/meta.json': JSON.stringify({ v: 1, title: 'Stickers', order: ['n1'] }), 'db/elements/n1.json': JSON.stringify(note) } }, caller);
    assert.equal(wrote.error, undefined, JSON.stringify(wrote.error));
    ctx.id = ctx.daemon.store.require(made.url).id;
    ctx.root = ctx.daemon.store.require(ctx.id).root;
    ctx.browser = await launch({ width: 1280, height: 800 });
  });

  after(async () => {
    await ctx.browser?.close();
    await ctx.daemon?.close();
    await ctx.fake?.close();
    removeTmp();
  });

  it('draws a typed word, redraws it with a change, and places it on the board', T, async () => {
    const page = await ctx.browser.load(`${ctx.daemon.origin}/a/${ctx.id}`, { ready: `(${BOARD})`, settle: 500, ignore: [/favicon\.ico/] });
    await page.colorScheme('light');

    // The first answer streams in pieces; a change goes on from it (the person's words last).
    ctx.fake.handle(request => {
      const messages = messagesOf(request.body);
      if (messages.some(m => m.includes('"qwertyuiop"'))) return { text: 'none' };
      if (messages.some(m => m.includes('"blipnoodle"'))) return { text: PIXELS, chunkDelayMs: 60 };
      if (messages.at(-1)?.includes(CHANGE)) return { text: HAT, chunkDelayMs: 120 };
      return { text: LINES, chunkDelayMs: 250 };
    });

    await clickBoard(page, `document.querySelector('[aria-label="Board tools"] button[aria-label="Stickers"]')`, 'the Stickers button');
    await until(() => inBoard(page, `${search}?.getAttribute('aria-label') === 'Search or make a sticker'`), 10000, 'the picker to offer making a sticker');
    const make = `document.querySelector('[aria-label="Make your own sticker"]')`;
    await clickBoard(page, make, 'the make-your-own button');
    await until(() => inBoard(page, `${search}?.getAttribute('aria-label') === 'Describe your sticker' && document.activeElement === ${search}`), 5000, 'a focused description');
    await page.press('Enter');
    assert.equal(await inBoard(page, `!!${search} && ${search}.value === ''`), true);
    await page.press('Escape');
    await until(() => inBoard(page, `!!${make} && ${search}?.getAttribute('aria-label') === 'Search or make a sticker'`), 5000, 'returns to the pack');
    await clickBoard(page, search, 'the search field');
    await page.type(WORD);
    await until(() => inBoard(page, `!!(${button('Make this sticker')}) && /No matching stickers/.test(document.body.textContent)`), 5000, 'the stage to offer making the word');
    assert.equal(await inBoard(page, `!!document.querySelector('[data-sticker-stage] .wb-sticker-placeholder')`), true, 'the stage shows the placeholder');
    await shots(page, '01-offer.png');

    // Enter asks; the Shell asks the person first.
    await page.press('Enter');
    await page.cdp('Page.bringToFront', {});
    assert.ok(await page.waitFor(`window === window.top && document.querySelector('[data-grant-ask]') && ${STILL}`, 15000), 'the consent dialog opens in the Shell');
    assert.equal(ctx.grantAsks.length, 1);
    // The configured source is the only one (no agent apps here), so it is picked already.
    const fakeRow = "[...document.querySelectorAll('[data-grant-ask] label')].find(l => l.textContent.trim().startsWith('OpenAI · 127.0.0.1'))";
    assert.ok(await page.waitFor(`window === window.top && ${STILL} && !!${fakeRow}?.querySelector('input:checked')`, 5000), 'the configured source is picked');
    await clickOn(page, byText('Allow this page'), 'Allow this page');
    assert.ok(await page.waitFor("window === window.top && !document.querySelector('[role=dialog]')", 10000), 'the consent dialog closes');

    await until(() => inBoard(page, `!!(${button(`Drawing “${WORD}”…`)})`), 10000, 'the stage to say it is drawing');
    await until(() => inBoard(page, `!!document.querySelector('[data-sticker-paper] .wb-sticker-drawn [data-ink]')`), 10000, 'the sketch to show while it comes');
    await until(() => inBoard(page, `!!(${button('Use it')}) && !!(${button('Try again')})`), 15000, 'Use it and Try again');
    const drawnSaid = `The agent drew ${WORD}. Enter uses it, or type a change.`;
    await until(() => inBoard(page, `(${announced}) === ${JSON.stringify(drawnSaid)}`), 3000, `"${drawnSaid}" (heard "${await inBoard(page, announced)}")`);
    assert.equal(await inBoard(page, `${search}.value`), '', 'the typed word is cleared');
    assert.equal(await inBoard(page, `${search}.getAttribute('aria-label')`), 'Tell the agent what to change');
    const first = ctx.fake.requests.findLast(r => r.protocol === 'openai');
    assert.equal(first.model, 'fake-default', 'the default model, at low effort');
    assert.equal(first.headers.authorization, `Bearer ${KEY}`);
    assert.ok(messagesOf(first.body).join('\n').includes(`"${WORD}"`), 'the word reaches the model');
    await shots(page, '02-drawn.png');

    // A typed change: Redraw takes the lead, and Enter redraws from the last answer.
    assert.equal(await inBoard(page, `document.activeElement === ${search}`), true, 'the search box has the focus for a change');
    await page.type(CHANGE);
    await until(() => inBoard(page, `!!(${button('Redraw')})`), 5000, 'Redraw');
    await page.press('Enter');
    await until(() => inBoard(page, `!!(${button(`Redrawing “${WORD}”…`)})`), 5000, 'the stage to say it is redrawing');
    await until(() => inBoard(page, `!!(${button('Use it')})`), 15000, 'the redrawn sticker');
    const change = ctx.fake.requests.findLast(r => r.protocol === 'openai');
    const turns = (change.body.messages ?? []).filter(m => m.role !== 'system');
    assert.deepEqual(turns.map(m => m.role), ['user', 'assistant', 'user'], 'the change goes on from the answer');
    assert.equal(messagesOf({ messages: [turns[1]] })[0], LINES.join(''));
    assert.equal(ctx.grantAsks.length, 1, 'no second consent dialog');
    await shots(page, '03-redrawn.png');

    // Use it arms the Sticker tool; a click on the board places it.
    await clickBoard(page, button('Use it'), 'Use it');
    await until(() => inBoard(page, `!${search}`), 5000, 'the picker to close');
    const at = await until(() => pointOf(page, "document.querySelector('.wb-surface')"), 5000, 'the board');
    const watch = inBoard(page, `(window.__sawArrive = false, new MutationObserver(() => { if (document.querySelector('.wb-sticker .wb-sticker-drawn[data-phase="arrive"]')) window.__sawArrive = true; }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-phase'] }), true)`);
    await watch;
    await page.click(at[0] + 160, at[1] + 40);
    const placed = await until(() => savedStickers().find(e => e.title === WORD), 10000, 'the drawn sticker to be saved');
    assert.equal(placed.hue, 'red');
    assert.equal(placed.fills, 'fp-');
    assert.equal(placed.strokes.length, 3);
    assert.equal(placed.art, undefined);
    await until(() => inBoard(page, `!!document.querySelector('.wb-sticker[title=${JSON.stringify(WORD)}] .wb-sticker-drawn svg')`), 5000, 'the drawn sticker on the board');
    assert.equal(await inBoard(page, 'window.__sawArrive === true'), true, 'the placed sticker drew itself in');
    await shots(page, '04-placed.png');

    // Back in the picker it leads the grid, and searching its title finds it (and still offers a new one).
    // (The Sticker tool stays on after a placing: Escape puts it down.)
    await page.press('Escape');
    await until(() => inBoard(page, `document.querySelector('[aria-label="Board tools"] button[aria-label="Stickers"]')?.getAttribute('aria-pressed') !== 'true'`), 5000, 'the Sticker tool to be put down');
    await clickBoard(page, `document.querySelector('[aria-label="Board tools"] button[aria-label="Stickers"]')`, 'the Stickers button again');
    await until(() => pointOf(page, `document.querySelector('[data-sticker-cell][data-sticker-drawing]')`), 5000, 'the drawn sticker in the grid');
    await clickBoard(page, search, 'the search field again');
    await page.type(WORD);
    await until(() => inBoard(page, `!!document.querySelector('[aria-label="Matching stickers"] [data-sticker-drawing]') && !!(${button(`Make your own “${WORD}” sticker`)})`), 5000, 'the match and the make-your-own row');

    // A word the model will not draw.
    await inBoard(page, `(() => { const input = ${search}; input.select(); return true; })()`);
    await page.type('qwertyuiop');
    await until(() => inBoard(page, `!!(${button('Make this sticker')})`), 5000, 'the stage for a second word');
    await page.press('Enter');
    await until(() => inBoard(page, `document.body.textContent.includes('The agent couldn’t draw that one. Try another word.')`), 15000, 'the failure to show');
    await until(() => inBoard(page, `(${announced}) === 'The agent couldn’t draw that one. Try another word.'`), 3000, 'the failure to be announced');
    await shots(page, '05-cannot.png');

    // The Emoji pack asks for pixels.
    const emojiTab = `[...document.querySelectorAll('[role=tab]')].find(t => t.textContent.trim() === 'Emoji')`;
    await clickBoard(page, emojiTab, 'the Emoji tab');
    await until(() => inBoard(page, `(${emojiTab})?.getAttribute('aria-selected') === 'true' && ${search}?.value === ''`), 5000, 'the Emoji pack to open and reset the search');
    await clickBoard(page, search, 'the search field once more');
    await until(() => inBoard(page, `document.activeElement === ${search}`), 5000, 'focus in the Emoji search field');
    await page.type('blipnoodle');
    await until(() => inBoard(page, `!!(${button('Make this sticker')}) && document.querySelector('[data-sticker-stage] .wb-sticker-drawn')?.getAttribute('data-kind') === 'pixels'`), 5000, 'a pixel placeholder');
    // The move must really run in the built page: a timing written as a nameless shorthand is minified to `animation: none`.
    await inBoard(page, `(window.__moved = null, new MutationObserver(() => { const svg = document.querySelector('[data-sticker-paper] .wb-sticker-drawn[data-phase="move"] > svg'); if (svg && window.__moved === null) { window.__moved = ''; requestAnimationFrame(() => { window.__moved = svg.getAnimations().filter(a => a.playState === 'running').map(a => a.animationName + ' ' + a.effect.getComputedTiming().duration).join(',') || 'none'; }); } }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-phase'] }), true)`);
    await page.press('Enter');
    await until(() => inBoard(page, `!!(${button('Use it')}) && document.querySelector('[data-sticker-paper] button .wb-sticker-drawn')?.getAttribute('data-kind') === 'pixels'`), 15000, 'the pixel drawing');
    const moved = await until(() => inBoard(page, 'window.__moved'), 5000, 'the drawn pixels to move once');
    assert.equal(moved, 'wb-drawn-hop 900', 'the new drawing hops, as its answer says');
    assert.ok(messagesOf(ctx.fake.requests.findLast(r => r.protocol === 'openai').body).join('\n').includes('16 by 16'), 'the Emoji pack asks for a 16 by 16 grid');
    await page.press('Enter');
    await until(() => inBoard(page, `!${search}`), 5000, 'Enter to use it');
    await shots(page, '06-pixels.png');
  });

  it('keeps a drawing when the picker closes; a held Enter, an input method’s Enter and Escape do what they should; on a touch screen the keyboard stays down', T, async () => {
    const page = await ctx.browser.load(`${ctx.daemon.origin}/a/${ctx.id}`, { ready: `(${BOARD})`, settle: 500, ignore: [/favicon\.ico/] });
    await page.colorScheme('light');
    ctx.fake.handle(request => {
      const messages = messagesOf(request.body);
      if (messages.at(-1)?.includes('戴帽子')) return { text: HAT, chunkDelayMs: 80 };
      if (messages.some(m => m.includes('"slowpoke"'))) return { text: LINES, chunkDelayMs: 1500 };
      return { text: LINES, chunkDelayMs: 80 };
    });
    const stickers = `document.querySelector('[aria-label="Board tools"] button[aria-label="Stickers"]')`;
    const openPicker = async () => {
      await clickBoard(page, stickers, 'the Stickers button');
      await until(() => pointOf(page, search), 10000, 'the picker');
    };
    /** Enter on a word: the drawing starts (the Shell asks first when this page has not been allowed yet). */
    const draw = async word => {
      await page.press('Enter');
      const started = button(`Drawing “${word}”…`);
      const asked = await until(async () => ((await inBoard(page, `!!(${started})`)) ? 'drawing' : (await page.evaluate("!!document.querySelector('[data-grant-ask]')")) ? 'asked' : null), 15000, `drawing “${word}”`);
      if (asked === 'asked') {
        await page.waitFor(STILL, 5000);
        await clickOn(page, byText('Allow this page'), 'Allow this page');
        await until(() => inBoard(page, `!!(${started})`), 10000, `drawing “${word}” after the consent`);
      }
    };
    const requests = () => ctx.fake.requests.filter(r => r.protocol === 'openai').length;

    // Escape while a word is drawing stops it, and what comes after is dropped.
    await openPicker();
    await clickBoard(page, search, 'the search field');
    await page.type('slowpoke');
    await until(() => inBoard(page, `!!(${button('Make this sticker')})`), 5000, 'the offer to make “slowpoke”');
    await draw('slowpoke');
    await page.press('Escape');
    await until(() => inBoard(page, `!(${button('Drawing “slowpoke”…')})`), 3000, 'the drawing to stop');
    assert.equal(await inBoard(page, `${search}.value`), '', 'the word is cleared');
    await sleep(3500);
    assert.equal(await inBoard(page, `!!(${button('Use it')})`), false, 'the stopped drawing never arrives');
    assert.equal(await inBoard(page, `!!${search}`), true, 'the picker stays open');

    // A word drawn; a held Enter's repeats do not use it.
    await page.type('frobnitz');
    await until(() => inBoard(page, `!!(${button('Make this sticker')})`), 5000, 'the offer to make “frobnitz”');
    await draw('frobnitz');
    await until(() => inBoard(page, `!!(${button('Use it')})`), 15000, 'Use it');
    assert.equal(await inBoard(page, `document.activeElement === ${search}`), true, 'the search box keeps the focus');
    for (let n = 0; n < 3; n++) {
      await page.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', autoRepeat: true });
    }
    await page.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await sleep(300);
    assert.equal(await inBoard(page, `!!(${button('Use it')}) && !!${search}`), true, 'a held Enter leaves the drawing in the picker');

    // An Enter that commits an input method's word does not redraw; the next Enter does, with the committed words.
    const before = requests();
    await page.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', windowsVirtualKeyCode: 229 });
    await page.cdp('Input.imeSetComposition', { text: 'dai mao zi', selectionStart: 10, selectionEnd: 10 });
    await page.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
    await page.cdp('Input.insertText', { text: '戴帽子' });
    await page.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await sleep(300);
    assert.equal(requests(), before, 'the composing Enter asks nothing');
    assert.equal(await inBoard(page, `${search}.value`), '戴帽子');
    await until(() => inBoard(page, `!!(${button('Redraw')})`), 5000, 'Redraw');
    await page.press('Enter');
    await until(() => inBoard(page, `!!(${button('Redrawing “frobnitz”…')})`), 5000, 'the redraw');
    await until(() => inBoard(page, `!!(${button('Use it')})`), 15000, 'the redrawn sticker');
    assert.equal(requests(), before + 1);
    assert.ok(messagesOf(ctx.fake.requests.findLast(r => r.protocol === 'openai').body).at(-1).includes('戴帽子'), 'the committed words are the change');

    // Closing the picker keeps the drawing; reopened, it waits with Use it. Escape then goes back to the stickers.
    await clickBoard(page, stickers, 'the Stickers button to close the picker');
    await until(() => inBoard(page, `!${search}`), 5000, 'the picker to close');
    await openPicker();
    await until(() => inBoard(page, `!!(${button('Use it')}) && ${search}.getAttribute('aria-label') === 'Tell the agent what to change'`), 5000, 'the drawing back in the reopened picker');
    await clickBoard(page, search, 'the search field');
    await page.press('Escape');
    await until(() => inBoard(page, `!(${button('Use it')}) && ${search}.getAttribute('aria-label') === 'Search or make a sticker'`), 5000, 'back to the stickers');
    await page.press('Escape');
    await until(() => inBoard(page, `!${search}`), 5000, 'the picker to close');

    // On a touch screen a finished drawing leaves the focus alone and says only what was drawn.
    await page.cdpFrames('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    try {
      await until(() => inBoard(page, "matchMedia('(pointer: coarse)').matches"), 5000, 'a coarse pointer in the board');
      await openPicker();
      await clickBoard(page, search, 'the search field');
      await page.type('quuxle');
      await until(() => inBoard(page, `!!(${button('Make this sticker')})`), 5000, 'the offer to make “quuxle”');
      await clickBoard(page, button('Make this sticker'), 'Make this sticker');
      await until(() => inBoard(page, `!!(${button('Use it')})`), 15000, 'Use it on a touch screen');
      await until(() => inBoard(page, `(${announced}) === 'The agent drew quuxle.'`), 3000, `"The agent drew quuxle." (heard "${await inBoard(page, announced)}")`);
      assert.equal(await inBoard(page, `document.activeElement !== ${search}`), true, 'the search box is not focused, so no keyboard comes up');
      await shots(page, '07-touch.png');
    } finally {
      await page.cdpFrames('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
    }
  });
});
