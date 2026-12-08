// End-to-end test of "Send to agent" feedback as MCP events on the cloud host's remote `/mcp` (`packages/host`,
// `OA_MCP_EVENTS=poll,push,webhook`): the real host on a free port with an imported whiteboard, the owner signed in in Chrome, and two
// MCP connections of the same person (A and B, each its own OAuth grant) speaking revision 2026-07-28 with the Events
// extension (`io.modelcontextprotocol/events`).
//
// A reads the board; B never touches it. A listens with `events/stream`; both note where their logs stand with an
// `events/poll` of no cursor. On the cloud page the owner comments with "Send to <agent>" on. A's stream gets one
// `artifact.feedback` event on the board with the comment's words; A's poll from its earlier cursor gets the same event
// (same `eventId`) again; B's poll gets nothing; A's next tool call carries no feedback.
//
// Then by webhook: a local receiver (an http server on 127.0.0.1; the app's origin is local, so http and a loopback
// address are allowed) and a third connection C that reads the board and subscribes with `events/subscribe`. The
// subscribe answers only after the receiver echoed the verification challenge. The owner comments again: the receiver
// gets the event, signed (Standard Webhooks, checked here with node:crypto's own HMAC), and the artifact's requests
// say it is taken. Unsubscribing answers, and a second unsubscribe is NotFound.
//
// Skipped (with the reason) with E2E_BROWSER=0, without Chrome, or before `npm run build`.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch } from './lib/browser.mjs';
import { freePort } from './lib/cloudflare.mjs';
import { clickInFrame, clickOn, cookieOf, COMPOSER_TEXTAREA, inFrameLayer, SEND_BOX } from './lib/host-page.mjs';
import { until } from './lib/http.mjs';
import { CLIENT, connect, FEEDBACK, mcpClient, signedBy, webhookReceiver } from './lib/mcp-host.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 180000 };
const MAIN = path.join(repoRoot, 'packages', 'host', 'src', 'node', 'main.ts');
const SAMPLE = path.join(repoRoot, 'test-artifacts', 'whiteboard', 'elements');
const TITLE = 'Whiteboard element test';
const IGNORE = [/favicon\.ico/];
const COMMENT = 'Make the title bigger, as an event';
const HOOK_COMMENT = 'Move the legend left, by webhook';
const SECRET = `whsec_${randomBytes(32).toString('base64')}`;

/** Comments on the cloud page at `at` (a point of the board's frame, as fractions) with "Send to <agent>" on. */
async function commentOn(page, text, at = [0.5, 0.5]) {
  const mode = "document.querySelector('header [data-comments-button] button[aria-pressed=true]')";
  assert.ok(await page.waitFor("document.querySelector('header [data-comments-button] button[aria-label=\"Comments\"]')", 15000), 'no Comments button');
  // Comment mode may be on already (the page keeps it): turn it on only when it is off.
  if (!(await page.evaluate(`!!${mode}`))) await clickOn(page, "document.querySelector('header [data-comments-button] button[aria-label=\"Comments\"]')", 'Comments');
  assert.ok(await page.waitFor(mode, 15000), 'no comment mode');
  const point = await page.evaluate(`(() => { const r = document.querySelector('iframe').getBoundingClientRect(); return [r.left + r.width * ${at[0]}, r.top + r.height * ${at[1]}]; })()`);
  await page.click(...point);
  assert.ok(await page.waitFor(COMPOSER_TEXTAREA, 15000), 'no comment composer');
  await page.type(text);
  const checked = () => inFrameLayer(page, `(${SEND_BOX})?.getAttribute('aria-checked')`);
  assert.ok(await until(async () => (await checked()) !== undefined, 15000), 'no "Send to <agent>" box');
  // The box keeps the last choice: tick it only when it is not ticked.
  if ((await checked()) !== 'true') await clickInFrame(page, SEND_BOX, 'Send to <agent>');
  assert.ok(await until(async () => (await checked()) === 'true', 5000), '"Send to <agent>" is not ticked');
  const send = "layer.querySelector('[data-comment-card] button[data-cds-part=send]:not(:disabled)')";
  assert.ok(await until(async () => !!(await inFrameLayer(page, `!!(${send})`)), 5000), 'Send stays disabled');
  await clickInFrame(page, send, 'Send');
  // Sent: the composer closes (one more press if the first came before the page took it).
  if (!(await until(async () => !(await inFrameLayer(page, `!!(${send})`)), 3000))) await clickInFrame(page, send, 'Send');
  assert.ok(await until(async () => !(await inFrameLayer(page, `!!(${send})`)), 10000), 'the comment was not sent');
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  const built = ['dist/daemon/shell/index.html', 'dist/daemon/home/index.html', 'dist/server/editors/whiteboard/index.html', 'dist/server/support.js'];
  const missing = built.filter(f => !fs.existsSync(path.join(repoRoot, f)));
  return missing.length ? `the host's pages are not built (npm run build): no ${missing.join(', ')}` : false;
}

describe('cloud host: feedback as MCP events', { skip: skip() }, () => {
  const ctx = {};

  before(async () => {
    const data = path.join(tmpDir('host-mcp-events'), 'data');
    const port = await freePort();
    ctx.app = `http://localhost:${port}`;
    const env = {
      ...process.env,
      OA_DATA_DIR: data,
      OA_PORT: String(port),
      OA_BIND: '127.0.0.1',
      OA_APP_ORIGIN: ctx.app,
      OA_CONTENT_ORIGIN: `http://{id}.content.localhost:${port}`,
      OA_MCP_EVENTS: 'poll,push,webhook',
      OA_OAUTH_CLIENTS: JSON.stringify([CLIENT]),
    };
    delete env.OA_OWNER_KEY;
    delete env.OA_SIGNING_KEYS;
    const imported = spawnSync(process.execPath, [MAIN, 'import', SAMPLE], { env, encoding: 'utf8', timeout: 60000 });
    assert.equal(imported.status, 0, `import failed: ${imported.stderr}`);
    ctx.id = /as (art_[0-9a-z]+)/.exec(imported.stdout)?.[1];
    assert.ok(ctx.id, imported.stdout);

    ctx.log = '';
    ctx.host = spawn(process.execPath, [MAIN, 'serve'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    ctx.host.stdout.on('data', chunk => (ctx.log += chunk));
    ctx.host.stderr.on('data', chunk => (ctx.log += chunk));
    ctx.stopHost = () => ctx.host.exitCode === null && ctx.host.kill('SIGKILL');
    process.on('exit', ctx.stopHost);
    const signIn = () => /(http:\/\/\S+\/auth\/sign-in#key=\S+)/.exec(ctx.log)?.[1];
    await until(signIn, 30000);
    ctx.signIn = signIn();
    assert.ok(ctx.signIn, `the host printed no sign-in address:\n${ctx.log}`);
    ctx.owner = await launch();
  });

  after(async () => {
    await ctx.streamA?.close();
    await ctx.receiver?.close();
    await ctx.owner?.close();
    if (ctx.host) {
      const exited = new Promise(resolve => (ctx.host.exitCode !== null ? resolve() : ctx.host.once('exit', resolve)));
      ctx.host.kill('SIGTERM');
      await Promise.race([exited, sleep(5000)]);
      ctx.stopHost();
      process.off('exit', ctx.stopHost);
    }
    removeTmp();
  });

  it("a comment sent to the agent reaches the connection that read the artifact, as one event, and not the other", T, async () => {
    const { owner, app, id } = ctx;
    const url = `open-artifacts://artifact/${id}`;

    // 1. The owner signs in in Chrome; two MCP connections of theirs are approved with that session.
    const signIn = await owner.load(ctx.signIn, { ready: "document.getElementById('key')?.value.length > 0", ignore: IGNORE });
    await clickOn(signIn, "document.querySelector('form[action=\"/auth/owner-key\"] button[type=submit]')", 'Sign in');
    assert.ok(await signIn.waitFor(`location.href === ${JSON.stringify(`${app}/`)}`, 20000), 'not signed in');
    const session = await cookieOf(signIn, app, 'oa_session');
    assert.ok(session, 'no session cookie');
    await signIn.close();
    const a = mcpClient(app, await connect(app, session));
    const b = mcpClient(app, await connect(app, session));

    // 2. Both speak revision 2026-07-28: the server offers the extension and the event.
    const discover = await a.rpc('server/discover');
    assert.ok(discover.capabilities.extensions['io.modelcontextprotocol/events'], JSON.stringify(discover));
    const listed = await a.rpc('events/list');
    assert.deepEqual(listed.events.map(e => [e.name, e.delivery]), [[FEEDBACK, ['poll', 'push', 'webhook']]]);

    // 3. A reads the board; B never touches it. A listens; each notes where its log stands.
    const read = await a.tool('Artifact', { action: 'read', url });
    assert.equal(read.url, url);
    const startA = await a.poll(null);
    const startB = await b.poll(null);
    assert.deepEqual(startA.events, []);
    ctx.streamA = await a.stream(null);
    const active = await ctx.streamA.next();
    assert.equal(active.method, 'notifications/events/active');

    // 4. The cloud page: the owner comments with "Send to <agent>" on.
    const page = await owner.load(`${app}/a/${id}`, { ready: "location.hostname.endsWith('.content.localhost') && document.getElementById('root')?.childElementCount > 0", ignore: IGNORE });
    assert.ok(await page.waitFor("location.hostname.endsWith('.content.localhost') && document.querySelector('#wb-e1')", 30000), 'the cloud page did not draw the board');
    await commentOn(page, COMMENT);

    // 5. A's stream gets it: one artifact.feedback event on the board, with the comment's words.
    const event = await ctx.streamA.nextEvent(30000);
    assert.equal(event.method, 'notifications/events/event', JSON.stringify(event));
    const occurrence = event.params;
    console.log(`# host-mcp-events: the event A was sent: ${JSON.stringify(occurrence)}`);
    assert.equal(occurrence.name, FEEDBACK);
    assert.match(occurrence.eventId, /^fb_\d+$/);
    assert.ok(occurrence.cursor);
    assert.equal(occurrence.data.artifact.id, id);
    assert.equal(occurrence.data.artifact.url, url);
    assert.equal(occurrence.data.artifact.title, TITLE);
    assert.equal(occurrence.data.artifact.viewUrl, `${app}/a/${id}`);
    assert.equal(occurrence.data.session, undefined);
    assert.equal(occurrence.data.artifact.root, undefined);
    assert.deepEqual(occurrence.data.from, { kind: 'owner' });
    assert.match(occurrence.data.text, new RegExp(COMMENT));

    // 6. A's poll from where it stood gets the same event again; B gets nothing; A's next tool call carries none.
    const replay = await a.poll(startA.cursor);
    assert.deepEqual(replay.events.map(e => e.eventId), [occurrence.eventId]);
    assert.equal(replay.truncated, false);
    const none = await b.poll(startB.cursor);
    assert.deepEqual(none.events, []);
    assert.equal(none.hasMore, false);
    const again = await a.tool('Artifact', { action: 'read', url });
    assert.deepEqual(again.messages, []);
    await page.close();
    ctx.session = session;
    // A stops listening: the next comment is for the webhook alone.
    await ctx.streamA.close();
    ctx.streamA = null;
  });

  it('by webhook: a subscription verified by its endpoint is POSTed the next comment, signed, and the request is taken', T, async () => {
    const { owner, app, id, session } = ctx;
    assert.ok(session, 'the first test signed in');
    const url = `open-artifacts://artifact/${id}`;
    ctx.receiver = await webhookReceiver();
    const { receiver } = ctx;

    // 1. C reads the board and subscribes: the answer comes after the receiver echoed the challenge.
    const c = mcpClient(app, await connect(app, session));
    assert.equal((await c.tool('Artifact', { action: 'read', url })).url, url);
    const subscribed = await c.rpc('events/subscribe', { name: FEEDBACK, arguments: {}, delivery: { mode: 'webhook', url: receiver.url, secret: SECRET }, cursor: null });
    assert.match(subscribed.id, /^sub_[0-9a-f]{32}$/);
    assert.ok(Date.parse(subscribed.refreshBefore) > Date.now() + 50 * 60_000, JSON.stringify(subscribed));
    assert.equal(subscribed.truncated, false);
    assert.equal(receiver.got.length, 1, 'the handshake came before the answer');
    const handshake = receiver.got[0];
    assert.equal(handshake.path, '/hook');
    assert.equal(handshake.parsed.type, 'verification');
    assert.match(handshake.headers['webhook-id'], /^msg_verification_/);
    assert.equal(handshake.headers['x-mcp-subscription-id'], subscribed.id);
    assert.ok(signedBy(SECRET, handshake), 'the handshake is signed');

    // 2. The owner comments again: the receiver gets it, signed.
    const page = await owner.load(`${app}/a/${id}`, { ready: "location.hostname.endsWith('.content.localhost') && document.getElementById('root')?.childElementCount > 0", ignore: IGNORE });
    assert.ok(await page.waitFor("location.hostname.endsWith('.content.localhost') && document.querySelector('#wb-e1')", 30000), 'the cloud page did not draw the board');
    await commentOn(page, HOOK_COMMENT, [0.3, 0.7]);
    assert.ok(await until(() => receiver.got.some(r => r.parsed.name === FEEDBACK), 30000), `no event was POSTed:\n${ctx.log.slice(-2000)}`);
    const delivery = receiver.got.find(r => r.parsed.name === FEEDBACK);
    const shown = { headers: Object.fromEntries(['content-type', 'webhook-id', 'webhook-timestamp', 'webhook-signature', 'x-mcp-subscription-id'].map(h => [h, delivery.headers[h]])), body: delivery.parsed };
    console.log(`# host-mcp-events: the webhook POST C's endpoint got: ${JSON.stringify(shown)}`);
    assert.equal(delivery.method, 'POST');
    assert.equal(delivery.headers['content-type'], 'application/json');
    assert.match(delivery.headers['webhook-id'], /^msg_[0-9a-f]{32}$/);
    assert.equal(delivery.headers['x-mcp-subscription-id'], subscribed.id);
    assert.ok(signedBy(SECRET, delivery), 'the delivery is signed with the secret');
    assert.ok(!signedBy(`whsec_${randomBytes(32).toString('base64')}`, delivery), 'and not with another');
    assert.match(delivery.parsed.eventId, /^fb_\d+$/);
    assert.ok(delivery.parsed.cursor);
    assert.ok(delivery.parsed.timestamp);
    assert.equal(delivery.parsed.data.artifact.id, id);
    assert.match(delivery.parsed.data.text, new RegExp(HOOK_COMMENT));

    // 3. Taken: the artifact's requests say so (what the page's Ask pane reads), and C's log has it.
    let requests = [];
    const taken = await until(async () => {
      const res = await fetch(`${app}/api/open-artifacts.artifact?id=${id}`, { headers: { cookie: `oa_session=${session}` } });
      requests = (await res.json()).requests ?? [];
      return requests.length >= 2 && requests.every(r => r.state === 'taken');
    }, 15000);
    assert.ok(taken, `the requests were not all taken: ${JSON.stringify(requests)}`);
    const log = await c.poll(subscribed.cursor);
    assert.deepEqual(log.events.map(e => e.eventId), [delivery.parsed.eventId]);
    await page.close();

    // 4. Unsubscribe: done; again, NotFound.
    assert.equal((await c.rpc('events/unsubscribe', { name: FEEDBACK, arguments: {}, delivery: { url: receiver.url } })).resultType, 'complete');
    const again = await c.call('events/unsubscribe', { name: FEEDBACK, arguments: {}, delivery: { url: receiver.url } });
    assert.equal(again.error?.code, -32023, JSON.stringify(again));
    assert.deepEqual(again.error.data, { kind: 'subscription' });
  });
});
