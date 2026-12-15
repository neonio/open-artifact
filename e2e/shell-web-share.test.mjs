// Sharing an artifact from the Shell's Share panel, one card per site, on a real daemon (`open-artifacts daemon run`,
// from source, a temporary OPEN_ARTIFACTS_HOME and HOME on a free port) with the built Slides type, in Chrome. The
// official site is a fake share service (`lib/fake-share-server.mjs`, through OPEN_ARTIFACTS_OFFICIAL_SITE_URL), and a
// second fake is the site added from the panel: nothing reaches a real one.
//
//  (a) An agent's session cannot share: `webshare.start` and `shares.start` with the agent header are refused.
//  (b) The cards: this network first, then the official site (marked Default), both closed (one row, their state and
//      Share) until the person opens them.
//  (c) This network from the first card: open to the network, its links, the Share button's count; Stop sharing.
//  (d) Sign in on the official site's card: the code shows, the test approves it at the fake, and the confirmation
//      comes by itself (no Share… to press). Not shared yet, the card
//      has no access or link rows, one locked line instead: editing a paid feature (the account's capabilities, with
//      the upgrade page), commenting coming soon (the discovery document). Once shared, the link rows say the same.
//  (e) The confirmation shows the daemon's facts (file count, terms and privacy links, the allow-copy box);
//      Share uploads (the card saying bytes sent of the whole meanwhile), the link shows, the fake holds those files.
//  (f) An edit: the card says the share is behind; Update now sends the changed file alone. Uploads keep their paths.
//  (g) Update automatically: a later edit reaches the fake by itself. Allow copies changes the share.
//  (h) Deleting it asks with a paragraph of its own saying the link stays live (cancelled here).
//  (i) Stop sharing, confirmed: the link answers 404 and the count goes.
//  (j) An artifact with a file over the service's limit: opening its card brings the confirmation, which says why, with
//      no Share button.
//  (k) Add a site…: its address, what it offers and where artifacts go, approval in the browser; its card comes third.
//  (l) A share on the added site, then the site turned off through the daemon's route: its card goes, a "Still shared
//      on" line stays, and its Stop works.
//  (m) `config set share.enabled false`: no offer to share, a shared artifact keeps its link and Stop, and Stop works.
//
// With OA_E2E_SHOTS=<folder>, screenshots of the panel go there.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createHarness } from '@openartifactsai/harness-kit';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { startFakeShareServer } from './lib/fake-share-server.mjs';
import { byText, clickOn } from './lib/host-page.mjs';
import { until } from './lib/http.mjs';
import { browserOff, removeTmp, repoRoot, skipFor, tmpDir, typePath } from './lib/target.mjs';

const CLI = path.join(repoRoot, 'packages', 'daemon', 'src', 'bin', 'open-artifacts.ts');
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** The service's limit on one file, and a file over it (the refused artifact's). */
const FILE_LIMIT = 200_000;
const shots = screenshots();

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  const missing = skipFor('slides');
  if (missing) return missing;
  return fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'shell', 'index.html')) ? false : 'the Shell is not built (npm run build)';
}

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

const framed = async (page, expression) => (await page.evaluateAll(expression).catch(() => [])).find(v => v !== undefined && v !== null);
const slide = text => `<section class="slide"><h1>${text}</h1><p>Body</p></section>\n`;
const idOf = url => url.slice('open-artifacts://artifact/'.length);
/** A selector inside one site's card. */
const inCard = (site, selector = '') => `[data-share-card="${site}"] ${selector}`.trim();
const q = selector => `document.querySelector(${JSON.stringify(selector)})`;

describe('sharing an artifact from the Share panel’s site cards', { skip: skip() }, () => {
  const ctx = {};

  before(async () => {
    // The official site: snapshots now, comments to come (its discovery document); editing on a paid plan (the
    // account's capabilities, with the origin known only once it listens). Its viewers are all older than this
    // runtime (a release the service has no viewer of yet): sharing goes on with the newest one.
    const capabilities = {};
    ctx.fake = await startFakeShareServer({
      user: { id: 'u_pat', name: 'Pat Example' },
      viewers: ['0.2.0', '0.1.0'],
      limits: { file_bytes: FILE_LIMIT },
      capabilities,
      discovery: origin => ({
        open_artifacts: 1,
        site: { name: 'Open Artifacts', icon: `${origin}/apple-touch-icon.png`, account_url: `${origin}/account` },
        snapshot: { protocol: 1, api: `${origin}/api/v1`, access: ['link'], roles: ['viewer'], copy: true },
        upcoming: { roles: ['commenter'] },
      }),
    });
    capabilities.upgrade = { roles: ['editor'], url: `${ctx.fake.origin}/plans` };
    // A team's own share service, added from the panel.
    ctx.team = await startFakeShareServer({
      user: { id: 'u_robin', name: 'Robin' },
      discovery: origin => ({
        open_artifacts: 1,
        site: { name: 'Team Share', account_url: `${origin}/account`, terms_url: `${origin}/terms` },
        snapshot: { protocol: 1, api: `${origin}/api/v1`, access: ['link'], roles: ['viewer'], copy: true },
      }),
    });
    const root = tmpDir('shell-web-share');
    ctx.root = root;
    ctx.home = path.join(root, 'oa-home');
    ctx.workspace = path.join(root, 'work');
    const userHome = path.join(root, 'user-home');
    const builtin = path.join(root, 'builtin');
    const user = path.join(root, 'user');
    for (const dir of [builtin, ctx.workspace, user, userHome, ctx.home]) fs.mkdirSync(dir, { recursive: true });
    fs.cpSync(typePath('slides'), path.join(builtin, 'slides'), { recursive: true });
    ctx.env = {
      ...process.env,
      HOME: userHome,
      USERPROFILE: userHome,
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_USER_TYPES: user,
      OPEN_ARTIFACTS_BUILTIN_TYPES: builtin,
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_IDLE_MS: '0',
      // The official site is the fake: never the real one.
      OPEN_ARTIFACTS_OFFICIAL_SITE_URL: ctx.fake.origin,
      // An automatic update a moment after the folder goes quiet, not 30 seconds.
      OPEN_ARTIFACTS_SHARE_AUTO_MS: '400',
    };
    for (const key of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_DAEMON_BIN', 'OPEN_ARTIFACTS_OFFICIAL_SITE', 'OPEN_ARTIFACTS_DEFAULT_SITE']) delete ctx.env[key];
    const port = await freePort();
    assert.notEqual(port, 4800);
    ctx.daemonOut = '';
    ctx.daemon = spawn(process.execPath, [CLI, 'daemon', 'run', '--port', String(port)], { env: ctx.env, cwd: ctx.workspace, stdio: ['ignore', 'pipe', 'pipe'] });
    ctx.daemon.stdout.on('data', chunk => (ctx.daemonOut += chunk));
    ctx.daemon.stderr.on('data', chunk => (ctx.daemonOut += chunk));
    ctx.exited = new Promise(resolve => ctx.daemon.once('exit', resolve));
    ctx.kill = () => ctx.daemon.exitCode === null && ctx.daemon.kill('SIGKILL');
    process.on('exit', ctx.kill);
    assert.ok(await until(() => fs.existsSync(path.join(ctx.home, 'daemon.json')), 30000), `the daemon did not start:\n${ctx.daemonOut}`);
    ctx.state = JSON.parse(fs.readFileSync(path.join(ctx.home, 'daemon.json'), 'utf8'));
    ctx.host = await createHarness({ harness: 'webshare-e2e', agentName: 'Sharer', home: ctx.home, autoStart: false, caps: { tools: 'native', library: 'own' }, wake: () => 'queued' });
    await ctx.host.ready();
    ctx.caller = { session: 'webshare-1', workspace: ctx.workspace };
    await ctx.host.attach({ ...ctx.caller, title: 'Share chat', status: 'idle' });
    ctx.call = async args => {
      const result = await ctx.host.call('Artifact', args, ctx.caller);
      assert.equal(result.error, undefined, `${args.action}: ${JSON.stringify(result.error)}`);
      return result;
    };
    const deck = async title => {
      const made = await ctx.call({ action: 'publish', type_url: 'open-artifacts://type/slides', title, open: 'never' });
      const viewUrl = (await ctx.call({ action: 'open', url: made.url })).view_url;
      const deckFile = path.join(made.root, 'project', 'deck.json');
      assert.ok(await until(() => fs.existsSync(deckFile), 15000), 'the server scaffolds the deck');
      const json = JSON.parse(fs.readFileSync(deckFile, 'utf8'));
      await ctx.call({ action: 'publish', url: made.url, files: { 'project/slides/s1.html': slide('Quarter in review'), 'project/deck.json': JSON.stringify({ ...json, order: ['s1'] }, null, 2) } });
      return { ...made, id: idOf(made.url), viewUrl };
    };
    ctx.deck = await deck('Web deck');
    ctx.big = await deck('Big deck');
    ctx.teamDeck = await deck('Team deck');
    fs.mkdirSync(path.join(ctx.big.root, 'project', 'assets'), { recursive: true });
    fs.writeFileSync(path.join(ctx.big.root, 'project', 'assets', 'big.bin'), Buffer.alloc(FILE_LIMIT + 50_000, 7));
    ctx.browser = await launch({ width: 1280, height: 1000 });
  });

  after(async () => {
    await ctx.browser?.close();
    ctx.host?.close();
    if (ctx.daemon && ctx.daemon.exitCode === null) {
      ctx.daemon.kill('SIGTERM');
      await Promise.race([ctx.exited, sleep(10000)]);
    }
    ctx.kill?.();
    if (ctx.kill) process.off('exit', ctx.kill);
    await ctx.fake?.close();
    await ctx.team?.close();
    removeTmp(ctx.root);
  });

  /** A call to the daemon as the command line makes it (its token), with extra headers. */
  const daemonCall = async (route, { body, headers = {} } = {}) => {
    const response = await fetch(`${ctx.state.url}/api/open-artifacts.${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${ctx.state.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  /** Opens the artifact's Shell and its Share panel; resolves once the cards show. */
  const openPanel = async viewUrl => {
    const page = await ctx.browser.load(viewUrl, { ready: "document.querySelector('iframe')", ignore: [/favicon/, /\/device\?code=/, /\/account$/] });
    assert.ok(await until(() => framed(page, `document.querySelector('[data-open-artifacts-mode="edit"] h1') ? true : undefined`), 20000), 'the slide did not show');
    await page.evaluate(`document.querySelector('header button[aria-label="Share"]').click()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-share-targets] [data-share-card="official"]')`, 15000), `no cards: ${await page.evaluate('document.body.innerText')}`);
    return page;
  };
  const text = (page, selector) => page.evaluate(`${q(selector)}?.textContent ?? null`);
  const click = (page, selector) => page.evaluate(`${q(selector)}.click()`);
  const body = page => page.evaluate('document.body.innerText');
  /** Types into a text field the way React hears it. */
  const fill = (page, selector, value) =>
    page.evaluate(`(() => {
      const el = ${q(selector)};
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  /** Confirms the Share panel's own confirm box (its second button). */
  const confirmAsk = async page => {
    assert.ok(await page.waitFor(`document.querySelector('[role="alertdialog"]')`, 4000), 'the panel asks first');
    await page.evaluate(`document.querySelectorAll('[role="alertdialog"] button')[1].click()`);
  };
  /** Opens a card by its row, as a person does (every card starts closed): a card not shared yet that can be shared goes straight to its confirmation. */
  const openCardOf = async (page, site) => {
    assert.ok(await page.waitFor(`document.querySelector('[data-share-card-toggle="${site}"]')`, 8000), await body(page));
    if ((await page.evaluate(`document.querySelector('${inCard(site)}').dataset.open`)) !== 'true') await click(page, `[data-share-card-toggle="${site}"]`);
    assert.ok(await page.waitFor(`document.querySelector('${inCard(site)}').dataset.open === 'true'`, 4000), await body(page));
  };
  const cardOrder = page => page.evaluate(`[...document.querySelectorAll('[data-share-targets] > [data-share-card]')].map(c => c.dataset.shareCard)`);
  const shareOf = (fake, id) => [...fake.shares.values()].find(s => s.id === id);
  /** Signs this computer in from a card's (or the add form's) code, approving at `fake`. */
  const approveCode = async (page, which, fake) => {
    assert.ok(await page.waitFor(`document.querySelector('[data-share-code="${which}"]')`, 10000), await body(page));
    const [device] = fake.devices();
    assert.ok(device, 'a device code waits at the service');
    assert.ok((await text(page, `[data-share-code="${which}"]`)).includes(device.user_code), 'the panel shows the code');
    assert.equal(fake.approve(), true);
    // The approval page opened in a tab of its own (as it does in a person's browser): this one comes back to the front,
    // where its menus animate.
    await page.cdp('Page.bringToFront');
  };

  it('refuses webshare.start and shares.start from an agent’s session', async () => {
    const old = await daemonCall('webshare.start', { body: { id: ctx.deck.id }, headers: { 'x-open-artifacts-agent': 'webshare-1' } });
    assert.equal(old.status, 403);
    assert.equal(old.body.code, 'not_granted');
    const now = await daemonCall('shares.start', { body: { id: ctx.deck.id, site: 'official' }, headers: { 'x-open-artifacts-agent': 'webshare-1' } });
    assert.equal(now.status, 403);
    assert.equal(now.body.code, 'not_granted');
    assert.equal(ctx.fake.shares.size, 0);
  });

  it('shows this network first and the official site, the default, both closed with their state and Share', async () => {
    const page = await openPanel(ctx.deck.viewUrl);
    ctx.page = page;
    assert.deepEqual(await cardOrder(page), ['local', 'official']);
    assert.ok(await page.waitFor(`document.querySelector('${inCard('official', '[data-share-default]')}')`, 4000), 'the official site is marked Default');
    // Every card starts as one row: the site, where it stands, and Share (so nothing hides behind a card).
    for (const site of ['local', 'official']) {
      assert.equal(await page.evaluate(`document.querySelector('${inCard(site)}').dataset.open`), 'false', site);
      assert.equal(await page.evaluate(`!!document.querySelector('${inCard(site, '[data-share-card-body]')}')`), false, site);
      assert.ok(await page.evaluate(`!!document.querySelector('${inCard(site, `[data-share-begin="${site}"]`)}')`), `${site}: a Share button on the row`);
    }
    assert.equal(await text(page, inCard('local', '[data-share-summary]')), 'Only this computer');
    assert.match(await text(page, inCard('official', '[data-share-summary]')), /^Not signed in/);
    assert.ok(await page.evaluate(`!!${q(inCard('official', '[data-share-card-toggle] svg circle[fill="currentColor"]'))}`), 'the official site uses the built-in mark');
    assert.ok(!page.urls.has(`${ctx.fake.origin}/apple-touch-icon.png`), 'the card does not fetch the website icon');
    await shots(page, 'cards-closed.png');
    await openCardOf(page, 'local');
    await openCardOf(page, 'official');
    // Not signed in there yet: the card offers Sign in.
    assert.ok(await page.waitFor(`document.querySelector('${inCard('official', '[data-share-signin="official"]')}')`, 8000), await body(page));
    assert.ok((await body(page)).includes('Only this computer') && (await body(page)).includes('Invite links'));
    assert.equal(await page.evaluate(`document.querySelector('header [data-share-count]')`), null);
    // The rows line up: general access's title starts where the line under it does, its icon is level with it, and the
    // Sign in row's sentence is level with its button. With nothing to say, a card has no footer (no space under its
    // last row).
    const layout = await page.evaluate(`(() => {
      const box = el => el.getBoundingClientRect();
      const middle = el => box(el).top + box(el).height / 2;
      const textLeft = el => { const range = document.createRange(); range.selectNodeContents(el); return range.getClientRects()[0].left; };
      const access = document.querySelector('${inCard('local', '[data-share-block="access"]')}');
      const trigger = access.querySelector('[aria-label="General access"]');
      const signIn = document.querySelector('${inCard('official', '[data-share-signin-box="official"]')}');
      const button = signIn.querySelector('[data-share-signin="official"]');
      return {
        titleIndent: textLeft(trigger.querySelector('span')) - textLeft(trigger.nextElementSibling),
        iconOffset: middle(access.querySelector('.rounded-full')) - middle(trigger),
        signInOffset: middle(button.previousElementSibling) - middle(button),
        signInIconOffset: middle(signIn.querySelector('.rounded-full')) - middle(button),
        footers: document.querySelectorAll('[data-share-targets] [data-share-block="footer"]').length,
      };
    })()`);
    for (const [name, value] of Object.entries(layout)) assert.ok(Math.abs(value) < 1, `${name}: ${JSON.stringify(layout)}`);
    // Sign in and Copy link are pills: the same grey fill as the rows' icons, not a transparent button.
    const fills = await page.evaluate(`(() => {
      const fill = selector => getComputedStyle(document.querySelector(selector)).backgroundColor;
      return {
        icon: fill('${inCard('local', '[data-share-block="access"] .rounded-full')}'),
        signIn: fill('${inCard('official', '[data-share-signin="official"]')}'),
        copy: fill('${inCard('local', '[data-share-link="viewer"] button')}'),
      };
    })()`);
    assert.notEqual(fills.icon, 'rgba(0, 0, 0, 0)', JSON.stringify(fills));
    assert.deepEqual({ signIn: fills.signIn, copy: fills.copy }, { signIn: fills.icon, copy: fills.icon });
    await shots(page, 'cards-nothing-shared.png');
  });

  it('shares on this network from the first card, counts it on the Share button, and stops', async () => {
    const page = ctx.page;
    await clickOn(page, `document.querySelector('${inCard('local', '[aria-label="General access"]')}')`, 'General access');
    await clickOn(page, byText('Anyone on your network'), 'Anyone on your network');
    assert.ok(await page.waitFor(`document.querySelector('${inCard('local')}').dataset.shared === 'live'`, 10000), await body(page));
    assert.ok(await page.waitFor(`document.querySelector('${inCard('local', '[data-share-link="viewer"]')}')?.title.startsWith('http')`, 8000), 'the viewer link has its address');
    assert.ok(await page.waitFor(`document.querySelector('header [data-share-count="1"]')`, 8000), 'the Share button counts one place');
    assert.match(await page.evaluate(`document.querySelector('header button[aria-label="Share"]').title`), /Shared in 1 place: This network/);
    assert.ok(await page.waitFor(`document.querySelector('${inCard('local', '[data-share-security]')}')`, 4000), 'the plain-HTTP note');
    // Stop sharing is red: the danger colour, not the button's usual text colour.
    const stopColor = await page.evaluate(`(() => {
      const probe = document.createElement('span');
      probe.className = 'text-danger';
      document.body.append(probe);
      const danger = getComputedStyle(probe).color;
      probe.remove();
      return { stop: getComputedStyle(document.querySelector('[data-share-stop="local"]')).color, danger };
    })()`);
    assert.equal(stopColor.stop, stopColor.danger, JSON.stringify(stopColor));
    await shots(page, 'card-network-shared.png');
    await click(page, '[data-share-stop="local"]');
    await confirmAsk(page);
    assert.ok(await page.waitFor(`document.querySelector('${inCard('local')}').dataset.shared === 'no'`, 10000), await body(page));
    assert.ok(await page.waitFor(`!document.querySelector('header [data-share-count]')`, 8000));
  });

  it('signs in on the official site’s card, and greys what the site does not offer yet or on this plan', async () => {
    const page = ctx.page;
    await click(page, '[data-share-signin="official"]');
    await approveCode(page, 'official', ctx.fake);
    // Signed in from the open card: straight on to the confirmation, with no Share… to press first.
    assert.ok(await page.waitFor(`document.querySelector('${inCard('official', '[data-share-confirm="snapshot"]')}')`, 15000), await body(page));
    assert.equal(await page.evaluate(`document.querySelector('[data-share-start="official"]')`), null);
    assert.match(await text(page, '[data-share-account="official"]'), /Pat Example/);
    // The site's own page of every share, from its discovery document (read once signed in).
    assert.ok(await page.waitFor(`document.querySelector('[data-share-manage-all="official"]')?.href === ${JSON.stringify(`${ctx.fake.origin}/account`)}`, 10000), await body(page));
    const tokens = JSON.stringify([...ctx.fake.tokens.keys()]);
    assert.ok(!(await page.evaluate('document.body.innerHTML')).includes(tokens.slice(2, 12)), 'no token in the page');
    // Not shared yet: no greyed rows, one line for what is locked. Editing is a paid feature (the account's
    // capabilities), comments are coming (the discovery document).
    assert.ok(await page.waitFor(`document.querySelector('${inCard('official', '[data-share-locked-line]')}')?.textContent === 'Edit: paid feature · Upgrade · Comment: coming soon'`, 10000), await text(page, inCard('official', '[data-share-locked-line]')));
    assert.equal(await page.evaluate(`document.querySelector('${inCard('official', '[data-share-upgrade="locked"]')}').href`), `${ctx.fake.origin}/plans`);
    assert.equal(await page.evaluate(`document.querySelectorAll('${inCard('official', '[data-share-link]')}').length`), 0, 'no link rows before it is shared');
    assert.equal(await page.evaluate(`document.querySelector('${inCard('official', '[data-share-block="access"]')}')`), null, 'no access block before it is shared');
    await shots(page, 'card-official-signed-in.png');
  });

  it('shares after a confirmation built from the facts, and the fake holds those files', async () => {
    const page = ctx.page;
    const facts = (await daemonCall(`shares.facts?id=${ctx.deck.id}&site=official`)).body.snapshot;
    assert.equal(facts.can_share, true, JSON.stringify(facts.refusal));
    assert.equal(facts.viewer, '0.2.0', 'a runtime newer than every viewer is shown with the newest');
    assert.ok(await page.waitFor(`document.querySelector('[data-share-confirm="snapshot"]')`, 15000), await body(page));
    assert.equal(await page.evaluate(`document.querySelector('[data-share-confirm] [data-share-refusal]')`), null, await text(page, '[data-share-confirm]'));
    assert.match(await text(page, '[data-share-facts]'), new RegExp(`^${facts.files} files?, `));
    const links = await page.evaluate(`[...document.querySelectorAll('[data-share-confirm] a')].map(a => a.href)`);
    assert.deepEqual(links, [ctx.fake.meta.terms_url, ctx.fake.meta.privacy_url]);
    assert.equal(await page.evaluate(`document.querySelector('[data-share-confirm-check="allow-copy"]').checked`), true);
    await click(page, '[data-share-confirm-check="allow-copy"]');
    await shots(page, 'card-official-confirm.png');
    // While it uploads, the card says how much of the whole has gone, in bytes (not files).
    const release = ctx.fake.holdUploads({ after: 1 });
    await click(page, '[data-share-confirm-ok]');
    const sending = `document.querySelector('${inCard('official', '[data-share-progress="uploading"] [role=status]')}')?.textContent ?? ''`;
    assert.ok(await page.waitFor(`/^Sending [\\d.]+ (B|KB|MB) of [\\d.]+ (B|KB|MB)…$/.test(${sending})`, 15000), `uploading: ${await page.evaluate(sending)} | ${await body(page)}`);
    release();

    assert.ok(await page.waitFor(`document.querySelector('${inCard('official', '[data-share-url]')}')`, 30000), await body(page));
    const status = (await daemonCall(`webshare.status?id=${ctx.deck.id}`)).body;
    ctx.shareId = status.share.id;
    assert.equal(await text(page, inCard('official', '[data-share-url]')), `${ctx.fake.meta.share_origin}/a/${ctx.shareId}`);
    assert.equal(await page.evaluate(`document.querySelector('${inCard('official', '[data-share-link="viewer"]')}').title`), status.share.url);
    // Shared: its link rows, each with why it cannot be had where it cannot.
    const reason = role => text(page, inCard('official', `[data-share-link="${role}"] [data-share-reason]`));
    assert.equal(await page.evaluate(`document.querySelector('${inCard('official', '[data-share-link="commenter"]')}').dataset.shareStanding`), 'upcoming');
    assert.equal(await reason('commenter'), 'Coming soon');
    assert.equal(await page.evaluate(`document.querySelector('${inCard('official', '[data-share-link="editor"]')}').dataset.shareStanding`), 'upgrade');
    assert.match(await reason('editor'), /^Paid feature · Upgrade$/);
    assert.equal(await page.evaluate(`document.querySelector('${inCard('official', '[data-share-upgrade="editor"]')}').href`), `${ctx.fake.origin}/plans`);
    assert.equal(await page.evaluate(`document.querySelector('${inCard('official', '[data-share-link="viewer"]')}').dataset.shareStanding`), 'available');
    const held = shareOf(ctx.fake, ctx.shareId);
    assert.equal(held.status, 'live');
    assert.equal(held.live.viewer, '0.2.0', 'shown with the newest viewer');
    assert.equal(held.allow_copy, false, 'the box was unticked');
    assert.equal(held.live.files.length, facts.files);
    assert.equal(held.live.files.reduce((n, f) => n + f.size, 0), facts.bytes);
    assert.ok(held.live.files.some(f => (f.source ?? f.path).endsWith('slides/s1.html')), 'the slide went');
    for (const f of held.live.files) assert.doesNotMatch(f.source ?? f.path, /^(_agent|history)\/|^\.artifact/, f.path);
    assert.equal((await fetch(status.share.url)).status, 200);
    // The Share button counts it, and names the site.
    assert.ok(await page.waitFor(`document.querySelector('header [data-share-count="1"]')`, 8000));
    assert.match(await page.evaluate(`document.querySelector('header button[aria-label="Share"]').title`), /Shared in 1 place: Open Artifacts/);
    await shots(page, 'card-official-shared.png');
  });

  it('says an edited artifact is behind, and Update now sends the changed file alone', async () => {
    const page = ctx.page;
    const before = ctx.fake.uploads.length;
    await ctx.call({ action: 'publish', url: ctx.deck.url, files: { 'project/slides/s1.html': slide('Quarter in review, revised') } });
    assert.ok(await page.waitFor(`document.querySelector('${inCard('official', '[data-share-behind]')}')`, 15000), await body(page));
    await click(page, '[data-share-update]');
    assert.ok(await page.waitFor(`!document.querySelector('[data-share-behind]') && document.querySelector('[data-share-updated]')`, 20000), await body(page));
    assert.ok(await until(() => ctx.fake.uploads.length > before, 5000));
    const sent = ctx.fake.uploads.slice(before).map(u => u.path);
    assert.equal(sent.length, 1, `only the slide: ${sent.join(', ')}`);
    assert.match(sent[0], /s1\.html$/);
  });

  it('sends both kinds of upload at their web address, with their folder path and media type', async () => {
    // A bare upload with its record (as a whiteboard keeps one) and one named by its extension (as most types do).
    const page = ctx.page;
    const bare = '0123456789abcdef0123456789abcdef';
    const named = 'fedcba9876543210fedcba9876543210';
    const blobs = path.join(ctx.deck.root, '_blobs');
    fs.mkdirSync(blobs, { recursive: true });
    fs.writeFileSync(path.join(blobs, bare), Buffer.from('bare png bytes'));
    fs.writeFileSync(path.join(blobs, `${bare}.json`), JSON.stringify({ contentType: 'image/png', sizeBytes: 14 }));
    fs.writeFileSync(path.join(blobs, `${named}.mp4`), Buffer.from('mp4 bytes'));
    assert.ok(await page.waitFor(`document.querySelector('${inCard('official', '[data-share-behind]')}')`, 15000), await body(page));
    await click(page, '[data-share-update]');
    assert.ok(await page.waitFor(`!document.querySelector('[data-share-behind]') && document.querySelector('[data-share-updated]')`, 20000), await body(page));
    const held = shareOf(ctx.fake, ctx.shareId).live.files.filter(f => f.path.startsWith('_blob')).map(({ path, source, content_type }) => ({ path, source, content_type }));
    assert.deepEqual(held, [
      { path: `_blob/${bare}`, source: `_blobs/${bare}`, content_type: 'image/png' },
      { path: `_blobs/${bare}.json`, source: undefined, content_type: undefined },
      { path: `_blob/${named}`, source: `_blobs/${named}.mp4`, content_type: 'video/mp4' },
    ]);
  });

  it('updates by itself once automatic updates are on; Allow copies changes the share', async () => {
    const page = ctx.page;
    await click(page, '[data-share-setting="auto"] [role="switch"]');
    assert.ok(await page.waitFor(`document.querySelector('[data-share-setting="auto"][data-on="true"]')`, 8000));
    const before = ctx.fake.uploads.length;
    await ctx.call({ action: 'publish', url: ctx.deck.url, files: { 'project/slides/s1.html': slide('Quarter in review, third') } });
    assert.ok(await until(() => ctx.fake.uploads.slice(before).some(u => u.path.endsWith('s1.html')), 20000), `no automatic update:\n${ctx.daemonOut.slice(-2000)}`);
    assert.ok(await until(async () => (await daemonCall(`webshare.status?id=${ctx.deck.id}`)).body.behind === false, 10000), 'the share caught up');

    assert.equal(shareOf(ctx.fake, ctx.shareId).allow_copy, false);
    await click(page, '[data-share-setting="allow-copy"] [role="switch"]');
    assert.ok(await page.waitFor(`document.querySelector('[data-share-setting="allow-copy"][data-on="true"]')`, 8000));
    assert.ok(await until(() => shareOf(ctx.fake, ctx.shareId).allow_copy === true, 5000));
  });

  it('says, when deleting a shared artifact, that its link stays live, in a paragraph of its own', async () => {
    const page = ctx.page;
    const url = await text(page, inCard('official', '[data-share-url]'));
    // The panel closes, then the title menu's Delete, with the real mouse.
    await page.evaluate(`document.querySelector('header button[aria-label="Share"]').click()`);
    assert.ok(await page.waitFor(`!document.querySelector('[data-share-targets]')`, 4000));
    const centre = sel => page.evaluate(`(() => { const r = (${sel}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    const [x, y] = await centre(`document.querySelector('header [aria-label="Artifact options"]')`);
    await page.click(x, y);
    const item = `[...document.querySelectorAll('[role="menuitem"]')].find(el => el.textContent.trim() === 'Delete')`;
    assert.ok(await page.waitFor(item, 5000), 'the title menu');
    const [dx, dy] = await centre(item);
    await page.click(dx, dy);
    assert.ok(await page.waitFor(`document.querySelector('[data-delete-webshared]')`, 5000), await body(page));
    assert.ok((await text(page, '[data-delete-webshared]')).includes(url));
    assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('[data-delete-webshared]')).display`), 'block');
    const cancel = `[...document.querySelectorAll('[role="alertdialog"] button, [role="dialog"] button')].find(b => b.textContent.trim() === 'Cancel')`;
    await page.evaluate(cancel + '.click()');
    assert.ok(await page.waitFor(`!document.querySelector('[data-delete-webshared]')`, 5000));
    // The panel again, for the next case: its cards start closed, so the shared one is opened.
    await page.evaluate(`document.querySelector('header button[aria-label="Share"]').click()`);
    await openCardOf(page, 'official');
    assert.ok(await page.waitFor(`document.querySelector('${inCard('official', '[data-share-url]')}')`, 8000), await body(page));
  });

  it('stops sharing after a confirmation, and the link answers 404', async () => {
    const page = ctx.page;
    const url = await text(page, inCard('official', '[data-share-url]'));
    await click(page, '[data-share-stop="official"]');
    await confirmAsk(page);
    assert.ok(await page.waitFor(`document.querySelector('${inCard('official')}').dataset.shared === 'no' && document.querySelector('[data-share-start="official"]')`, 15000), await body(page));
    assert.equal((await fetch(url)).status, 404);
    assert.ok(await page.waitFor(`!document.querySelector('header [data-share-count]')`, 8000));
    assert.deepEqual(page.problems, []);
    await page.close();
    ctx.page = null;
  });

  it('says why an artifact with a file over the limit cannot be shared', async () => {
    const page = await openPanel(ctx.big.viewUrl);
    // Opening the card is the one step: the confirmation says what is wrong.
    await openCardOf(page, 'official');
    assert.ok(await page.waitFor(`document.querySelector('[data-share-confirm] [data-share-refusal="too_large"]')`, 15000), await body(page));
    assert.match(await text(page, '[data-share-confirm] [data-share-refusal]'), /too large/i);
    assert.equal(await page.evaluate(`document.querySelector('[data-share-confirm-ok]')`), null);
    assert.equal([...ctx.fake.shares.values()].filter(s => s.status === 'live').length, 0);
    assert.deepEqual(page.problems, []);
    await page.close();
  });

  it('adds a site from the panel: what it offers and where artifacts go, then approval; its card comes third', async () => {
    const page = await openPanel(ctx.teamDeck.viewUrl);
    ctx.page = page;
    await click(page, '[data-share-add]');
    assert.ok(await page.waitFor(`document.querySelector('[data-share-add-form] input')`, 4000));
    await fill(page, '[data-share-add-form] input', ctx.team.origin);
    await click(page, '[data-share-add-check]');
    assert.ok(await page.waitFor(`document.querySelector('[data-share-add-probed]')`, 15000), await body(page));
    assert.equal(await text(page, '[data-share-add-name]'), 'Team Share');
    assert.match(await text(page, '[data-share-add-offers]'), /Snapshots/);
    // A plain-http site is named with its scheme, so it shows.
    assert.equal(await text(page, '[data-share-add-uploads]'), `Artifacts you share there are uploaded to ${ctx.team.origin} and kept by whoever runs it.`);
    assert.ok((await page.evaluate(`[...document.querySelectorAll('[data-share-add-probed] a')].map(a => a.href)`)).includes(`${ctx.team.origin}/terms`), 'its terms');
    await shots(page, 'add-site-probed.png');
    await click(page, '[data-share-add-ok]');
    await approveCode(page, 'add', ctx.team);
    assert.ok(await page.waitFor(`document.querySelector('[data-share-add-done]')`, 15000), await body(page));
    const cards = await cardOrder(page);
    assert.equal(cards.length, 3, cards.join(', '));
    assert.deepEqual(cards.slice(0, 2), ['local', 'official']);
    ctx.teamSite = cards[2];
    // The new site's card opens, signed in: its confirmation is there at once.
    assert.ok(await page.waitFor(`document.querySelector('${inCard(ctx.teamSite, '[data-share-confirm]')}')`, 15000), await body(page));
    await shots(page, 'cards-three-sites.png');
  });

  it('turning a site off takes its card away and leaves a line for its share, whose Stop works', async () => {
    const page = ctx.page;
    const site = ctx.teamSite;
    assert.ok(await page.waitFor(`document.querySelector('${inCard(site, '[data-share-confirm-ok]')}')`, 15000), await body(page));
    await click(page, '[data-share-confirm-ok]');
    assert.ok(await page.waitFor(`document.querySelector('${inCard(site, '[data-share-url]')}')`, 30000), await body(page));
    const url = await text(page, inCard(site, '[data-share-url]'));
    assert.equal((await fetch(url)).status, 200);
    // Off through the daemon's route (as the settings page does it).
    const off = await daemonCall('sites.settings', { body: { site, enabled: false } });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.ok(await page.waitFor(`!document.querySelector('${inCard(site)}') && document.querySelector('[data-share-lingering="${site}"]')`, 15000), await body(page));
    assert.deepEqual(await cardOrder(page), ['local', 'official']);
    assert.match(await text(page, `[data-share-lingering="${site}"]`), /^Still shared on Team Share/);
    assert.ok(await page.evaluate(`[...document.querySelectorAll('[data-share-lingering="${site}"] button')].some(b => b.textContent.trim() === 'Copy link')`), 'Copy link');
    assert.ok(await page.waitFor(`document.querySelector('header [data-share-count="1"]')`, 8000), 'the Share button still counts it');
    await shots(page, 'lingering-line.png');
    await click(page, `[data-share-lingering-stop="${site}"]`);
    await confirmAsk(page);
    assert.ok(await page.waitFor(`!document.querySelector('[data-share-lingering="${site}"]')`, 15000), await body(page));
    assert.equal((await fetch(url)).status, 404);
    assert.deepEqual(page.problems, []);
    await page.close();
    ctx.page = null;
  });

  it('with share.enabled false, offers no share but keeps the link and Stop, and Stop works', async () => {
    // Shared again, then sharing is turned off on this computer.
    let page = await openPanel(ctx.deck.viewUrl);
    await openCardOf(page, 'official');
    assert.ok(await page.waitFor(`document.querySelector('[data-share-confirm-ok]')`, 15000), await body(page));
    await click(page, '[data-share-confirm-ok]');
    assert.ok(await page.waitFor(`document.querySelector('${inCard('official', '[data-share-url]')}')`, 30000), await body(page));
    const url = await text(page, inCard('official', '[data-share-url]'));
    await page.close();
    const set = spawnSync(process.execPath, [CLI, 'config', 'set', 'share.enabled', 'false'], { env: ctx.env, cwd: ctx.workspace, encoding: 'utf8' });
    assert.equal(set.status, 0, set.stderr + set.stdout);
    assert.ok(await until(async () => (await daemonCall(`shares?id=${ctx.deck.id}`)).body.enabled === false, 10000), 'the daemon took the setting');

    // An artifact that is not shared: no Share… and no sign-in on the official card.
    page = await openPanel(ctx.big.viewUrl);
    await sleep(1500);
    assert.equal(await page.evaluate(`document.querySelector('[data-share-begin="official"]')`), null);
    await openCardOf(page, 'official');
    await sleep(500);
    assert.equal(await page.evaluate(`document.querySelector('[data-share-confirm]')`), null);
    assert.equal(await page.evaluate(`document.querySelector('[data-share-start="official"]')`), null);
    assert.equal(await page.evaluate(`document.querySelector('[data-share-signin="official"]')`), null);
    await page.close();

    // The shared one: its link, the sentence that sharing is off, no switches, and Stop.
    page = await openPanel(ctx.deck.viewUrl);
    await openCardOf(page, 'official');
    assert.ok(await page.waitFor(`document.querySelector('${inCard('official', '[data-share-url]')}')`, 10000), await body(page));
    assert.equal(await text(page, inCard('official', '[data-share-url]')), url);
    assert.equal(await page.evaluate(`document.querySelector('[data-share-setting]')`), null);
    assert.equal(await page.evaluate(`document.querySelector('[data-share-start="official"]')`), null);
    await click(page, '[data-share-stop="official"]');
    await confirmAsk(page);
    assert.ok(await page.waitFor(`!document.querySelector('${inCard('official', '[data-share-url]')}')`, 15000), await body(page));
    assert.equal((await fetch(url)).status, 404);
    assert.deepEqual(page.problems, []);
    await page.close();
  });
});
