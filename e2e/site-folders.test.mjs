// Library folders on a site's home page, in Chrome: the real Node host (`packages/host`) behind the test sign-in proxy
// (the `header-auth` example), three people in three browsers (Ann, who owns everything; Bob, whom she shares a folder
// with; Cat, who only gets a link) and a fourth browser nobody signed in to. What the page did is read back from the
// site's own Library API as each person.
//
//  (a) Ann makes a folder with the library page's New, moves an artifact into it from the card's menu and opens it: the
//      address is `/f/<id>?list` and stays on a reload; Back goes to `/`. The folder's menu says Delete, an artifact's Move
//      to trash.
//  (b) Ann shares the folder with Bob as a viewer in its Share dialog; Bob's home page shows it as shared with him, he
//      opens the artifact in it, and its menu has no Rename, Move to or Move to trash; his Share dialog only says.
//  (c) Moving another artifact into the shared folder asks first: Cancel changes nothing; confirming lets Bob see it;
//      moving it out asks again, and then Bob gets the no-access page at its address.
//  (d) Ann sets general access to anyone with the link; Cat opens the viewer link and lands on `/f/<id>`; once Ann turns
//      that link off, Cat has no access to the folder.
//  (e) A folder made inside the shared one lists, in its Share dialog, Bob's access from the folder above.
//  (f) Someone signed in to nothing at `/f/<id>` goes to the sign-in page.
//  (g) Ann gives the folder a description from its menu and makes an artifact its home page from the artifact's menu;
//      Bob, a viewer, sees the description under its name and the home page's mark in the library page
//      (`/f/<id>?list`), and has neither entry.
//  (h) The open artifact's title menu moves it within and out of a reading tree. Reload keeps it open and Close
//      returns to that tree. A folder viewer sees the location, a viewer of just the artifact sees no folder.
//
// `OA_E2E_SHOTS=<folder>` saves screenshots (names start `site-`): the home page with a folder, the folder's page, the
// owner's Share dialog, a subfolder's (with the access from above), Bob's home page, the move's confirmation and the
// folder's page with its description and home page.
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

const T = { timeout: 120000 };
const MAIN = path.join(repoRoot, 'packages', 'host', 'src', 'node', 'main.ts');
const HEADER_AUTH = path.join(repoRoot, 'examples', 'host-plugins', 'header-auth.mjs');
const SAMPLE = path.join(repoRoot, 'test-artifacts', 'whiteboard', 'elements');
const SECRET = randomBytes(24).toString('hex');
const ANN = 'ann@corp.example';
const BOB = 'bob@corp.example';
const CAT = 'cat@corp.example';
// A move that changes who can open something is refused once with its preview (409), then sent again confirmed.
const IGNORE = [/favicon\.ico/, /HTTP 40[13]/, /status of 40[13]/, /HTTP 409: \S+folders\.move$/, /status of 409/];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const shots = screenshots();
const q = selector => `document.querySelector(${JSON.stringify(selector)})`;
/** The library page in the home page's Artifacts tab, its list read. */
const LIBRARY = '[data-site-library] [data-testid=open-artifacts-page]';
const NEW = `${LIBRARY} .oa-tools .oa-tool[aria-label=New]`;
const NAME_DIALOG = '[data-testid=folder-name-dialog]';
const CONFIRM = '[data-testid=folder-move-confirm]';
const TITLE = '[data-testid=folder-title]';
const SHARE = '[data-folder-share-dialog]';
const card = id => `[data-artifact="${id}"]`;
const folderCard = id => `[data-folder-card="${id}"]`;

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  const built = ['dist/daemon/home/index.html', 'dist/daemon/shell/index.html'];
  const missing = built.filter(f => !fs.existsSync(path.join(repoRoot, f)));
  return missing.length ? `the host's pages are not built (npm run build): no ${missing.join(', ')}` : false;
}

describe('library folders on a site', { skip: skip() }, () => {
  const ctx = { sessions: {}, browsers: {} };
  const ids = {};

  /** A request through the proxy as `email` (null: nobody), with that person's site session once they have one. */
  const as = async (email, route, init = {}) => {
    const cookies = [email ? `e2e_who=${encodeURIComponent(email)}` : '', email && ctx.sessions[email] ? ctx.sessions[email] : ''].filter(Boolean).join('; ');
    const write = init.method && init.method !== 'GET';
    return fetch(`${ctx.app}${route}`, { ...init, redirect: 'manual', headers: { ...(cookies ? { cookie: cookies } : {}), ...(write ? { origin: ctx.app } : {}), ...(init.headers ?? {}) } });
  };
  /** A Library API route as `email`: its JSON (a POST with `body`). */
  const api = async (email, route, body) => {
    const answer = await as(email, `/api/open-artifacts.${route}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    const text = await answer.text();
    assert.ok(answer.ok, `${route} as ${email}: ${answer.status} ${text}`);
    return JSON.parse(text);
  };
  const signIn = async email => {
    const me = await as(email, '/api/open-artifacts.auth.me');
    assert.equal(me.status, 200);
    const session = (me.headers.getSetCookie?.() ?? []).map(line => line.split(';')[0]).find(pair => pair.startsWith('oa_session='));
    if (session) ctx.sessions[email] = session;
    return (await me.json()).principal;
  };
  const filedIn = async (email, id) => (await api(email, `artifact?id=${encodeURIComponent(id)}`)).folderId ?? null;
  const listed = async email => (await api(email, 'artifacts')).artifacts.map(a => a.id);
  const folderShare = id => api(ANN, `folder.share?id=${encodeURIComponent(id)}`);
  /** A page's status as `email` (no redirect followed), for an address in the browser's own words. */
  const statusOf = async (email, route) => (await as(email, route, { headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } })).status;

  before(async () => {
    const dir = tmpDir('site-folders');
    ctx.dir = dir;
    const hostPort = await freePort();
    const port = await freePort();
    ctx.app = `http://localhost:${port}`;
    const env = {
      ...process.env,
      OA_DATA_DIR: path.join(dir, 'data'),
      OA_PORT: String(hostPort),
      OA_BIND: '127.0.0.1',
      OA_APP_ORIGIN: ctx.app,
      OA_CONTENT_ORIGIN: `http://{id}.content.localhost:${port}`,
      OA_SIGNUP: 'open',
      OA_OWNERS: ANN,
      OA_PLUGINS: JSON.stringify([{ use: HEADER_AUTH, config: { secret: { env: 'PROXY_SECRET' } } }]),
      PROXY_SECRET: SECRET,
    };
    for (const key of ['OA_OWNER_KEY', 'OA_SIGNING_KEYS', 'OA_PLUGINS_FILE', 'OA_LINK_MAX_ROLE']) delete env[key];
    ctx.log = '';
    ctx.host = spawn(process.execPath, [MAIN, 'serve'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    ctx.host.stdout.on('data', chunk => (ctx.log += chunk));
    ctx.host.stderr.on('data', chunk => (ctx.log += chunk));
    ctx.stopHost = () => ctx.host.exitCode === null && ctx.host.kill('SIGKILL');
    process.on('exit', ctx.stopHost);
    await until(() => /plugins: /.test(ctx.log) || ctx.host.exitCode !== null, 30000);
    assert.equal(ctx.host.exitCode, null, `the host did not start:\n${ctx.log}`);
    ctx.proxy = await startSignInProxy(port, hostPort, SECRET);

    for (const email of [ANN, BOB, CAT]) assert.equal((await signIn(email)).kind, 'user');
    // Ann's three artifacts, uploaded as the home page's Upload does, then named.
    const zip = await zipFolder(SAMPLE);
    for (const [key, title] of [['alpha', 'Alpha board'], ['beta', 'Beta board'], ['gamma', 'Gamma board']]) {
      const made = await as(ANN, '/api/open-artifacts.artifacts.import', { method: 'POST', headers: { 'content-type': 'application/zip' }, body: zip });
      assert.equal(made.status, 201, await made.clone().text());
      ids[key] = (await made.json()).id;
      await api(ANN, 'artifacts.update', { id: ids[key], title });
    }
    for (const who of [ANN, BOB, CAT, 'nobody']) ctx.browsers[who] = await launch({ width: 1280, height: 860 });
  });

  after(async () => {
    for (const browser of Object.values(ctx.browsers)) await browser?.close();
    ctx.proxy?.close();
    if (ctx.host) {
      const exited = new Promise(resolve => (ctx.host.exitCode !== null ? resolve() : ctx.host.once('exit', resolve)));
      ctx.host.kill('SIGTERM');
      await Promise.race([exited, sleep(5000)]);
      ctx.stopHost();
      process.off('exit', ctx.stopHost);
    }
    removeTmp(ctx.dir);
  });

  /** `email`'s home page, signed in through the proxy (`/__as/<email>` comes back to `/`), at `route` once there. */
  const homeOf = async (email, route = '/', ready = `!!${q(LIBRARY)} && !!document.querySelector('[data-artifact], [data-folder-card], .oa-empty')`) => {
    const browser = ctx.browsers[email];
    if (!ctx.signedIn?.[email]) {
      const first = await browser.load(`${ctx.app}/__as/${encodeURIComponent(email)}`, { ready: `!!${q(LIBRARY)}`, ignore: IGNORE });
      await first.close();
      (ctx.signedIn ??= {})[email] = true;
    }
    return browser.load(`${ctx.app}${route}`, { ready, ignore: IGNORE });
  };

  /** The middle of the element `selector`, scrolled into view. */
  const middle = async (page, selector) => {
    assert.ok(await page.waitFor(`!!${q(selector)}`, 10000), `nothing matches ${selector}`);
    return page.evaluate(`(() => { const e = ${q(selector)}; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  };
  const clickOn = async (page, selector) => page.click(...(await middle(page, selector)));
  /** The first element `selector` matches whose text is `text`, clicked. */
  const clickText = async (page, selector, text) => {
    const find = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.trim().startsWith(${JSON.stringify(text)}) && e.getClientRects().length)`;
    assert.ok(await page.waitFor(`!!(${find})`, 10000), `no ${selector} says ${text}`);
    const at = await page.evaluate(`(() => { const e = ${find}; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await page.click(...at);
  };
  /** The mouse over a card, then a click on its More button (shown on hover). */
  const moreOf = async (page, item) => {
    await page.hover(...(await middle(page, item)));
    await clickOn(page, `${item} .oa-actions .oa-act[aria-haspopup=menu]`);
    assert.ok(await page.waitFor(`!!${q('.oa-menu')}`, 5000), `the menu of ${item} opens`);
  };
  const selectAll = page => page.press('a', { meta: process.platform === 'darwin', ctrl: process.platform !== 'darwin', commands: ['selectAll'] });
  /** An artifact's Move to, to `folder` ('' for the top level). */
  const moveTo = async (page, id, folder) => {
    await moreOf(page, card(id));
    await clickOn(page, '.oa-menu [data-testid=move-to]');
    await clickOn(page, `.oa-move-item[data-folder-id="${folder}"]`);
  };
  /** The folder's Share dialog from its page's heading. */
  const openShare = async page => {
    await clickOn(page, '[data-testid=folder-share]');
    assert.ok(await page.waitFor(`!!${q(`${SHARE} [data-folder-share]`)}`, 10000), 'the Share dialog reads who has access');
  };

  // Capture the button's value without touching the system clipboard. Invitations stay in this fixture.
  const copyFrom = async (page, label, expected) => {
    await page.evaluate(`window.copied = null; navigator.clipboard.writeText = async value => { window.copied = value; }`);
    await clickText(page, '[data-share-copy] button', label);
    assert.ok(await page.waitFor('!!window.copied', 5000), label);
    assert.ok((await page.evaluate('window.copied')) === expected, label);
  };

  it('(a) a folder made with New takes an artifact; its page is /f/<id>, on a reload too, and Back goes home', T, async () => {
    const page = await homeOf(ANN);
    try {
      assert.ok(await page.waitFor(`!!${q(card(ids.alpha))}`, 10000), "Ann's artifacts are listed");
      await clickOn(page, NEW);
      assert.ok(await page.waitFor(`!!${q('.oa-menu [data-testid=new-folder]')}`, 5000), 'the New menu has New folder');
      assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.oa-menu [role=menuitem]')].map(b => b.dataset.testid ?? 'other')"), ['new-folder'], 'a site makes no artifact here: New folder only');
      await clickOn(page, '.oa-menu [data-testid=new-folder]');
      assert.ok(await page.waitFor(`!!${q(NAME_DIALOG)} && document.activeElement === ${q(`${NAME_DIALOG} input`)}`, 5000));
      await selectAll(page);
      await page.type('Team');
      await page.press('Enter');
      assert.ok(await until(async () => (ids.team = (await api(ANN, 'folders')).folders.find(f => f.name === 'Team')?.id), 10000), 'the site has the folder');
      assert.ok(await page.waitFor(`!!${q(folderCard(ids.team))}`, 10000), 'its card is on the home page');
      await moveTo(page, ids.alpha, ids.team);
      assert.ok(await until(async () => (await filedIn(ANN, ids.alpha)) === ids.team, 10000), 'the site files it in Team');
      assert.ok(await page.waitFor(`!${q(card(ids.alpha))}`, 10000), 'it leaves the home page');
      await shots(page, 'site-home-folders.png');
      // A folder is deleted (what is in it moves up); an artifact goes to the site's trash. The menus say which.
      const dangerOf = async item => {
        await moreOf(page, item);
        const said = await page.evaluate("document.querySelector('.oa-menu [data-danger=true] .oa-menu-label')?.textContent");
        await page.press('Escape');
        assert.ok(await page.waitFor(`!${q('.oa-menu')}`, 5000), 'Escape closes the menu');
        return said;
      };
      assert.equal(await dangerOf(folderCard(ids.team)), 'Delete');
      assert.equal(await dangerOf(card(ids.beta)), 'Move to trash');
      await clickOn(page, `${folderCard(ids.team)} .oa-card`);
      assert.ok(await page.waitFor(`${q(TITLE)}?.textContent === 'Team' && !!${q(card(ids.alpha))}`, 10000), "the folder's page, with the artifact");
      assert.equal(await page.evaluate('location.pathname + location.search'), `/f/${ids.team}?list`);
      await shots(page, 'site-folder-page.png');
      await page.evaluate('history.back()');
      assert.ok(await page.waitFor(`location.pathname === '/' && !${q(TITLE)} && !!${q(folderCard(ids.team))}`, 10000), 'Back goes home');
      await page.evaluate('history.forward()');
      assert.ok(await page.waitFor(`location.pathname === '/f/${ids.team}' && ${q(TITLE)}?.textContent === 'Team'`, 10000), 'Forward goes back in');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
    const reloaded = await homeOf(ANN, `/f/${ids.team}`, `${q(TITLE)}?.textContent === 'Team'`);
    try {
      assert.ok(await reloaded.waitFor(`!!${q(card(ids.alpha))}`, 10000), 'the folder page loads at its address');
      assert.equal(await reloaded.evaluate('location.pathname'), `/f/${ids.team}`);
      assert.deepEqual(reloaded.problems, []);
    } finally {
      await reloaded.close();
    }
  });

  it('(b) shared with Bob as a viewer: his home shows it, he opens what is in it, and may not rename, move or trash it', T, async () => {
    const page = await homeOf(ANN, `/f/${ids.team}`, `${q(TITLE)}?.textContent === 'Team'`);
    try {
      await openShare(page);
      assert.equal(await page.evaluate(`${q(`${SHARE} [data-folder-share]`)}.dataset.folderShare`), 'manage');
      assert.equal(await page.evaluate(`${q(`${SHARE} [data-share-access]`)}.dataset.shareAccess`), 'restricted');
      await clickOn(page, `${SHARE} input[aria-label="Add people"]`);
      await page.type(BOB);
      await clickOn(page, `${SHARE} button[aria-label="Role for the people you add"]`);
      await clickText(page, '[data-share-menu] [role=menuitemradio]', 'Viewer');
      await clickText(page, `${SHARE} button[type=submit]`, 'Add');
      assert.ok(await until(async () => (await folderShare(ids.team)).cloud.members.some(m => m.email === BOB && m.role === 'viewer'), 10000), 'the site shares it with Bob as a viewer');
      assert.ok(await page.waitFor(`[...document.querySelectorAll('${SHARE} [data-share-member]')].some(e => e.textContent.includes('bob'))`, 10000), 'the dialog lists Bob');
      await sleep(300);
      await shots(page, 'site-share-owner.png');
      await page.press('Escape');
      assert.ok(await page.waitFor(`!${q(SHARE)}`, 5000), 'Escape closes the dialog');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }

    const bob = await homeOf(BOB);
    try {
      assert.ok(await bob.waitFor(`${q(folderCard(ids.team))}?.textContent.includes('Shared with you')`, 10000), "the folder is on Bob's home page, shared with him");
      await shots(bob, 'site-member-home.png');
      await clickOn(bob, `${folderCard(ids.team)} .oa-card`);
      assert.ok(await bob.waitFor(`${q(TITLE)}?.textContent === 'Team' && !!${q(card(ids.alpha))}`, 10000), "Bob sees the folder's artifact");
      await moreOf(bob, card(ids.alpha));
      const menu = await bob.evaluate(`({
        rename: !!document.querySelector('.oa-menu [aria-keyshortcuts=R]'),
        move: !!document.querySelector('.oa-menu [data-testid=move-to]'),
        trash: !!document.querySelector('.oa-menu [data-danger=true]'),
        copy: !!document.querySelector('.oa-menu [aria-keyshortcuts=C]'),
      })`);
      assert.deepEqual(menu, { rename: false, move: false, trash: false, copy: true }, "a viewer's menu");
      await bob.press('Escape');
      // His Share dialog says who has access, and changes nothing.
      await openShare(bob);
      assert.equal(await bob.evaluate(`${q(`${SHARE} [data-folder-share]`)}.dataset.folderShare`), 'read');
      assert.equal(await bob.evaluate(`!!${q(`${SHARE} input[aria-label="Add people"]`)}`), false);
      await bob.press('Escape');
      assert.ok(await bob.waitFor(`!${q(SHARE)}`, 5000));
      await clickOn(bob, `${card(ids.alpha)} .oa-card`);
      assert.ok(await bob.waitFor(`location.pathname === '/f/${ids.team}/${ids.alpha}' && !!${q('#root header [aria-label=Close]')}`, 20000), 'the signed-in viewer opens it in the reading view and can close it');
      assert.equal(await statusOf(BOB, `/a/${ids.alpha}`), 200);
      assert.equal((await api(BOB, `artifact?id=${ids.alpha}`)).role, 'viewer');
    } finally {
      await bob.close();
    }
  });

  it('shows inherited access separately and gives out only an invitation for this artifact', T, async () => {
    const route = '/a/' + ids.alpha;
    const pop = '[data-share-pop]';
    const panel = async (email) => {
      const page = await homeOf(email, route + '?panel=share', `!!${q('header button[aria-label="Share"]')}`);
      assert.ok(await page.waitFor(`!!${q('[data-share-copy]')}`, 10000));
      return page;
    };
    const owner = await panel(ANN);
    try {
      assert.ok(await owner.evaluate(`!!${q('[data-share-dot]')}`));
      assert.match(await owner.evaluate(`${q('[data-share-inherited]')}.innerText`), /Team[\s\S]*bob/i);
      assert.equal(await owner.evaluate(`${q('[data-share-inherited] a')}.href`), ctx.app + '/f/' + ids.team);
      assert.doesNotMatch(await owner.evaluate(`${q(pop)}.innerText`), /Nobody else|Copy viewer invitation/);
      await copyFrom(owner, 'Copy artifact address', ctx.app + route);
    } finally {
      await owner.close();
    }
    const result = await api(ANN, 'artifact.share', { id: ids.alpha, access: 'link', links: { viewer: true, editor: true } });
    try {
      const reader = await panel(BOB);
      try {
        assert.ok(!(await reader.evaluate(`!!${q('[data-share-link=editor], [data-share-member-remove]')}`)));
        await copyFrom(reader, 'Copy viewer invitation', result.links.viewer.url);
        await copyFrom(reader, 'Copy artifact address', ctx.app + route);
      } finally {
        await reader.close();
      }
    } finally {
      await api(ANN, 'artifact.share', { id: ids.alpha, access: 'restricted' });
    }
  });

  it('(c) a move into or out of the shared folder asks first; Cancel changes nothing', T, async () => {
    const page = await homeOf(ANN);
    try {
      await moveTo(page, ids.beta, ids.team);
      assert.ok(await page.waitFor(`!!${q(CONFIRM)}`, 10000), 'the move asks first');
      await shots(page, 'site-move-confirm.png');
      await clickText(page, `${CONFIRM} button`, 'Cancel');
      assert.ok(await page.waitFor(`!${q(CONFIRM)}`, 5000));
      await sleep(500);
      assert.equal(await filedIn(ANN, ids.beta), null, 'Cancel moved nothing');
      assert.equal((await listed(BOB)).includes(ids.beta), false);

      await moveTo(page, ids.beta, ids.team);
      assert.ok(await page.waitFor(`!!${q(CONFIRM)}`, 10000));
      await clickOn(page, `${CONFIRM} button[data-primary=true]`);
      assert.ok(await page.waitFor(`!${q(CONFIRM)}`, 10000), 'the confirmation closes once the move is done');
      assert.ok(await until(async () => (await filedIn(ANN, ids.beta)) === ids.team, 10000), 'confirmed, it moves');
      assert.ok(await until(async () => (await listed(BOB)).includes(ids.beta), 10000), 'Bob has it now');
      assert.equal(await statusOf(BOB, `/a/${ids.beta}`), 200);

      await clickOn(page, `${folderCard(ids.team)} .oa-card`);
      assert.ok(await page.waitFor(`!!${q(card(ids.beta))}`, 10000), "on the folder's page");
      await moveTo(page, ids.beta, '');
      assert.ok(await page.waitFor(`!!${q(CONFIRM)}`, 10000), 'moving it out asks too');
      await clickOn(page, `${CONFIRM} button[data-primary=true]`);
      assert.ok(await page.waitFor(`!${q(CONFIRM)}`, 10000), 'the confirmation closes once the move is done');
      assert.ok(await until(async () => (await filedIn(ANN, ids.beta)) === null, 10000), 'out of the folder');
      assert.ok(await page.waitFor(`!${q(card(ids.beta))}`, 10000));
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
    assert.equal(await statusOf(BOB, `/a/${ids.beta}`), 403, 'Bob has no access any more');
    const bob = await ctx.browsers[BOB].load(`${ctx.app}/a/${ids.beta}`, { ready: "document.readyState === 'complete' && !!document.querySelector('h1')", ignore: IGNORE });
    try {
      assert.equal(await bob.evaluate("document.querySelector('h1').textContent"), 'No access');
    } finally {
      await bob.close();
    }
  });

  it('(d) anyone with the link: Cat opens it and lands on the folder page; once the link is off, she has no access', T, async () => {
    const page = await homeOf(ANN, `/f/${ids.team}`, `${q(TITLE)}?.textContent === 'Team'`);
    try {
      await openShare(page);
      await clickOn(page, `${SHARE} button[aria-label="General access"]`);
      await clickText(page, '[data-share-menu] [role=menuitemradio]', 'Anyone with the link');
      assert.ok(await until(async () => (await folderShare(ids.team)).cloud.access === 'link', 10000), 'the site says link');
      assert.ok(await page.waitFor(`!!${q(`${SHARE} [data-share-link=viewer]`)}`, 10000), 'the links show');
      if (!(await folderShare(ids.team)).links.viewer?.on) await clickText(page, `${SHARE} [data-share-link=viewer] button`, 'Turn on');
      assert.ok(await until(async () => (await folderShare(ids.team)).links.viewer?.on === true, 10000), 'the viewer link is on');
      ctx.link = (await folderShare(ids.team)).links.viewer.url;
      assert.match(ctx.link, /\/s\//);
      await copyFrom(page, 'Copy folder address', ctx.app + '/f/' + ids.team);
      await copyFrom(page, 'Copy viewer invitation', ctx.link);

      // Cat, signed in, opens the link.
      await (await homeOf(CAT)).close();
      let cat = await ctx.browsers[CAT].load(ctx.link, { ready: "document.readyState === 'complete'", ignore: IGNORE });
      try {
        if (!(await cat.waitFor(`location.pathname === '/f/${ids.team}'`, 5000))) {
          // The page that asks before joining: its button.
          await clickOn(cat, 'form button[type=submit]');
        }
        assert.ok(await cat.waitFor(`location.pathname === '/f/${ids.team}' && ${q(TITLE)}?.textContent === 'Team'`, 15000), 'Cat is on the folder page');
        assert.ok(await cat.waitFor(`!!${q(card(ids.alpha))}`, 10000), 'with what is in it');
      } finally {
        await cat.close();
      }

      // Ann turns the viewer link off in its menu.
      await clickOn(page, `${SHARE} [data-share-link=viewer] button[aria-label^="More"]`);
      await clickText(page, '[data-share-menu] [role=menuitem]', 'Turn off link');
      assert.ok(await until(async () => (await folderShare(ids.team)).links.viewer?.on === false, 10000), 'the link is off');
      await page.press('Escape');
      assert.ok(await page.waitFor(`!${q(SHARE)}`, 5000));
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
    assert.equal(await statusOf(CAT, `/f/${ids.team}`), 403, 'Cat has no access to the folder');
    assert.equal(await statusOf(CAT, `/a/${ids.alpha}`), 403, 'nor to what is in it');
    assert.equal((await listed(CAT)).includes(ids.alpha), false);
  });

  it("(e) a folder inside the shared one lists Bob's access from the folder above", T, async () => {
    const page = await homeOf(ANN, `/f/${ids.team}`, `${q(TITLE)}?.textContent === 'Team'`);
    try {
      await clickOn(page, NEW);
      await clickOn(page, '.oa-menu [data-testid=new-folder]');
      assert.ok(await page.waitFor(`!!${q(NAME_DIALOG)} && document.activeElement === ${q(`${NAME_DIALOG} input`)}`, 5000));
      await selectAll(page);
      await page.type('Drafts');
      await page.press('Enter');
      assert.ok(await until(async () => (ids.drafts = (await api(ANN, 'folders')).folders.find(f => f.name === 'Drafts' && f.parentId === ids.team)?.id), 10000), 'made inside Team');
      await clickOn(page, `${folderCard(ids.drafts)} .oa-card`);
      assert.ok(await page.waitFor(`${q(TITLE)}?.textContent === 'Drafts'`, 10000));
      assert.equal(await page.evaluate('location.pathname'), `/f/${ids.drafts}`);
      await openShare(page);
      const from = `${SHARE} [data-folder-inherited-from="${ids.team}"]`;
      assert.ok(await page.waitFor(`${q(from)}?.textContent.includes('bob')`, 10000), 'Bob, through Team');
      assert.ok(await page.evaluate(`${q(from)}.textContent.includes('Team')`), 'naming the folder above');
      assert.equal(await page.evaluate(`!!${q(`${from} [aria-label^="Change role"]`)}`), false, 'read only');
      await shots(page, 'site-share-inherited.png');
      await page.press('Escape');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(f) someone signed in to nothing at /f/<id> goes to the sign-in page', T, async () => {
    const page = await ctx.browsers.nobody.load(`${ctx.app}/f/${ids.team}`, { ready: "document.readyState === 'complete'", ignore: IGNORE });
    try {
      assert.ok(await page.waitFor("location.pathname.startsWith('/auth/sign-in')", 10000), `at ${await page.evaluate('location.href')}`);
      assert.equal(new URL(await page.evaluate('location.href')).searchParams.get('return_to'), `/f/${ids.team}`);
    } finally {
      await page.close();
    }
  });

  it('a ZIP picked inside Team stays private on Cancel and can be moved into Team without uploading twice', T, async () => {
    const file = path.join(ctx.dir, 'board.zip');
    fs.writeFileSync(file, await zipFolder(SAMPLE));
    const before = await listed(ANN);
    const page = await homeOf(ANN, `/f/${ids.team}?list`, `${q(TITLE)}?.textContent === 'Team'`);
    try {
      await page.cdp('Page.setInterceptFileChooserDialog', { enabled: true });
      await clickText(page, 'button', 'Upload');
      const { result } = await page.cdp('Runtime.evaluate', { expression: q('input[data-home-upload]') });
      await page.cdp('DOM.setFileInputFiles', { files: [file], objectId: result.objectId });
      assert.ok(await page.waitFor(`!!${q(CONFIRM)}`, 15000), 'moving the upload would give Bob access');
      const copies = (await listed(ANN)).filter(id => !before.includes(id));
      assert.equal(copies.length, 1);
      const [id] = copies;
      assert.equal(await filedIn(ANN, id), null);
      assert.equal((await listed(BOB)).includes(id), false);
      await shots(page, 'site-import-confirm.png');
      await clickOn(page, '[data-testid=move-cancel]');
      const retry = '[data-testid=retry-import-move]';
      const open = '[data-testid=open-import]';
      assert.ok(await page.waitFor(`!!${q(retry)} && !!${q(open)}`, 10000), 'the copy can be opened or moved');
      assert.equal(await filedIn(ANN, id), null);
      assert.equal((await listed(BOB)).includes(id), false);
      await shots(page, 'site-import-cancel.png');
      await clickOn(page, retry);
      await clickOn(page, '[data-testid=move-confirm]');
      assert.ok(await page.waitFor(`!${q(CONFIRM)} && !!${q(open)} && !${q(retry)}`, 10000));
      assert.deepEqual((await listed(ANN)).filter(id => !before.includes(id)), [id], 'only the move was retried');
      assert.equal(await filedIn(ANN, id), ids.team);
      assert.ok((await listed(BOB)).includes(id), 'Bob can now open it');
      await clickOn(page, open);
      assert.ok(await until(async () => (await page.evaluate('location.pathname').catch(() => '')) === `/f/${ids.team}/${id}`, 10000));
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('dropping a ZIP into a private folder opens it in that folder', T, async () => {
    const { folder } = await api(ANN, 'folders.create', { name: 'Private', parentId: null });
    const before = await listed(ANN);
    const page = await homeOf(ANN, `/f/${folder.id}?list`, `${q(TITLE)}?.textContent === 'Private'`);
    try {
      const zip = (await zipFolder(SAMPLE)).toString('base64');
      await page.evaluate(`(() => {
        const bytes = Uint8Array.from(atob(${JSON.stringify(zip)}), c => c.charCodeAt(0));
        const data = new DataTransfer();
        data.items.add(new File([bytes], 'board.zip', { type: 'application/zip' }));
        ${q('[data-home-drop]')}.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
      })()`);
      assert.ok(await until(async () => (await page.evaluate('location.pathname').catch(() => '')).startsWith(`/f/${folder.id}/`), 15000));
      const copies = (await listed(ANN)).filter(id => !before.includes(id));
      assert.equal(copies.length, 1);
      assert.equal(await filedIn(ANN, copies[0]), folder.id);
      assert.equal(await page.evaluate('location.pathname'), `/f/${folder.id}/${copies[0]}`);
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(g) a description and a home page set by the owner; a viewer sees both and may change neither', T, async () => {
    const page = await homeOf(ANN, `/f/${ids.team}`, `${q(TITLE)}?.textContent === 'Team'`);
    try {
      await clickOn(page, '[data-testid=folder-path-current]');
      assert.ok(await page.waitFor(`!!${q('.oa-menu [data-act=describe]')}`, 5000), "the owner's folder menu has Edit description");
      await clickOn(page, '.oa-menu [data-act=describe]');
      assert.ok(await page.waitFor(`!!${q('[data-testid=folder-describe-field]')}`, 5000));
      await clickOn(page, '[data-testid=folder-describe-field]');
      await page.type('Boards the team keeps.');
      await clickOn(page, '[data-testid=folder-describe-save]');
      assert.ok(await page.waitFor(`${q('[data-testid=folder-description]')}?.textContent === 'Boards the team keeps.'`, 10000), 'the description is under its name');
      assert.ok(await until(async () => (await api(ANN, 'folders')).folders.find(f => f.id === ids.team)?.description === 'Boards the team keeps.', 10000), 'the site keeps it');
      await moreOf(page, card(ids.alpha));
      await clickOn(page, '.oa-menu [data-testid=folder-home-set]');
      const mark = `${card(ids.alpha)} [data-testid=artifact-folder-mark]`;
      assert.ok(await page.waitFor(`${q(mark)}?.dataset.mark === 'home'`, 10000), 'the home page has its mark');
      assert.equal(await page.evaluate('location.search'), '?list', 'refresh stays on the list after a home page was set');
      assert.ok(await until(async () => (await api(ANN, 'folders')).folders.find(f => f.id === ids.team)?.home === ids.alpha, 10000), 'the site keeps the home page');
      // Sharing from a computer is not on a site: no left-out entry, no strips.
      await moreOf(page, card(ids.alpha));
      assert.deepEqual(await page.evaluate(`({ unset: !!${q('.oa-menu [data-testid=folder-home-unset]')}, exclude: !!${q('.oa-menu [data-testid=folder-exclude]')} })`), { unset: true, exclude: false });
      await page.press('Escape');
      assert.equal(await page.evaluate(`!!${q('[data-testid=folder-suggested], [data-testid=folder-unsent]')}`), false);
      await shots(page, 'site-folder-home-page.png');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }

    // With a home page, `/f/<id>` opens it to read; `?list` is the library page.
    const bob = await homeOf(BOB, `/f/${ids.team}?list`, `${q(TITLE)}?.textContent === 'Team'`);
    try {
      assert.ok(await bob.waitFor(`${q('[data-testid=folder-description]')}?.textContent === 'Boards the team keeps.'`, 10000), 'Bob reads the description');
      assert.ok(await bob.waitFor(`${q(`${card(ids.alpha)} [data-testid=artifact-folder-mark]`)}?.dataset.mark === 'home'`, 10000), 'and sees the home page mark');
      await moreOf(bob, card(ids.alpha));
      assert.deepEqual(await bob.evaluate(`({ set: !!${q('.oa-menu [data-testid=folder-home-set]')}, unset: !!${q('.oa-menu [data-testid=folder-home-unset]')} })`), { set: false, unset: false }, 'a viewer has no home page entry');
      await bob.press('Escape');
      assert.ok(await bob.waitFor(`!${q('.oa-menu')}`, 5000));
      await clickOn(bob, '[data-testid=folder-path-current]');
      assert.ok(await bob.waitFor(`!!${q('.oa-menu')}`, 5000));
      assert.equal(await bob.evaluate(`!!${q('.oa-menu [data-act=describe]')}`), false, 'nor Edit description');
      await bob.press('Escape');
      assert.deepEqual(bob.problems, []);
    } finally {
      await bob.close();
    }
  });

  it('the title menu confirms a shared move and opens only a folder the viewer can see', T, async () => {
    const made = await as(ANN, '/api/open-artifacts.artifacts.import', {
      method: 'POST', headers: { 'content-type': 'application/zip' }, body: await zipFolder(SAMPLE),
    });
    assert.equal(made.status, 201, await made.clone().text());
    const { id } = await made.json();
    await api(ANN, 'artifacts.update', { id, title: 'Harbour plan' });
    const { folder: source } = await api(ANN, 'folders.create', { name: 'Research', parentId: null });
    const { folder: drafts } = await api(ANN, 'folders.create', { name: 'Notes', parentId: source.id });
    await api(ANN, 'folders.move', { kind: 'artifact', id, to: source.id });
    const { folder } = await api(ANN, 'folders.create', { name: 'Planning', parentId: null });
    await api(ANN, 'folder.share', { id: folder.id, members: { [`email:${BOB}`]: 'viewer' } });
    const trigger = 'header button[aria-label="Artifact options"]';
    const current = `[data-open-folder="${folder.id}"]`;
    const ann = await homeOf(ANN, `/f/${source.id}/${id}`, `!!${q(trigger)}`);
    const choose = async (from, to) => {
      await clickOn(ann, trigger);
      // Let the opening animation finish, and the menu's 500 ms double-click guard expire when choosing the same row again.
      assert.ok(await ann.waitFor(`!!${q('[data-move-artifact]')}`, 10000));
      await sleep(550);
      await clickOn(ann, '[data-move-artifact]');
      assert.ok(await ann.waitFor(`!!${q(`[role=option][data-folder-id="${from}"][aria-disabled=true]`)}`, 10000), 'the actual folder is disabled, independent of the opening folder');
      await clickOn(ann, `[role=option][data-folder-id="${to}"]`);
      await clickOn(ann, '[data-testid=folder-move-dialog] button[type=submit]');
    };
    try {
      await choose(source.id, drafts.id);
      assert.ok(await until(async () => (await filedIn(ANN, id)) === drafts.id, 10000));
      assert.ok(await ann.waitFor(`location.pathname === '/f/${source.id}/${id}' && ${q('.oa-f-rail')}?.offsetWidth > 0 && !${q('[data-testid=folder-move-dialog]')}`, 10000), 'moving within the tree keeps the reading view');
      if (shots.dir) await ann.waitFor(`!!${q(trigger)} && !document.body.innerText.includes('Moved to Notes')`, 8000);
      await choose(drafts.id, folder.id);
      assert.ok(await ann.waitFor(`!!${q(CONFIRM)}`, 10000), 'the move into a shared folder asks first');
      await shots(ann, 'site-artifact-move-confirm.png');
      await clickOn(ann, '[data-testid=move-cancel]');
      assert.equal(await filedIn(ANN, id), drafts.id);
      await choose(drafts.id, folder.id);
      await clickOn(ann, '[data-testid=move-confirm]');
      // The server commits the move before the page gets its answer. Wait for the rail to leave before aiming at the title.
      assert.ok(await ann.waitFor(`location.pathname === '/a/${id}' && ${q('.oa-f-rail')}?.offsetWidth === 0 && !${q(CONFIRM)}`, 15000), 'the old reading tree leaves without reloading the editor');
      assert.equal(await filedIn(ANN, id), folder.id);
      await clickOn(ann, trigger);
      assert.ok(await ann.waitFor(`!!${q(current)}`, 10000), 'the site reports the new location');
      if (shots.dir) await sleep(200);
      await shots(ann, 'site-artifact-moved.png');
      await ann.cdp('Page.reload');
      assert.ok(await ann.waitFor(`performance.getEntriesByType('navigation')[0]?.type === 'reload' && !!${q(trigger)} && location.pathname === '/a/${id}'`, 15000), 'a reload keeps the open artifact');
      await clickOn(ann, '#root header [aria-label=Close]');
      assert.ok(await ann.waitFor(`location.pathname === '/f/${source.id}' && location.search === '?list' && !!${q(folderCard(drafts.id))}`, 15000), 'Close still returns to the opening folder');
      assert.deepEqual(ann.problems, []);
    } finally {
      await ann.close();
    }

    const bob = await homeOf(BOB, `/a/${id}`, `!!${q(trigger)}`);
    try {
      await clickOn(bob, trigger);
      assert.ok(await bob.waitFor(`!!${q(current)}`, 10000), 'a folder viewer can open the folder from its artifact');
      await sleep(200);
      await shots(bob, 'site-artifact-viewer.png');
      assert.equal(await bob.evaluate(`!!${q('[data-move-artifact]')}`), false);
      assert.doesNotMatch(await bob.evaluate(`${q('[role=menu]')}.innerText`), /Move to trash/);
      await clickOn(bob, current);
      assert.ok(await bob.waitFor(`location.pathname === '/f/${folder.id}' && location.search === '?list' && !!${q(card(id))}`, 15000));
      assert.deepEqual(bob.problems, []);
    } finally {
      await bob.close();
    }

    await api(ANN, 'artifact.share', { id, members: { [`email:${CAT}`]: 'viewer' } });
    assert.equal(await filedIn(CAT, id), null, 'the individual share grants no access to the folder');
    const cat = await homeOf(CAT, `/a/${id}`, `!!${q(trigger)}`);
    try {
      await clickOn(cat, trigger);
      assert.ok(await cat.waitFor(`!!${q('[role=menu]')} && performance.getEntriesByType('resource').some(r => new URL(r.name).pathname === '/api/open-artifacts.folders')`, 10000));
      assert.equal(await cat.evaluate(`!!${q('[data-open-folder], [data-move-artifact]')}`), false);
      assert.doesNotMatch(await cat.evaluate(`${q('[role=menu]')}.innerText`), /Planning|Move to trash/);
      assert.deepEqual(cat.problems, []);
    } finally {
      await cat.close();
    }
  });
});
