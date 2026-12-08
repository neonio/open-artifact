// End-to-end test of feedback as MCP events on the product Worker's remote `/mcp` (`packages/host-cloudflare`,
// `deploy/cloudflare`) under `wrangler dev`, with `OA_MCP_EVENTS=poll,push,webhook`: the catalog in local D1, and an MCP connection's
// `events/stream` answered by the site hub's Durable Object, which the Worker forwards it to by its `Mcp-Method` header.
//
// The owner signs in with the owner key and uploads a whiteboard's zip. Two MCP connections of theirs (A and B, each
// its own OAuth grant) speak revision 2026-07-28 with the Events extension. A reads the board; B never touches it. A
// opens a stream through the Worker; both note where their logs stand with an `events/poll` of no cursor. The owner
// asks the agent about the board (`artifacts.ask`, what the Ask pane sends): A's stream gets the `artifact.feedback`
// event (the hub heard the Worker's `outbox` event; it does not read the outbox on a timer), A's poll from its earlier
// cursor gets the same event again, B gets nothing, and the wake is taken in D1 (no Link can have it). A stream asked
// with a token the server does not know is refused (401) by the hub as the Worker would refuse it.
//
// Then by webhook: a third connection C reads a second board and subscribes a local endpoint (an http server on 127.0.0.1;
// the app's origin is local). The Worker answers the subscribe after the endpoint echoed the challenge; the owner asks
// again, and the hub's alarm POSTs the event, signed; D1 has it taken by C, and unsubscribing answers.
//
// No browser. Skipped (with the reason) when deploy/cloudflare has no node_modules.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { buildWorkers, d1, freePort, startWrangler, wranglerMissing, zipFolder } from './lib/cloudflare.mjs';
import { until } from './lib/http.mjs';
import { CLIENT, connect, FEEDBACK, MCP_VERSION, mcpClient, ownerSession, signedBy, webhookReceiver } from './lib/mcp-host.mjs';
import { removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 300000 };
const SAMPLE = path.join(repoRoot, 'test-artifacts', 'whiteboard', 'elements');
const TITLE = 'Whiteboard element test';
const OWNER_KEY = `owner-${randomBytes(12).toString('hex')}`;
const SIGNING_KEY = randomBytes(32).toString('hex');
const IMPORT = '/api/open-artifacts.artifacts.import';
const ASK = '/api/open-artifacts.artifacts.ask';
const SECRET = `whsec_${randomBytes(32).toString('base64')}`;

describe('cloudflare: feedback as MCP events, the stream served by the site hub', { skip: wranglerMissing() }, () => {
  const ctx = {};

  before(async () => {
    buildWorkers();
    ctx.state = tmpDir('cloudflare-mcp-events');
    ctx.port = await freePort();
    ctx.app = `http://localhost:${ctx.port}`;
    ctx.server = await startWrangler({
      port: ctx.port,
      state: ctx.state,
      vars: {
        OA_APP_ORIGIN: ctx.app,
        OA_CONTENT_ORIGIN: `http://{id}.content.localhost:${ctx.port}`,
        OA_SIGNING_KEYS: SIGNING_KEY,
        OA_OWNER_KEY: OWNER_KEY,
        OA_MCP_EVENTS: 'poll,push,webhook',
        OA_OAUTH_CLIENTS: JSON.stringify([CLIENT]),
      },
      ready: async origin => (await fetch(`${origin}/__open-artifacts/health`)).status === 200,
    });
  });

  after(async () => {
    await ctx.stream?.close();
    await ctx.receiver?.close();
    await ctx.server?.stop();
    removeTmp();
  });

  it('A, which read the board, is pushed its feedback through the hub; a poll replays it; B gets nothing', T, async () => {
    const { app } = ctx;
    const session = await ownerSession(app, OWNER_KEY);
    const asOwner = (route, init = {}) => fetch(`${app}${route}`, { ...init, headers: { cookie: `oa_session=${session}`, origin: app, ...(init.headers ?? {}) } });
    const uploaded = await asOwner(IMPORT, { method: 'POST', headers: { 'content-type': 'application/zip' }, body: await zipFolder(SAMPLE) });
    assert.equal(uploaded.status, 201, await uploaded.clone().text());
    const { id } = await uploaded.json();
    const url = `open-artifacts://artifact/${id}`;

    const a = mcpClient(app, await connect(app, session));
    const b = mcpClient(app, await connect(app, session));
    const listed = await a.rpc('events/list');
    assert.deepEqual(listed.events.map(e => [e.name, e.delivery]), [[FEEDBACK, ['poll', 'push', 'webhook']]]);

    // A reads the board; B never touches it. A listens through the Worker (the hub answers); both note their cursor.
    assert.equal((await a.tool('Artifact', { action: 'read', url })).url, url);
    const startA = await a.poll(null);
    const startB = await b.poll(null);
    ctx.stream = await a.stream(null);
    assert.equal((await ctx.stream.next()).method, 'notifications/events/active');

    // The owner asks the agent: the wake goes to the D1 outbox, the Worker's `outbox` event to the hub.
    const asked = await asOwner(ASK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, text: 'Group the notes by colour', label: 'Tidy up' }) });
    assert.equal(asked.status, 200, await asked.clone().text());
    const event = await ctx.stream.nextEvent(30000);
    assert.equal(event.method, 'notifications/events/event', JSON.stringify(event));
    console.log(`# cloudflare-mcp-events: the event A was sent: ${JSON.stringify(event.params)}`);
    assert.equal(event.params.name, FEEDBACK);
    assert.equal(event.params.data.artifact.id, id);
    assert.equal(event.params.data.artifact.title, TITLE);
    assert.equal(event.params.data.reason, 'request');
    assert.match(event.params.data.text, /Group the notes by colour/);
    assert.equal(event.params._meta['io.modelcontextprotocol/subscriptionId'] !== undefined, true);

    // A poll from where A stood replays it with the same eventId; B has nothing; D1 has it taken (by MCP).
    const replay = await a.poll(startA.cursor);
    assert.deepEqual(replay.events.map(e => e.eventId), [event.params.eventId]);
    const none = await b.poll(startB.cursor);
    assert.deepEqual(none.events, []);
    const rows = d1(ctx.state, `SELECT delivered_at IS NOT NULL AS delivered, acked_at IS NOT NULL AS acked, events_token IS NOT NULL AS taken FROM outbox WHERE id = ${Number(event.params.eventId.slice(3))}`);
    assert.deepEqual(rows, [{ delivered: 1, acked: 1, taken: 1 }]);

    // A stream asked with an unknown token: refused, not a stream.
    const refused = await fetch(`${app}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': MCP_VERSION, 'Mcp-Method': 'events/stream', 'Mcp-Name': FEEDBACK, authorization: 'Bearer nope' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'events/stream', params: { name: FEEDBACK, arguments: {}, cursor: null, _meta: { 'io.modelcontextprotocol/protocolVersion': MCP_VERSION } } }),
    });
    assert.equal(refused.status, 401);
    assert.match(refused.headers.get('www-authenticate') ?? '', /^Bearer /);
    await refused.body?.cancel();
    Object.assign(ctx, { session, asOwner });
  });

  it('by webhook: the Worker verifies the endpoint, and the hub POSTs the next request to it, signed', T, async () => {
    const { app, session, asOwner } = ctx;
    assert.ok(session, 'the first test signed in');
    // A board of its own, which A's stream (whose end the hub notices only at its next heartbeat) never touched.
    const uploaded = await asOwner(IMPORT, { method: 'POST', headers: { 'content-type': 'application/zip' }, body: await zipFolder(SAMPLE) });
    assert.equal(uploaded.status, 201, await uploaded.clone().text());
    const { id } = await uploaded.json();
    const url = `open-artifacts://artifact/${id}`;
    ctx.receiver = await webhookReceiver();
    const { receiver } = ctx;
    const c = mcpClient(app, await connect(app, session));
    assert.equal((await c.tool('Artifact', { action: 'read', url })).url, url);
    const subscribed = await c.rpc('events/subscribe', { name: FEEDBACK, arguments: {}, delivery: { mode: 'webhook', url: receiver.url, secret: SECRET }, cursor: null });
    assert.match(subscribed.id, /^sub_[0-9a-f]{32}$/);
    assert.equal(receiver.got.length, 1, 'the handshake came before the answer');
    assert.equal(receiver.got[0].parsed.type, 'verification');
    assert.ok(signedBy(SECRET, receiver.got[0]));

    const asked = await asOwner(ASK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, text: 'Sort the notes by size', label: 'Sort' }) });
    assert.equal(asked.status, 200, await asked.clone().text());
    assert.ok(await until(() => receiver.got.some(r => r.parsed.name === FEEDBACK), 30000), `the hub POSTed no event:\n${ctx.server.log().slice(-2000)}`);
    const delivery = receiver.got.find(r => r.parsed.name === FEEDBACK);
    const shown = { headers: Object.fromEntries(['content-type', 'webhook-id', 'webhook-timestamp', 'webhook-signature', 'x-mcp-subscription-id'].map(h => [h, delivery.headers[h]])), body: delivery.parsed };
    console.log(`# cloudflare-mcp-events: the webhook POST C's endpoint got: ${JSON.stringify(shown)}`);
    assert.equal(delivery.headers['x-mcp-subscription-id'], subscribed.id);
    assert.ok(signedBy(SECRET, delivery), 'the delivery is signed with the secret');
    assert.equal(delivery.parsed.data.artifact.id, id);
    assert.match(delivery.parsed.data.text, /Sort the notes by size/);

    // In D1: taken, recorded as C's and confirmed (no longer pending), its delivery gone.
    const outboxId = Number(delivery.parsed.eventId.slice(3));
    assert.ok(
      await until(() => d1(ctx.state, `SELECT COUNT(*) AS n FROM mcp_event_deliveries WHERE outbox_id = ${outboxId}`)[0]?.n === 0, 10000),
      'the delivery was not confirmed',
    );
    assert.deepEqual(d1(ctx.state, `SELECT acked_at IS NOT NULL AS acked, events_token IS NOT NULL AS taken, events_pending IS NULL AS confirmed FROM outbox WHERE id = ${outboxId}`), [{ acked: 1, taken: 1, confirmed: 1 }]);
    const log = await c.poll(subscribed.cursor);
    assert.deepEqual(log.events.map(e => e.eventId), [delivery.parsed.eventId]);

    assert.equal((await c.rpc('events/unsubscribe', { name: FEEDBACK, arguments: {}, delivery: { url: receiver.url } })).resultType, 'complete');
    assert.deepEqual(d1(ctx.state, `SELECT COUNT(*) AS n FROM mcp_event_subscriptions`), [{ n: 0 }]);
  });
});
