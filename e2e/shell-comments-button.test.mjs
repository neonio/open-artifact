// End-to-end test of the Shell's comments button over a page that offers marks in comment mode, in Chrome: a real
// daemon (in this process, from source, in a temporary home) with a user type `annotating`, a static page that reports
// to the Shell the way a type's editor does (`chrome_report` with `comments.annotate: true`, three open comments) and
// keeps every `chrome_cmd` it is sent.
//
//  (a) The button's tip is two lines, "Comment or mark, 3 open" with C over one sentence, and the button is named
//      the same way with the sentence as its description.
//  (b) The caret menu starts with "Mark…", and choosing it reaches the page as `comments_mode` on with the pen.
//  (c) In a narrow window (the compact bar) the two-line tip stays inside the window.
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch } from './lib/browser.mjs';
import { byText, clickOn } from './lib/host-page.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 60000 };
/** In the static page's frame. */
const IN_PAGE = "location.hostname.endsWith('.frame.localhost')";
const BUTTON = "document.querySelector('[data-comments-button] button')";
const TIP = "document.querySelector('[data-tooltip-described]')";
const HINT = 'Select an element to comment, or draw on the artifact to show what you mean.';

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

/** A page that reports comments with marks to the Shell and keeps the commands it gets in `window.__commands`. */
const PAGE = `<!doctype html><meta charset="utf-8"><title>Annotating</title><h1>Annotating</h1>
<script>
  const report = { ready: true, comments: { available: true, on: false, open: false, count: 3, pageButton: false, annotate: true } };
  window.__commands = [];
  const send = () => parent.postMessage({ openArtifacts: 'chrome_report', protocol: 1, report }, '*');
  addEventListener('message', (event) => {
    if (event.source !== parent || !event.data || typeof event.data !== 'object') return;
    const message = event.data;
    if (message.openArtifacts === 'chrome_hello') send();
    if (message.openArtifacts !== 'chrome_cmd') return;
    window.__commands.push(JSON.parse(JSON.stringify({ cmd: message.cmd, on: message.on, tool: message.tool })));
    if (message.cmd === 'comments_mode') {
      report.comments.on = message.on !== false;
      send();
    }
  });
  send();
</script>
`;

/** The commands the page got. */
async function commands(page) {
  return (await page.evaluateAll(`${IN_PAGE} ? window.__commands : undefined`)).find(v => v !== undefined) ?? [];
}

/** Hovers the comments button and waits for its two-line tip: its lines, and its box against the window. */
async function tipOf(page) {
  assert.ok(await page.waitFor(`!!${BUTTON} && !${BUTTON}.disabled && ${BUTTON}.getAttribute('aria-label').startsWith('Comment or mark')`, 15000), 'the comments button never said Comment or mark');
  const at = await page.evaluate(`(() => { const r = ${BUTTON}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await page.hover(0, 0);
  await page.hover(...at);
  assert.ok(await page.waitFor(`!!${TIP}`, 5000), 'no two-line tip on hover');
  return page.evaluate(`(() => {
    const tip = ${TIP};
    const r = tip.getBoundingClientRect();
    return {
      title: tip.querySelector('[data-tooltip-title]').textContent,
      description: tip.querySelector('[data-tooltip-description]').textContent,
      left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: innerWidth, height: innerHeight,
    };
  })()`);
}

describe('the Shell’s comments button over a page that annotates', { skip: skip() }, () => {
  const ctx = {};

  before(async () => {
    const tmp = tmpDir('shell-comments-button');
    const type = path.join(tmp, 'types', 'annotating');
    fs.mkdirSync(type, { recursive: true });
    fs.writeFileSync(path.join(type, 'artifact-type.json'), JSON.stringify({ name: 'Annotating', description: 'A page that offers marks in comment mode.', when: 'Never.' }));
    fs.writeFileSync(path.join(type, 'index.html'), PAGE);
    const root = path.join(tmp, 'artifact');
    fs.mkdirSync(root);
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION']) delete process.env[name];
    Object.assign(process.env, {
      OPEN_ARTIFACTS_HOME: path.join(tmp, 'home'),
      OPEN_ARTIFACTS_USER_TYPES: path.join(tmp, 'types'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmp, 'servers'),
    });
    const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
    ctx.daemon = await startDaemon({ port: await freePort(), idleMs: 0, quiet: true, browse: null });
    ctx.id = ctx.daemon.store.create({ root, type: 'annotating', title: 'Annotating' }).id;
    ctx.browser = await launch({ width: 1100, height: 760 });
    ctx.page = await ctx.browser.load(`${ctx.daemon.origin}/a/${ctx.id}`, { ready: `${IN_PAGE} && !!document.querySelector('h1')`, ignore: [/favicon\.ico/] });
  });

  after(async () => {
    await ctx.narrow?.close();
    await ctx.browser?.close();
    await ctx.daemon?.close();
    removeTmp();
  });

  it('says "Comment or mark" with C over a sentence, and names the button the same way', T, async () => {
    const { page } = ctx;
    const tip = await tipOf(page);
    assert.match(tip.title, /^Comment or mark, 3 open\s*C/);
    assert.equal(tip.description, HINT);
    const named = await page.evaluate(`(() => { const b = ${BUTTON}; return { label: b.getAttribute('aria-label'), description: b.getAttribute('aria-description'), keys: b.getAttribute('aria-keyshortcuts') }; })()`);
    assert.deepEqual(named, { label: 'Comment or mark, 3 open', description: HINT, keys: 'C' });
  });

  it('starts its menu with Mark…, which reaches the page as comment mode with the pen', T, async () => {
    const { page } = ctx;
    await clickOn(page, "document.querySelector('[data-comments-button] button[aria-label=\"More comment options\"]')", 'the comments caret');
    const first = "document.querySelector('[role=menu] [role=menuitem]')";
    assert.ok(await page.waitFor(`${first}?.textContent.trim() === 'Mark…'`, 10000), 'the menu does not start with Mark…');
    await clickOn(page, byText('Mark…'), 'Mark…');
    assert.ok(await page.waitFor(`${BUTTON}?.getAttribute('aria-label') === 'Done commenting'`, 10000), 'comment mode did not come on');
    const got = await commands(page);
    assert.deepEqual(got.filter(c => c.cmd === 'comments_mode'), [{ cmd: 'comments_mode', on: true, tool: 'pen' }]);
    // The button itself turns comment mode off again, with no tool.
    await clickOn(page, BUTTON, 'the comments button');
    assert.ok(await page.waitFor(`${BUTTON}?.getAttribute('aria-label').startsWith('Comment or mark')`, 10000), 'comment mode did not go off');
    assert.deepEqual((await commands(page)).filter(c => c.cmd === 'comments_mode').at(-1), { cmd: 'comments_mode', on: false });
  });

  it('keeps the two-line tip inside a narrow window', T, async () => {
    ctx.narrow = await launch({ width: 360, height: 700 });
    const page = await ctx.narrow.load(`${ctx.daemon.origin}/a/${ctx.id}`, { ready: `${IN_PAGE} && !!document.querySelector('h1')`, ignore: [/favicon\.ico/] });
    const tip = await tipOf(page);
    assert.equal(tip.description, HINT);
    assert.ok(tip.left >= 0 && tip.right <= tip.width, `the tip runs past the window's sides: ${JSON.stringify(tip)}`);
    assert.ok(tip.top >= 0 && tip.bottom <= tip.height, `the tip runs past the window's top or bottom: ${JSON.stringify(tip)}`);
  });
});
