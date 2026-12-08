/**
 * Feedback as MCP events on the host's `/mcp` (`src/core/mcp/events.ts`, revision 2026-07-28 behind `OA_MCP_EVENTS`):
 * off, `/mcp` answers as before; on, `server/discover` and `events/list` offer `artifact.feedback`, the request headers
 * are checked, and `events/poll` and `events/stream` take a connection's wakes from the outbox once, as events, which a
 * client that comes back with an earlier cursor is sent again with the same `eventId`. Two connections of one person
 * (A and B): only the one that touched the artifact gets its feedback. A wake taken as an event reaches no Link and no
 * tool call; one a tool call or a Link took is no event.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { FEEDBACK_EVENT, MCP_EVENTS_EXTENSION, MCP_META, modernRequestHeaders, type McpMessage } from '@openartifactsai/protocol';
import { parseMcpConfig } from '../src/core/mcp/config.ts';
import { HOST_EVENT_NEXT_POLL_MS, parseEventCursor } from '../src/core/mcp/events.ts';
import { isEventStreamRequest } from '../src/core/mcp/routes.ts';
import type { ArtifactRow, UserRecord } from '../src/core/types.ts';
import { makeMcpHost, type McpHost } from './mcp-fixture.ts';

const VERSION = '2026-07-28';
const EVENTS_CAPS = { extensions: { [MCP_EVENTS_EXTENSION]: {} } };

let nextId = 1;

/** A request of revision 2026-07-28 (the client declares the Events extension unless `caps` says otherwise). */
function modern(method: string, params: Record<string, unknown> = {}, caps: Record<string, unknown> = EVENTS_CAPS): McpMessage {
  return {
    jsonrpc: '2.0',
    id: nextId++,
    method,
    params: { ...params, _meta: { [MCP_META.protocolVersion]: VERSION, [MCP_META.clientCapabilities]: caps, [MCP_META.clientInfo]: { name: 'test', version: '1' } } },
  } as McpMessage;
}

/** POSTs a modern request with its headers; the parsed answer. */
async function post(host: McpHost, token: string, message: McpMessage, headers: Record<string, string> = modernRequestHeaders(message)): Promise<{ status: number; body: Record<string, any>; response: Response }> {
  const response = await host.fetch('/mcp', { token, headers, body: message });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : {}, response };
}

const poll = (host: McpHost, token: string, cursor: string | null, extra: Record<string, unknown> = {}) =>
  post(host, token, modern('events/poll', { name: FEEDBACK_EVENT, arguments: {}, cursor, ...extra }));

/** A tool call; its result (the JSON of the first text) with any messages after it. */
async function tool(host: McpHost, token: string, name: string, args: Record<string, unknown>, caps: Record<string, unknown> = EVENTS_CAPS): Promise<Record<string, any>> {
  const { status, body } = await post(host, token, modern('tools/call', { name, arguments: args }, caps));
  assert.equal(status, 200, JSON.stringify(body));
  const content = body.result.content as Array<{ text: string }>;
  return { ...JSON.parse(content[0]!.text), messages: content.slice(1).map((c) => c.text) };
}

/** Reads an event stream's `data:` frames as they come. */
function frames(response: Response): { next(timeoutMs?: number): Promise<Record<string, any>>; all: Array<Record<string, any>> } {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const all: Array<Record<string, any>> = [];
  let buffer = '';
  const queue: Array<Record<string, any>> = [];
  return {
    all,
    async next(timeoutMs = 5000) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        if (queue.length) return queue.shift()!;
        const left = deadline - Date.now();
        if (left <= 0) throw new Error(`no frame within ${timeoutMs} ms; had ${JSON.stringify(all)}`);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const step = await Promise.race([reader.read(), new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), left)))]);
        clearTimeout(timer);
        if (step === null) continue;
        if (step.done) throw new Error(`the stream ended; had ${JSON.stringify(all)}`);
        buffer += decoder.decode(step.value, { stream: true });
        let end: number;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const data = frame
            .split('\n')
            .filter((line) => line.startsWith('data: '))
            .map((line) => line.slice(6))
            .join('\n');
          if (!data) continue;
          const message = JSON.parse(data) as Record<string, any>;
          all.push(message);
          queue.push(message);
        }
      }
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

describe('MCP events on the host: off', () => {
  let host: McpHost;
  let token: string;

  before(async () => {
    host = await makeMcpHost();
    const ada = await host.person('Ada');
    token = (await host.connect(ada.cookie)).access_token;
  });
  after(() => host.close());

  it('answers as before: revision 2026-07-28 is not served, and no events are offered', async () => {
    assert.equal(host.mcp.events, undefined);
    const header = await host.rpc(token, 'tools/list', undefined, { 'mcp-protocol-version': VERSION });
    assert.equal(header.status, 400);
    assert.equal((header.body.error as { code: number }).code, -32600);
    assert.match(String((header.body.error as { message: string }).message), /start with initialize/);
    // A modern body is an `initialize`-era request with unknown fields: server/discover and events/* do not exist.
    for (const method of ['server/discover', 'events/list', 'events/poll']) {
      const { status, body } = await host.rpc(token, method, modern(method).params);
      assert.equal(status, 200);
      assert.equal((body.error as { code: number } | undefined)?.code, -32601, method);
    }
    const listed = await host.rpc(token, 'tools/list', modern('tools/list').params);
    assert.equal((listed.body.result as Record<string, unknown>).resultType, undefined);
    const preflight = await host.fetch('/mcp', { method: 'OPTIONS', origin: 'https://app.example' });
    assert.equal(preflight.headers.get('access-control-allow-headers'), 'authorization, content-type, mcp-protocol-version, mcp-session-id, last-event-id');
  });

  it('reads OA_MCP_EVENTS: 1, a list of modes, or off; a mode it does not offer is refused', () => {
    const app = { appOrigin: 'https://app.example' };
    assert.deepEqual(parseMcpConfig({ OA_MCP_EVENTS: '1' }, app).events, { delivery: ['poll', 'push'] });
    assert.deepEqual(parseMcpConfig({ OA_MCP_EVENTS: 'poll' }, app).events, { delivery: ['poll'] });
    assert.deepEqual(parseMcpConfig({ OA_MCP_EVENTS: ' push , poll ' }, app).events, { delivery: ['push', 'poll'] });
    assert.equal(parseMcpConfig({ OA_MCP_EVENTS: '0' }, app).events, undefined);
    assert.equal(parseMcpConfig({}, app).events, undefined);
    assert.deepEqual(parseMcpConfig({ OA_MCP_EVENTS: 'poll,webhook' }, app).events, { delivery: ['poll', 'webhook'] });
    assert.deepEqual(parseMcpConfig({ OA_MCP_EVENTS: 'webhook' }, app).events, { delivery: ['webhook'] });
    assert.throws(() => parseMcpConfig({ OA_MCP_EVENTS: 'poll,sms' }, app), /OA_MCP_EVENTS/);
  });

  it('tells an event stream by its Mcp-Method header, and only with events on', () => {
    const app = { appOrigin: 'https://app.example' };
    const on = parseMcpConfig({ OA_MCP_EVENTS: '1' }, app);
    const off = parseMcpConfig({}, app);
    const request = (method: string, headers: Record<string, string>, path = '/mcp') => new Request(`https://app.example${path}`, { method, headers, ...(method === 'POST' ? { body: '{}' } : {}) });
    assert.equal(isEventStreamRequest(request('POST', { 'mcp-method': 'events/stream' }), on), true);
    assert.equal(isEventStreamRequest(request('POST', { 'mcp-method': 'events/stream' }), off), false);
    assert.equal(isEventStreamRequest(request('POST', { 'mcp-method': 'events/poll' }), on), false);
    assert.equal(isEventStreamRequest(request('POST', {}), on), false);
    assert.equal(isEventStreamRequest(request('GET', { 'mcp-method': 'events/stream' }), on), false);
    assert.equal(isEventStreamRequest(request('POST', { 'mcp-method': 'events/stream' }, '/mcp/x'), on), false);
  });
});

describe('MCP events on the host: on', () => {
  let host: McpHost;
  let ada: UserRecord;
  let tokenA: string;
  let tokenB: string;
  let readOnly: string;
  let row: ArtifactRow;
  let url: string;
  const thread = { id: 'th_1', where: 'Slide 3, heading', messages: [{ from: 'user', text: 'Make it bigger' }] };

  before(async () => {
    host = await makeMcpHost({ env: { OA_MCP_EVENTS: '1' }, waitCapMs: 300, eventHeartbeat: { minMs: 50, maxMs: 1000, defaultMs: 200 } });
    const person = await host.person('Ada');
    ada = person.user;
    tokenA = (await host.connect(person.cookie)).access_token;
    tokenB = (await host.connect(person.cookie)).access_token;
    readOnly = (await host.connect(person.cookie, { scope: 'artifacts.read' })).access_token;
    row = await host.artifact(ada, { 'project/board.json': '{"title":"Deck"}' }, { title: 'Deck' });
    url = `open-artifacts://artifact/${row.id}`;
    // A reads the artifact; B never touches it.
    const read = await tool(host, tokenA, 'Artifact', { action: 'read', url });
    assert.equal(read.url, url);
  });
  after(() => host.close());

  const wake = (payload: Record<string, unknown> = { threads: [thread] }, artifactId = row.id) => host.catalog.appendOutbox({ artifactId, toUser: ada.id, kind: 'wake', payload });
  /** Drains what waits for a connection (so each test starts from nothing). */
  const drain = async (token: string): Promise<string> => {
    let cursor = (await poll(host, token, null)).body.result.cursor as string;
    for (;;) {
      const next = (await poll(host, token, cursor)).body.result;
      cursor = next.cursor;
      if (!next.hasMore) return cursor;
    }
  };

  it('server/discover offers the extension; events/list lists artifact.feedback with no session and no folder', async () => {
    const discover = await post(host, tokenA, modern('server/discover'));
    assert.equal(discover.status, 200);
    assert.deepEqual(discover.body.result.supportedVersions, [VERSION]);
    assert.deepEqual(discover.body.result.capabilities.extensions, { [MCP_EVENTS_EXTENSION]: {} });
    assert.equal(discover.body.result.resultType, 'complete');
    assert.equal(discover.response.headers.get('mcp-session-id'), null);
    const list = await post(host, tokenA, modern('events/list'));
    const [type] = list.body.result.events;
    assert.equal(type.name, FEEDBACK_EVENT);
    assert.deepEqual(type.delivery, ['poll', 'push']);
    assert.ok(!('session' in type.payloadSchema.properties));
    assert.ok(!('root' in type.payloadSchema.properties.artifact.properties));
    assert.ok(!type.payloadSchema.required.includes('session'));
    // The legacy era still works on the same endpoint.
    const legacy = await host.rpc(tokenA, 'tools/list');
    assert.equal(legacy.status, 200);
    assert.equal((legacy.body.result as Record<string, unknown>).resultType, undefined);
    const preflight = await host.fetch('/mcp', { method: 'OPTIONS', origin: 'https://app.example' });
    assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /mcp-method, mcp-name$/);
  });

  it('checks the headers: a mismatch is 400 -32020, an unknown revision 400 -32022, an unknown method 404', async () => {
    const message = modern('events/poll', { name: FEEDBACK_EVENT, arguments: {}, cursor: null });
    const wrongName = await post(host, tokenA, message, { ...modernRequestHeaders(message), 'mcp-name': 'other' });
    assert.equal(wrongName.status, 400);
    assert.equal(wrongName.body.error.code, -32020);
    const { 'Mcp-Method': _method, ...noMethod } = modernRequestHeaders(message);
    assert.equal((await post(host, tokenA, message, noMethod)).body.error.code, -32020);
    const unknown = await host.rpc(tokenA, 'tools/list', undefined, { 'mcp-protocol-version': '2099-01-01' });
    assert.equal(unknown.status, 400);
    assert.equal((unknown.body.error as { code: number }).code, -32022);
    assert.deepEqual((unknown.body.error as { data: { supported: string[] } }).data.supported.slice(0, 2), [VERSION, '2025-11-25']);
    // The header names 2026-07-28 and the body names no revision.
    const legacyBody = await host.rpc(tokenA, 'tools/list', undefined, { 'mcp-protocol-version': VERSION });
    assert.equal(legacyBody.status, 400);
    assert.equal((legacyBody.body.error as { code: number }).code, -32020);
    const missing = await post(host, tokenA, modern('no/such'));
    assert.equal(missing.status, 404);
  });

  it('A takes a wake on an artifact it read; B gets nothing; a replay sends the same eventId; nothing else gets it', async () => {
    const startA = await drain(tokenA);
    const startB = await drain(tokenB);
    const sent = await wake();
    // B never touched the artifact.
    const b = await poll(host, tokenB, startB);
    assert.deepEqual(b.body.result.events, []);
    assert.equal(b.body.result.hasMore, false);
    // "From now": nothing taken, but A is told something waits.
    const now = await poll(host, tokenA, null);
    assert.deepEqual(now.body.result.events, []);
    assert.equal(now.body.result.hasMore, true);
    assert.equal(now.body.result.cursor, startA);
    assert.equal(now.body.result.nextPollMs, HOST_EVENT_NEXT_POLL_MS);
    assert.equal((await host.catalog.requestsOf(row.id)).find((r) => r.id === 'th_1')?.state, 'waiting');
    const got = await poll(host, tokenA, now.body.result.cursor);
    assert.equal(got.status, 200);
    const [event] = got.body.result.events;
    assert.equal(got.body.result.events.length, 1);
    assert.equal(event.eventId, `fb_${sent.id}`);
    assert.equal(event.name, FEEDBACK_EVENT);
    assert.equal(event.timestamp, sent.createdAt);
    assert.equal(event.cursor, undefined, 'a poll answers one cursor for the batch');
    assert.deepEqual(event.data.artifact, { id: row.id, url, title: 'Deck', viewUrl: `https://app.example/a/${row.id}` });
    assert.equal(event.data.session, undefined);
    assert.equal(event.data.reason, 'comment');
    assert.deepEqual(event.data.from, { kind: 'owner' });
    assert.deepEqual(event.data.threads, [{ id: 'th_1', where: 'Slide 3, heading', text: 'Make it bigger' }]);
    assert.match(event.data.text, /Make it bigger/);
    assert.match(event.data.summary, /^Comment on "Deck": Make it bigger/);
    assert.equal(got.body.result.truncated, false);
    const cursor = got.body.result.cursor as string;
    assert.ok(parseEventCursor(cursor));
    // Taken: the page says so, and no Link, tool call or other connection gets it.
    assert.equal((await host.catalog.requestsOf(row.id)).find((r) => r.id === 'th_1')?.state, 'taken');
    assert.equal(await host.catalog.claimOutbox(sent.id, ada.id, 'link'), false);
    assert.ok(!(await host.catalog.listOutbox(ada.id)).some((r) => r.id === sent.id));
    assert.deepEqual((await tool(host, tokenB, 'Artifact', { action: 'read', url }, {})).messages, []);
    assert.deepEqual((await poll(host, tokenB, startB)).body.result.events, []);
    // The same cursor again: nothing new. The earlier cursor: the same event again.
    assert.deepEqual((await poll(host, tokenA, cursor)).body.result.events, []);
    const again = await poll(host, tokenA, now.body.result.cursor);
    assert.deepEqual(
      again.body.result.events.map((e: { eventId: string }) => e.eventId),
      [event.eventId],
    );
    assert.equal(again.body.result.cursor, cursor);
    // A cursor this host never wrote: from the connection's first event, truncated.
    const bad = await poll(host, tokenA, 'not-a-cursor');
    assert.equal(bad.body.result.truncated, true);
    assert.ok(bad.body.result.events.some((e: { eventId: string }) => e.eventId === event.eventId));
    assert.equal((await poll(host, tokenA, '999999.1')).body.result.truncated, true, 'past the last claim');
  });

  it('a wake a tool call or a Link took is no event; a client declaring the extension leaves feedback in the outbox', async () => {
    const cursor = await drain(tokenA);
    const first = await wake({ requests: [{ id: 'r_tool', text: 'Add a legend' }] });
    // A tool call that does not declare the extension takes it, as before.
    const read = await tool(host, tokenA, 'Artifact', { action: 'read', url }, {});
    assert.equal(read.messages.length, 1);
    assert.match(read.messages[0], /Add a legend/);
    assert.deepEqual((await poll(host, tokenA, cursor)).body.result.events, []);
    // A Link took the next one.
    const linked = await wake({ requests: [{ id: 'r_link', text: 'Linked' }] });
    assert.equal(await host.catalog.claimOutbox(linked.id, ada.id, 'link'), true);
    assert.deepEqual((await poll(host, tokenA, cursor)).body.result.events, []);
    // A client that declares the extension: its call carries no feedback, its streams are told, the poll takes it.
    const third = await wake({ requests: [{ id: 'r_event', text: 'As an event' }] });
    const heard: string[] = [];
    const off = host.events.on('outbox', ({ userId }) => heard.push(userId));
    const declared = await tool(host, tokenA, 'Artifact', { action: 'read', url });
    off();
    assert.deepEqual(declared.messages, []);
    assert.deepEqual(heard, [ada.id]);
    const taken = await poll(host, tokenA, cursor);
    assert.deepEqual(
      taken.body.result.events.map((e: { eventId: string }) => e.eventId),
      [`fb_${third.id}`],
    );
    assert.equal(taken.body.result.events[0].data.reason, 'request');
    assert.notEqual(first.id, third.id);
  });

  it('maxAgeMs leaves older wakes for the other ways; maxEvents pages with hasMore', async () => {
    const cursor = await drain(tokenA);
    const old = await wake({ requests: [{ id: 'r_old', text: 'Old' }] });
    host.advance(60_000);
    const young = await wake({ requests: [{ id: 'r_young', text: 'Young' }] });
    const got = await poll(host, tokenA, cursor, { maxAgeMs: 30_000 });
    assert.deepEqual(
      got.body.result.events.map((e: { eventId: string }) => e.eventId),
      [`fb_${young.id}`],
    );
    // The old one still waits: the tool call of a client without the extension takes it.
    assert.match((await tool(host, tokenA, 'Artifact', { action: 'read', url }, {})).messages.join('\n'), /Old/);
    assert.equal(await host.catalog.claimOutbox(old.id, ada.id, 'link'), false);
    // A replay from before both, later, with maxAgeMs: what is older than the floor is left out, and the answer says so.
    host.advance(10_000);
    const replay = await poll(host, tokenA, cursor, { maxAgeMs: 1_000 });
    assert.equal(replay.body.result.truncated, true);
    assert.deepEqual(replay.body.result.events, []);

    const start = await drain(tokenA);
    const many = [];
    for (let i = 0; i < 3; i++) many.push(await wake({ requests: [{ id: `r_many${i}`, text: `Many ${i}` }] }));
    const page1 = await poll(host, tokenA, start, { maxEvents: 2 });
    assert.equal(page1.body.result.events.length, 2);
    assert.equal(page1.body.result.hasMore, true);
    const page2 = await poll(host, tokenA, page1.body.result.cursor, { maxEvents: 2 });
    assert.deepEqual(
      [...page1.body.result.events, ...page2.body.result.events].map((e: { eventId: string }) => e.eventId),
      many.map((m) => `fb_${m.id}`),
    );
    assert.equal(page2.body.result.hasMore, false);
  });

  it('a wake on an artifact the connection read later is taken then, after the ones it took before', async () => {
    const cursor = await drain(tokenA);
    const other = await host.artifact(ada, { 'project/board.json': '{}' }, { title: 'Later' });
    const early = await wake({ requests: [{ id: 'r_early', text: 'Early' }] }, other.id);
    const mine = await wake({ requests: [{ id: 'r_mine', text: 'Mine' }] });
    const first = await poll(host, tokenA, cursor);
    assert.deepEqual(
      first.body.result.events.map((e: { eventId: string }) => e.eventId),
      [`fb_${mine.id}`],
    );
    await tool(host, tokenA, 'Artifact', { action: 'read', url: `open-artifacts://artifact/${other.id}` });
    const second = await poll(host, tokenA, first.body.result.cursor);
    assert.deepEqual(
      second.body.result.events.map((e: { eventId: string }) => e.eventId),
      [`fb_${early.id}`],
    );
    // A replay from before both keeps the order they were taken in, not that of their ids.
    const replay = await poll(host, tokenA, cursor);
    assert.deepEqual(
      replay.body.result.events.map((e: { eventId: string }) => e.eventId),
      [`fb_${mine.id}`, `fb_${early.id}`],
    );
  });

  it('a collaborator\'s request says so in from', async () => {
    const cursor = await drain(tokenA);
    await wake({ requests: [{ id: 'r_collab', text: 'From Bo' }], from: { name: 'Bo', role: 'editor' } });
    const got = await poll(host, tokenA, cursor);
    assert.deepEqual(got.body.result.events[0].data.from, { kind: 'collaborator', name: 'Bo', role: 'editor' });
  });

  it('a connection without the comments scope is Forbidden', async () => {
    const refused = await post(host, readOnly, modern('events/poll', { name: FEEDBACK_EVENT, arguments: {}, cursor: null }));
    assert.equal(refused.status, 200);
    assert.equal(refused.body.error.code, -32024);
    const stream = await post(host, readOnly, modern('events/stream', { name: FEEDBACK_EVENT, arguments: {}, cursor: null }));
    assert.equal(stream.body.error.code, -32024);
    assert.equal(stream.response.headers.get('content-type'), 'application/json; charset=utf-8');
  });

  it('a creation is a touch: feedback on an artifact A made reaches A', async () => {
    const cursor = await drain(tokenA);
    const created = await tool(host, tokenA, 'Artifact', { action: 'publish', type_url: 'open-artifacts://type/whiteboard', title: 'Made' });
    const id = String(created.url).replace('open-artifacts://artifact/', '');
    const sent = await wake({ requests: [{ id: 'r_made', text: 'On the new one' }] }, id);
    assert.deepEqual(
      (await poll(host, tokenA, cursor)).body.result.events.map((e: { eventId: string }) => e.eventId),
      [`fb_${sent.id}`],
    );
  });

  it('events/stream: active, what waited, each new wake as it comes, a heartbeat, and nothing after the client left', async () => {
    const cursor = await drain(tokenA);
    const waited = await wake({ requests: [{ id: 'r_waited', text: 'Waited' }] });
    const abort = new AbortController();
    const message = modern('events/stream', { name: FEEDBACK_EVENT, arguments: {}, cursor: null, heartbeatMs: 100 });
    const response = await host.fetch('/mcp', { token: tokenA, headers: modernRequestHeaders(message), body: message, signal: abort.signal });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/event-stream');
    const stream = frames(response);
    const active = await stream.next();
    assert.equal(active.method, 'notifications/events/active');
    assert.deepEqual(active.params, { cursor, truncated: false, heartbeatMs: 100, _meta: { [MCP_META.subscriptionId]: message.id } });
    const first = await stream.next();
    assert.equal(first.method, 'notifications/events/event');
    assert.equal(first.params.eventId, `fb_${waited.id}`);
    assert.ok(parseEventCursor(first.params.cursor));
    assert.equal(first.params._meta[MCP_META.subscriptionId], message.id);
    // A new wake: the outbox event wakes the stream.
    const later = await wake({ requests: [{ id: 'r_later', text: 'Later' }] });
    host.events.emit('outbox', { userId: ada.id });
    const second = await stream.next();
    assert.equal(second.params.eventId, `fb_${later.id}`);
    // Someone else's outbox event takes nothing; the next quiet stretch is a heartbeat with where the stream stands.
    host.events.emit('outbox', { userId: 'someone-else' });
    const beat = await stream.next();
    assert.equal(beat.method, 'notifications/events/heartbeat');
    assert.equal(beat.params.cursor, second.params.cursor);
    // A stream from the earlier cursor sends both again, with the same ids.
    const replayMessage = modern('events/stream', { name: FEEDBACK_EVENT, arguments: {}, cursor });
    const replayAbort = new AbortController();
    const replay = frames(await host.fetch('/mcp', { token: tokenA, headers: modernRequestHeaders(replayMessage), body: replayMessage, signal: replayAbort.signal }));
    assert.equal((await replay.next()).method, 'notifications/events/active');
    assert.deepEqual([(await replay.next()).params.eventId, (await replay.next()).params.eventId], [`fb_${waited.id}`, `fb_${later.id}`]);
    replayAbort.abort();
    // The client leaves: the stream stops listening, and a wake after it waits for the next one.
    const listening = host.events.listenerCount('outbox');
    abort.abort();
    await settle();
    assert.equal(host.events.listenerCount('outbox'), listening - 1);
    const after = await wake({ requests: [{ id: 'r_after', text: 'After' }] });
    host.events.emit('outbox', { userId: ada.id });
    await settle();
    assert.equal(await host.catalog.claimOutbox(after.id, ada.id, 'mcp'), true, 'nobody took it');
  });

  it('events/stream in a batch is Unsupported; an event stream with no id or a bad cursor', async () => {
    const message = modern('events/stream', { name: FEEDBACK_EVENT, arguments: {}, cursor: null });
    const batch = await host.fetch('/mcp', { token: tokenA, body: [message] });
    const [answer] = (await batch.json()) as Array<{ error: { code: number } }>;
    assert.equal(answer!.error.code, -32026);
    const bad = modern('events/stream', { name: FEEDBACK_EVENT, arguments: {}, cursor: 'nope', heartbeatMs: 100 });
    const abort = new AbortController();
    const stream = frames(await host.fetch('/mcp', { token: tokenA, headers: modernRequestHeaders(bad), body: bad, signal: abort.signal }));
    const active = await stream.next();
    assert.equal(active.params.truncated, true);
    abort.abort();
    const unknown = await post(host, tokenA, modern('events/stream', { name: 'no.such', arguments: {}, cursor: null }));
    assert.equal(unknown.body.error.code, -32023);
  });
});
