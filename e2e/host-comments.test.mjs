// Hosted comments run in the editor frame. Grant an editor access to the owner's agent, check the live
// composer in each built-in editor, and make sure comment-only access never reveals a delete action.
// A viewer and a visitor who is not signed in get no annotation tools on a whiteboard, and the host takes no marks from them.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch } from './lib/browser.mjs';
import { buttonNamed } from './lib/editor.mjs';
import { ANNOTATE_TOOLBAR, clickOn, COMMENTS_BUTTON, inFrame } from './lib/host-page.mjs';
import { until } from './lib/http.mjs';
import { browserOff, fixtures, removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const MAIN = path.join(repoRoot, 'packages/host/src/node/main.ts');
const samples = {
  slides: path.join(repoRoot, 'test-artifacts/slides/browser-smoke'),
  docs: path.join(repoRoot, 'test-artifacts/docs/browser-qa'),
  design: path.join(fixtures, 'design'),
  'design-system': path.join(fixtures, 'design-system'),
  motion: path.join(repoRoot, 'test-artifacts/motion/playback'),
  data: path.join(repoRoot, 'test-artifacts/data/sales-and-signups'),
  sheets: path.join(repoRoot, 'test-artifacts/sheets/sales'),
  whiteboard: path.join(repoRoot, 'test-artifacts/whiteboard/elements'),
};
const panel = "document.querySelector('[data-comments-panel-layer]')?.shadowRoot";
const composer = `document.querySelector('[data-comment-card=new] [data-comment-composer]') ||
  ${panel}?.querySelector('[data-comments-composer]')`;
const sendBox = `(function (c) {
  return c?.querySelector('[data-send-to-agent] input:enabled') ||
    [...(c?.querySelectorAll('[role=checkbox]') || [])].find(e => /^Send to /.test(e.textContent.trim()));
})(${composer})`;

function skip() {
  if (browserOff || !findChrome()) return 'no browser';
  const pages = ['dist/daemon/shell/index.html', 'dist/daemon/home/index.html', 'dist/server/support.js',
    ...Object.keys(samples).map(type => `dist/server/editors/${type}/index.html`)];
  return pages.every(file => fs.existsSync(path.join(repoRoot, file))) ? false : 'run npm run build first';
}

async function compose(page, type) {
  if (type === 'docs') {
    const paragraph = "document.querySelector('.doc-text h1,.doc-text p')";
    assert.ok(await page.waitFor(paragraph, 15000));
    const point = await inFrame(page, `() => { const r = ${paragraph}.getBoundingClientRect(); return [r.x + 10, r.y + r.height / 2]; }`);
    const top = await page.evaluate("document.querySelector('iframe').getBoundingClientRect().top");
    await page.clickTimes(point[0], point[1] + top, 2);
    const comment = buttonNamed('Comment');
    assert.ok(await page.waitFor(comment, 10000), 'no Comment action on the selection');
    await page.evaluateAll(`(${comment})?.click()`);
  } else {
    if (type === 'whiteboard') assert.ok(await page.waitFor("document.querySelector('.wb-foot')", 20000), 'no board');
    const more = `document.querySelector('button[aria-label="More comment options"]:enabled')`;
    assert.ok(await page.waitFor(more, 15000), 'no comment menu');
    await page.evaluate(`${more}.click()`);
    const list = "[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Show all comments'))";
    assert.ok(await page.waitFor(list, 15000), 'no Show all comments');
    await page.evaluate(`${list}.click()`);
    const add = `${panel}?.querySelector('[data-comments-compose]')`;
    assert.ok(await page.waitFor(add, 15000), 'no Add comment');
    await page.evaluateAll(`${add}?.click()`);
  }
  assert.ok(await page.waitFor(`(${composer})?.querySelector('textarea')`, 15000), 'no comment composer');
}

describe('hosted comment permissions', { skip: skip(), timeout: 600000 }, () => {
  const ids = {};
  let host, owner, guest, commenter, home, app;
  before(async () => {
    const server = createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    await new Promise(resolve => server.close(resolve));
    app = `http://localhost:${port}`;
    const env = {
      ...process.env, OA_DATA_DIR: tmpDir('host-comments'), OA_BIND: '127.0.0.1', OA_PORT: String(port),
      OA_APP_ORIGIN: app, OA_CONTENT_ORIGIN: `http://{id}.content.localhost:${port}`,
    };
    delete env.OA_OWNER_KEY;
    delete env.OA_SIGNING_KEYS;
    for (const [type, folder] of Object.entries(samples)) {
      const imported = spawnSync(process.execPath, [MAIN, 'import', folder], { env, encoding: 'utf8', timeout: 60000 });
      assert.equal(imported.status, 0, imported.stderr);
      ids[type] = /as (art_[0-9a-z]+)/.exec(imported.stdout)?.[1];
      assert.ok(ids[type], imported.stdout);
    }
    let log = '';
    host = spawn(process.execPath, [MAIN, 'serve'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    host.stdout.on('data', chunk => (log += chunk));
    host.stderr.on('data', chunk => (log += chunk));
    const signIn = () => /(http:\/\/\S+\/auth\/sign-in#key=\S+)/.exec(log)?.[1];
    assert.ok(await until(signIn, 30000), 'no sign-in address');
    owner = await launch();
    guest = await launch({ width: 1280, height: 860 });
    home = await owner.load(signIn(), { ready: "document.getElementById('key')?.value.length > 0" });
    await clickOn(home, "document.querySelector('form[action=\"/auth/owner-key\"] button[type=submit]')");
    assert.ok(await home.waitFor("document.querySelector('input[data-home-upload]')", 20000));
  });
  after(async () => {
    await commenter?.close();
    await guest?.close();
    await owner?.close();
    if (host && host.exitCode === null) {
      host.kill('SIGTERM');
      if (!(await until(() => host.exitCode !== null || host.signalCode, 5000))) host.kill('SIGKILL');
    }
    removeTmp();
  });

  const share = (type, enabled) => {
    const body = { id: ids[type], access: 'link', links: { editor: true, commenter: true }, settings: { editorsCanAskAgent: enabled } };
    return home.evaluate(`fetch('/api/open-artifacts.artifact.share', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(body)})
    }).then(r => r.json())`);
  };
  async function join(t, type, role, enabled) {
    const result = await share(type, enabled);
    const name = "document.querySelector('input[name=name]')";
    const browser = role === 'editor' ? guest : (commenter ??= await launch({ width: 1280, height: 860 }));
    const page = await browser.load(result.links[role].url, { ready: name, timeout: 30000 });
    t.after(() => page.close());
    await clickOn(page, name);
    await page.type(role === 'editor' ? 'Editor' : 'Reviewer');
    await clickOn(page, "document.querySelector('form button[type=submit]')");
    assert.ok(await page.waitFor("document.querySelector('[data-comments-button] button')", 30000), 'no Comments button');
    await compose(page, type);
    const session = await inFrame(page, "async base => (await fetch(base + '_api/session')).json()");
    assert.equal(session.viewer.role, role);
    assert.equal(session.agent.available, enabled && role === 'editor');
    return page;
  }

  async function post(page, text, send) {
    // Docs may start with the send box already checked.
    await page.evaluateAll(`(box => {
      if (box && (box.checked || box.getAttribute('aria-checked') === 'true') !== ${send}) box.click();
    })(${sendBox})`);
    await page.evaluateAll(`(${composer})?.querySelector('textarea')?.focus()`);
    await page.type(text);
    await page.press('Enter');
    const saved = () => inFrame(page, `async base => {
      const { threads } = await (await fetch(base + '_api/comments')).json();
      return threads.find(t => t.messages[0].text.includes(${JSON.stringify(text)}));
    }`);
    let thread;
    assert.ok(await until(async () => {
      thread = await saved();
      return send ? thread?.agent : thread;
    }, 20000, 250), 'the host did not receive the comment');
    assert.equal(thread.messages[0].author.name, send ? 'Editor' : 'Reviewer');
    if (send) assert.match(thread.agent.status, /^(pending|delivered)$/);
    else assert.equal(thread.agent, undefined);
    return thread;
  }

  for (const type of Object.keys(samples)) {
    it(`${type} lets an authorized editor send a comment`, async t => {
      const page = await join(t, type, 'editor', true);
      assert.ok(await page.waitFor(sendBox, 12000), 'the editor cannot send');
      if (type === 'slides' || type === 'docs') {
        await share(type, false);
        assert.ok(await page.waitFor(`(${composer})?.querySelector('textarea') && !(${sendBox})`, 20000), 'revocation left Send enabled');
        await share(type, true);
        assert.ok(await page.waitFor(sendBox, 20000), 'the renewed grant did not arrive');
      }
      await post(page, 'Please review this draft', true);
    });
  }
  for (const type of ['slides', 'design', 'design-system', 'docs']) {
    it(`${type} lets a commenter post but never remove even their own thread`, async t => {
      const page = await join(t, type, 'commenter', true);
      assert.equal(await inFrame(page, `() => Boolean(${sendBox})`), false);
      const text = 'Comment only';
      const thread = await post(page, text, false);
      if (type === 'docs') {
        const more = `document.querySelector('[data-comment-card="${thread.id}"] button[aria-label="More options"]')`;
        assert.ok(await page.waitFor(more, 10000));
        await page.evaluateAll(`${more}?.click()`);
        assert.ok(await page.waitFor("Array.from(document.querySelectorAll('[role=menuitem]')).some(e => e.textContent === 'Edit')"));
        assert.equal(await inFrame(page, "() => Array.from(document.querySelectorAll('[role=menuitem]')).some(e => e.textContent.startsWith('Delete'))"), false);
      } else {
        const row = `[...(${panel}?.querySelectorAll('[data-comments-panel] article') || [])].find(el => el.textContent.includes('${text}'))`;
        assert.ok(await page.waitFor(`(${row})?.querySelector('button[aria-label="Resolve"]')`, 10000), 'the commenter lost Resolve');
        // An open row's only overflow action is Delete. Check both this reviewer's and the editor's rows.
        assert.equal(await inFrame(page, `() => !!${panel}.querySelector('[data-comments-panel] article button[aria-label="More options"]')`), false, 'the row offers Delete thread');
      }
    });
  }

  // Marks are part of commenting: a person who may only look gets no annotation tools, and the host takes no marks
  // from them. A viewer joins by the viewer link; a visitor who is not signed in opens the artifact made public.
  it('whiteboard gives a viewer and a signed-out visitor no mark tools, and takes no marks from them', async t => {
    const id = ids.whiteboard;
    const marks = { version: 1, space: { kind: 'board', unit: 'units' }, frame: { x: 0, y: 0, w: 100, h: 60 }, marks: [{ kind: 'rect', color: '#e03131', x1: 10, y1: 10, x2: 90, y2: 50, width: 4 }] };
    const check = async (page, who) => {
      assert.ok(await page.waitFor("document.querySelector('.wb-foot')", 30000), `${who}: no board`);
      // The Shell's comments button, where there is one, is off and does not offer marks; its caret menu has no Mark….
      assert.equal(await page.evaluate("!!document.querySelector('[data-comments-button][data-comments-annotate]')"), false, `${who}: the Shell offers marks`);
      assert.equal(await page.evaluate(`!!${COMMENTS_BUTTON} && !${COMMENTS_BUTTON}.disabled`), false, `${who}: the comments button is on`);
      assert.equal(await page.evaluate("!!document.querySelector('[data-comments-annotate-item]')"), false, `${who}: an Mark… item`);
      // The comment key on the board opens no annotation tools either.
      const foot = await inFrame(page, "() => (r => [r.x + r.width / 2, r.y - 200])(document.querySelector('.wb-surface').getBoundingClientRect())");
      const top = await page.evaluate("document.querySelector('iframe').getBoundingClientRect().top");
      await page.click(foot[0], foot[1] + top);
      await page.press('c');
      await new Promise(resolve => setTimeout(resolve, 500));
      assert.equal(await inFrame(page, `() => !!${ANNOTATE_TOOLBAR}?.querySelector('[data-annotate-tools]')`), false, `${who}: annotation tools in the page`);
      // The page's own route refuses a comment with marks, as it refuses any comment from them.
      const status = await inFrame(page, `async base => (await fetch(base + '_api/comments/create', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input: { anchor: '{"element":"e1"}', label: 'Note', text: 'Marked by ${who}', annotation: ${JSON.stringify(marks)} } }) })).status`);
      assert.ok(status === 401 || status === 403, `${who}: a comment with marks answered ${status}`);
    };

    // The viewer.
    const shared = await home.evaluate(`fetch('/api/open-artifacts.artifact.share', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify({ id, access: 'link', links: { viewer: true } })}) }).then(r => r.json())`);
    assert.ok(shared.links?.viewer?.url, JSON.stringify(shared));
    const viewerBrowser = await launch({ width: 1280, height: 860 });
    t.after(() => viewerBrowser.close());
    const viewer = await viewerBrowser.load(shared.links.viewer.url, { ready: "document.querySelector('input[name=name]')", timeout: 30000 });
    await clickOn(viewer, "document.querySelector('input[name=name]')");
    await viewer.type('Vera');
    await clickOn(viewer, "document.querySelector('form button[type=submit]')");
    assert.ok(await viewer.waitFor(`location.pathname === '/a/${id}'`, 20000), 'the viewer did not get in');
    assert.equal((await inFrame(viewer, "async base => (await (await fetch(base + '_api/session')).json()).viewer.role")), 'viewer');
    await check(viewer, 'viewer');

    // The signed-out visitor.
    const made = await home.evaluate(`fetch('/api/open-artifacts.artifact.share', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify({ id, access: 'public' })}) }).then(r => r.status)`);
    assert.equal(made, 200, 'made public');
    const visitorBrowser = await launch({ width: 1280, height: 860 });
    t.after(() => visitorBrowser.close());
    const visitor = await visitorBrowser.load(`${app}/a/${id}`, { ready: "document.querySelector('iframe')", timeout: 30000 });
    assert.ok(await visitor.waitFor("location.hostname.endsWith('.content.localhost') && document.querySelector('.wb-foot')", 30000), 'the public board did not draw');
    await check(visitor, 'visitor');

    // Nothing was added.
    const threads = await inFrame(viewer, "async base => (await (await fetch(base + '_api/comments')).json()).threads.map(t => t.messages[0].text)");
    assert.equal(threads.some(text => /^Marked by /.test(text)), false, JSON.stringify(threads));
  });
});
