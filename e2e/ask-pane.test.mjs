// The Ask pane beside an artifact's page (#160), in Chrome against a real daemon (from source, in a temporary
// OPEN_ARTIFACTS_HOME) with one scripted session that owns a static artifact:
//   (a) its inner edge widens it with the real mouse; the width is kept for the next page, the keys move it, and a
//       double click puts it back;
//   (b) images added to the box (picked, pasted) are kept on this computer and go to the session with the words: the
//       wake names their paths, and the pane's log names them.
// OA_E2E_SHOTS=<folder> saves ask-wide.png (the pane dragged wider, its edge showing), ask-images.png (two images and
// the words in the box) and ask-sent.png (the message in the log, naming its images).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createHarness, readDaemon } from '@openartifactsai/harness-kit';
import { ScriptedAgent } from '../examples/harness-node/agent.mjs';
import { callerOf } from '../examples/harness-node/harness.mjs';
import { registerTools } from '../examples/harness-node/tools.mjs';
import { wakeHandler } from '../examples/harness-node/wakes.mjs';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { png, until } from './lib/http.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 120000 };
const shots = screenshots();
const CLI = path.join(repoRoot, 'packages', 'daemon', 'src', 'bin', 'open-artifacts.ts');
const SHELL_BUILT = path.join(repoRoot, 'dist', 'daemon', 'shell', 'index.html');

function noBrowser() {
  if (browserOff) return 'E2E_BROWSER=0';
  if (!fs.existsSync(SHELL_BUILT)) return 'the Shell is not built (npm run build): no dist/daemon/shell/index.html';
  try {
    findChrome();
  } catch {
    return 'no Chrome on this computer';
  }
  return false;
}
const skip = noBrowser();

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

const PANE = "document.querySelector('[data-ask-pane]')";
const EDGE = "document.querySelector('[data-ask-edge]')";
const BOX = "document.querySelector('[data-ask-pane] textarea')";
const ASK_BUTTON = "[...document.querySelectorAll('button[aria-expanded]')].find(b => /^Ask /.test(b.textContent.trim()))";
const middle = selector => `(() => { const e = ${selector}; if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? [r.x + r.width / 2, r.y + r.height / 2] : null; })()`;
/**
 * After the pane changed width, a moment for the browser to route the mouse by the new layout: a press at once can still
 * reach the artifact's frame where the edge was drawn before. A person never presses that quickly.
 */
const settle = () => new Promise(resolve => setTimeout(resolve, 400));
const paneWidth = page => page.evaluate(`Math.round(${PANE}.getBoundingClientRect().width)`);
const keptWidth = page => page.evaluate("localStorage.getItem('open-artifacts-ask-width')");

// One case at a time: each drives the mouse in a tab of its own, and only the tab in front gets it.
describe('the Ask pane', { skip, concurrency: 1 }, () => {
  const ctx = { wakes: [] };

  before(async () => {
    const root = tmpDir('ask-pane');
    ctx.home = path.join(root, 'home');
    const types = path.join(root, 'types');
    const builtin = path.join(root, 'builtin');
    ctx.workspace = path.join(root, 'work');
    for (const dir of [types, builtin, ctx.workspace]) fs.mkdirSync(dir, { recursive: true });
    const note = path.join(types, 'note');
    fs.mkdirSync(note);
    fs.writeFileSync(path.join(note, 'artifact-type.json'), JSON.stringify({ name: 'Note', description: 'A one-page note as a local HTML file.', when: 'The person wants a short note.' }));
    fs.writeFileSync(path.join(note, 'index.html'), '<!doctype html><meta charset="utf-8"><title>note</title><h1>Launch notes</h1>\n');

    const env = {
      ...process.env,
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_USER_TYPES: types,
      OPEN_ARTIFACTS_BUILTIN_TYPES: builtin,
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_IDLE_MS: '0',
      OPEN_ARTIFACTS_WAKE_MERGE_MS: '20',
    };
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION']) delete env[name];
    let log = '';
    ctx.daemon = spawn(process.execPath, [CLI, 'daemon', 'run', '--port', String(await freePort())], { env, cwd: ctx.workspace, stdio: ['ignore', 'pipe', 'pipe'] });
    ctx.daemon.stdout.on('data', chunk => (log += chunk));
    ctx.daemon.stderr.on('data', chunk => (log += chunk));
    const stopDaemon = () => ctx.daemon.exitCode === null && ctx.daemon.kill('SIGKILL');
    process.on('exit', stopDaemon);
    assert.ok(await until(() => fs.existsSync(path.join(ctx.home, 'daemon.json')), 30000), `the daemon did not start:\n${log}`);
    const state = await readDaemon(ctx.home);

    ctx.agent = new ScriptedAgent({ id: 'ask-1', workspace: ctx.workspace, title: 'Ask chat' });
    ctx.host = await createHarness({
      harness: 'ask-app',
      agentName: 'Helper',
      home: ctx.home,
      autoStart: false,
      commands: ['open-artifacts'],
      caps: { wake: { resume: true }, tools: 'native', library: 'own' },
      wake: wakeHandler(new Map([[ctx.agent.id, ctx.agent]]), { onWake: params => ctx.wakes.push(params) }),
    });
    await ctx.host.attach({ ...callerOf(ctx.agent), title: ctx.agent.title, status: 'idle' });
    await registerTools(ctx.host, ctx.agent);
    const quick = await ctx.agent.runTool('Artifact', { action: 'quickstart', type: 'note' });
    const made = await ctx.agent.runTool('Artifact', { ...quick.create, title: 'Launch notes', open: 'never' });
    assert.equal(made.error, undefined, JSON.stringify(made.error));
    ctx.root = made.root;
    ctx.shell = `${state.url}/a/${made.url.split('/').pop()}`;
    ctx.browser = await launch({ width: 1440, height: 900 });
  });

  after(async () => {
    await ctx.browser?.close();
    ctx.host?.close();
    if (ctx.daemon?.exitCode === null) ctx.daemon.kill('SIGKILL');
    removeTmp();
  });

  /** The artifact's page with the Ask pane open. */
  async function openPane() {
    const page = await ctx.browser.load(ctx.shell, { ready: ASK_BUTTON });
    const at = await page.evaluate(middle(ASK_BUTTON));
    assert.ok(at, 'the Shell shows no Ask button');
    await page.click(...at);
    assert.ok(await page.waitFor(`${EDGE} && ${BOX}`, 10000), 'the Ask pane did not open');
    // It slides in: measured before it is in place, a press would miss its edge.
    assert.ok(await page.waitFor(`Math.round(${PANE}.getBoundingClientRect().right) === innerWidth && !${PANE}.getAnimations({ subtree: true }).length`, 10000), 'the Ask pane did not come to rest');
    // The owner session, named as soon as the page has its finished boot (#160: a record read while the boot was
    // pending was dropped, and the pane said no session owned it, so Enter tried to hand it over).
    assert.ok(await page.waitFor(`${PANE}.innerText.includes('Helper is idle')`, 5000), `the pane does not name the owner: ${await page.evaluate(`${PANE}.innerText.slice(0, 80)`)}`);
    await settle();
    return page;
  }

  it('(a) the edge widens the pane with the mouse and the keys, keeps the width, and a double click puts it back', T, async () => {
    const page = await openPane();
    assert.equal(await paneWidth(page), 360, 'the pane starts at its first width');
    const edge = await page.evaluate(`(() => { const r = ${EDGE}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + 120]; })()`);
    await page.dragMouse(edge, [edge[0] - 200, edge[1]], { steps: 12 });
    assert.ok(await until(async () => (await paneWidth(page)) === 560, 3000), `dragged 200px wider: ${await paneWidth(page)}`);
    assert.equal(await keptWidth(page), '560', 'the width is kept in this browser');
    assert.equal(await page.evaluate(`${EDGE}.getAttribute('aria-valuenow')`), '560');
    await page.hover(...(await page.evaluate(middle(EDGE))));
    await new Promise(resolve => setTimeout(resolve, 600));
    await shots(page, 'ask-wide.png');
    // Over the page's frame, the drag kept going: the cover took the pointer, and nothing in the frame was hit.
    await page.dragMouse([edge[0] - 200, edge[1]], [100, edge[1]], { steps: 12 });
    assert.equal(await paneWidth(page), 720, 'the pane stops at its widest');
    await page.close();

    // The next page opens it at the width kept.
    const next = await openPane();
    assert.equal(await paneWidth(next), 720, 'the next page keeps the width');
    await next.evaluate(`${EDGE}.focus()`);
    await next.press('ArrowRight');
    assert.ok(await until(async () => (await paneWidth(next)) === 712, 3000), `ArrowRight narrows it by 8px: ${await paneWidth(next)}`);
    await next.press('Home');
    assert.ok(await until(async () => (await paneWidth(next)) === 360, 3000), 'Home: its narrowest');
    await next.press('End');
    assert.ok(await until(async () => (await paneWidth(next)) === 720, 3000), 'End: its widest');
    await settle();
    const grip = await next.evaluate(`(() => { const r = ${EDGE}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + 120]; })()`);
    await next.clickTimes(...grip, 2);
    assert.ok(await until(async () => (await paneWidth(next)) === 360, 3000), `a double click puts it back: ${await paneWidth(next)}`);
    assert.equal(await keptWidth(next), '360');
    assert.deepEqual(next.problems.filter(p => !/favicon/.test(p)), [], 'no errors on the page');
    await next.close();
  });

  it('(b) images picked and pasted go to the session with the words, as files it can open', T, async () => {
    const page = await openPane();
    const dir = tmpDir('ask-pane-files');
    const shot = path.join(dir, 'hero shot.png');
    const logo = path.join(dir, 'logo.svg');
    fs.writeFileSync(shot, png([20, 30, 40], { width: 64, height: 64 }));
    fs.writeFileSync(logo, '<svg xmlns="http://www.w3.org/2000/svg"/>');

    // The artifact's own page, marked: images kept for the agent are not its files, so it is not loaded again.
    const PAGE_MARK = "location.pathname.startsWith('/a/') ? undefined : (window.__notReloaded ??= true)";
    assert.ok((await page.evaluateAll(PAGE_MARK)).includes(true), 'the artifact page is not in a frame');

    // Picked: the PNG goes in, the SVG stays out and is named.
    const { result } = await page.cdp('Runtime.evaluate', { expression: "document.querySelector('[data-testid=ask-images-input]')" });
    assert.ok(result.objectId, 'the box has no image picker');
    await page.cdp('DOM.setFileInputFiles', { files: [shot, logo], objectId: result.objectId });
    assert.ok(await page.waitFor("document.querySelectorAll('[data-testid=ask-images] li').length === 1", 10000), 'the PNG was not added');
    assert.match(await page.evaluate("document.querySelector('[data-ask-pane] [role=alert]')?.textContent ?? ''"), /Only PNG, JPEG, GIF, and WebP/);
    assert.ok(await page.waitFor("!document.querySelector('[data-testid=ask-images] [role=status]')", 10000), 'the image was not kept');

    // Pasted alone, a picture is added; pasted with words, the words are what was meant.
    const pasted = await page.evaluate(`(() => {
      const box = ${BOX};
      box.focus();
      const gif = Uint8Array.from(atob('R0lGODlhAQABAIABAP8AAP///ywAAAAAAQABAAACAkQBADs='), c => c.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([gif], 'clip.gif', { type: 'image/gif' }));
      return box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    })()`);
    assert.equal(pasted, false, 'the picture paste was taken by the box');
    assert.ok(await page.waitFor("document.querySelectorAll('[data-testid=ask-images] li').length === 2 && !document.querySelector('[data-testid=ask-images] [role=status]')", 10000), 'the pasted picture was not added');
    assert.ok(await page.waitFor("[...document.querySelectorAll('[data-testid=ask-images] img')].every(img => img.complete && img.naturalWidth > 0)", 5000), 'a thumbnail is not drawn');

    // A file that starts as a GIF and is cut short is kept, shows an icon in place of a picture, and can be taken out.
    await page.evaluate(`(() => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob('R0lGODlhAQABAAAAACw='), c => c.charCodeAt(0))], 'cut.gif', { type: 'image/gif' }));
      ${BOX}.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    })()`);
    const third = "document.querySelectorAll('[data-testid=ask-images] li')[2]";
    assert.ok(await page.waitFor(`${third} && !${third}.querySelector('[role=status]') && !${third}.querySelector('img') && !!${third}.querySelector('svg')`, 10000), 'a picture the browser cannot draw does not show the icon');
    await page.click(...(await page.evaluate(middle(`${third}.querySelector('button[aria-label^="Remove"]')`))));
    assert.ok(await page.waitFor("document.querySelectorAll('[data-testid=ask-images] li').length === 2", 5000), 'the image was not taken out');

    // No words yet: nothing goes, and the pane says why.
    const wakes = ctx.wakes.length;
    await page.click(...(await page.evaluate(middle(BOX))));
    await page.press('Enter');
    assert.match(await page.evaluate("document.querySelector('[data-ask-pane] form')?.innerText ?? ''"), /Add a few words to send the images/);

    await page.type('Use these for the hero');
    await shots(page, 'ask-images.png');
    await page.press('Enter');
    assert.ok(await until(() => ctx.wakes.length > wakes, 10000), 'the session was not woken');
    const request = ctx.wakes.at(-1).source.requests.at(-1);
    assert.equal(request.text, 'Use these for the hero');
    assert.deepEqual(request.attachments.map(a => [a.name, a.type]), [['hero shot.png', 'image/png'], ['clip.gif', 'image/gif']]);
    for (const attachment of request.attachments) {
      assert.ok(attachment.path.startsWith(path.join(fs.realpathSync(ctx.root), '_agent', 'attachments')) || attachment.path.startsWith(path.join(ctx.root, '_agent', 'attachments')), attachment.path);
      assert.ok(fs.existsSync(attachment.path), `the agent can open ${attachment.path}`);
      assert.ok(ctx.wakes.at(-1).text.includes(attachment.path), 'the agent reads the path');
    }
    assert.deepEqual(fs.readFileSync(request.attachments[0].path), fs.readFileSync(shot), 'the bytes the person picked');

    // The box is empty again; the log names what went with the words.
    assert.ok(await page.waitFor("!document.querySelector('[data-testid=ask-images]') && document.querySelector('[data-testid=ask-sent-images]')", 10000), `the box kept the images, or the log does not name them: ${JSON.stringify(page.problems)}`);
    assert.equal(await page.evaluate("document.querySelector('[data-testid=ask-sent-images]').innerText.replace(/\\s+/g, ' ').trim()"), 'hero shot.png clip.gif');
    await shots(page, 'ask-sent.png');
    // A page that hears its files changed is loaded again a second later: wait that out.
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.ok((await page.evaluateAll("location.pathname.startsWith('/a/') ? undefined : window.__notReloaded")).includes(true), 'adding images loaded the artifact page again');
    assert.deepEqual(page.problems.filter(p => !/favicon/.test(p)), [], 'no errors on the page');
    await page.close();
  });
});
