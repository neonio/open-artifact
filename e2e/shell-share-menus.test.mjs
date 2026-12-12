// The Share panel's menus and its people field on a site that shares with people by email address only, in Chrome: a
// real daemon (in this process, from source, in a temporary home) with a fake Link host added as a site
// (`packages/daemon/test/fake-host.ts`: live artifacts, changes of sharing from this computer, people by email only);
// nothing reaches a real site.
//
//  (a) The menus open with the mouse, 20 times in a row each: pressed and let go quickly, slowly, at different points of
//      the trigger (general access, a member's role, the role of the people added, this network's access). Each one
//      stays open until Escape.
//  (b) The people field on a site that shares by email address only: its placeholder and the line under it say so; an
//      `@domain` is refused before anything is asked of the site; an email address is added.
//  (c) A member of a kind the site no longer shares with (a whole domain): greyed, "no longer has access", Remove only;
//      Remove takes them off.
//  (d) The same in Chinese (before (c) takes the domain off).
//
// With OA_E2E_SHOTS=<folder>, screenshots of the panel go there.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { removeTmp, browserOff, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 180000 };
const IGNORE = [/favicon\.ico/, /\/device\?code=/];
const SHARE_BUTTON = `header button[aria-label="Share"], header button[aria-label="分享"]`;
const shots = screenshots();
const J = JSON.stringify;
const q = selector => `document.querySelector(${J(selector)})`;
const inCard = (site, selector = '') => `[data-share-card="${site}"] ${selector}`.trim();
const MENU = '[data-share-menu]';
/** A menu that is open: one not fading out (in a tab behind another, a closed menu's fading never ends, so it stays). */
const OPEN_MENU = `[...document.querySelectorAll('${MENU}')].some(m => !m.hasAttribute('data-ending-style'))`;

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  return fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'shell', 'index.html')) ? false : 'the Shell is not built (npm run build -- --only shell)';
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

const sleep = ms => new Promise(done => setTimeout(done, ms));

/** A picture of the Share panel alone, its whole height; put back after. */
async function panelShot(page, name) {
  if (!shots.dir) return;
  const UNCLIP = `[document.querySelector('[data-share-pop]'), ...document.querySelectorAll('[data-share-pop] .overflow-auto')]`;
  await page.evaluate(`${UNCLIP}.forEach(e => e && (e.dataset.shotMax = e.style.maxHeight, e.style.maxHeight = 'none'))`);
  try {
    await sleep(150);
    const rect = await page.evaluate(`(() => { const r = document.querySelector('[data-share-pop]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    const { data } = await page.cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: rect.x - 8, y: rect.y - 8, width: rect.width + 16, height: rect.height + 16, scale: 1 } });
    fs.mkdirSync(shots.dir, { recursive: true });
    fs.writeFileSync(path.join(shots.dir, name), Buffer.from(data, 'base64'));
  } finally {
    await page.evaluate(`${UNCLIP}.forEach(e => e && (e.style.maxHeight = e.dataset.shotMax ?? '', delete e.dataset.shotMax))`);
  }
}

/**
 * Presses the left button at (x, y) and lets it go after `hold` ms, as a person's hand does: moved there, pressed (the
 * button held: `buttons: 1`), let go. `hold` 0: let go at once, in the same frame as the press.
 */
async function pressAt(page, x, y, hold) {
  await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
  await page.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  if (hold) await sleep(hold);
  await page.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

/** A click as `page.click` sends it (no `buttons` on the press), what the other suites do. */
async function clickAt(page, x, y) {
  await page.click(x, y);
}

describe('the Share panel: its menus with the mouse, and people on a site that shares by email only', { skip: skip() }, () => {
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
  const make = async title => {
    const caller = { harness: 'e2e-share-menus', session: 's1', workspace: ctx.workspace };
    const made = await ctx.daemon.tools.call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/page', title, open: 'never' }, caller);
    assert.equal(made.error, undefined, JSON.stringify(made.error));
    await ctx.daemon.tools.call('Artifact', { action: 'publish', url: made.url, files: { 'index.html': `<!doctype html><title>${title}</title><p>${title}</p>` } }, caller);
    return ctx.daemon.store.require(made.url);
  };
  /**
   * The artifact's Shell, opened before it is shared live (opened after, this computer goes to its address on the site);
   * its Share panel is opened later with {@link showPanel}.
   */
  const loadShell = (artifact, browser = ctx.browser) => browser.load(`${ctx.daemon.origin}/a/${artifact.id}`, { ready: `!!document.querySelector(${J(SHARE_BUTTON)})`, ignore: IGNORE });
  /** Opens the Share panel and the live card (every card starts closed), once the live card's general access shows. */
  const showPanel = async page => {
    if (!(await page.evaluate(`!!${q('[data-share-pop]')}`))) await page.evaluate(`document.querySelector(${J(SHARE_BUTTON)}).click()`);
    assert.ok(await page.waitFor(`!!${q('[data-share-card-toggle="lab"]')}`, 15000), await body(page));
    if ((await page.evaluate(`${q(inCard('lab'))}.dataset.open`)) !== 'true') await page.evaluate(`${q('[data-share-card-toggle="lab"]')}.click()`);
    assert.ok(await page.waitFor(`!!${q(inCard('lab', '[data-share-block="access"] button'))}`, 15000), await body(page));
    return page;
  };
  const body = page => page.evaluate('document.body.innerText');
  const text = (page, selector) => page.evaluate(`${q(selector)}?.textContent ?? null`);
  /** Sets a React field's value as typing does. */
  const fill = (page, selector, value) =>
    page.evaluate(`(() => { const e = ${q(selector)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${J(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); return e.value; })()`);
  /** The box of the element `selector` finds, scrolled into view. */
  const boxOf = (page, selector) =>
    page.evaluate(`(() => { const e = ${q(selector)}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);

  before(async () => {
    const tmp = tmpDir('shell-share-menus');
    ctx.tmp = tmp;
    ctx.home = path.join(tmp, 'home');
    ctx.workspace = path.join(tmp, 'workspace');
    fs.mkdirSync(ctx.home, { recursive: true });
    fs.mkdirSync(ctx.workspace, { recursive: true });
    fs.writeFileSync(path.join(ctx.home, 'settings.json'), JSON.stringify({ homeWorkspace: path.join(tmp, 'home-workspace') }));
    const { FakeHost } = await import('../packages/daemon/test/fake-host.ts');
    // A live site that lets this computer change sharing, and shares with people by email address only.
    ctx.host = await new FakeHost().start();
    ctx.host.share = true;
    ctx.host.pages = true;
    ctx.host.capabilities = { live: { access: ['restricted', 'link', 'public'], roles: ['viewer', 'commenter', 'editor'], people: ['email'] } };
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_TRUST_PROJECTS', 'OPEN_ARTIFACTS_OFFICIAL_SITE', 'OPEN_ARTIFACTS_DEFAULT_SITE', 'OPEN_ARTIFACTS_OFFICIAL_SITE_URL']) delete process.env[name];
    const port = await freePort();
    Object.assign(process.env, {
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_USER_TYPES: path.join(tmp, 'types'),
      OPEN_ARTIFACTS_INSTALLED_TYPES: path.join(tmp, 'installed-types'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmp, 'servers'),
      OPEN_ARTIFACTS_PORT: String(port),
      // The built-in site is turned off below: nothing reaches the real one.
      OPEN_ARTIFACTS_OFFICIAL_SITE_URL: 'http://127.0.0.1:9',
    });
    const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
    ctx.daemon = await startDaemon({ port, idleMs: 0, quiet: true, browse: null, harnessCli: async () => [] });
    await call('sites.settings', { site: 'official', enabled: false });
    // The Link host added as a site, signed in as the command line does.
    const started = await call('sites.add', { url: ctx.host.url, name: 'lab', browse: false });
    const deadline = Date.now() + 10000;
    while (ctx.host.lastDevice()?.state !== 'pending') {
      assert.ok(Date.now() < deadline, 'no sign-in waits at the Link host');
      await sleep(50);
    }
    ctx.host.lastDevice().state = 'approved';
    let done;
    do done = await call('sites.add.wait', { site: started.site, ms: 5000 });
    while (done.status === 'pending');
    ctx.board = await make('Harbour board');
    ctx.browser = await launch({ width: 1280, height: 900 });
    ctx.page = await loadShell(ctx.board);
    // The same Shell in Chinese, opened before it is shared live too.
    ctx.zh = await launch({ width: 1280, height: 900, args: ['--lang=zh-CN', '--accept-lang=zh-CN'] });
    ctx.zhPage = await loadShell(ctx.board, ctx.zh);
    await call('shares.start', { id: ctx.board.id, site: 'lab', sync: 'live' });
    // Shared with a person by email, and with a whole domain: a kind the site does not share with (it keeps it).
    await call('shares.settings', { id: ctx.board.id, site: 'lab', sharing: { access: 'link', links: { commenter: true }, members: { 'email:ann@example.com': 'editor' } } });
    ctx.host.sharing.get(ctx.board.id).members.push({ id: 'domain:example.org', kind: 'domain', label: 'example.org', role: 'viewer' });
  });

  after(async () => {
    await ctx.other?.close().catch(() => undefined);
    await ctx.page?.close().catch(() => undefined);
    await ctx.zhPage?.close().catch(() => undefined);
    await ctx.browser?.close();
    await ctx.zh?.close();
    await ctx.daemon?.close();
    ctx.host?.close();
    removeTmp(ctx.tmp);
  });

  it('every menu opens with the mouse and stays open, 20 times in a row each', T, async () => {
    const page = await showPanel(ctx.page);
    {
      const triggers = [
        ['general access', inCard('lab', '[data-share-block="access"] button[aria-haspopup="menu"]')],
        ['a member’s role', inCard('lab', '[data-share-member="email:ann@example.com"] button[aria-haspopup="menu"]')],
        ['the role of the people added', inCard('lab', 'form button[aria-haspopup="menu"]')],
      ];
      assert.ok(await page.waitFor(`!!${q(triggers[1][1])}`, 10000), await body(page));
      // Pressed for no time at all, about a frame, a few frames, and a slow press; at the middle, near each edge and corner.
      const holds = [0, 8, 16, 40, 120];
      const spots = [[0.5, 0.5], [0.08, 0.5], [0.92, 0.5], [0.5, 0.12], [0.5, 0.88], [0.1, 0.15], [0.9, 0.85], [0.3, 0.7], [0.7, 0.3], [0.5, 0.5]];
      const failures = [];
      // In front, 20 times each; then behind another tab (as while the site's sign-in page is open, a tab that draws no
      // frames), once: the press opens the menu there too.
      for (const where of ['in front', 'behind another tab']) {
       if (where !== 'in front') {
         ctx.other = await ctx.browser.load('about:blank');
         assert.ok(await page.waitFor(`document.visibilityState === 'hidden'`, 5000), 'the Shell’s tab is behind the other one');
       }
       for (const [what, selector] of triggers) {
        // Behind: the first menu only (each menu closed there keeps fading out until the tab draws again).
        if (where !== 'in front' && selector !== triggers[0][1]) continue;
        for (let n = 0; n < (where === 'in front' ? 20 : 1); n++) {
          const box = await boxOf(page, selector);
          assert.ok(box, `no trigger for ${what}`);
          const [fx, fy] = spots[n % spots.length];
          if (n % 2) await clickAt(page, box.x + box.w * fx, box.y + box.h * fy);
          else await pressAt(page, box.x + box.w * fx, box.y + box.h * fy, holds[n % holds.length]);
          // Open, and still open a moment later (a menu that closes at once is gone by then).
          const opened = await page.waitFor(`${q(selector)}?.hasAttribute('data-popup-open') && ${OPEN_MENU}`, 2000);
          await sleep(350);
          const stays = await page.evaluate(`${OPEN_MENU} && ${q(selector)}?.hasAttribute('data-popup-open')`);
          if (!opened || !stays) failures.push(`${where}: ${what} #${n + 1} (${n % 2 ? 'a click' : `held ${holds[n % holds.length]} ms`} at ${fx},${fy}): ${opened ? 'closed again' : 'never opened'}`);
          // A menu that did not open: nothing to close (Escape would close the panel), and the failure is said below.
          if (!(await page.evaluate(`${q(selector)}?.hasAttribute('data-popup-open')`))) continue;
          await page.press('Escape');
          assert.ok(await page.waitFor(`!${q(selector)}?.hasAttribute('data-popup-open')`, 3000), `${where}: ${what}: Escape closes the menu`);
          // The panel itself stays open: Escape closed the menu only.
          assert.ok(await page.evaluate(`!!${q('[data-share-pop]')}`), `${where}: ${what}: the panel stays open`);
          // A menu that closed leaves when its fading ends (a tab behind another draws nothing until it is in front).
          if (where === 'in front') assert.ok(await page.waitFor(`!${q(MENU)}`, 3000), `${what}: the menu is gone`);
        }
       }
      }
      await ctx.other.close();
      ctx.other = null;
      await page.cdp('Page.bringToFront');
      assert.deepEqual(failures, []);
      assert.deepEqual(page.problems, []);
    }
  });

  /** The people of the live card, as the host keeps them now. */
  const hostMembers = () => ctx.host.sharing.get(ctx.board.id).members.map(m => m.id).sort();
  /** Types into the people field and sends it (its Add button). */
  const addPeople = async (page, value) => {
    await fill(page, inCard('lab', '[data-share-add-people]'), value);
    await page.evaluate(`${q(inCard('lab', '[data-share-add-people]'))}.form.requestSubmit()`);
  };

  it('the people field of a site that shares by email only: says so, refuses a domain before asking, adds an email', T, async () => {
    const page = await showPanel(ctx.page);
    const field = inCard('lab', '[data-share-add-people]');
    assert.ok(await page.waitFor(`!!${q(field)}`, 10000), await body(page));
    assert.equal(await page.evaluate(`${q(field)}.dataset.shareAddPeople`), 'email');
    assert.equal(await page.evaluate(`${q(field)}.placeholder`), 'Email address');
    assert.equal(await text(page, inCard('lab', '[data-share-add-hint]')), 'This site shares with people by email address only.');
    await panelShot(page, 'people-email-only.png');
    const before = hostMembers();
    await addPeople(page, '@example.com');
    assert.ok(await page.waitFor(`!!${q(inCard('lab', '[data-share-add-error]'))}`, 5000), await body(page));
    assert.match(await text(page, inCard('lab', '[data-share-add-error]')), /^This site shares with people by email address only, not with everyone at a domain: @example\.com/);
    await panelShot(page, 'people-refused.png');
    await sleep(300);
    assert.deepEqual(hostMembers(), before, 'nothing was asked of the site');
    await addPeople(page, 'bob@example.com');
    assert.ok(await page.waitFor(`!!${q(inCard('lab', '[data-share-member="email:bob@example.com"]'))}`, 10000), await body(page));
    assert.ok(hostMembers().includes('email:bob@example.com'), 'the site has the new member');
  });

  it('the same in Chinese', T, async () => {
    const page = await showPanel(ctx.zhPage);
    assert.equal(await page.evaluate('navigator.language'), 'zh-CN');
    const field = inCard('lab', '[data-share-add-people]');
    assert.ok(await page.waitFor(`!!${q(field)}`, 10000), await body(page));
    assert.equal(await page.evaluate(`${q(field)}.placeholder`), '邮箱地址');
    assert.equal(await text(page, inCard('lab', '[data-share-add-hint]')), '这个站点只能按邮箱地址分享给他人。');
    await addPeople(page, '@example.com');
    assert.ok(await page.waitFor(`!!${q(inCard('lab', '[data-share-add-error]'))}`, 5000), await body(page));
    assert.match(await text(page, inCard('lab', '[data-share-add-error]')), /^这个站点只能按邮箱地址分享给他人，不能分享给整个域名：@example\.com/);
    const row = inCard('lab', '[data-share-member="domain:example.org"]');
    assert.ok(await page.waitFor(`!!${q(row)}`, 10000), await body(page));
    assert.equal(await text(page, `${row} [data-share-member-sub]`), '已无访问权限：这个站点现在不再分享给整个域名');
    await panelShot(page, 'zh-people.png');
  });
  it('a member of a kind the site no longer shares with: greyed, says so, Remove only, and Remove takes them off', T, async () => {
    const page = await showPanel(ctx.page);
    const row = inCard('lab', '[data-share-member="domain:example.org"]');
    assert.ok(await page.waitFor(`!!${q(row)}`, 10000), await body(page));
    assert.equal(await page.evaluate(`${q(row)}.dataset.shareMemberOff`), 'true');
    assert.equal(await text(page, `${row} [data-share-member-sub]`), 'No longer has access: this site does not share with whole domains now');
    assert.equal(await page.evaluate(`!!${q(`${row} button[aria-haspopup="menu"]`)}`), false, 'no role menu');
    await panelShot(page, 'member-off.png');
    await page.evaluate(`${q(`${row} [data-share-member-remove]`)}.click()`);
    assert.ok(await page.waitFor(`!!${q('[data-share-pop] [data-ask-ok]')}`, 5000), await body(page));
    await page.evaluate(`${q('[data-share-pop] [data-ask-ok]')}.click()`);
    assert.ok(await page.waitFor(`!${q(row)}`, 10000), await body(page));
    assert.equal(hostMembers().includes('domain:example.org'), false, 'the site no longer has them');
  });

});
