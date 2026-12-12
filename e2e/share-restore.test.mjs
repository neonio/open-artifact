// A snapshot the share service took down and then restored, on a real daemon (`open-artifacts daemon run`, from
// source, a temporary OPEN_ARTIFACTS_HOME and HOME on a free port), against the fake share service
// (`lib/fake-share-server.mjs`): nothing reaches the real one. No browser.
//
// A page is shared the way a person shares it (`open-artifacts account login`, `open-artifacts share <id> --yes`), then
// the fake takes it down (`takeDown`) and restores it: with its files still kept (`restore` with `kept`), the service
// has it live again at the same link, on the same revision; without them (`restore`), it is `pending` until its owner
// shares it again.
//
//  (a) Taken down: `share <id> --status` says so with the reason; the Share panel's view (`shares`) has no snapshot on
//      the site's card and says how it ended.
//  (b) Restored with its files: its link answers again. `share <id> --status` takes it back: shared at its old link, on
//      the same revision, nothing said about a takedown; the panel's view shows the snapshot at that link and no ending.
//      `share <id> --update` sends a new revision of the same share.
//  (c) Taken down and restored with its files again, then shared again straight away (`share <id> --yes`, nothing
//      asked before): the same link, a new revision of it, still one share at the service.
//  (d) The sites' way, `share <id> --refresh --site <site>`, finds a restore with its files too.
//  (e) Restored without its files: `--status` says to share it again, and sharing again makes the same link live.
//  (f) Taken back after a restore with its files, then taken down and restored without them with nothing here asking
//      in between (the computer still keeps the share): `--status` says it was taken down and restored, and sharing
//      again sends its files to that share, at the same link, leaving no second share.
//
// Then an artifact of a shared library folder (a second daemon, the fake with shared folders), shared with no page of
// its own (`open-artifacts folder share <id> --yes`):
//
//  (g) Taken down: the folder leaves it out (`folder share <id> --status` says so), and the folder at the service shows
//      only the other artifact.
//  (h) Restored with its files and read again (`share <id> --status`): the folder takes it again and sends its tree with
//      it, at the same share, with no page of its own.
//  (i) Taken down, a send of the folder (the service's tree loses it), restored with its files, then the person sends
//      the folder again before anything here asked: the send asks first, so the share is in the tree and still live
//      (a tree without it would have ended it at the service).
//
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createHarness } from '@openartifactsai/harness-kit';
import { startFakeShareServer } from './lib/fake-share-server.mjs';
import { until } from './lib/http.mjs';
import { removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const CLI = path.join(repoRoot, 'packages', 'daemon', 'src', 'bin', 'open-artifacts.ts');
const T = { timeout: 90000 };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const idOf = url => url.slice('open-artifacts://artifact/'.length);
const PAGE_HTML = '<!doctype html><title>Field notes</title><h1>Field notes</h1><p>What we saw this week.</p>\n';
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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

/**
 * A daemon from source in temporary folders, a fake share service started with `fake` as its share service (its
 * `share.endpoint`, or with `official` the official site's address), and a host (`createHarness`) whose session makes
 * pages (`ctx.makePage(title, html)`). `ctx.cli` runs the command line as the person does; `ctx.ok` one that must
 * succeed.
 */
async function startRig(ctx, name, { fake = {}, official = false } = {}) {
  ctx.fake = await startFakeShareServer({ autoApprove: true, ...fake });
  const root = tmpDir(name);
  ctx.root = root;
  ctx.home = path.join(root, 'oa-home');
  ctx.workspace = path.join(root, 'work');
  const userHome = path.join(root, 'user-home');
  for (const dir of [ctx.workspace, userHome, ctx.home]) fs.mkdirSync(dir, { recursive: true });
  // The share service is the fake: never the official one.
  fs.writeFileSync(path.join(ctx.home, 'settings.json'), JSON.stringify(official ? {} : { share: { endpoint: ctx.fake.origin } }, null, 2));
  ctx.env = {
    ...process.env,
    HOME: userHome,
    USERPROFILE: userHome,
    OPEN_ARTIFACTS_HOME: ctx.home,
    OPEN_ARTIFACTS_USER_TYPES: path.join(root, 'types'),
    OPEN_ARTIFACTS_INSTALLED_TYPES: path.join(root, 'installed-types'),
    OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(root, 'servers'),
    OPEN_ARTIFACTS_BROWSER: 'none',
    OPEN_ARTIFACTS_IDLE_MS: '0',
  };
  for (const key of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_DAEMON_BIN', 'OPEN_ARTIFACTS_OFFICIAL_SITE', 'OPEN_ARTIFACTS_OFFICIAL_SITE_URL', 'OPEN_ARTIFACTS_DEFAULT_SITE']) delete ctx.env[key];
  if (official) ctx.env.OPEN_ARTIFACTS_OFFICIAL_SITE_URL = ctx.fake.origin;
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

  // Pages, made as an agent app makes one.
  ctx.host = await createHarness({ harness: `${name}-e2e`, agentName: 'Maker', home: ctx.home, autoStart: false, caps: { tools: 'native', library: 'own' }, wake: () => 'queued' });
  await ctx.host.ready();
  const caller = { session: 'maker-1', workspace: ctx.workspace };
  await ctx.host.attach({ ...caller, title: 'Maker chat', status: 'idle' });
  const call = async args => {
    const result = await ctx.host.call('Artifact', args, caller);
    assert.equal(result.error, undefined, `${args.action}: ${JSON.stringify(result.error)}`);
    return result;
  };
  ctx.makePage = async (title, html) => {
    const made = await call({ action: 'publish', type_url: 'open-artifacts://type/page', title, open: 'never' });
    await call({ action: 'publish', url: made.url, files: { 'index.html': html } });
    return { ...made, id: idOf(made.url) };
  };

  /** The command line, as the person runs it in a terminal of their own. */
  ctx.cli = args =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [CLI, ...args], { env: ctx.env, cwd: ctx.workspace, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', chunk => (stdout += chunk));
      child.stderr.on('data', chunk => (stderr += chunk));
      const timer = setTimeout(() => child.kill(), 60000);
      child.on('error', reject);
      child.on('close', code => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });
  /** A command that must succeed. */
  ctx.ok = async args => {
    const run = await ctx.cli(args);
    assert.equal(run.code, 0, `${args.join(' ')}: ${run.stderr}${run.stdout}`);
    return run;
  };
}

async function stopRig(ctx) {
  ctx.host?.close();
  if (ctx.daemon && ctx.daemon.exitCode === null) {
    ctx.daemon.kill('SIGTERM');
    await Promise.race([ctx.exited, sleep(10000)]);
  }
  ctx.kill?.();
  if (ctx.kill) process.off('exit', ctx.kill);
  await ctx.fake?.close();
  removeTmp(ctx.root);
}

describe('a snapshot the share service took down and restored', () => {
  const ctx = {};

  before(async () => {
    await startRig(ctx, 'share-restore');
    ctx.page = await ctx.makePage('Field notes', PAGE_HTML);
  });

  after(() => stopRig(ctx));

  const ok = args => ctx.ok(args);

  /** What the Share panel reads for the page (`shares`): its cards, and how a share ended. */
  const panel = async () => {
    const response = await fetch(`${ctx.state.url}/api/open-artifacts.shares?id=${encodeURIComponent(ctx.page.id)}`, { headers: { Authorization: `Bearer ${ctx.state.token}` } });
    assert.equal(response.status, 200);
    return response.json();
  };
  const card = view => view.sites.find(c => c.site.id === ctx.site);

  /** The page's shares at the fake: there is only ever the one. */
  const sharesAtService = () => [...ctx.fake.shares.values()].filter(s => s.title === 'Field notes');

  it('shares the page the way a person does', T, async () => {
    await ok(['account', 'login']);
    await ok(['share', ctx.page.id, '--yes']);
    const [share] = sharesAtService();
    assert.equal(share?.status, 'live');
    ctx.share = { id: share.id, url: `${ctx.fake.meta.share_origin}/a/${share.id}`, content: share.live.id };
    assert.equal((await fetch(ctx.share.url)).status, 200);
    const sites = JSON.parse((await ok(['site', 'list', '--json'])).stdout);
    ctx.site = sites.sites.find(s => s.url === ctx.fake.origin)?.id;
    assert.ok(ctx.site, 'the fake is a site of its own');
    assert.equal(card(await panel())?.target?.url, ctx.share.url);
  });

  it('(a) taken down: --status says so with the reason, and the panel has no snapshot on the card', T, async () => {
    assert.ok(ctx.share, 'the page is shared');
    assert.ok(ctx.fake.takeDown(ctx.share.id, 'Reported in a test.'));
    assert.equal((await fetch(ctx.share.url)).status, 410);
    const status = await ok(['share', ctx.page.id, '--status']);
    assert.equal(status.stdout.trim(), `${ctx.page.id} is not shared to the web.\nIts link ${ctx.share.url} was taken down by the share service: Reported in a test.`);
    const view = await panel();
    assert.equal(card(view)?.target ?? null, null);
    assert.equal(view.ended?.[ctx.site]?.status, 'removed');
    assert.equal(view.ended?.[ctx.site]?.url, ctx.share.url);
  });

  it('(b) restored with its files: --status takes it back at its old link, and --update keeps that link', T, async () => {
    assert.ok(ctx.share, 'the page is shared');
    assert.ok(ctx.fake.restore(ctx.share.id, { kept: true }));
    assert.equal((await fetch(ctx.share.url)).status, 200, 'its link answers again');
    const json = JSON.parse((await ok(['share', ctx.page.id, '--status', '--json'])).stdout);
    assert.equal(json.share?.id, ctx.share.id);
    assert.equal(json.share?.url, ctx.share.url);
    assert.equal(json.share?.content_id, ctx.share.content, 'the same revision');
    assert.equal(json.ended, null);
    assert.equal(json.remote?.status, 'live');
    assert.equal(json.behind, false);
    const text = await ok(['share', ctx.page.id, '--status']);
    assert.match(text.stdout, new RegExp(`^${escape(ctx.page.id)} is shared: ${escape(ctx.share.url)}$`, 'm'));
    assert.doesNotMatch(text.stdout, /taken down|not shared/);
    const view = await panel();
    assert.equal(card(view)?.target?.url, ctx.share.url);
    assert.equal(view.ended, undefined);
    const log = fs.readFileSync(path.join(ctx.home, 'logs', 'daemon.log'), 'utf8');
    assert.ok(log.includes(`share: ${ctx.page.id} is shared again at ${ctx.share.url}: the share service restored it`), 'the daemon log says so');
    // A new revision goes to the same share.
    fs.writeFileSync(path.join(ctx.page.root, 'index.html'), PAGE_HTML.replace('this week', 'this month'));
    await ok(['share', ctx.page.id, '--update']);
    const [share, ...more] = sharesAtService();
    assert.equal(more.length, 0, 'no second share');
    assert.notEqual(share.live.id, ctx.share.content, 'a new revision');
    assert.equal(JSON.parse((await ok(['share', ctx.page.id, '--status', '--json'])).stdout).share?.url, ctx.share.url);
    ctx.share.content = share.live.id;
  });

  it('(c) restored with its files again, then shared again straight away: the same link, a new revision of it', T, async () => {
    assert.ok(ctx.share, 'the page is shared');
    assert.ok(ctx.fake.takeDown(ctx.share.id, 'Reported again.'));
    assert.match((await ok(['share', ctx.page.id, '--status'])).stdout, /was taken down by the share service: Reported again\./);
    assert.ok(ctx.fake.restore(ctx.share.id, { kept: true }));
    const shared = await ok(['share', ctx.page.id, '--yes']);
    assert.match(shared.stdout, new RegExp(`^${escape(ctx.page.id)} is shared: ${escape(ctx.share.url)}$`, 'm'));
    const [share, ...more] = sharesAtService();
    assert.equal(more.length, 0, 'no second share');
    assert.equal(share.id, ctx.share.id);
    assert.equal(share.status, 'live');
    assert.notEqual(share.live.id, ctx.share.content, 'a new revision');
    assert.equal(card(await panel())?.target?.url, ctx.share.url);
    ctx.share.content = share.live.id;
  });

  it('(d) the sites’ way: share --refresh --site finds a restore with its files', T, async () => {
    assert.ok(ctx.share, 'the page is shared');
    assert.ok(ctx.fake.takeDown(ctx.share.id, 'Reported a third time.'));
    const down = await ok(['share', ctx.page.id, '--refresh', '--site', ctx.site]);
    assert.match(down.stdout, new RegExp(`${escape(ctx.site)}\\tended \\(removed\\)\\t${escape(ctx.share.url)}`));
    assert.ok(ctx.fake.restore(ctx.share.id, { kept: true }));
    const back = await ok(['share', ctx.page.id, '--refresh', '--site', ctx.site]);
    assert.match(back.stdout, new RegExp(`${escape(ctx.site)}\\tsnapshot\\tshared\\t${escape(ctx.share.url)}`));
    assert.doesNotMatch(back.stdout, /ended/);
    assert.equal(sharesAtService().length, 1);
  });

  it('(e) restored without its files: shared again, the same link goes live', T, async () => {
    assert.ok(ctx.share, 'the page is shared');
    assert.ok(ctx.fake.takeDown(ctx.share.id, 'Reported once more.'));
    await ok(['share', ctx.page.id, '--status']);
    assert.ok(ctx.fake.restore(ctx.share.id));
    const status = await ok(['share', ctx.page.id, '--status']);
    assert.match(status.stdout, new RegExp(`The share service has restored it: share it again \\(open-artifacts share ${escape(ctx.page.id)}\\) to make the same link live\\.`));
    assert.equal((await fetch(ctx.share.url)).status, 404, 'pending: nothing to show yet');
    await ok(['share', ctx.page.id, '--yes']);
    const [share, ...more] = sharesAtService();
    assert.equal(more.length, 0, 'no second share');
    assert.equal(share.status, 'live');
    assert.equal((await fetch(ctx.share.url)).status, 200);
  });

  it('(f) taken back, then taken down and restored without its files unasked: --status says so, and shared again the same link goes live', T, async () => {
    assert.ok(ctx.share, 'the page is shared');
    // Taken down and restored with its files: read again, it is taken back (this computer keeps the share again).
    assert.ok(ctx.fake.takeDown(ctx.share.id, 'Reported a fifth time.'));
    await ok(['share', ctx.page.id, '--status']);
    assert.ok(ctx.fake.restore(ctx.share.id, { kept: true }));
    assert.equal(JSON.parse((await ok(['share', ctx.page.id, '--status', '--json'])).stdout).share?.id, ctx.share.id, 'taken back');
    // Taken down again, its files gone, and restored: nothing here asks in between.
    assert.ok(ctx.fake.takeDown(ctx.share.id, 'Reported a sixth time.'));
    assert.ok(ctx.fake.restore(ctx.share.id));
    assert.equal((await fetch(ctx.share.url)).status, 404, 'pending: nothing to show yet');
    const json = JSON.parse((await ok(['share', ctx.page.id, '--status', '--json'])).stdout);
    assert.equal(json.share, null);
    assert.equal(json.ended?.status, 'removed');
    assert.equal(json.ended?.url, ctx.share.url);
    assert.equal(json.remote?.status, 'pending');
    assert.equal(json.remote?.id, ctx.share.id);
    const status = await ok(['share', ctx.page.id, '--status']);
    assert.match(status.stdout, new RegExp(`^${escape(ctx.page.id)} is not shared to the web\\.$`, 'm'));
    assert.match(status.stdout, new RegExp(`Its link ${escape(ctx.share.url)} was taken down by the share service\\.`));
    assert.match(status.stdout, new RegExp(`The share service has restored it: share it again \\(open-artifacts share ${escape(ctx.page.id)}\\) to make the same link live\\.`));
    assert.doesNotMatch(status.stdout, /is shared:/);
    const view = await panel();
    assert.equal(card(view)?.target ?? null, null);
    assert.equal(view.ended?.[ctx.site]?.status, 'removed');
    const log = fs.readFileSync(path.join(ctx.home, 'logs', 'daemon.log'), 'utf8');
    assert.ok(log.includes(`share: ${ctx.page.id} is no longer shared at ${ctx.fake.origin} (removed, and restored without its files`), 'the daemon log says so');
    // Shared again: its files go to that share, and the same link is live again.
    const again = JSON.parse((await ok(['share', ctx.page.id, '--yes', '--json'])).stdout);
    assert.equal(again.share?.id, ctx.share.id, 'the same share');
    assert.equal(again.share?.url, ctx.share.url, 'the same link');
    const [share, ...more] = sharesAtService();
    assert.equal(more.length, 0, 'no second share');
    assert.equal(share.status, 'live');
    assert.equal(share.live?.id, again.share?.content_id);
    assert.equal([...ctx.fake.shares.values()].filter(s => s.status === 'pending').length, 0, 'no pending share left behind');
    assert.equal((await fetch(ctx.share.url)).status, 200);
  });
});

describe('an artifact of a shared folder the share service took down and restored', () => {
  const ctx = {};
  const ok = args => ctx.ok(args);

  before(async () => {
    await startRig(ctx, 'share-restore-folders', {
      official: true,
      fake: {
        folders: true,
        discovery: origin => ({
          open_artifacts: 1,
          site: { name: 'Open Artifacts', account_url: `${origin}/account` },
          snapshot: { protocol: 1, api: `${origin}/api/v1`, access: ['link'], roles: ['viewer'], copy: true, folders: { max: 50 } },
        }),
      },
    });
    ctx.tide = await ctx.makePage('Tide chart', '<!doctype html><title>Tide chart</title><h1>Tide chart</h1><p>High water at noon.</p>\n');
    ctx.light = await ctx.makePage('Lighthouse', '<!doctype html><title>Lighthouse</title><h1>Lighthouse</h1><p>Open on Sundays.</p>\n');
  });

  after(() => stopRig(ctx));

  /** The folder at the service, and the shares its tree holds (as the service has it; it answers only the live ones). */
  const atService = () => {
    const folder = [...ctx.fake.folders.values()].find(f => f.status === 'live' && f.title === 'Harbour guide');
    return { folder, tree: (folder?.items ?? []).map(i => i.share), live: (folder?.items ?? []).filter(i => ctx.fake.shares.get(i.share)?.status === 'live').map(i => i.share) };
  };
  const shareOf = title => [...ctx.fake.shares.values()].find(s => s.title === title);
  const sends = () => ctx.fake.folderCalls.filter(c => c.method === 'PUT' && c.path.endsWith('/items')).length;

  it('shares the folder, its artifacts reached only through it', T, async () => {
    await ok(['account', 'login']);
    const made = JSON.parse((await ok(['folder', 'create', 'Harbour guide', ctx.tide.id, ctx.light.id, '--json'])).stdout);
    ctx.folder = made.folder.id;
    const shared = await ok(['folder', 'share', ctx.folder, '--yes']);
    assert.match(shared.stdout, /^Shared on official: /m);
    ctx.tideShare = shareOf('Tide chart')?.id;
    ctx.lightShare = shareOf('Lighthouse')?.id;
    assert.ok(ctx.tideShare && ctx.lightShare, 'both went up');
    assert.equal(ctx.fake.visibility.get(ctx.tideShare), 'folder', 'no page of its own');
    assert.deepEqual(atService().live.sort(), [ctx.tideShare, ctx.lightShare].sort());
  });

  it('(g) taken down: the folder leaves it out, and the service shows only the other artifact', T, async () => {
    assert.ok(ctx.folder, 'the folder is shared');
    assert.ok(ctx.fake.takeDown(ctx.tideShare, 'Reported in a test.'));
    assert.match((await ok(['share', ctx.tide.id, '--status'])).stdout, /was taken down by the share service: Reported in a test\./);
    const status = await ok(['folder', 'share', ctx.folder, '--status']);
    assert.match(status.stdout, new RegExp(`; left out: ${escape(ctx.tide.id)}$`, 'm'));
    assert.deepEqual(atService().live, [ctx.lightShare]);
  });

  it('(h) restored with its files: the folder takes it again and sends its tree with it, at the same share', T, async () => {
    assert.ok(ctx.folder, 'the folder is shared');
    const before = sends();
    assert.ok(ctx.fake.restore(ctx.tideShare, { kept: true }));
    const back = JSON.parse((await ok(['share', ctx.tide.id, '--status', '--json'])).stdout);
    assert.equal(back.share?.id, ctx.tideShare);
    assert.equal(back.ended, null);
    assert.ok(await until(() => sends() > before && atService().live.includes(ctx.tideShare), 20000), `the folder was not sent again: ${JSON.stringify(ctx.fake.folderCalls.slice(-2))}`);
    assert.deepEqual(atService().live.sort(), [ctx.tideShare, ctx.lightShare].sort());
    assert.equal(ctx.fake.visibility.get(ctx.tideShare), 'folder', 'still no page of its own');
    assert.equal(ctx.fake.shares.get(ctx.tideShare).status, 'live');
    assert.equal(shareOf('Tide chart').id, ctx.tideShare, 'no second share');
    const status = await ok(['folder', 'share', ctx.folder, '--status']);
    assert.doesNotMatch(status.stdout, /left out/);
    const log = fs.readFileSync(path.join(ctx.home, 'logs', 'daemon.log'), 'utf8');
    assert.ok(log.includes(`folders: ${ctx.folder} on official takes ${ctx.tide.id} again: the share service restored it`), 'the daemon log says so');
  });

  it('(i) taken down, the folder sent without it, restored, then sent again: the send asks first and keeps it live', T, async () => {
    assert.ok(ctx.folder, 'the folder is shared');
    assert.ok(ctx.fake.takeDown(ctx.tideShare, 'Reported again.'));
    await ok(['share', ctx.tide.id, '--status']);
    // A change to the other artifact, sent: the tree at the service no longer holds the tide chart.
    fs.writeFileSync(path.join(ctx.light.root, 'index.html'), '<!doctype html><title>Lighthouse</title><h1>Lighthouse</h1><p>Open every day.</p>\n');
    await ok(['folder', 'share', ctx.folder, '--update', '--yes']);
    assert.deepEqual(atService().tree, [ctx.lightShare]);
    // Restored with its files; nothing here has asked since. The person sends the folder again.
    assert.ok(ctx.fake.restore(ctx.tideShare, { kept: true }));
    await ok(['folder', 'share', ctx.folder, '--update', '--yes']);
    assert.equal(ctx.fake.shares.get(ctx.tideShare).status, 'live', 'a tree without it would have ended it');
    assert.ok(await until(() => atService().live.includes(ctx.tideShare), 20000), JSON.stringify(atService()));
    assert.deepEqual(atService().live.sort(), [ctx.tideShare, ctx.lightShare].sort());
    const json = JSON.parse((await ok(['share', ctx.tide.id, '--status', '--json'])).stdout);
    assert.equal(json.share?.id, ctx.tideShare);
    assert.equal(json.ended, null);
    assert.doesNotMatch((await ok(['folder', 'share', ctx.folder, '--status'])).stdout, /left out/);
  });
});
