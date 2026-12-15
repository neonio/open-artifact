// A library folder's own pages on a site, in Chrome: the real Node host (`packages/host`) behind the test sign-in
// proxy (the `header-auth` example), twice: one site that lets guests in (the default) and one with `OA_GUESTS=false`.
// Ann owns everything: a folder "Team" (with a description) holding Alpha and Beta, a subfolder "Drafts" holding Gamma,
// and Delta outside the folder.
//
//  (a) The reading view, `/f/<id>/<artifact>`: the rail has the folder's name, its description, All contents and the
//      tree, the artifact shown marked; a subfolder opens and its artifact is a link that moves there; an artifact that
//      is not in the folder goes back to `/f/<id>`; All contents is `/f/<id>?list`.
//  (b) In a narrow window the rail is a drawer, opened from a bar with the position ("2 / 3"); Next moves on.
//  (c) A guest (not signed in) opens the folder's link, gives a name and lands on the listing the site writes for them:
//      the folder's name, its description and its tree, with no way to a library.
//  (d) Ann's Share dialog for the folder lists the guest under "People who joined"; Remove (which asks first) takes
//      them off, and the guest's next visit is sent to sign in.
//  (e) With a home page (set through `folders.update`, as the site's library page sends it), `/f/<id>` opens it in the
//      reading view, first in the rail; `/f/<id>?list` is still the library page.
//  (f) On the site with `OA_GUESTS=false`: the dialog says "Anyone signed in with the link", and someone not signed in
//      who opens the folder's link is sent to sign in, coming back to the link.
//
// `OA_E2E_SHOTS=<folder>` saves screenshots (names start `site-`): the reading view wide and narrow (drawer open), the
// guest's listing, the dialog with a guest (in English and in Chinese) and the dialog on the site that needs sign-in.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { freePort, zipFolder } from './lib/cloudflare.mjs';
import { until } from './lib/http.mjs';
import { startSignInProxy } from './lib/proxy.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 180000 };
const MAIN = path.join(repoRoot, 'packages', 'host', 'src', 'node', 'main.ts');
const HEADER_AUTH = path.join(repoRoot, 'examples', 'host-plugins', 'header-auth.mjs');
const BRANDED = path.join(repoRoot, 'e2e', 'fixtures', 'host-plugins', 'no-export.mjs');
const SAMPLE = path.join(repoRoot, 'test-artifacts', 'whiteboard', 'elements');
const ANN = 'ann@corp.example';
const IGNORE = [/favicon\.ico/, /HTTP 40[13]/, /status of 40[13]/];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const shots = screenshots();
const q = selector => `document.querySelector(${JSON.stringify(selector)})`;
const LIBRARY = '[data-site-library] [data-testid=open-artifacts-page]';
const TITLE = '[data-testid=folder-title]';
const SHARE = '[data-folder-share-dialog]';
const RAIL = 'nav.oa-f-rail';
const card = id => `[data-artifact="${id}"]`;

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  const built = ['dist/daemon/home/index.html', 'dist/daemon/shell/index.html'];
  const missing = built.filter(f => !fs.existsSync(path.join(repoRoot, f)));
  return missing.length ? `the host's pages are not built (npm run build): no ${missing.join(', ')}` : false;
}

/** A site on free ports behind the sign-in proxy, with its own data folder; `env` adds to its settings. */
async function startSite(dir, env = {}) {
  const secret = randomBytes(24).toString('hex');
  const hostPort = await freePort();
  const port = await freePort();
  const app = `http://localhost:${port}`;
  const all = {
    ...process.env,
    OA_DATA_DIR: path.join(dir, 'data'),
    OA_PORT: String(hostPort),
    OA_BIND: '127.0.0.1',
    OA_APP_ORIGIN: app,
    OA_CONTENT_ORIGIN: `http://{id}.content.localhost:${port}`,
    OA_SIGNUP: 'open',
    OA_OWNERS: ANN,
    OA_PLUGINS: JSON.stringify([{ use: HEADER_AUTH, config: { secret: { env: 'PROXY_SECRET' } } }, { use: BRANDED }]),
    PROXY_SECRET: secret,
    ...env,
  };
  for (const key of ['OA_OWNER_KEY', 'OA_SIGNING_KEYS', 'OA_PLUGINS_FILE', 'OA_LINK_MAX_ROLE', ...(env.OA_GUESTS ? [] : ['OA_GUESTS'])]) delete all[key];
  const site = { app, log: '', sessions: {} };
  site.host = spawn(process.execPath, [MAIN, 'serve'], { env: all, stdio: ['ignore', 'pipe', 'pipe'] });
  site.host.stdout.on('data', chunk => (site.log += chunk));
  site.host.stderr.on('data', chunk => (site.log += chunk));
  site.kill = () => site.host.exitCode === null && site.host.kill('SIGKILL');
  process.on('exit', site.kill);
  await until(() => /plugins: /.test(site.log) || site.host.exitCode !== null, 30000);
  assert.equal(site.host.exitCode, null, `the host did not start:\n${site.log}`);
  site.proxy = await startSignInProxy(port, hostPort, secret);

  /** A request through the proxy as `email` (null: nobody), with that person's site session once they have one. */
  site.as = async (email, route, init = {}) => {
    const cookies = [email ? `e2e_who=${encodeURIComponent(email)}` : '', email && site.sessions[email] ? site.sessions[email] : ''].filter(Boolean).join('; ');
    const write = init.method && init.method !== 'GET';
    return fetch(`${app}${route}`, { ...init, redirect: 'manual', headers: { ...(cookies ? { cookie: cookies } : {}), ...(write ? { origin: app } : {}), ...(init.headers ?? {}) } });
  };
  /** A Library API route as `email`: its JSON (a POST with `body`). */
  site.api = async (email, route, body) => {
    const answer = await site.as(email, `/api/open-artifacts.${route}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    const text = await answer.text();
    assert.ok(answer.ok, `${route} as ${email}: ${answer.status} ${text}`);
    return JSON.parse(text);
  };
  const me = await site.as(ANN, '/api/open-artifacts.auth.me');
  assert.equal(me.status, 200);
  const session = (me.headers.getSetCookie?.() ?? []).map(line => line.split(';')[0]).find(pair => pair.startsWith('oa_session='));
  if (session) site.sessions[ANN] = session;
  site.close = async () => {
    site.proxy?.close();
    const exited = new Promise(resolve => (site.host.exitCode !== null ? resolve() : site.host.once('exit', resolve)));
    site.host.kill('SIGTERM');
    await Promise.race([exited, sleep(5000)]);
    site.kill();
    process.off('exit', site.kill);
  };
  return site;
}

describe("a library folder's pages on a site", { skip: skip() }, () => {
  const ctx = { browsers: {}, signedIn: new Set() };
  const ids = {};

  before(async () => {
    ctx.dir = tmpDir('site-folder-pages');
    ctx.site = await startSite(path.join(ctx.dir, 'guests'));
    ctx.closed = await startSite(path.join(ctx.dir, 'closed'), { OA_GUESTS: 'false' });
    const { api, as } = ctx.site;
    const zip = await zipFolder(SAMPLE);
    for (const [key, title] of [['alpha', 'Alpha board'], ['beta', 'Beta board'], ['gamma', 'Gamma board'], ['delta', 'Delta board']]) {
      const made = await as(ANN, '/api/open-artifacts.artifacts.import', { method: 'POST', headers: { 'content-type': 'application/zip' }, body: zip });
      assert.equal(made.status, 201, await made.clone().text());
      ids[key] = (await made.json()).id;
      await api(ANN, 'artifacts.update', { id: ids[key], title });
    }
    ids.team = (await api(ANN, 'folders.create', { name: 'Team', parentId: null })).folder.id;
    ids.drafts = (await api(ANN, 'folders.create', { name: 'Drafts', parentId: ids.team })).folder.id;
    await api(ANN, 'folders.update', { id: ids.team, description: 'Boards for the harbour project.' });
    for (const [key, to] of [['alpha', ids.team], ['beta', ids.team], ['gamma', ids.drafts]]) await api(ANN, 'folders.move', { kind: 'artifact', id: ids[key], to });
    // Its links: anyone with the viewer link gets in.
    const shared = await api(ANN, 'folder.share', { id: ids.team, access: 'link', links: { viewer: true } });
    ctx.link = shared.links.viewer.url;
    assert.match(ctx.link, /\/s\//);
    ctx.closedFolder = (await ctx.closed.api(ANN, 'folders.create', { name: 'Closed', parentId: null })).folder.id;
    ctx.closedLink = (await ctx.closed.api(ANN, 'folder.share', { id: ctx.closedFolder, access: 'link', links: { viewer: true } })).links.viewer.url;

    ctx.browsers.ann = await launch({ width: 1280, height: 860 });
    ctx.browsers.narrow = await launch({ width: 420, height: 820 });
    ctx.browsers.guest = await launch({ width: 1280, height: 860 });
    ctx.browsers.zh = await launch({ width: 1280, height: 860, args: ['--lang=zh-CN', '--accept-lang=zh-CN,zh'] });
  });

  after(async () => {
    for (const browser of Object.values(ctx.browsers)) await browser?.close();
    await ctx.site?.close();
    await ctx.closed?.close();
    removeTmp(ctx.dir);
  });

  /** `who`'s browser at `route` of `site`, signed in as Ann through the proxy first (once per browser and site). */
  const asAnn = async (who, route, ready, site = ctx.site) => {
    const browser = ctx.browsers[who];
    const key = `${who} ${site.app}`;
    if (!ctx.signedIn.has(key)) {
      const first = await browser.load(`${site.app}/__as/${encodeURIComponent(ANN)}`, { ready: "document.readyState === 'complete'", ignore: IGNORE });
      await first.close();
      ctx.signedIn.add(key);
    }
    const page = await browser.load(`${site.app}${route}`, { ready, ignore: IGNORE });
    await page.colorScheme('light');
    return page;
  };
  const middle = async (page, selector) => {
    assert.ok(await page.waitFor(`!!${q(selector)} && ${q(selector)}.getClientRects().length > 0`, 10000), `nothing to click: ${selector}`);
    return page.evaluate(`(() => { const e = ${q(selector)}; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  };
  const clickOn = async (page, selector) => page.click(...(await middle(page, selector)));
  const clickText = async (page, selector, text) => {
    const find = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.trim().startsWith(${JSON.stringify(text)}) && e.getClientRects().length)`;
    assert.ok(await page.waitFor(`!!(${find})`, 10000), `no ${selector} says ${text}`);
    const at = await page.evaluate(`(() => { const e = ${find}; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await page.click(...at);
  };
  const current = `${RAIL} .oa-f-item[aria-current=page]`;
  const shellUp = "!!document.querySelector('#root header')";

  it('(a) the reading view: the rail and its tree, moving between artifacts, an artifact outside going back', T, async () => {
    // What a link preview reads (the page before any script): the generic title, and no Open Graph tags.
    const served = await (await ctx.site.as(ANN, `/f/${ids.team}/${ids.beta}`, { headers: { accept: 'text/html' } })).text();
    assert.match(served, /<title>Folder<\/title>/);
    assert.equal(/property="og:/.test(served), false);
    const page = await asAnn('ann', `/f/${ids.team}/${ids.beta}`, `!!${q(RAIL)}`);
    try {
      assert.equal(await page.evaluate(`${q(`${RAIL} .oa-f-title`)}.textContent`), 'Team');
      assert.equal(await page.evaluate(`${q(`${RAIL} .oa-f-title a`)}.getAttribute('href')`), `/f/${ids.team}`);
      assert.equal(await page.evaluate(`${q(`${RAIL} .oa-f-desc`)}.textContent`), 'Boards for the harbour project.');
      assert.equal(await page.evaluate(`${q(`${RAIL} .oa-f-all`)}.getAttribute('href')`), `/f/${ids.team}?list`);
      assert.equal(await page.evaluate(`!!${q(`${RAIL} .oa-f-home`)}`), true, 'a signed-in person has the way home');
      assert.equal(await page.evaluate(`${q(current)}.getAttribute('href')`), `/f/${ids.team}/${ids.beta}`);
      const tree = await page.evaluate(`[...document.querySelectorAll('${RAIL} .oa-f-items .oa-f-item, ${RAIL} .oa-f-items summary')].map(e => e.textContent.replace(/ \\(.*\\)$/, ''))`);
      assert.deepEqual(tree, ['Drafts', 'Gamma board', 'Alpha board', 'Beta board'], 'folders first, then the artifacts by title');
      assert.equal(await page.evaluate(`${q(`${RAIL} details.oa-f-folder`)}.open`), false, 'Drafts is closed: the artifact shown is not in it');
      assert.ok(await page.waitFor(shellUp, 20000), 'the Shell starts beside the rail');
      assert.equal(await page.evaluate(`${q('#root header [data-site-brand]')}.closest('a[href]')?.href`), `${ctx.site.app}/`);
      assert.equal(await page.evaluate(`${q('#root')}.getBoundingClientRect().left >= ${q(RAIL)}.getBoundingClientRect().right - 1`), true, 'the artifact is beside the rail, not under it');
      await sleep(800);
      await shots(page, 'site-reading-wide.png');

      // Open Drafts, then its artifact: a navigation to it, with Drafts open on the way.
      await clickOn(page, `${RAIL} details.oa-f-folder > summary`);
      assert.ok(await page.waitFor(`${q(`${RAIL} details.oa-f-folder`)}.open`, 5000));
      await clickOn(page, `${RAIL} a.oa-f-item[href="/f/${ids.team}/${ids.gamma}"]`);
      assert.ok(await page.waitFor(`location.pathname === '/f/${ids.team}/${ids.gamma}' && !!${q(current)} && ${q(current)}.getAttribute('href').endsWith('${ids.gamma}')`, 15000), 'Gamma in the reading view');
      assert.equal(await page.evaluate(`${q(`${RAIL} details.oa-f-folder`)}.open`), true, 'Drafts open on the way to it');
      assert.ok(await page.waitFor(shellUp, 20000));
      await clickOn(page, '#root header [aria-label=Close]');
      assert.ok(await page.waitFor(`location.pathname + location.search === '/f/${ids.team}?list' && ${q(TITLE)}?.textContent === 'Team'`, 15000), 'Close on Gamma in Drafts goes to the entrance, Team');
      await page.evaluate('history.back()');
      assert.ok(await page.waitFor(`location.pathname === '/f/${ids.team}/${ids.gamma}' && ${shellUp}`, 20000), 'Back reopens Gamma');
      await clickOn(page, `${RAIL} a.oa-f-item[href="/f/${ids.team}/${ids.alpha}"]`);
      assert.ok(await page.waitFor(`location.pathname === '/f/${ids.team}/${ids.alpha}'`, 15000), 'and back up to Alpha');
      assert.ok(await page.waitFor(shellUp, 20000));
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
    // Delta is not in the folder: back to the folder (the library page in it, for Ann).
    const outside = await asAnn('ann', `/f/${ids.team}/${ids.delta}`, `!!${q(TITLE)}`);
    try {
      assert.equal(await outside.evaluate('location.pathname + location.search'), `/f/${ids.team}`);
      assert.equal(await outside.evaluate(`${q(TITLE)}.textContent`), 'Team');
    } finally {
      await outside.close();
    }
    // All contents: the library page too, with ?list.
    const all = await asAnn('ann', `/f/${ids.team}?list`, `!!${q(TITLE)} && !!${q(card(ids.alpha))}`);
    try {
      assert.equal(await all.evaluate(`${q(TITLE)}.textContent`), 'Team');
      assert.deepEqual(all.problems, []);
    } finally {
      await all.close();
    }
  });

  it('(b) in a narrow window the rail is a drawer, from a bar with the position; Next moves on', T, async () => {
    const page = await asAnn('narrow', `/f/${ids.team}/${ids.alpha}`, `!!${q('.oa-f-bar')}`);
    try {
      assert.equal(await page.evaluate(`getComputedStyle(${q(RAIL)}).display`), 'none', 'no rail');
      assert.equal(await page.evaluate(`${q('.oa-f-bar .oa-f-bar-title')}.textContent`), 'Team');
      // Gamma (in Drafts), Alpha, Beta: Alpha is the second of three.
      assert.equal(await page.evaluate(`${q('.oa-f-bar .oa-f-pos')}.textContent`), '2 / 3');
      assert.ok(await page.waitFor(shellUp, 20000));
      await clickOn(page, '.oa-f-bar .oa-f-open');
      assert.ok(await page.waitFor(`${q('#oa-f-drawer')}.matches(':popover-open')`, 5000), 'the drawer opens');
      assert.ok(await page.evaluate(`${q('#oa-f-drawer .oa-f-item[aria-current=page]')}.getAttribute('href').endsWith('${ids.alpha}')`));
      await sleep(400);
      await shots(page, 'site-reading-narrow-drawer.png');
      await clickOn(page, '#oa-f-drawer .oa-f-close');
      assert.ok(await page.waitFor(`!${q('#oa-f-drawer')}.matches(':popover-open')`, 5000), 'and closes');
      await clickOn(page, '.oa-f-bar a.oa-f-step[rel=next]');
      assert.ok(await page.waitFor(`location.pathname === '/f/${ids.team}/${ids.beta}' && ${q('.oa-f-bar .oa-f-pos')}?.textContent === '3 / 3'`, 15000), 'Next: Beta, the last');
      assert.equal(await page.evaluate(`${q('.oa-f-bar .oa-f-step[aria-disabled=true]')}?.getAttribute('aria-label')`), 'Next', 'nothing after the last');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(c) a guest opens the folder’s link, gives a name and gets the listing the site writes', T, async () => {
    const page = await ctx.browsers.guest.load(ctx.link, { ready: `!!${q('form input[name=name]')}`, ignore: IGNORE });
    try {
      await page.colorScheme('light');
      await clickOn(page, 'form input[name=name]');
      await page.type('Kim');
      await clickOn(page, 'form button[type=submit]');
      assert.ok(await page.waitFor(`location.pathname === '/f/${ids.team}' && !!${q('main.oa-f-main h1')}`, 15000), `on the folder's page: ${await page.evaluate('location.href')}`);
      assert.equal(await page.evaluate(`${q('main.oa-f-main h1')}.textContent`), 'Team');
      assert.equal(await page.evaluate(`${q('main.oa-f-main .oa-f-desc')}.textContent`), 'Boards for the harbour project.');
      const listed = await page.evaluate(`[...document.querySelectorAll('main.oa-f-main a.oa-f-item')].map(a => a.getAttribute('href'))`);
      assert.deepEqual(listed.sort(), [ids.gamma, ids.alpha, ids.beta].map(id => `/f/${ids.team}/${id}`).sort(), 'everything in it, Drafts open');
      assert.equal(await page.evaluate(`!!${q('.oa-f-home')}`), false, 'a guest has no library to go back to');
      assert.equal(await page.evaluate(`!!${q(`${RAIL} .oa-f-all[aria-current=page]`)}`), true);
      await sleep(300);
      await shots(page, 'site-guest-listing.png');
      await clickOn(page, `main.oa-f-main a.oa-f-item[href="/f/${ids.team}/${ids.beta}"]`);
      assert.ok(await page.waitFor(`location.pathname === '/f/${ids.team}/${ids.beta}' && !!${q(current)}`, 15000), 'the guest opens one in the reading view');
      assert.ok(await page.waitFor(shellUp, 20000));
      assert.equal(await page.evaluate(`!!${q('#root header [aria-label=Close]')}`), false, 'no Close into a private library');
      assert.equal(await page.evaluate(`!!${q('#root header [data-site-brand]')}.closest('a[href]')`), false, 'the brand is visible without a link to sign in');
      assert.ok(await page.evaluate(`${q('#root header')}.textContent.includes('Sign in')`), 'the explicit Sign in remains');
      if (shots.dir) await page.waitFor(`${shellUp} && !${q('[data-shell-loading]')}`, 15000);
      await clickOn(page, '#root header [aria-label="Artifact options"]');
      assert.ok(await page.waitFor(`!!${q('[role=menu]')}`, 5000));
      assert.equal(await page.evaluate(`${q('[role=menu]')}.textContent.includes('Switch artifact')`), false);
      if (shots.dir) await sleep(400);
      await shots(page, 'site-guest-reading.png');
      await page.press('Escape');
      await clickOn(page, `${RAIL} .oa-f-all`);
      assert.ok(await page.waitFor(`location.search === '?list' && !!${q('main.oa-f-main h1')}`, 15000), 'the guest can go back to the public listing');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
    const share = await ctx.site.api(ANN, `folder.share?id=${ids.team}`);
    assert.deepEqual(share.guests?.map(g => [g.name, g.role]), [['Kim', 'viewer']], 'the site has the guest');
  });

  /** Ann's Share dialog for the folder, from the folder's page in the library. */
  const openDialog = async (who, site = ctx.site, folder = ids.team) => {
    const page = await asAnn(who, `/f/${folder}?list`, `!!${q(TITLE)}`, site);
    await clickOn(page, '[data-testid=folder-share]');
    assert.ok(await page.waitFor(`!!${q(`${SHARE} [data-folder-share]`)}`, 10000), 'the Share dialog reads who has access');
    return page;
  };

  it('(d) the owner sees the guest in the folder’s Share dialog and removes them; their next visit signs in', T, async () => {
    const zh = await openDialog('zh');
    try {
      assert.ok(await zh.waitFor(`!!${q(`${SHARE} [data-folder-guests] [data-share-guest]`)}`, 10000));
      await sleep(400);
      await shots(zh, 'site-folder-dialog-guest-zh.png');
    } finally {
      await zh.close();
    }
    const page = await openDialog('ann');
    try {
      const guests = `${SHARE} [data-folder-guests] [data-share-guest]`;
      assert.ok(await page.waitFor(`!!${q(guests)}`, 10000), 'People who joined');
      assert.ok(await page.evaluate(`${q(`${SHARE} [data-folder-guests]`)}.textContent.includes('People who joined')`));
      assert.ok(await page.evaluate(`${q(guests)}.textContent.includes('Kim')`));
      assert.ok(await page.evaluate(`${q(guests)}.textContent.includes('Viewer')`), 'the role, as words');
      assert.equal(await page.evaluate(`!!${q(`${guests} [aria-label^="Change role"]`)}`), false, "a folder's guest has no role to change");
      assert.ok(await page.evaluate(`${q(`${SHARE} [data-share-access]`)}.textContent.includes('Anyone with the link')`), 'guests on: anyone with the link');
      await sleep(300);
      await shots(page, 'site-folder-dialog-guest.png');
      await clickOn(page, `${guests} [data-share-guest-remove]`);
      await clickText(page, '[role=alertdialog] button, [role=dialog] button', 'Remove');
      assert.ok(await until(async () => !(await ctx.site.api(ANN, `folder.share?id=${ids.team}`)).guests?.length, 10000), 'the site removed the guest');
      assert.ok(await page.waitFor(`!${q(guests)}`, 10000), 'the dialog lists them no more');
      assert.ok(await page.waitFor(`!!${q(SHARE)}`, 1000), 'the dialog stays open');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
    const again = await ctx.browsers.guest.load(`${ctx.site.app}/f/${ids.team}`, { ready: "document.readyState === 'complete'", ignore: IGNORE });
    try {
      assert.ok(await again.waitFor("location.pathname.startsWith('/auth/sign-in')", 10000), `the removed guest signs in first: ${await again.evaluate('location.href')}`);
    } finally {
      await again.close();
    }
  });

  it('(e) with a home page, /f/<id> opens it in the reading view and ?list is still the library page', T, async () => {
    // Set as the site's library page sends it (folders.update), by the folder's owner.
    await ctx.site.api(ANN, 'folders.update', { id: ids.team, home: ids.beta });
    assert.equal((await ctx.site.api(ANN, 'folders')).folders.find(f => f.id === ids.team)?.home, ids.beta);
    const home = await asAnn('ann', `/f/${ids.team}`, `!!${q(RAIL)}`);
    try {
      assert.equal(await home.evaluate('location.pathname'), `/f/${ids.team}`);
      assert.ok(await home.evaluate(`${q(current)}.getAttribute('href').endsWith('${ids.beta}')`), 'the home page in the reading view');
      const top = await home.evaluate(`[...document.querySelectorAll('${RAIL} .oa-f-items > .oa-f-list > li > a.oa-f-item')].map(a => a.getAttribute('href'))`);
      assert.equal(top[0], `/f/${ids.team}/${ids.beta}`, 'first at the top level');
      assert.ok(await home.waitFor(shellUp, 20000));
      await clickOn(home, '#root header [aria-label=Close]');
      assert.ok(await home.waitFor(`location.pathname + location.search === '/f/${ids.team}?list' && !!${q(TITLE)}`, 15000), 'Close on the home page goes to the list');
      assert.deepEqual(home.problems, []);
    } finally {
      await home.close();
    }
    const list = await asAnn('ann', `/f/${ids.team}?list`, `!!${q(TITLE)} && !!${q(card(ids.beta))}`);
    try {
      assert.equal(await list.evaluate(`${q(TITLE)}.textContent`), 'Team', 'the library page in the folder');
      await list.hover(...(await middle(list, card(ids.beta))));
      await clickOn(list, `${card(ids.beta)} .oa-actions .oa-act[aria-haspopup=menu]`);
      await clickOn(list, '.oa-menu [aria-keyshortcuts=S]');
      assert.ok(await list.waitFor(`location.pathname === '/f/${ids.team}/${ids.beta}' && !!${q('[data-share-pop]')}`, 20000), 'Share opens in the reading view');
      assert.equal(await list.evaluate('location.search'), '');
      if (shots.dir) {
        await list.waitFor(`!!${q('[data-share-pop]')} && !${q('[data-shell-loading]')}`, 15000);
        await sleep(400);
      }
      await shots(list, 'site-reading-share.png');
      const before = await list.evaluate('performance.timeOrigin');
      await list.cdp('Page.reload');
      assert.ok(await list.waitFor(`performance.timeOrigin !== ${before} && !!${q('#root header [aria-label=Close]')}`, 20000));
      assert.equal(await list.evaluate(`!!${q('[data-share-pop]')}`), false);
      await clickOn(list, '#root header [aria-label=Close]');
      assert.ok(await list.waitFor(`location.pathname + location.search === '/f/${ids.team}?list' && !!${q(card(ids.beta))}`, 15000), 'Close returns to the management list even with a home page');
      await shots(list, 'site-reading-close.png');
      assert.deepEqual(list.problems, []);
    } finally {
      await list.close();
    }
  });

  it('(f) with OA_GUESTS=false the dialog says “Anyone signed in with the link”, and the link signs in first', T, async () => {
    const page = await openDialog('ann', ctx.closed, ctx.closedFolder);
    try {
      assert.ok(await page.waitFor(`${q(`${SHARE} [data-share-access]`)}?.textContent.includes('Anyone signed in with the link')`, 10000), await page.evaluate(`${q(`${SHARE} [data-share-access]`)}?.textContent`));
      await sleep(300);
      await shots(page, 'site-folder-dialog-signed-in-only.png');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
    const token = new URL(ctx.closedLink).pathname;
    const visit = await ctx.closed.as(null, token, { headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } });
    assert.ok([302, 303].includes(visit.status), `a redirect: ${visit.status}`);
    const to = new URL(visit.headers.get('location'), ctx.closed.app);
    assert.ok(to.pathname.startsWith('/auth/sign-in'), to.href);
    assert.equal(to.searchParams.get('return_to'), token, 'and comes back to the link');
    const browser = await ctx.browsers.guest.load(ctx.closedLink, { ready: "document.readyState === 'complete'", ignore: IGNORE });
    try {
      assert.ok(await browser.waitFor("location.pathname.startsWith('/auth/sign-in')", 10000), `in the browser too: ${await browser.evaluate('location.href')}`);
      assert.equal(new URL(await browser.evaluate('location.href')).searchParams.get('return_to'), token);
    } finally {
      await browser.close();
    }
  });
});
