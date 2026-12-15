// End-to-end test of Settings → Sharing on the daemon's home page, in Chrome: a real daemon (in this process, from
// source, in a temporary home) whose official site is a fake share service (`OPEN_ARTIFACTS_OFFICIAL_SITE_URL`), a
// second fake added by its address from the page, and a fake Link host added as a live site.
//
// The sites in the daemon's order (this network, the official site, the added ones), each with what it offers in
// words; adding a site by its address end to end (what it offers, its terms, the upload sentence, a name, the code to
// approve); signing in from the row and from the `…` menu, and out; making a site the default from the menu and the
// select; the library's Shared filter finding an artifact shared only on the official site, with its site submenu and
// the list's mark; turning the official site off (only hidden, then also stopping its share) and on; automatic sharing
// only when the default site shares live; sharing to the web turned off and on; removing the default site automatic
// sharing goes to (the dialog says it turns off, and it does).
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { startFakeShareServer } from './lib/fake-share-server.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 120000 };
const IGNORE = [/favicon\.ico/];
const SHARING = "!!document.querySelector('[data-testid=sharing-settings][data-state=ready] .oa-set-site[data-site=official]')";
const LIBRARY = "!!document.querySelector('.oa-tile[data-type]') && !document.querySelector('[data-testid=settings-view]')";
const shots = screenshots();

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  if (!fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'home', 'library', 'index.html'))) return 'the home page is not built (npm run build)';
  return false;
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

const J = JSON.stringify;
/** `[id, enabled, default, state]` of each site row, in the page's order. */
const ROWS = "[...document.querySelectorAll('.oa-set-site[data-site]')].map(r => [r.dataset.site, r.dataset.enabled, r.dataset.default, r.dataset.state])";
const row = (site, inner = '') => `.oa-set-site[data-site=${site}]${inner ? ` ${inner}` : ''}`;
const text = (page, selector) => page.evaluate(`document.querySelector(${J(selector)})?.textContent ?? null`);

describe('Settings → Sharing on the home page: the sites, adding one, signing in, the default, turning off', { skip: skip() }, () => {
  const ctx = {};
  /** A real click in the middle of the first element `selector` matches whose text has `has` (any when null). */
  const clickOn = async (page, selector, has = null) => {
    const find = `[...document.querySelectorAll(${J(selector)})].find(e => ${J(has)} === null || e.textContent.includes(${J(has ?? '')}))`;
    assert.ok(await page.waitFor(`!!${find}`, 10000), `nothing matches ${selector} ${has ?? ''}`);
    const at = await page.evaluate(`(() => { const e = ${find}; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await page.click(...at);
  };
  const hoverOn = async (page, selector, has = null) => {
    const find = `[...document.querySelectorAll(${J(selector)})].find(e => ${J(has)} === null || e.textContent.includes(${J(has ?? '')}))`;
    assert.ok(await page.waitFor(`!!${find}`, 10000), `nothing matches ${selector} ${has ?? ''}`);
    const at = await page.evaluate(`(() => { const e = ${find}; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await page.hover(...at);
  };
  /** Picks `value` in the select `selector` as a person does (React hears `change`). */
  const choose = (page, selector, value) =>
    page.evaluate(
      `(() => { const s = document.querySelector(${J(selector)}); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${J(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; })()`,
    );
  /** The `…` menu of a site, then one of its actions. */
  const menuAction = async (page, site, action) => {
    await clickOn(page, row(site, '[data-site-menu]'));
    await clickOn(page, `[role=menu] [data-site-action=${action}]`);
  };
  const call = async (name, body) => {
    const res = await fetch(`${ctx.daemon.origin}/api/open-artifacts.${name}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${ctx.daemon.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const out = await res.json();
    assert.equal(out.code, undefined, `${name}: ${JSON.stringify(out)}`);
    return out;
  };
  const sharing = () => JSON.parse(fs.readFileSync(path.join(ctx.home, 'settings.json'), 'utf8')).sharing ?? {};
  /** An artifact made as an agent makes one. */
  const make = async title => {
    const caller = { harness: 'e2e-sharing', session: 's1', workspace: ctx.workspace };
    const made = await ctx.daemon.tools.call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/page', title, open: 'never' }, caller);
    assert.equal(made.error, undefined, JSON.stringify(made.error));
    await ctx.daemon.tools.call('Artifact', { action: 'publish', url: made.url, files: { 'index.html': `<!doctype html><title>${title}</title><p>${title}</p>` } }, caller);
    return ctx.daemon.store.require(made.url);
  };
  /** Waits for the device approval the fake `server` holds, then approves it. */
  const approveAt = async server => {
    const deadline = Date.now() + 10000;
    while (!server.devices().some(d => d.state === 'pending')) {
      assert.ok(Date.now() < deadline, 'no sign-in waits at the fake');
      await new Promise(done => setTimeout(done, 50));
    }
    assert.ok(server.approve());
  };
  const openSharing = () => ctx.browser.load(`${ctx.daemon.origin}/#settings/sharing`, { ready: SHARING, ignore: IGNORE });

  before(async () => {
    const tmp = tmpDir('home-sharing');
    ctx.home = path.join(tmp, 'home');
    ctx.workspace = path.join(tmp, 'workspace');
    fs.mkdirSync(ctx.home, { recursive: true });
    fs.mkdirSync(ctx.workspace, { recursive: true });
    fs.writeFileSync(path.join(ctx.home, 'settings.json'), JSON.stringify({ homeWorkspace: path.join(tmp, 'home-workspace') }));
    // The official site: snapshots now, comments and edits to come.
    ctx.official = await startFakeShareServer({
      discovery: origin => ({
        open_artifacts: 1,
        site: { name: 'Open Artifacts', account_url: `${origin}/account`, terms_url: `${origin}/terms` },
        snapshot: { protocol: 1, api: `${origin}/api/v1`, access: ['link'], roles: ['viewer'], copy: true },
        upcoming: { roles: ['commenter', 'editor'] },
      }),
    });
    // A team's own share service, added by its address from the page.
    ctx.team = await startFakeShareServer({
      user: { id: 'usr_2', name: 'Robin' },
      discovery: origin => ({
        open_artifacts: 1,
        site: { name: 'Team Share', account_url: `${origin}/account`, terms_url: `${origin}/terms`, privacy_url: `${origin}/privacy` },
        snapshot: { protocol: 1, api: `${origin}/api/v1`, access: ['link'], roles: ['viewer'], copy: true },
      }),
    });
    const { FakeHost } = await import('../packages/daemon/test/fake-host.ts');
    ctx.host = await new FakeHost().start();
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_TRUST_PROJECTS', 'OPEN_ARTIFACTS_OFFICIAL_SITE', 'OPEN_ARTIFACTS_DEFAULT_SITE']) delete process.env[name];
    const port = await freePort();
    Object.assign(process.env, {
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_USER_TYPES: path.join(tmp, 'types'),
      OPEN_ARTIFACTS_INSTALLED_TYPES: path.join(tmp, 'installed-types'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmp, 'servers'),
      OPEN_ARTIFACTS_PORT: String(port),
      OPEN_ARTIFACTS_OFFICIAL_SITE_URL: ctx.official.origin,
    });
    const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
    ctx.daemon = await startDaemon({ port, idleMs: 0, quiet: true, browse: null, harnessCli: async () => [] });
    ctx.shared = await make('Harbour notes');
    ctx.private = await make('Ferry times');
    ctx.browser = await launch({ width: 1200, height: 900 });
  });

  after(async () => {
    await ctx.browser?.close();
    await ctx.daemon?.close();
    ctx.host?.close();
    await ctx.official?.close();
    await ctx.team?.close();
    removeTmp();
  });

  it('the Sharing section comes first: this network (no switch), then the official site, the default, with what it offers', T, async () => {
    const page = await openSharing();
    try {
      assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.oa-set-nav-item[data-section]')].map(e => e.dataset.section)[0]"), 'sharing');
      assert.ok(await page.waitFor(`${ROWS}.length === 2`, 10000));
      assert.deepEqual(await page.evaluate(ROWS), [
        ['local', 'true', 'false', 'ready'],
        ['official', 'true', 'true', 'signed_out'],
      ]);
      assert.equal(await page.evaluate(`!!document.querySelector(${J(row('local', '[data-site-switch]'))})`), false, 'this network has no switch');
      assert.equal(await page.evaluate(`!!document.querySelector(${J(row('local', '[data-site-menu]'))})`), false, 'nor a menu');
      assert.match(await text(page, row('local', '[data-site-offers]')), /same network/);
      assert.equal(await text(page, row('local', '[data-site-account]')), 'Nothing shared on this network');
      // What the official site offers, from its discovery document, read afresh when the page opened.
      assert.ok(await page.waitFor(`document.querySelector(${J(row('official', '[data-site-offers]'))})?.textContent.includes('Coming soon')`, 10000), await text(page, row('official', '[data-site-offers]')));
      assert.equal(await text(page, row('official', '[data-site-offers]')), 'Read-only snapshots · Coming soon: comment, edit');
      assert.match(await text(page, row('official')), /Default/);
      assert.match(await text(page, row('official', '[data-site-account]')), /Not signed in · Nothing published/);
      assert.equal(await page.evaluate(`document.querySelector(${J(row('official', '[data-site-manage]'))})?.href`), `${ctx.official.origin}/account`);
      assert.equal(await page.evaluate(`!!document.querySelector(${J(row('official', '[data-site-signin]'))})`), true, 'a Sign in button');
      // Below the list: the default site, automatic sharing (off: the default site takes snapshots only), the web.
      assert.equal(await page.evaluate("document.querySelector('[data-testid=default-site]').value"), 'official');
      assert.equal(await page.evaluate("document.querySelector('[data-testid=auto-share]').disabled"), true);
      assert.match(await text(page, '[data-testid=auto-share-reason]'), /does not offer collaboration/);
      assert.equal(await page.evaluate("document.querySelector('[data-testid=sharing-enabled]').getAttribute('aria-checked')"), 'true');
      await shots(page, 'sharing-1-start.png');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('uses the built-in mark when the address is the official site, even without a discovered icon', T, async () => {
    const page = await openSharing();
    try {
      await clickOn(page, '[data-testid=site-add]');
      assert.ok(await page.waitFor("document.activeElement?.dataset.testid === 'site-address'", 5000));
      await page.type(ctx.official.origin);
      await clickOn(page, '[data-testid=site-probe]');
      assert.ok(await page.waitFor("!!document.querySelector('[data-testid=site-add-known]')", 10000));
      assert.ok(await page.evaluate("!!document.querySelector('.oa-set-site-icon svg')"));
      await shots(page, 'sharing-official-review.png');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('Add a site: its address, what it offers and its terms, a name, the code to approve; then it is listed third, signed in', T, async () => {
    const page = await openSharing();
    try {
      await clickOn(page, '[data-testid=site-add]');
      assert.ok(await page.waitFor("document.activeElement?.dataset.testid === 'site-address'", 5000), 'the address field has the focus');
      await page.type(ctx.team.origin);
      await clickOn(page, '[data-testid=site-probe]');
      assert.ok(await page.waitFor("!!document.querySelector('[data-testid=site-add-review]')", 10000), 'the review');
      assert.equal(await page.evaluate("document.querySelector('[data-testid=site-add-review]').dataset.source"), 'discovery');
      assert.equal(await text(page, '[data-testid=site-add-name-shown]'), 'Team Share');
      assert.equal(await text(page, '[data-testid=site-add-offers]'), 'Read-only snapshots');
      const host = new URL(ctx.team.origin).host;
      assert.equal(await text(page, '[data-testid=site-add-upload]'), `Artifacts will be uploaded to ${host} and kept by whoever runs it.`);
      assert.equal(await page.evaluate("document.querySelector('[data-testid=site-add-terms]').href"), `${ctx.team.origin}/terms`);
      assert.equal(await page.evaluate("document.querySelector('[data-testid=site-add-privacy]').href"), `${ctx.team.origin}/privacy`);
      const suggested = await page.evaluate("document.querySelector('[data-testid=site-name]').value");
      assert.ok(suggested, 'the name field is filled in');
      await shots(page, 'sharing-2-add-review.png');
      // Its own name.
      await clickOn(page, '[data-testid=site-name]');
      await page.evaluate("document.querySelector('[data-testid=site-name]').select()");
      await page.type('team');
      assert.equal(await page.evaluate("document.querySelector('[data-testid=site-name]').value"), 'team');
      await clickOn(page, '[data-testid=site-add-submit]');
      assert.ok(await page.waitFor("!!document.querySelector('[data-testid=site-add-dialog] [data-testid=site-signin-code]')", 10000), 'the code to approve');
      const code = await text(page, '[data-testid=site-add-dialog] [data-testid=site-signin-code]');
      assert.equal(code, ctx.team.devices().at(-1).user_code);
      assert.match(await page.evaluate("document.querySelector('[data-testid=site-add-dialog] [data-testid=site-signin-page]').href"), new RegExp(`^${ctx.team.origin}/`));
      await shots(page, 'sharing-3-add-approve.png');
      // The library changes while the approval waits: the list is read again, with the site's sign-in under way.
      ctx.third = await make('Pier log');
      assert.ok(await page.waitFor(`document.querySelector(${J(row('team'))})?.dataset.signinPending === 'true'`, 10000), 'the list was not read again during the approval');
      await approveAt(ctx.team);
      assert.ok(await page.waitFor("!document.querySelector('[data-testid=site-add-dialog]')", 15000), 'the dialog closes once approved');
      assert.ok(await page.waitFor(`${ROWS}.length === 3`, 10000));
      assert.deepEqual((await page.evaluate(ROWS)).map(([id]) => id), ['local', 'official', 'team'], 'three kinds of site, in order');
      assert.ok(await page.waitFor(`document.querySelector(${J(row('team', '[data-site-account]'))})?.textContent.includes('Signed in as Robin')`, 10000), await text(page, row('team', '[data-site-account]')));
      assert.match(await text(page, row('team')), /Team Share/);
      assert.ok(await page.waitFor("!!document.querySelector('[data-testid=sharing-said]')", 5000), `no confirmation; the page says: ${await text(page, '[data-testid=sharing-error]')}`);
      assert.match(await text(page, '[data-testid=sharing-said]'), /team was added/);
      // Nothing else waits on the sign-in the dialog finished: no second code in the row, no error, and the line stays.
      await new Promise(done => setTimeout(done, 1500));
      assert.equal(await page.evaluate(`!!document.querySelector(${J(row('team', '[data-testid=site-signin]'))})`), false, 'the row waits on a sign-in that is done');
      assert.equal(await page.evaluate("!!document.querySelector('[data-testid=sharing-error]')"), false, await text(page, '[data-testid=sharing-error]'));
      assert.match(await text(page, '[data-testid=sharing-said]') ?? '', /team was added/);
      assert.equal(sharing().sites.team.url, ctx.team.origin);
      await shots(page, 'sharing-4-added.png');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('signing in from the row, out and in again from the menu', T, async () => {
    const page = await openSharing();
    try {
      await clickOn(page, row('official', '[data-site-signin]'));
      assert.ok(await page.waitFor(`!!document.querySelector(${J(row('official', '[data-testid=site-signin-code]'))})`, 10000), 'the code shows in the row');
      assert.equal(await text(page, row('official', '[data-testid=site-signin-code]')), ctx.official.devices().at(-1).user_code);
      await shots(page, 'sharing-5-signin.png');
      await approveAt(ctx.official);
      assert.ok(await page.waitFor(`document.querySelector(${J(row('official', '[data-site-account]'))})?.textContent.includes('Signed in as Pat')`, 15000), await text(page, row('official', '[data-site-account]')));
      assert.equal(await page.evaluate(`!!document.querySelector(${J(row('official', '[data-testid=site-signin]'))})`), false, 'the code is gone');
      assert.ok(await page.waitFor(`document.querySelector(${J(row('official', ''))}).dataset.state === 'ready'`, 5000));

      await menuAction(page, 'official', 'signout');
      assert.ok(await page.waitFor(`document.querySelector(${J(row('official', '[data-site-account]'))})?.textContent.includes('Not signed in')`, 10000), 'signed out');
      assert.ok(await page.waitFor(`!!document.querySelector(${J(row('official', '[data-site-signin]'))})`, 5000), 'Sign in is back');

      await menuAction(page, 'official', 'signin');
      assert.ok(await page.waitFor(`!!document.querySelector(${J(row('official', '[data-testid=site-signin-code]'))})`, 10000));
      await approveAt(ctx.official);
      assert.ok(await page.waitFor(`document.querySelector(${J(row('official', '[data-site-account]'))})?.textContent.includes('Signed in as Pat')`, 15000), 'signed in again');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('the default site: Make default in the menu, and the select', T, async () => {
    const page = await openSharing();
    try {
      await menuAction(page, 'team', 'default');
      assert.ok(await page.waitFor(`document.querySelector(${J(row('team'))}).dataset.default === 'true'`, 10000), 'team is the default');
      assert.equal(await page.evaluate(`document.querySelector(${J(row('official'))}).dataset.default`), 'false');
      assert.equal(await page.evaluate("document.querySelector('[data-testid=default-site]').value"), 'team');
      assert.equal(sharing().defaultSite, 'team');
      // The select offers the sites one can share to; "None" only when choosing none would leave none.
      assert.deepEqual(await page.evaluate("[...document.querySelectorAll('[data-testid=default-site] option')].map(o => o.value)"), ['official', 'team']);
      await choose(page, '[data-testid=default-site]', 'official');
      assert.ok(await page.waitFor(`document.querySelector(${J(row('official'))}).dataset.default === 'true'`, 10000), 'official is the default again');
      assert.equal(sharing().defaultSite, 'official');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('the library: Shared finds an artifact shared only on the official site; its site in the submenu and on the mark', T, async () => {
    await call('shares.start', { id: ctx.shared.id, site: 'official' });
    const page = await ctx.browser.load(`${ctx.daemon.origin}/`, { ready: LIBRARY, ignore: IGNORE });
    try {
      assert.ok(await page.waitFor("document.querySelectorAll('.oa-item').length === 3", 10000));
      await clickOn(page, '.oa-tool[aria-label="Sort and filter"]');
      await hoverOn(page, '[role=menu] [role=menuitem][aria-haspopup=menu]', 'Sharing');
      assert.ok(await page.waitFor("document.querySelectorAll('.oa-submenu [role=menuitemradio]').length >= 4", 5000), 'the Sharing choices');
      assert.deepEqual(
        await page.evaluate("[...document.querySelectorAll('.oa-submenu [role=menuitemradio]')].map(b => [b.querySelector('.oa-menu-label').textContent, b.querySelector('.oa-menu-count')?.textContent ?? ''])"),
        [['Any', ''], ['Shared', ''], ['Not shared', ''], ['On Open Artifacts', '1']],
      );
      await clickOn(page, '.oa-submenu [role=menuitemradio]', 'Shared');
      assert.ok(await page.waitFor("document.querySelectorAll('.oa-item').length === 1", 10000), 'Shared lists one artifact');
      assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.oa-item .oa-name')].map(e => e.textContent)"), ['Harbour notes']);
      await page.press('Escape');
      // The list's mark names the site.
      await clickOn(page, '.oa-tool[aria-label="List view"]');
      assert.ok(await page.waitFor("!!document.querySelector('.oa-item [data-shared-on]')", 10000), 'the mark');
      assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.oa-item [data-shared-on]')].map(e => [e.dataset.sharedOn, e.title])"), [['official', 'Shared on Open Artifacts']]);
      await shots(page, 'sharing-6-library-shared.png');
      // On one site: the same artifact.
      await clickOn(page, '.oa-tool[aria-label="Sort and filter"]');
      await hoverOn(page, '[role=menu] [role=menuitem][aria-haspopup=menu]', 'Sharing');
      await clickOn(page, '.oa-submenu [role=menuitemradio]', 'On Open Artifacts');
      assert.ok(await page.waitFor("[...document.querySelectorAll('.oa-item .oa-name')].map(e => e.textContent).join() === 'Harbour notes'", 10000));
      await page.press('Escape');
      // Back to the grid for the next pages (the layout is kept).
      await clickOn(page, '.oa-tool[aria-label="Grid view"]');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('turning the official site off: it is the default and has a share; only hidden, on again, then its share stopped too', T, async () => {
    const page = await openSharing();
    try {
      assert.ok(await page.waitFor(`document.querySelector(${J(row('official', '[data-site-account]'))})?.textContent.includes('1 artifact published')`, 10000), await text(page, row('official', '[data-site-account]')));
      await clickOn(page, row('official', '[data-site-switch]'));
      assert.ok(await page.waitFor("!!document.querySelector('[data-testid=site-off-dialog]')", 5000), 'turning it off asks first');
      // It is the default: another is picked first; it has a share: hide only, or stop it too.
      assert.deepEqual(await page.evaluate("[...document.querySelectorAll('[data-testid=site-off-default] option')].map(o => o.value)"), ['team']);
      assert.match(await text(page, '[data-testid=site-off-shared]'), /1 artifact was published.*leaves access unchanged/);
      await shots(page, 'sharing-7-off-dialog.png');
      await clickOn(page, '[data-testid=site-off-hide]');
      assert.ok(await page.waitFor(`document.querySelector(${J(row('official'))}).dataset.enabled === 'false'`, 10000), 'official is off');
      assert.equal(await page.evaluate(`document.querySelector(${J(row('team'))}).dataset.default`), 'true', 'team is the default now');
      assert.equal(sharing().defaultSite, 'team');
      assert.equal(sharing().sites.official.enabled, false);
      // Only hidden: the share is still there.
      assert.equal(ctx.official.shares.get(ctx.daemon.store.require(ctx.shared.id).share.id)?.status, 'live');
      assert.equal(await page.evaluate(`document.querySelector(${J(row('official', '[data-site-switch]'))}).getAttribute('aria-checked')`), 'false');
      await shots(page, 'sharing-8-official-off.png');

      // On again, with nothing asked.
      await clickOn(page, row('official', '[data-site-switch]'));
      assert.ok(await page.waitFor(`document.querySelector(${J(row('official'))}).dataset.enabled === 'true'`, 10000), 'official is on again');

      // Off again: not the default now, still one share; this time stopped too.
      await clickOn(page, row('official', '[data-site-switch]'));
      assert.ok(await page.waitFor("!!document.querySelector('[data-testid=site-off-dialog]')", 5000));
      assert.equal(await page.evaluate("!!document.querySelector('[data-testid=site-off-default]')"), false, 'no default to pick');
      const shareId = ctx.daemon.store.require(ctx.shared.id).share.id;
      await clickOn(page, '[data-testid=site-off-stop]');
      assert.ok(await page.waitFor(`document.querySelector(${J(row('official'))}).dataset.enabled === 'false'`, 10000));
      assert.ok(await page.waitFor(`document.querySelector(${J(row('official', '[data-site-account]'))})?.textContent.includes('Nothing published')`, 10000), await text(page, row('official', '[data-site-account]')));
      assert.notEqual(ctx.official.shares.get(shareId)?.status, 'live', 'the share was stopped at the site');
      const listed = await call('artifacts');
      const artifact = listed.artifacts.find(a => a.id === ctx.shared.id);
      assert.deepEqual((artifact.shares ?? []).filter(s => s.site === 'official'), []);
      await clickOn(page, row('official', '[data-site-switch]'));
      assert.ok(await page.waitFor(`document.querySelector(${J(row('official'))}).dataset.enabled === 'true'`, 10000));
      assert.equal(await page.evaluate("!!document.querySelector('[data-testid=sharing-error]')"), false, await text(page, '[data-testid=sharing-error]'));
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });

  it('automatic sharing only to a default site that shares live; sharing to the web off and on', T, async () => {
    // A live site, through Link: connected as the command line does.
    const started = await call('sites.add', { url: ctx.host.url, name: 'lab', browse: false });
    ctx.host.lastDevice().state = 'approved';
    let done;
    do done = await call('sites.add.wait', { site: started.site, ms: 5000 });
    while (done.status === 'pending');
    assert.equal(done.status, 'done');

    const page = await openSharing();
    try {
      assert.ok(await page.waitFor(`${ROWS}.length === 4`, 10000));
      assert.deepEqual((await page.evaluate(ROWS)).map(([id]) => id), ['local', 'official', 'team', 'lab']);
      assert.match(await text(page, row('lab', '[data-site-offers]')), /^Collaboration: /);
      await choose(page, '[data-testid=default-site]', 'team');
      assert.ok(await page.waitFor(`document.querySelector(${J(row('team'))}).dataset.default === 'true'`, 10000));
      assert.equal(await page.evaluate("document.querySelector('[data-testid=auto-share]').disabled"), true, 'a snapshot site: no automatic sharing');
      assert.match(await text(page, '[data-testid=auto-share-reason]'), /Team Share, does not offer collaboration/);
      await choose(page, '[data-testid=default-site]', 'lab');
      assert.ok(await page.waitFor("document.querySelector('[data-testid=auto-share]').disabled === false", 10000), 'a live default site: it can be turned on');
      assert.equal(await page.evaluate("!!document.querySelector('[data-testid=auto-share-reason]')"), false);
      await clickOn(page, '[data-testid=auto-share]');
      assert.ok(await page.waitFor("document.querySelector('[data-testid=auto-share]').getAttribute('aria-checked') === 'true'", 10000));
      assert.equal(sharing().autoShare, 'auto');
      await shots(page, 'sharing-9-auto.png');
      await clickOn(page, '[data-testid=auto-share]');
      assert.ok(await page.waitFor("document.querySelector('[data-testid=auto-share]').getAttribute('aria-checked') === 'false'", 10000));
      assert.equal(sharing().autoShare, 'manual');

      // Sharing to the web as a whole.
      await clickOn(page, '[data-testid=sharing-enabled]');
      assert.ok(await page.waitFor("document.querySelector('[data-testid=sharing-enabled]').getAttribute('aria-checked') === 'false'", 10000));
      assert.ok(await page.waitFor("!!document.querySelector('[data-testid=sharing-off-note]')", 5000), 'the page says sharing to the web is off');
      assert.equal(await page.evaluate("document.querySelector('[data-testid=auto-share]').disabled"), true);
      assert.equal(sharing().enabled, false);
      await shots(page, 'sharing-10-web-off.png');
      await clickOn(page, '[data-testid=sharing-enabled]');
      assert.ok(await page.waitFor("document.querySelector('[data-testid=sharing-enabled]').getAttribute('aria-checked') === 'true'", 10000));
      assert.notEqual(sharing().enabled, false);

      // Removing the default site that automatic sharing goes to: the dialog says it turns off, and it does.
      await clickOn(page, '[data-testid=auto-share]');
      assert.ok(await page.waitFor("document.querySelector('[data-testid=auto-share]').getAttribute('aria-checked') === 'true'", 10000));
      await menuAction(page, 'lab', 'remove');
      assert.ok(await page.waitFor("!!document.querySelector('[data-testid=site-remove-auto]')", 5000), 'the dialog says automatic sharing turns off');
      assert.equal(await text(page, '[data-testid=site-remove-auto]'), 'It is the default site, where new artifacts are shared automatically: removing it turns automatic sharing off.');
      await shots(page, 'sharing-11-remove-auto.png');
      await clickOn(page, '[data-testid=site-remove-confirm]');
      assert.ok(await page.waitFor(`!document.querySelector(${J(row('lab'))})`, 10000));
      assert.ok(await page.waitFor("!!document.querySelector('[data-testid=sharing-said]')", 5000));
      assert.match(await text(page, '[data-testid=sharing-said]'), /^\S+ was removed\. Automatic sharing is off: new artifacts are no longer shared by themselves\.$/);
      assert.notEqual(sharing().autoShare, 'auto');
      assert.deepEqual(page.problems, []);
    } finally {
      await page.close();
    }
  });
});
