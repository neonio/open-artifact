/**
 * Feedback as MCP events by webhook (`src/core/mcp/webhooks.ts`, with `webhook` in `OA_MCP_EVENTS`): `events/subscribe`
 * on `/mcp` verifies the URL with a handshake and refuses unsafe URLs; a run reserves a connection's wakes and POSTs
 * them signed to a fake endpoint, one at a time in order; a 2xx takes the wake (its requests too), a failure is retried
 * and, when the attempts run out, the wake goes back to the outbox and the subscription is suspended; a reserved wake
 * is in no poll or stream; a refresh rotates the secret (both sign for a while); a cursor sends the log again;
 * unsubscribing, a revoked token and expiry end a subscription. Without `webhook`, subscribing is Unsupported. An open
 * `events/stream` whose token was revoked is terminated.
 */

import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';
import { FEEDBACK_EVENT, MCP_EVENTS_EXTENSION, MCP_META, modernRequestHeaders, verifyWebhook, type McpMessage } from '@openartifactsai/protocol';
import { HostFeedbackEvents, parseEventCursor } from '../src/core/mcp/events.ts';
import { McpStore } from '../src/core/mcp/store.ts';
import { McpWebhooks, WEBHOOK_RETRY_MS, WEBHOOK_SECRET_GRACE_MS, WEBHOOK_TTL, startMcpWebhooks, webhookAddressProblem, webhookUrlProblem, type WebhookFetch } from '../src/core/mcp/webhooks.ts';
import type { AgentPrincipal, ArtifactRow, UserRecord } from '../src/core/types.ts';
import { makeMcpHost, type McpHost } from './mcp-fixture.ts';

const VERSION = '2026-07-28';
const EVENTS_CAPS = { extensions: { [MCP_EVENTS_EXTENSION]: {} } };
const SECRET = `whsec_${Buffer.alloc(32, 1).toString('base64')}`;
const SECRET_2 = `whsec_${Buffer.alloc(32, 2).toString('base64')}`;
const HOOK = 'https://hooks.example/in';

let nextId = 1;

function modern(method: string, params: Record<string, unknown> = {}): McpMessage {
  return {
    jsonrpc: '2.0',
    id: nextId++,
    method,
    params: { ...params, _meta: { [MCP_META.protocolVersion]: VERSION, [MCP_META.clientCapabilities]: EVENTS_CAPS, [MCP_META.clientInfo]: { name: 'test', version: '1' } } },
  } as McpMessage;
}

async function post(host: McpHost, token: string, message: McpMessage): Promise<{ status: number; body: Record<string, any> }> {
  const response = await host.fetch('/mcp', { token, headers: modernRequestHeaders(message), body: message });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : {} };
}

/** One POST the fake endpoint received. */
interface Received {
  url: string;
  headers: Record<string, string>;
  text: string;
  body: Record<string, any>;
}

/**
 * A fake endpoint: records each POST; answers a verification with its challenge and an event with 204, unless an
 * answer is queued. Names resolve to a public address unless `lookups` says otherwise.
 */
function receiver(): { deps: WebhookFetch; got: Received[]; answers: Array<(r: Received, init: RequestInit) => Response | Promise<Response>>; lookups: Map<string, string[]> } {
  const got: Received[] = [];
  const answers: Array<(r: Received, init: RequestInit) => Response | Promise<Response>> = [];
  const lookups = new Map<string, string[]>();
  return {
    got,
    answers,
    lookups,
    deps: {
      async fetch(url, init) {
        assert.equal(init.redirect, 'manual');
        assert.equal(init.method, 'POST');
        const text = String(init.body);
        const r: Received = { url, headers: Object.fromEntries(new Headers(init.headers).entries()), text, body: JSON.parse(text) };
        got.push(r);
        const answer = answers.shift();
        if (answer) return answer(r, init);
        if (r.body.type === 'verification') return Response.json({ challenge: r.body.challenge });
        return new Response(null, { status: 204 });
      },
      async lookup(hostname) {
        return lookups.get(hostname) ?? ['93.184.216.34'];
      },
    },
  };
}

/** Whether a POST verifies under `secret` at the host's time. */
async function signedBy(host: McpHost, r: Received, secret: string): Promise<boolean> {
  return verifyWebhook(secret, { id: r.headers['webhook-id']!, timestamp: r.headers['webhook-timestamp']!, signature: r.headers['webhook-signature']! }, r.text, {
    nowSec: Math.floor(host.ctx.now().getTime() / 1000),
  });
}

describe('MCP events by webhook on the host', () => {
  let host: McpHost;
  let people = 0;

  before(async () => {
    host = await makeMcpHost({ env: { OA_MCP_EVENTS: 'poll,push,webhook' }, eventHeartbeat: { minMs: 50, maxMs: 1000, defaultMs: 200 } });
  });
  after(() => host.close());
  // Deliveries due are any runner's: each test leaves none for the next.
  afterEach(async () => {
    const store = new McpStore(host.catalog, host.ctx.now);
    for (const row of await host.catalog.driver.all<{ id: string }>('SELECT id FROM mcp_event_subscriptions')) await store.deleteWebhookSubscription(row.id);
  });

  /** A new person with a connection that read a new artifact of theirs, and a fake endpoint the host POSTs to. */
  async function setup() {
    const person = await host.person(`Person${++people}`);
    const token = (await host.connect(person.cookie)).access_token;
    const row = await host.artifact(person.user, { 'project/board.json': '{"title":"Deck"}' }, { title: 'Deck' });
    const url = `open-artifacts://artifact/${row.id}`;
    const read = await post(host, token, modern('tools/call', { name: 'Artifact', arguments: { action: 'read', url } }));
    assert.equal(read.status, 200);
    const record = (await host.catalog.findAgentTokenByAccess(token))!;
    const agent: AgentPrincipal = { kind: 'agent', id: record.id, user: { kind: 'user', id: person.user.id, name: person.user.name, siteRole: 'member' }, label: 'mcp', scopes: record.scopes };
    const r = receiver();
    host.services.webhooks = r.deps;
    const webhooks = new McpWebhooks({ catalog: host.catalog, config: host.mcp, signingKeys: host.config.signingKeys, events: host.events, deps: r.deps, now: host.ctx.now });
    const subscribe = (extra: Record<string, unknown> = {}, delivery: Record<string, unknown> = {}) =>
      post(host, token, modern('events/subscribe', { name: FEEDBACK_EVENT, arguments: {}, delivery: { mode: 'webhook', url: HOOK, secret: SECRET, ...delivery }, ...extra }));
    const unsubscribe = (hook = HOOK) => post(host, token, modern('events/unsubscribe', { name: FEEDBACK_EVENT, arguments: {}, delivery: { url: hook } }));
    const wake = (id: string, text = `Request ${id}`) => host.catalog.appendOutbox({ artifactId: row.id, toUser: person.user.id, kind: 'wake', payload: { requests: [{ id, text }] } });
    const state = async (id: string) => (await host.catalog.requestsOf(row.id)).find((r) => r.id === id)?.state;
    const poll = (cursor: string | null) => post(host, token, modern('events/poll', { name: FEEDBACK_EVENT, arguments: {}, cursor }));
    const run = () => webhooks.run([person.user.id]);
    return { user: person.user as UserRecord, token, tokenId: record.id, agent, row: row as ArtifactRow, url, r, webhooks, subscribe, unsubscribe, wake, state, poll, run };
  }

  it('events/list offers webhook delivery', async () => {
    const { token } = await setup();
    const list = await post(host, token, modern('events/list'));
    assert.deepEqual(list.body.result.events[0].delivery, ['poll', 'push', 'webhook']);
  });

  it('subscribe verifies the URL with a signed handshake; a refresh does not, and says how delivery went; the TTL is bounded', async () => {
    const { subscribe, r } = await setup();
    const first = await subscribe();
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const result = first.body.result;
    assert.match(result.id, /^sub_[0-9a-f]{32}$/);
    assert.equal(result.refreshBefore, new Date(host.ctx.now().getTime() + WEBHOOK_TTL.defaultMs).toISOString());
    assert.ok(parseEventCursor(result.cursor) || result.cursor === null);
    assert.equal(result.truncated, false);
    assert.equal(result.deliveryStatus, undefined);
    assert.equal(r.got.length, 1);
    const [handshake] = r.got;
    assert.equal(handshake!.url, HOOK);
    assert.equal(handshake!.body.type, 'verification');
    assert.equal(typeof handshake!.body.challenge, 'string');
    assert.match(handshake!.headers['webhook-id']!, /^msg_verification_/);
    assert.equal(handshake!.headers['x-mcp-subscription-id'], result.id);
    assert.equal(handshake!.headers['content-type'], 'application/json');
    assert.ok(await signedBy(host, handshake!, SECRET));

    const refresh = await subscribe({ ttlMs: null });
    assert.equal(refresh.body.result.id, result.id);
    assert.equal(r.got.length, 1, 'no second handshake');
    assert.equal(refresh.body.result.refreshBefore, new Date(host.ctx.now().getTime() + WEBHOOK_TTL.maxMs).toISOString());
    assert.deepEqual(refresh.body.result.deliveryStatus, { active: true, lastDeliveryAt: null, lastError: null });
    const short = await subscribe({ ttlMs: 1 });
    assert.equal(short.body.result.refreshBefore, new Date(host.ctx.now().getTime() + WEBHOOK_TTL.minMs).toISOString());
  });

  it('a handshake that fails is -32027 with why: a wrong echo, a non-2xx, a timeout', async () => {
    const { subscribe, r, agent } = await setup();
    r.answers.push(() => Response.json({ challenge: 'not it' }));
    let answer = await subscribe();
    assert.equal(answer.body.error.code, -32027);
    assert.deepEqual(answer.body.error.data, { reason: 'challenge_failed' });
    r.answers.push(() => new Response('no', { status: 500 }));
    answer = await subscribe();
    assert.deepEqual(answer.body.error.data, { reason: 'http_5xx' });
    r.answers.push(() => new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/' } }));
    answer = await subscribe();
    assert.deepEqual(answer.body.error.data, { reason: 'http_4xx' }, 'a redirect is not followed');
    r.answers.push(() => {
      throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    });
    answer = await subscribe();
    assert.deepEqual(answer.body.error.data, { reason: 'connection_refused' });
    assert.equal(await new McpStore(host.catalog, host.ctx.now).webhookSubscriptionOf(agent.id, FEEDBACK_EVENT), undefined, 'nothing was kept');

    // A POST that does not answer in time (a short timeout here; 5 s on the host).
    const slow = new McpWebhooks({
      catalog: host.catalog,
      config: host.mcp,
      signingKeys: host.config.signingKeys,
      events: host.events,
      now: host.ctx.now,
      timeoutMs: 30,
      deps: {
        fetch: (_url, init) =>
          new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
      },
    });
    await assert.rejects(slow.subscribe(agent, { name: FEEDBACK_EVENT, arguments: {}, url: HOOK, secret: SECRET, cursor: null }), (error: { code: number; data: unknown }) => {
      assert.equal(error.code, -32027);
      assert.deepEqual(error.data, { reason: 'timeout' });
      return true;
    });
  });

  it('refuses URLs that are not https or name a private address, by name and by what it resolves to', async () => {
    const { subscribe, r } = await setup();
    r.lookups.set('internal.example', ['10.0.0.7']);
    for (const url of ['http://hooks.example/in', 'https://127.0.0.1/in', 'https://10.1.2.3/in', 'https://[::1]/in', 'https://localhost/in', 'https://user:pw@hooks.example/in', 'https://internal.example/in']) {
      const answer = await subscribe({}, { url });
      assert.equal(answer.body.error?.code, -32602, url);
      assert.match(answer.body.error.message, /delivery\.url/);
    }
    assert.equal(r.got.length, 0, 'nothing was POSTed');
    assert.equal(webhookUrlProblem('http://127.0.0.1:9/in', true), null, 'a local app origin allows local http');
    assert.equal(await webhookAddressProblem('https://internal.example/', { lookup: async () => ['10.0.0.7'] }, false), 'resolves to a private or local address.');
    assert.equal(await webhookAddressProblem('https://gone.example/', { lookup: async () => Promise.reject(new Error('ENOTFOUND')) }, false), 'names a host that does not resolve.');
  });

  it('a comment is reserved, POSTed signed, and taken on the 2xx; reserved, it is in no poll; confirmed, it joins the log', async () => {
    const { subscribe, r, wake, state, poll, run, token, row, url } = await setup();
    const start = (await subscribe()).body.result.cursor as string | null;
    const before = (await poll(null)).body.result.cursor as string | null;
    assert.equal(start, before);
    // The first POST fails: the wake stays reserved meanwhile.
    r.answers.push(() => new Response('busy', { status: 503 }));
    const sent = await wake('r_hook', 'Make it bigger');
    assert.equal((await run()).posts, 1);
    assert.equal(await state('r_hook'), 'waiting', 'not taken before a 2xx');
    assert.deepEqual((await poll(before)).body.result.events, [], 'reserved: in no poll');
    assert.equal(await host.catalog.claimOutbox(sent.id, (await host.catalog.findAgentTokenByAccess(token))!.userId, 'link'), false, 'nor for a Link');
    // Another subscribe answers a cursor that does not pass it.
    assert.equal((await subscribe()).body.result.cursor, start);
    assert.equal((await subscribe()).body.result.deliveryStatus.lastError, 'http_5xx');
    // Before its retry is due, nothing is POSTed; after, it is, and the 2xx takes it.
    assert.equal((await run()).posts, 0);
    host.advance(WEBHOOK_RETRY_MS[0]!);
    const runResult = await run();
    assert.equal(runResult.posts, 1);
    assert.equal(runResult.next, null);
    const delivered = r.got.at(-1)!;
    assert.equal(delivered.headers['webhook-id'], r.got.at(-2)!.headers['webhook-id'], 'the same webhook-id on a retry');
    assert.match(delivered.headers['webhook-id']!, /^msg_[0-9a-f]{32}$/);
    assert.ok(await signedBy(host, delivered, SECRET));
    assert.equal(delivered.body.eventId, `fb_${sent.id}`);
    assert.equal(delivered.body.name, FEEDBACK_EVENT);
    assert.equal(delivered.body.timestamp, sent.createdAt);
    assert.deepEqual(delivered.body.data.artifact, { id: row.id, url, title: 'Deck', viewUrl: `https://app.example/a/${row.id}` });
    assert.match(delivered.body.data.text, /Make it bigger/);
    assert.ok(parseEventCursor(delivered.body.cursor));
    assert.equal(await state('r_hook'), 'taken');
    // Confirmed: in the connection's log, after the cursor it had (a poll from there replays it, no other takes it).
    const replay = await poll(before);
    assert.deepEqual(
      replay.body.result.events.map((e: { eventId: string }) => e.eventId),
      [`fb_${sent.id}`],
    );
    assert.equal(replay.body.result.cursor, delivered.body.cursor);
    const status = (await subscribe()).body.result;
    assert.equal(status.cursor, delivered.body.cursor);
    assert.deepEqual(status.deliveryStatus, { active: true, lastDeliveryAt: host.ctx.now().toISOString(), lastError: null });
  });

  it('one event at a time, in order: the next waits while one is retried', async () => {
    const { subscribe, r, wake, run } = await setup();
    await subscribe();
    const first = await wake('r_1');
    const second = await wake('r_2');
    r.answers.push(() => new Response(null, { status: 500 }));
    assert.equal((await run()).posts, 1, 'only the head was tried');
    host.advance(WEBHOOK_RETRY_MS[0]!);
    assert.equal((await run()).posts, 2);
    assert.deepEqual(
      r.got.slice(1).map((g) => g.body.eventId),
      [`fb_${first.id}`, `fb_${first.id}`, `fb_${second.id}`],
    );
  });

  it('attempts run out: the wake goes back to the outbox and the subscription is suspended until a refresh', async () => {
    const { subscribe, r, wake, state, poll, run, user } = await setup();
    const start = (await subscribe()).body.result.cursor as string | null;
    const sent = await wake('r_fail');
    for (let i = 0; i <= WEBHOOK_RETRY_MS.length; i++) {
      r.answers.push(() => new Response(null, { status: 500 }));
      assert.equal((await run()).posts, 1, `attempt ${i + 1}`);
      if (i < WEBHOOK_RETRY_MS.length) host.advance(WEBHOOK_RETRY_MS[i]!);
    }
    assert.equal(r.got.length, 1 + WEBHOOK_RETRY_MS.length + 1);
    assert.equal(await state('r_fail'), 'waiting');
    assert.ok((await host.catalog.listOutbox(user.id)).some((row) => row.id === sent.id), 'back in the outbox');
    // Suspended: nothing more is reserved; a poll takes it.
    await wake('r_after');
    assert.equal((await run()).posts, 0);
    const polled = await poll(start);
    assert.ok(polled.body.result.events.some((e: { eventId: string }) => e.eventId === `fb_${sent.id}`));
    // A refresh says so and resumes it.
    const refresh = (await subscribe()).body.result;
    assert.equal(refresh.deliveryStatus.active, false);
    assert.equal(refresh.deliveryStatus.lastError, 'http_5xx');
    assert.equal(typeof refresh.deliveryStatus.failedSince, 'string');
    const next = await wake('r_resumed');
    assert.equal((await run()).posts, 1);
    assert.equal(r.got.at(-1)!.body.eventId, `fb_${next.id}`);
  });

  it('a 410 or 413 is not retried: the wake goes back, and the subscription stays active and does not take it again', async () => {
    const { subscribe, r, wake, run, user } = await setup();
    await subscribe();
    const gone = await wake('r_410');
    r.answers.push(() => new Response(null, { status: 410 }));
    assert.equal((await run()).posts, 1);
    assert.ok((await host.catalog.listOutbox(user.id)).some((row) => row.id === gone.id));
    host.advance(WEBHOOK_RETRY_MS.at(-1)!);
    const next = await wake('r_ok');
    assert.equal((await run()).posts, 1);
    assert.deepEqual(
      r.got.slice(1).map((g) => g.body.eventId),
      [`fb_${gone.id}`, `fb_${next.id}`],
    );
    assert.equal((await subscribe()).body.result.deliveryStatus.active, true);
  });

  it('the address is checked again before each POST: a name that now resolves privately is a failed attempt', async () => {
    const { subscribe, r, wake, run, state, tokenId } = await setup();
    await subscribe();
    r.lookups.set('hooks.example', ['192.168.1.5']);
    await wake('r_private');
    assert.equal((await run()).posts, 0);
    assert.equal(r.got.length, 1, 'only the handshake');
    assert.equal(await state('r_private'), 'waiting');
    assert.equal((await new McpStore(host.catalog, host.ctx.now).webhookSubscriptionOf(tokenId, FEEDBACK_EVENT))?.lastError, 'connection_refused');
    // Subscribing to it now is refused too.
    assert.equal((await subscribe()).body.error.code, -32602);
    r.lookups.delete('hooks.example');
    host.advance(WEBHOOK_RETRY_MS[0]!);
    assert.equal((await run()).posts, 1);
    assert.equal(await state('r_private'), 'taken');
  });

  it('a new secret: both sign during the grace, then only the new one', async () => {
    const { subscribe, r, wake, run } = await setup();
    await subscribe();
    const rotated = await subscribe({}, { secret: SECRET_2 });
    assert.equal(rotated.status, 200);
    assert.equal(r.got.length, 1, 'a refresh does not verify again');
    await wake('r_rotate');
    await run();
    const during = r.got.at(-1)!;
    assert.equal(during.headers['webhook-signature']!.split(' ').length, 2);
    assert.ok(await signedBy(host, during, SECRET_2));
    assert.ok(await signedBy(host, during, SECRET));
    host.advance(WEBHOOK_SECRET_GRACE_MS + 1);
    await wake('r_rotated');
    await run();
    const later = r.got.at(-1)!;
    assert.equal(later.headers['webhook-signature']!.split(' ').length, 1);
    assert.ok(await signedBy(host, later, SECRET_2));
    assert.ok(!(await signedBy(host, later, SECRET)));
  });

  it('a cursor sends the log after it again (the same eventIds), without taking anything again', async () => {
    const { subscribe, unsubscribe, r, wake, run, poll } = await setup();
    const start = (await poll(null)).body.result.cursor as string | null;
    await subscribe();
    const one = await wake('r_a');
    const two = await wake('r_b');
    await run();
    assert.equal((await unsubscribe()).status, 200);
    const again = await subscribe({ cursor: start });
    assert.equal(again.body.result.truncated, false);
    const before = r.got.length;
    assert.equal((await run()).posts, 2);
    assert.deepEqual(
      r.got.slice(before).map((g) => g.body.eventId),
      [`fb_${one.id}`, `fb_${two.id}`],
    );
    assert.ok(r.got.slice(before).every((g) => g.headers['webhook-id'] !== r.got[1]!.headers['webhook-id']));
    // A cursor this host never wrote: from the first event, truncated.
    await unsubscribe();
    assert.equal((await subscribe({ cursor: 'not-a-cursor' })).body.result.truncated, true);
  });

  it('one subscription per connection: another URL is -32025 until the first is unsubscribed', async () => {
    const { subscribe, unsubscribe } = await setup();
    await subscribe();
    const other = await subscribe({}, { url: 'https://other.example/in' });
    assert.equal(other.body.error.code, -32025);
    assert.deepEqual(other.body.error.data, { limit: 'subscriptions', max: 1 });
    assert.equal((await unsubscribe()).body.result.resultType, 'complete');
    const missing = await unsubscribe();
    assert.equal(missing.body.error.code, -32023);
    assert.deepEqual(missing.body.error.data, { kind: 'subscription' });
    assert.equal((await subscribe({}, { url: 'https://other.example/in' })).status, 200);
  });

  it('unsubscribing gives back what was reserved and not confirmed', async () => {
    const { subscribe, unsubscribe, r, wake, run, user, state } = await setup();
    await subscribe();
    r.answers.push(() => new Response(null, { status: 500 }));
    const held = await wake('r_held');
    await run();
    assert.ok(!(await host.catalog.listOutbox(user.id)).some((row) => row.id === held.id));
    await unsubscribe();
    assert.ok((await host.catalog.listOutbox(user.id)).some((row) => row.id === held.id));
    host.advance(WEBHOOK_RETRY_MS[0]!);
    assert.equal((await run()).posts, 0);
    assert.equal(await state('r_held'), 'waiting');
  });

  it('a revoked token ends its subscription: what it held goes back, and the endpoint is sent terminated', async () => {
    const { subscribe, r, wake, run, user, tokenId } = await setup();
    const id = (await subscribe()).body.result.id as string;
    r.answers.push(() => new Response(null, { status: 500 }));
    const held = await wake('r_revoked');
    await run();
    assert.equal(await host.catalog.revokeAgentToken(tokenId), true);
    host.advance(WEBHOOK_RETRY_MS[0]!);
    assert.equal((await run()).posts, 1);
    const terminated = r.got.at(-1)!;
    assert.equal(terminated.body.type, 'terminated');
    assert.equal(terminated.body.error.code, -32024);
    assert.match(terminated.body.error.data.reason, /revoked/);
    assert.match(terminated.headers['webhook-id']!, /^msg_terminated_/);
    assert.equal(terminated.headers['x-mcp-subscription-id'], id);
    assert.ok(await signedBy(host, terminated, SECRET));
    assert.equal(await new McpStore(host.catalog, host.ctx.now).webhookSubscription(id), undefined);
    assert.ok((await host.catalog.listOutbox(user.id)).some((row) => row.id === held.id));
  });

  it('expiry: a subscription past its time is removed and delivers nothing', async () => {
    const { subscribe, r, wake, run, webhooks, user } = await setup();
    const id = (await subscribe({ ttlMs: WEBHOOK_TTL.minMs })).body.result.id as string;
    r.answers.push(() => new Response(null, { status: 500 }));
    const held = await wake('r_expiring');
    await run();
    host.advance(WEBHOOK_TTL.minMs + 1);
    assert.equal(await webhooks.purgeExpired(), 1);
    assert.equal(await new McpStore(host.catalog, host.ctx.now).webhookSubscription(id), undefined);
    assert.ok((await host.catalog.listOutbox(user.id)).some((row) => row.id === held.id));
    assert.equal((await run()).posts, 0);
    assert.equal(r.got.length, 2, 'the handshake and the one failed attempt');
  });

  it('an unsubscribe while a POST is under way: the wake is not released to another taker; the 2xx takes it once', async () => {
    const { subscribe, unsubscribe, r, wake, run, user, state } = await setup();
    await subscribe();
    const sent = await wake('r_inflight');
    let tookElsewhere: boolean | undefined;
    r.answers.push(async () => {
      assert.equal((await unsubscribe()).status, 200);
      // Meanwhile nobody else can take it.
      tookElsewhere = await host.catalog.claimOutbox(sent.id, user.id, 'link');
      return new Response(null, { status: 204 });
    });
    assert.equal((await run()).posts, 1);
    assert.equal(tookElsewhere, false);
    assert.equal(await state('r_inflight'), 'taken');
    assert.ok(!(await host.catalog.listOutbox(user.id)).some((row) => row.id === sent.id));
    const left = await host.catalog.driver.all<{ n: number }>('SELECT COUNT(*) AS n FROM mcp_event_deliveries');
    assert.equal(Number(left[0]!.n), 0);
    assert.equal((await host.catalog.driver.get<{ p: string | null }>('SELECT events_pending AS p FROM outbox WHERE id = ?', [sent.id]))?.p, null);
  });

  it('an unsubscribe while a POST is under way that then fails: the wake goes back to the outbox once, nothing stays pending', async () => {
    const { subscribe, unsubscribe, r, wake, run, user, state } = await setup();
    await subscribe();
    const sent = await wake('r_inflight_fail');
    const heard: string[] = [];
    const off = host.events.on('outbox', ({ userId }) => heard.push(userId));
    r.answers.push(async () => {
      await unsubscribe();
      return new Response(null, { status: 500 });
    });
    await run();
    off();
    assert.ok(heard.includes(user.id), 'the other takers were told');
    assert.equal(await state('r_inflight_fail'), 'waiting');
    assert.ok((await host.catalog.listOutbox(user.id)).some((row) => row.id === sent.id));
    assert.equal(await host.catalog.claimOutbox(sent.id, user.id, 'link'), true, 'one other taker gets it');
    assert.equal(Number((await host.catalog.driver.all<{ n: number }>('SELECT COUNT(*) AS n FROM mcp_event_deliveries'))[0]!.n), 0);
  });

  it('unsubscribed and subscribed again to the same URL while a POST is under way: the wake is still taken once', async () => {
    const { subscribe, unsubscribe, r, wake, run, user, state } = await setup();
    await subscribe();
    const sent = await wake('r_again');
    r.answers.push(async () => {
      await unsubscribe();
      assert.equal((await subscribe()).status, 200);
      return new Response(null, { status: 500 });
    });
    await run();
    assert.equal(await host.catalog.claimOutbox(sent.id, user.id, 'link'), false, 'still held');
    host.advance(WEBHOOK_RETRY_MS[0]!);
    await run();
    const events = r.got.filter((g) => g.body.eventId === `fb_${sent.id}`);
    assert.equal(events.length, 2, 'the failed attempt and the one that took it');
    assert.equal(await state('r_again'), 'taken');
    assert.equal((await host.catalog.driver.get<{ p: string | null }>('SELECT events_pending AS p FROM outbox WHERE id = ?', [sent.id]))?.p, null);
    assert.equal(Number((await host.catalog.driver.all<{ n: number }>('SELECT COUNT(*) AS n FROM mcp_event_deliveries'))[0]!.n), 0);
  });

  it('a delivery left by a runner that stopped, whose subscription went: given back once its lease ends, and the takers told', async () => {
    const { subscribe, r, wake, run, user, tokenId } = await setup();
    await subscribe();
    r.answers.push(() => new Response(null, { status: 500 }));
    const sent = await wake('r_orphan');
    await run();
    host.advance(WEBHOOK_RETRY_MS[0]!);
    // A runner takes the attempt and stops; meanwhile the subscription is unsubscribed.
    const store = new McpStore(host.catalog, host.ctx.now);
    const [due] = await store.dueWebhookDeliveries(10);
    assert.ok(await store.leaseWebhookDelivery(due!, new Date(host.ctx.now().getTime() + 60_000).toISOString()));
    const sub = (await store.webhookSubscriptionOf(tokenId, FEEDBACK_EVENT))!;
    await store.deleteWebhookSubscription(sub.id);
    assert.equal(await host.catalog.claimOutbox(sent.id, user.id, 'link'), false, 'held while the lease runs');
    // Nothing reserves for a subscription that is gone.
    assert.deepEqual(await store.reserveWakes(sub, [(await wake('r_other')).id], await store.nextEventsSeq(), host.ctx.now().toISOString()), []);
    host.advance(60_000);
    const heard: string[] = [];
    const off = host.events.on('outbox', ({ userId }) => heard.push(userId));
    assert.equal((await run()).posts, 0);
    off();
    assert.deepEqual(heard, [user.id]);
    assert.ok((await host.catalog.listOutbox(user.id)).some((row) => row.id === sent.id));
  });

  it('the terminated POSTs count against maxPosts, and the run says there is more', async () => {
    const one = await setup();
    await one.subscribe();
    const two = await setup();
    await two.subscribe();
    await host.catalog.revokeAgentToken(one.tokenId);
    await host.catalog.revokeAgentToken(two.tokenId);
    const webhooks = new McpWebhooks({ catalog: host.catalog, config: host.mcp, signingKeys: host.config.signingKeys, events: host.events, deps: two.r.deps, now: host.ctx.now });
    const first = await webhooks.run([one.user.id, two.user.id], { maxPosts: 1 });
    assert.deepEqual([first.posts, first.more], [1, true]);
    const second = await webhooks.run([one.user.id, two.user.id], { maxPosts: 1 });
    assert.deepEqual([second.posts, second.more], [1, false]);
    assert.deepEqual(await new McpStore(host.catalog, host.ctx.now).activeWebhookSubscriptions([one.user.id, two.user.id]), []);
  });

  it('an events/stream ends, with its result, when the access token it was opened with expires', async () => {
    const { agent } = await setup();
    const feedback = new HostFeedbackEvents({ catalog: host.catalog, agent: { ...agent, accessExpiresAt: new Date(host.ctx.now().getTime() + 80).toISOString() }, config: host.mcp, now: host.ctx.now });
    const abort = new AbortController();
    const response = await feedback.stream('s-exp', { name: FEEDBACK_EVENT, arguments: {}, cursor: null, heartbeatMs: 1000 }, { events: host.events, signal: abort.signal, heartbeat: { minMs: 50, maxMs: 5000, defaultMs: 1000 } });
    const listening = host.events.listenerCount('outbox');
    const text = await new Response(response.body).text();
    assert.match(text, /notifications\/events\/active/);
    assert.match(text, /"id":"s-exp","result":\{"resultType":"complete"/);
    assert.doesNotMatch(text, /terminated/);
    assert.equal(host.events.listenerCount('outbox'), listening - 1, 'it stopped listening');
  });

  it('an open events/stream whose token is revoked is terminated and closed', async () => {
    const { token, tokenId, wake, user } = await setup();
    const message = modern('events/stream', { name: FEEDBACK_EVENT, arguments: {}, cursor: null, heartbeatMs: 1000 });
    const response = await host.fetch('/mcp', { token, headers: modernRequestHeaders(message), body: message });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    const until = async (pattern: RegExp): Promise<void> => {
      const deadline = Date.now() + 5000;
      while (!pattern.test(text)) {
        if (Date.now() > deadline) throw new Error(`no ${pattern} in ${text}`);
        const step = await reader.read();
        if (step.done) break;
        text += decoder.decode(step.value, { stream: true });
      }
    };
    await until(/notifications\/events\/active/);
    await host.catalog.revokeAgentToken(tokenId);
    await wake('r_stream');
    host.events.emit('outbox', { userId: user.id });
    await until(/notifications\/events\/terminated[\s\S]*"result"/);
    assert.match(text, /"code":-32024/);
    assert.match(text, /revoked/);
    assert.ok((await reader.read()).done, 'the stream closed');
  });
});

describe('MCP events without webhook delivery', () => {
  let host: McpHost;
  before(async () => {
    host = await makeMcpHost({ env: { OA_MCP_EVENTS: '1' } });
  });
  after(() => host.close());

  it('events/subscribe is Unsupported and nothing is POSTed', async () => {
    const r = receiver();
    host.services.webhooks = r.deps;
    const ada = await host.person('Ada');
    const token = (await host.connect(ada.cookie)).access_token;
    const answer = await post(host, token, modern('events/subscribe', { name: FEEDBACK_EVENT, arguments: {}, delivery: { mode: 'webhook', url: HOOK, secret: SECRET } }));
    assert.equal(answer.body.error.code, -32026);
    assert.equal(r.got.length, 0);
  });
});

describe('the Node runner of webhook delivery', () => {
  let host: McpHost;
  before(async () => {
    host = await makeMcpHost({ env: { OA_MCP_EVENTS: 'poll,push,webhook' } });
  });
  after(() => host.close());

  it('a run that failed is tried again for the users it was for', async () => {
    const calls: Array<readonly string[] | 'all'> = [];
    const real = McpWebhooks.prototype.run;
    let failNext = false;
    McpWebhooks.prototype.run = async function (this: McpWebhooks, users, options) {
      calls.push(users);
      if (failNext) {
        failNext = false;
        throw new Error('the catalog is away');
      }
      return real.call(this, users, options);
    };
    const runner = startMcpWebhooks({ catalog: host.catalog, config: host.mcp, signingKeys: host.config.signingKeys, events: host.events, deps: receiver().deps, now: host.ctx.now, runRetryMs: 20 });
    try {
      await runner.idle();
      assert.deepEqual(calls, ['all']);
      failNext = true;
      host.events.emit('outbox', { userId: 'usr_wanted' });
      await runner.idle();
      await new Promise((resolve) => setTimeout(resolve, 80));
      await runner.idle();
      assert.deepEqual(calls, ['all', ['usr_wanted'], ['usr_wanted']]);
    } finally {
      McpWebhooks.prototype.run = real;
      await runner.stop();
    }
  });
});
