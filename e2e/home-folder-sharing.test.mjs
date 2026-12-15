// Sharing library folders from this computer's library page, in Chrome: a real daemon (in this process, from source,
// in a temporary home) whose official site takes folders both ways: as snapshots on a fake share service
// (`lib/fake-share-server.mjs`, `folders: true`) and live on a fake Link host (`packages/daemon/test/fake-host.ts`, on
// another origin, with `folders`). Signed in to both, as the command line does; nothing reaches a real site.
//
// "Harbour guide" holds the lighthouse and the folder "Coast walk", which holds the tide chart.
//
//  (a) Share on the folder's page: the site's card, Share, the confirmation (the two ways to choose from, its
//      subfolder going with it), the card following the upload as the daemon's events say, then the card shared, with
//      the folder's `/f/` link, which the service serves. The folder's card on the library says Shared.
//  (a2) An artifact shared with the folder only (no page of its own, its own link answers 404): its view and the
//      library's Delete warning give its address inside the folder, which the service serves.
//  (b) Moving an artifact into the shared folder asks: "Move and share" sends it with the move; "Move only" files it
//      and the folder's page says one artifact is not sent yet, with Send now, which sends it.
//  (c) Left out of the share from the artifact's menu: its mark says so, and the sharing dialog puts it back.
//  (d) The folder's description (its menu) and its home page (an artifact's menu, then the mark): the card says the
//      shared copy is behind, and Update sends both.
//  (e) A shared folder cannot be deleted: the dialog says so and opens its sharing.
//  (f) A folder from a project, from the filter menu: it takes the project's artifacts, follows the project, and an
//      artifact made in the project later is suggested on its page; Add files it.
//  (g) Shared live: the confirmation's Live, then the card shared live; the Link host has the folder and its subfolder.
//  (h) In Chinese: the sharing dialog of a shared folder.
//  (i) Stop sharing, both ways: the site's folder ends, and the card offers Share again.
//
// With OA_E2E_SHOTS=<folder>, pictures go there (names start `folder-`).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { startFakeShareServer } from './lib/fake-share-server.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 120000 };
// A move into a shared folder is refused once with its preview (409), then sent again confirmed.
const IGNORE = [/favicon\.ico/, /\/device\?code=/, /\/account$/, /status of 409/, /HTTP 409: \S+folders\.(move|call)/];
const LIVE_CAPS = { access: ['restricted', 'link', 'public'], roles: ['viewer', 'commenter', 'editor'], people: ['user', 'email'], folders: true };
const shots = screenshots();
const J = JSON.stringify;
const q = selector => `document.querySelector(${J(selector)})`;
const TITLE = '[data-testid=folder-title]';
const DIALOG = '[data-testid=folder-share-dialog]';
const CONFIRM = '[data-testid=folder-share-confirm-dialog]';
const MOVE_CONFIRM = '[data-testid=folder-move-confirm]';
const CARD = `${DIALOG} [data-testid=folder-share-site][data-site=official]`;
const card = id => `[data-artifact="${id}"]`;
const folderCard = id => `[data-folder-card="${id}"]`;
const sleep = ms => new Promise(done => setTimeout(done, ms));

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  return fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'home', 'library', 'index.html')) ? false : 'the home page is not built (npm run build)';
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

describe('sharing library folders from the library page', { skip: skip() }, () => {
  const ctx = {};

  const call = async (name, body, query) => {
    const res = await fetch(`${ctx.daemon.origin}/api/open-artifacts.${name}${query ? `?${new URLSearchParams(query)}` : ''}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${ctx.daemon.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const out = await res.json();
    assert.equal(out.code, undefined, `${name}: ${JSON.stringify(out)}`);
    return out;
  };
  const make = async (title, workspace = ctx.workspace) => {
    const caller = { harness: 'e2e-folder-sharing', session: 's1', workspace };
    const made = await ctx.daemon.tools.call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/page', title, open: 'never' }, caller);
    assert.equal(made.error, undefined, JSON.stringify(made.error));
    await ctx.daemon.tools.call('Artifact', { action: 'publish', url: made.url, files: { 'index.html': `<!doctype html><title>${title}</title><p>${title}</p>` } }, caller);
    return ctx.daemon.store.require(made.url);
  };
  /** The daemon's view of a folder. */
  const folder = async id => (await call('folders')).folders.find(f => f.id === id);
  const filedIn = async id => (await call('artifact', undefined, { id })).folderId ?? null;
  const until = async (check, ms = 10000) => {
    const end = Date.now() + ms;
    for (;;) {
      const out = await check();
      if (out) return out;
      if (Date.now() > end) return out;
      await sleep(100);
    }
  };
  const signIn = async (sync, approve) => {
    const started = await call('sites.signin', { site: 'official', sync, browse: false });
    assert.ok(await until(() => approve()), `a ${sync} sign-in waits`);
    let done;
    do done = await call('sites.add.wait', { site: started.site, ms: 5000 });
    while (done.status === 'pending');
    assert.equal(done.status, 'done', JSON.stringify(done));
  };

  const body = page => page.evaluate('document.body.innerText');
  const text = (page, selector) => page.evaluate(`${q(selector)}?.textContent ?? null`);
  const click = (page, selector) => page.evaluate(`${q(selector)}.click()`);
  const loadFolder = (id, browser = ctx.browser) => browser.load(`${ctx.daemon.origin}/#folder/${id}`, { ready: `!!${q(TITLE)}`, ignore: IGNORE });
  const loadHome = () => ctx.browser.load(`${ctx.daemon.origin}/`, { ready: `!!${q('[data-artifact]')}`, ignore: IGNORE });
  /** The middle of the element `selector`, scrolled into view. */
  const middle = async (page, selector) => {
    assert.ok(await page.waitFor(`!!${q(selector)}`, 10000), `nothing matches ${selector}`);
    return page.evaluate(`(() => { const e = ${q(selector)}; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  };
  const clickOn = async (page, selector) => page.click(...(await middle(page, selector)));
  /** The mouse over a card, then a click on its More button (shown on hover). */
  const moreOf = async (page, item) => {
    await page.hover(...(await middle(page, item)));
    await clickOn(page, `${item} .oa-actions .oa-act[aria-haspopup=menu]`);
    assert.ok(await page.waitFor(`!!${q('.oa-menu')}`, 5000), `the menu of ${item} opens`);
  };
  /** The menu of the folder whose page this is (its name in the path). */
  const folderMenu = async page => {
    await clickOn(page, '[data-testid=folder-path-current]');
    assert.ok(await page.waitFor(`!!${q('.oa-menu')}`, 5000), 'the folder’s menu opens');
  };
  /** The sharing dialog from the folder page's Share, once the site's card is there. */
  const openSharing = async page => {
    await clickOn(page, '[data-testid=folder-share]');
    assert.ok(await page.waitFor(`!!${q(CARD)}`, 15000), await body(page));
  };
  const cardState = page => page.evaluate(`${q(CARD)}?.dataset.state ?? null`);
  /** A picture of the open dialog (`selector`) alone. */
  const dialogShot = async (page, selector, name) => {
    if (!shots.dir) return;
    await sleep(200);
    const rect = await page.evaluate(`(() => { const r = ${q(selector)}.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    const { data } = await page.cdp('Page.captureScreenshot', { format: 'png', clip: { x: Math.max(0, rect.x - 12), y: Math.max(0, rect.y - 12), width: rect.width + 24, height: rect.height + 24, scale: 1 } });
    fs.mkdirSync(shots.dir, { recursive: true });
    fs.writeFileSync(path.join(shots.dir, name), Buffer.from(data, 'base64'));
  };
  /** The service's folder shared from `id`, by its title. */
  const serviceFolder = title => [...ctx.service.folders.values()].find(f => f.title === title && f.status === 'live');

  before(async () => {
    const tmp = tmpDir('home-folder-sharing');
    ctx.tmp = tmp;
    ctx.home = path.join(tmp, 'home');
    ctx.workspace = path.join(tmp, 'harbour');
    ctx.garden = path.join(tmp, 'garden');
    for (const dir of [ctx.home, ctx.workspace, ctx.garden]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(ctx.home, 'settings.json'), JSON.stringify({ homeWorkspace: path.join(tmp, 'home-workspace') }));
    const { FakeHost } = await import('../packages/daemon/test/fake-host.ts');
    ctx.host = await new FakeHost().start();
    ctx.host.share = true;
    ctx.host.folders = true;
    ctx.host.pages = true;
    ctx.service = await startFakeShareServer({
      folders: true,
      discovery: origin => ({
        open_artifacts: 1,
        site: { name: 'Open Artifacts', account_url: `${origin}/account` },
        snapshot: { protocol: 1, api: `${origin}/api/v1`, access: ['link'], roles: ['viewer'], copy: true, folders: { max: 50 } },
        live: { protocol: 1, api: `${ctx.host.url}/api/open-artifacts.link.`, ...LIVE_CAPS },
      }),
    });
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_TRUST_PROJECTS', 'OPEN_ARTIFACTS_OFFICIAL_SITE', 'OPEN_ARTIFACTS_DEFAULT_SITE']) delete process.env[name];
    const port = await freePort();
    Object.assign(process.env, {
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_USER_TYPES: path.join(tmp, 'types'),
      OPEN_ARTIFACTS_INSTALLED_TYPES: path.join(tmp, 'installed-types'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmp, 'servers'),
      OPEN_ARTIFACTS_PORT: String(port),
      OPEN_ARTIFACTS_OFFICIAL_SITE_URL: ctx.service.origin,
    });
    const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
    ctx.daemon = await startDaemon({ port, idleMs: 0, quiet: true, browse: null, harnessCli: async () => [] });
    // Signed in for snapshots at the service, then for live at the Link host.
    await signIn('snapshot', () => ctx.service.approve());
    await signIn('live', () => {
      const device = ctx.host.lastDevice();
      if (!device || device.state !== 'pending') return false;
      device.state = 'approved';
      return true;
    });
    await call('sites', undefined, { fresh: '1' });
    ctx.light = await make('Lighthouse');
    ctx.tide = await make('Tide chart');
    ctx.ferry = await make('Ferry times');
    ctx.pier = await make('Pier log');
    ctx.lantern = await make('Lantern list');
    ctx.seeds = await make('Seed list', ctx.garden);
    ctx.water = await make('Watering plan', ctx.garden);
    ctx.guide = (await call('folders.create', { name: 'Harbour guide', artifacts: [ctx.light.id] })).folder;
    ctx.walk = (await call('folders.create', { name: 'Coast walk', parentId: ctx.guide.id, artifacts: [ctx.tide.id] })).folder;
    ctx.night = (await call('folders.create', { name: 'Night ferries', artifacts: [ctx.lantern.id] })).folder;
    ctx.stars = (await call('folders.create', { name: 'Stars', parentId: ctx.night.id })).folder;
    ctx.browser = await launch({ width: 1280, height: 900 });
  });

  after(async () => {
    await ctx.browser?.close();
    await ctx.zh?.close();
    await ctx.daemon?.close();
    ctx.host?.close();
    await ctx.service?.close();
    removeTmp(ctx.tmp);
  });

  it('(a) shared as a snapshot from its page: the confirmation, then the card shared with the folder’s link', T, async () => {
    const page = await loadFolder(ctx.guide.id);
    try {
      await page.colorScheme('light');
      await openSharing(page);
      assert.equal(await cardState(page), 'off');
      await clickOn(page, `${CARD} [data-testid=folder-share-start]`);
      assert.ok(await page.waitFor(`!!${q(CONFIRM)}`, 5000), 'the confirmation opens');
      // The site takes folders both ways: the choice is there; the version I update, picked.
      assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('${CONFIRM} [data-testid=folder-share-sync] [role=radio]')].map(e => e.dataset.value)`), ['live', 'snapshot']);
      // Wait for the first set of facts. The dialog recenters when they replace the spinner.
      assert.ok(await page.waitFor(`${q(`${CONFIRM} [data-testid=folder-share-facts]`)}?.dataset.sync === 'live'`, 10000), await body(page));
      await clickOn(page, `${CONFIRM} [data-testid=folder-share-sync] [role=radio][data-value=snapshot]`);
      assert.ok(await page.waitFor(`${q(`${CONFIRM} [data-testid=folder-share-facts]`)}?.dataset.sync === 'snapshot'`, 10000), await body(page));
      assert.equal(await text(page, `${CONFIRM} [data-testid=folder-share-subfolders]`), 'Its subfolder goes with it.');
      assert.equal(await text(page, `${CONFIRM} h2`), 'Share “Harbour guide” on Open Artifacts?');
      await dialogShot(page, CONFIRM, 'folder-confirm.png');
      // The uploads held: the card follows the daemon's progress events while they wait.
      const release = ctx.service.holdUploads();
      await clickOn(page, `${CONFIRM} [data-testid=folder-share-confirm]`);
      try {
        assert.ok(await page.waitFor(`${q(CARD)}?.dataset.state === 'working' && ${q(`${CARD} [data-testid=folder-share-progress]`)}?.dataset.phase === 'uploading'`, 10000), await body(page));
        await dialogShot(page, DIALOG, 'folder-sharing-progress.png');
      } finally {
        release();
      }
      assert.ok(await page.waitFor(`${q(CARD)}?.dataset.state === 'on'`, 20000), await body(page));
      assert.equal(await page.evaluate(`${q(CARD)}.dataset.sync`), 'snapshot');
      const url = await page.evaluate(`${q(`${CARD} [data-testid=folder-share-url]`)}.href`);
      assert.ok(url.startsWith(`${ctx.service.origin}/f/`), url);
      const shared = serviceFolder('Harbour guide');
      assert.ok(shared, 'the service has the folder');
      assert.deepEqual(shared.folders.map(f => [f.key, f.name, f.parent]), [[ctx.walk.id, 'Coast walk', null]]);
      assert.equal(shared.items.length, 2, JSON.stringify(shared.items));
      assert.equal((await fetch(url)).status, 200, 'the folder’s page opens at the service');
      await dialogShot(page, DIALOG, 'folder-sharing.png');
      await clickOn(page, `${DIALOG} [data-testid=folder-share-done]`);
      assert.ok(await page.waitFor(`!${q(DIALOG)}`, 5000));
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
    const home = await loadHome();
    try {
      await home.colorScheme('light');
      assert.ok(await home.waitFor(`${q(`${folderCard(ctx.guide.id)} [data-access]`)}?.dataset.access === 'shared'`, 10000), 'its card says Shared');
      assert.equal(await home.evaluate(`${q(`${folderCard(ctx.guide.id)} [data-access]`)}.getAttribute('aria-label')`), 'Shared');
      await shots(home, 'folder-card-shared.png');
      assert.deepEqual(home.problems, []);
    } finally {
      await home.close();
    }
  });

  it('(a2) shared with the folder only: its view and the library’s Delete warning give its address inside the folder', T, async () => {
    const share = ctx.daemon.store.require(ctx.light.id).share;
    assert.equal(share.visibility, 'folder', 'uploaded with the folder: no page of its own');
    const inside = `${ctx.service.origin}/f/${serviceFolder('Harbour guide').id}/${share.id}`;
    assert.equal((await fetch(share.url)).status, 404, 'its own link answers 404');
    assert.equal((await fetch(inside)).status, 200, 'its address inside the folder opens');
    assert.equal((await call('artifact', undefined, { id: ctx.light.id })).webShare?.url, inside);
    // Delete in its menu (on its folder's page) warns that the share keeps working, at that address; Cancel deletes
    // nothing.
    const page = await loadFolder(ctx.guide.id);
    try {
      await page.colorScheme('light');
      await moreOf(page, card(ctx.light.id));
      await clickOn(page, '.oa-menu [data-danger=true]');
      assert.ok(await page.waitFor(`!!${q('.oa-dialog [data-webshare]')}`, 5000), await body(page));
      const warning = await text(page, '.oa-dialog [data-webshare]');
      assert.ok(warning.includes(inside), warning);
      assert.ok(!warning.includes(share.url), warning);
      await dialogShot(page, '.oa-dialog', 'folder-delete-inside-link.png');
      await clickOn(page, '.oa-dialog .oa-dialog-actions button:not([data-danger])');
      assert.ok(await page.waitFor(`!${q('.oa-dialog')}`, 5000));
      assert.equal(ctx.daemon.store.get(ctx.light.id)?.id, ctx.light.id, 'not deleted');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(b) a move into the shared folder asks: Move and share sends it; Move only leaves it for Send now', T, async () => {
    const page = await loadHome();
    try {
      await page.colorScheme('light');
      await moreOf(page, card(ctx.ferry.id));
      await clickOn(page, '.oa-menu [data-testid=move-to]');
      await clickOn(page, `.oa-move-item[data-folder-id="${ctx.guide.id}"]`);
      assert.ok(await page.waitFor(`!!${q(MOVE_CONFIRM)}`, 10000), 'the move asks first');
      const buttons = await page.evaluate(`[...document.querySelectorAll('${MOVE_CONFIRM} .oa-dialog-actions button')].map(b => [b.dataset.testid, b.textContent])`);
      assert.deepEqual(buttons, [['move-cancel', 'Cancel'], ['move-only', 'Move only'], ['move-confirm', 'Move and share']]);
      await dialogShot(page, MOVE_CONFIRM, 'folder-move-dialog.png');
      await clickOn(page, `${MOVE_CONFIRM} [data-testid=move-confirm]`);
      assert.ok(await page.waitFor(`!${q(MOVE_CONFIRM)} && !${q(card(ctx.ferry.id))}`, 15000), 'it moves');
      assert.equal(await filedIn(ctx.ferry.id), ctx.guide.id);
      assert.ok((await folder(ctx.guide.id)).shares.official.members[ctx.ferry.id], 'sent with the move');

      await moreOf(page, card(ctx.pier.id));
      await clickOn(page, '.oa-menu [data-testid=move-to]');
      await clickOn(page, `.oa-move-item[data-folder-id="${ctx.guide.id}"]`);
      assert.ok(await page.waitFor(`!!${q(MOVE_CONFIRM)}`, 10000));
      await clickOn(page, `${MOVE_CONFIRM} [data-testid=move-only]`);
      assert.ok(await page.waitFor(`!${q(MOVE_CONFIRM)} && !${q(card(ctx.pier.id))}`, 15000), 'it moves');
      assert.equal(await filedIn(ctx.pier.id), ctx.guide.id);
      const view = await folder(ctx.guide.id);
      assert.equal(view.shares.official.members[ctx.pier.id], undefined, 'not sent');
      assert.equal(view.shares.official.unsent, 1);
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
    const at = await loadFolder(ctx.guide.id);
    try {
      await at.colorScheme('light');
      const strip = `[data-testid=folder-unsent][data-site=official][data-folder="${ctx.guide.id}"]`;
      assert.ok(await at.waitFor(`${q(strip)}?.dataset.count === '1'`, 10000), await body(at));
      assert.equal(await text(at, `${strip} .oa-fs-strip-title`), 'One artifact here is not shared on Open Artifacts yet.');
      await shots(at, 'folder-strip-unsent.png');
      await clickOn(at, `${strip} [data-testid=folder-unsent-send]`);
      assert.ok(await at.waitFor(`!${q(strip)}`, 15000), 'the strip goes once it is sent');
      assert.ok((await folder(ctx.guide.id)).shares.official.members[ctx.pier.id], 'sent');
      assert.deepEqual(at.problems, []);
    } finally {
      await at.close();
    }
  });

  it('(c) left out of the share from its menu: the mark says so; the sharing dialog puts it back', T, async () => {
    const page = await loadFolder(ctx.guide.id);
    try {
      await moreOf(page, card(ctx.light.id));
      await clickOn(page, '.oa-menu [data-testid=folder-exclude]');
      assert.ok(await page.waitFor(`${q(`${card(ctx.light.id)} [data-testid=artifact-folder-mark]`)}?.dataset.mark === 'excluded'`, 10000), await body(page));
      assert.deepEqual((await folder(ctx.guide.id)).shares.official.excluded, [ctx.light.id]);
      // Its menu now puts it back; the dialog does too.
      await moreOf(page, card(ctx.light.id));
      assert.equal(await page.evaluate(`!!${q('.oa-menu [data-testid=folder-include]')}`), true);
      await page.press('Escape');
      await openSharing(page);
      await page.evaluate(`${q(`${CARD} [data-testid=folder-share-excluded]`)}.open = true`);
      await clickOn(page, `${CARD} [data-testid=folder-share-include]`);
      assert.ok(await until(async () => ((await folder(ctx.guide.id)).shares.official.excluded ?? []).length === 0), 'back in the share');
      assert.ok(await page.waitFor(`!${q(`${card(ctx.light.id)} [data-testid=artifact-folder-mark]`)}`, 10000), 'no mark');
      await clickOn(page, `${DIALOG} [data-testid=folder-share-done]`);
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(d) a description and a home page: the shared copy is behind until Update sends them', T, async () => {
    const page = await loadFolder(ctx.guide.id);
    try {
      await page.colorScheme('light');
      await folderMenu(page);
      await clickOn(page, '.oa-menu [data-act=describe]');
      assert.ok(await page.waitFor(`!!${q('[data-testid=folder-describe-field]')}`, 5000));
      await clickOn(page, '[data-testid=folder-describe-field]');
      await page.type('Walks and lights along the coast.');
      await clickOn(page, '[data-testid=folder-describe-save]');
      assert.ok(await page.waitFor(`${q('[data-testid=folder-description]')}?.textContent === 'Walks and lights along the coast.'`, 10000), await body(page));
      assert.equal((await folder(ctx.guide.id)).description, 'Walks and lights along the coast.');

      await moreOf(page, card(ctx.ferry.id));
      await clickOn(page, '.oa-menu [data-testid=folder-home-set]');
      assert.ok(await page.waitFor(`${q(`${card(ctx.ferry.id)} [data-testid=artifact-folder-mark]`)}?.dataset.mark === 'home'`, 10000), await body(page));
      assert.equal((await folder(ctx.guide.id)).home, ctx.ferry.id);
      await shots(page, 'folder-home-page.png');

      await openSharing(page);
      assert.ok(await page.waitFor(`${q(CARD)}?.dataset.behind === 'true'`, 10000), 'the shared copy is behind');
      await clickOn(page, `${CARD} [data-testid=folder-share-update]`);
      assert.ok(await page.waitFor(`${q(CARD)}?.dataset.behind === 'false'`, 15000), await body(page));
      const shared = serviceFolder('Harbour guide');
      const view = await folder(ctx.guide.id);
      assert.equal(shared.description, 'Walks and lights along the coast.');
      assert.equal(shared.home, view.shares.official.members[ctx.ferry.id]);
      await clickOn(page, `${DIALOG} [data-testid=folder-share-done]`);
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(e) a shared folder is not deleted: the dialog says why and opens its sharing', T, async () => {
    const page = await loadFolder(ctx.guide.id);
    try {
      await folderMenu(page);
      await clickOn(page, '.oa-menu [data-act=delete]');
      assert.ok(await page.waitFor(`!!${q('[data-testid=folder-delete-shared]')}`, 5000), await body(page));
      assert.equal(await text(page, '[data-testid=folder-delete-shared]'), '“Harbour guide” is shared, or holds a folder that is. Stop sharing it before you delete it.');
      await clickOn(page, '[data-testid=folder-delete-sharing]');
      assert.ok(await page.waitFor(`!!${q(CARD)} && !${q('[data-testid=folder-delete-shared]')}`, 10000), 'its sharing opens');
      await clickOn(page, `${DIALOG} [data-testid=folder-share-done]`);
      assert.ok(await folder(ctx.guide.id), 'still there');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(f) a folder from a project: it takes the project’s artifacts, and one made there later is suggested', T, async () => {
    const page = await loadHome();
    try {
      await page.colorScheme('light');
      await clickOn(page, '.oa-tools .oa-tool[aria-label="Sort and filter"]');
      const project = `[...document.querySelectorAll('.oa-menu-row > button')].find(b => b.querySelector('.oa-menu-label')?.textContent === 'Project')`;
      assert.ok(await page.waitFor(`!!(${project})`, 5000), await body(page));
      await page.evaluate(`(${project}).click()`);
      const garden = `[...document.querySelectorAll('.oa-submenu [data-project]')].find(b => b.dataset.project.endsWith('garden'))`;
      assert.ok(await page.waitFor(`!!(${garden})`, 5000), await page.evaluate(`[...document.querySelectorAll('[data-project]')].map(b => b.dataset.project).join(', ')`));
      await page.evaluate(`(${garden}).click()`);
      assert.ok(await page.waitFor(`!!${q('.oa-menu [data-testid=folder-from-project]')}`, 5000), 'one project chosen: a folder can be made of it');
      await clickOn(page, '.oa-menu [data-testid=folder-from-project]');
      assert.ok(await page.waitFor(`${q(TITLE)}?.textContent === 'garden'`, 10000), await body(page));
      const made = (await call('folders')).folders.find(f => f.name === 'garden');
      assert.equal(made.source?.kind, 'project');
      assert.equal(made.follow, 'suggest');
      assert.equal(await filedIn(ctx.seeds.id), made.id);
      assert.equal(await filedIn(ctx.water.id), made.id);
      // Its menu says what it does with the project's new artifacts.
      await folderMenu(page);
      assert.equal(await page.evaluate(`!!${q('.oa-menu [data-testid=folder-follow]')}`), true);
      await page.press('Escape');

      ctx.compost = await make('Compost notes', ctx.garden);
      const strip = '[data-testid=folder-suggested]';
      assert.ok(await page.waitFor(`${q(strip)}?.dataset.count === '1'`, 15000), await body(page));
      await clickOn(page, `${strip} [data-testid=folder-suggested-review]`);
      assert.ok(await page.waitFor(`!!${q(`${strip} [data-suggested="${ctx.compost.id}"]`)}`, 10000), await body(page));
      await shots(page, 'folder-strip-suggested.png');
      await clickOn(page, `${strip} [data-suggested="${ctx.compost.id}"] [data-testid=folder-suggested-add]`);
      assert.ok(await page.waitFor(`!${q(strip)} && !!${q(card(ctx.compost.id))}`, 15000), await body(page));
      assert.equal(await filedIn(ctx.compost.id), made.id);
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(g) shared live: the confirmation’s Live, then the card shared live; the Link host has the folder', T, async () => {
    const page = await loadFolder(ctx.night.id);
    try {
      await openSharing(page);
      await clickOn(page, `${CARD} [data-testid=folder-share-start]`);
      assert.ok(await page.waitFor(`!!${q(CONFIRM)}`, 5000));
      await clickOn(page, `${CONFIRM} [data-testid=folder-share-sync] [role=radio][data-value=live]`);
      assert.ok(await page.waitFor(`${q(`${CONFIRM} [data-testid=folder-share-facts]`)}?.dataset.sync === 'live'`, 10000), await body(page));
      assert.ok(await page.waitFor(`!!${q(`${CONFIRM} [data-testid=folder-share-who]`)}`, 5000), 'it says who can open it');
      await dialogShot(page, CONFIRM, 'folder-confirm-live.png');
      await clickOn(page, `${CONFIRM} [data-testid=folder-share-auto]`);
      await clickOn(page, `${CONFIRM} [data-testid=folder-share-confirm]`);
      assert.ok(await page.waitFor(`${q(CARD)}?.dataset.state === 'on' && ${q(CARD)}.dataset.sync === 'live'`, 20000), await body(page));
      const put = [...ctx.host.siteFolders.values()].find(f => f.key === ctx.night.id);
      assert.ok(put, 'the Link host has the folder');
      assert.equal(put.name, 'Night ferries');
      assert.deepEqual([...put.folders.values()].map(f => f.name), ['Stars']);
      const view = await folder(ctx.night.id);
      assert.equal(view.shares.official.sync, 'live');
      assert.equal(view.shares.official.auto, true);
      const pick = async (name, value) => {
        const selector = `${CARD} [data-testid=folder-share-${name}]`;
        assert.ok(await page.waitFor(`${q(selector)} && !${q(selector)}.disabled`, 10000), name);
        await page.evaluate(`${q(selector)}.value = ${J(value)}; ${q(selector)}.dispatchEvent(new Event('change', { bubbles: true }))`);
      };
      const auto = `${CARD} [data-testid=folder-share-auto-switch]`;
      await clickOn(page, auto);
      assert.ok(await until(async () => (await folder(ctx.night.id)).shares.official.auto === false, 10000));
      await pick('new-role', 'commenter');
      await clickOn(page, `${CARD} [data-testid=folder-share-people-field]`);
      await page.type('guest@example.com');
      await clickOn(page, `${CARD} [data-testid=folder-share-people-add]`);
      const member = () => ctx.host.sharing.get(put.id)?.members.find(person => person.email === 'guest@example.com');
      assert.ok(await until(() => member()?.role === 'commenter', 10000), 'invitation role');
      await pick('member-role', 'editor');
      assert.ok(await until(() => member()?.role === 'editor', 10000), 'changed role');
      const invite = `${CARD} [data-testid=folder-share-viewer-invite]`;
      assert.ok(await page.waitFor(`${q(invite)} && !${q(invite)}.disabled`, 10000));
      await page.evaluate(`navigator.clipboard.writeText = async value => { window.copied = value; }`);
      await clickOn(page, invite);
      assert.ok(await page.waitFor('!!window.copied', 5000));
      const token = ctx.host.sharing.get(put.id).links.viewer.token;
      assert.ok((await page.evaluate('window.copied')) === ctx.host.url + '/s/' + token, 'the folder’s viewer invitation');
      assert.ok(await until(async () => (await folder(ctx.night.id)).shares.official.members[ctx.lantern.id]), JSON.stringify({ view: view.shares.official, put: { ...put, folders: [...put.folders.values()] } }));
      await clickOn(page, `${DIALOG} [data-testid=folder-share-done]`);
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(h) in Chinese: the sharing dialog of a shared folder', T, async () => {
    ctx.zh = await launch({ width: 1280, height: 900, args: ['--lang=zh-CN', '--accept-lang=zh-CN'] });
    const page = await loadFolder(ctx.guide.id, ctx.zh);
    try {
      await page.colorScheme('light');
      assert.equal(await page.evaluate('navigator.language'), 'zh-CN');
      await openSharing(page);
      assert.equal(await text(page, `${DIALOG} h2`), '分享“Harbour guide”');
      assert.equal(await text(page, `${CARD} [data-testid=folder-share-stop]`), '停止分享');
      await dialogShot(page, DIALOG, 'folder-sharing-zh.png');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('(i) Stop sharing, both ways: the site’s folder ends, and the card offers Share again', T, async () => {
    for (const [id, check] of [
      [ctx.guide.id, () => [...ctx.service.folders.values()].every(f => f.title !== 'Harbour guide' || f.status === 'revoked')],
      [ctx.night.id, () => ![...ctx.host.siteFolders.values()].some(f => f.key === ctx.night.id)],
    ]) {
      const page = await loadFolder(id);
      try {
        await openSharing(page);
        await clickOn(page, `${CARD} [data-testid=folder-share-stop]`);
        assert.ok(await page.waitFor(`!!${q('[data-testid=folder-share-stop-dialog]')}`, 5000));
        await clickOn(page, '[data-testid=folder-share-stop-confirm]');
        assert.ok(await page.waitFor(`${q(CARD)}?.dataset.state === 'off'`, 15000), await body(page));
        assert.equal((await folder(id)).shares?.official, undefined);
        assert.ok(check(), 'the site’s folder ends');
        await clickOn(page, `${DIALOG} [data-testid=folder-share-done]`);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    }
  });
});
