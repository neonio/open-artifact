/**
 * MCP revision 2026-07-28 and its Events extension on the daemon's `/mcp`: `server/discover` with no session, the
 * mirrored headers checked against the body, `events/stream` as a stream of its own that takes a page's request as it
 * comes (the page hears `via: "events"`, nothing waits, nobody is nudged), `events/poll` that sends it again from an
 * earlier cursor, and tool results that leave feedback out for a client that takes events. A request of the earlier
 * era is answered as before.
 */

import { tempDir, until } from './helpers.ts';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { MCP_EVENTS_EXTENSION, MCP_META, modernRequestHeaders, type DaemonState, type McpMessage, type McpMeta, type SessionRef } from '@openartifactsai/protocol';
import { readDaemon } from '../src/client.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';
import { FEEDBACK_EVENT } from '../src/mcp-events.ts';
import { sessionKeyOf } from '../src/store.ts';

const VERSION = '2026-07-28';
let daemon: Daemon;
let state: DaemonState;
const nudges: SessionRef[] = [];
const workspace = tempDir('open-artifacts-events-ws-');
const stops: AbortController[] = [];
let n = 0;

before(async () => {
  daemon = await startDaemon({
    port: 0,
    quiet: true,
    shellDir: tempDir('open-artifacts-shell-'),
    homeDir: tempDir('open-artifacts-no-home-'),
    mcpEventsHeartbeat: { minMs: 20, maxMs: 2000, defaultMs: 50 },
    nudge: (target) => {
      nudges.push(target);
    },
  });
  state = (await readDaemon())!;
});

after(async () => {
  for (const stop of stops) stop.abort();
  await daemon.close();
});

const sessionOf = (name: string): SessionRef => ({ harness: 'eventsapp', session: name, workspace });

/** A modern request: `_meta` names the revision and the client's capabilities (with the Events extension or not). */
function modern(method: string, params: Record<string, unknown> = {}, options: { events?: boolean; id?: number } = {}): McpMessage {
  const capabilities = options.events === false ? {} : { extensions: { [MCP_EVENTS_EXTENSION]: {} } };
  return {
    jsonrpc: '2.0',
    id: options.id ?? ++n,
    method,
    params: { ...params, _meta: { [MCP_META.protocolVersion]: VERSION, [MCP_META.clientCapabilities]: capabilities, [MCP_META.clientInfo]: { name: 'test', version: '1' } } as McpMeta },
  } as McpMessage;
}

function headersOf(session: string, message: McpMessage, extra: Record<string, string> = {}): Record<string, string> {
  return {
    authorization: `Bearer ${state.token}`,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'x-open-artifacts-harness': 'eventsapp',
    'x-open-artifacts-session': session,
    'x-open-artifacts-workspace': encodeURIComponent(workspace),
    ...modernRequestHeaders(message),
    ...extra,
  };
}

async function post(session: string, message: McpMessage, extra: Record<string, string> = {}): Promise<{ status: number; headers: Headers; body: any }> {
  const response = await fetch(`${state.url}/mcp`, { method: 'POST', headers: headersOf(session, message, extra), body: JSON.stringify(message) });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
}

/** An open `events/stream`: the frames it was sent, as they come. */
async function stream(session: string, params: Record<string, unknown>): Promise<{ frames: any[]; status: number; stop: AbortController }> {
  const message = modern('events/stream', { name: FEEDBACK_EVENT, arguments: {}, ...params });
  const stop = new AbortController();
  stops.push(stop);
  const response = await fetch(`${state.url}/mcp`, { method: 'POST', headers: headersOf(session, message), body: JSON.stringify(message), signal: stop.signal });
  const frames: any[] = [];
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  void (async () => {
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        let end: number;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
          if (data) frames.push(JSON.parse(data));
        }
      }
    } catch {
      /* aborted */
    }
  })();
  return { frames, status: response.status, stop };
}

const eventsOf = (frames: any[]) => frames.filter((f) => f.method === 'notifications/events/event').map((f) => f.params);

/** An artifact the session owns, and one request from its page. */
async function owned(owner: SessionRef): Promise<string> {
  const record = daemon.store.create({ root: join(workspace, `e-${++n}`), type: 'design', owner, title: `Events ${n}` });
  return record.id;
}

async function askFromPage(id: string, text: string): Promise<{ via: string }> {
  const response = await fetch(`${state.url}/api/open-artifacts.artifacts.ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: state.url },
    body: JSON.stringify({ id, text }),
  });
  assert.equal(response.status, 200);
  return (await response.json()) as { via: string };
}

test('server/discover: the modern revision, the Events extension, serverInfo in _meta, no Mcp-Session-Id', async () => {
  const reply = await post('discover', modern('server/discover'));
  assert.equal(reply.status, 200);
  assert.equal(reply.headers.get('mcp-session-id'), null);
  const result = reply.body.result;
  assert.equal(result.resultType, 'complete');
  assert.deepEqual(result.supportedVersions, [VERSION]);
  assert.deepEqual(result.capabilities.extensions, { [MCP_EVENTS_EXTENSION]: {} });
  assert.ok(result.capabilities.tools);
  assert.equal(typeof result.instructions, 'string');
  assert.equal(typeof result.ttlMs, 'number');
  assert.equal(result._meta[MCP_META.serverInfo].name, 'open-artifacts');
  const list = await post('discover', modern('events/list'));
  assert.equal(list.body.result.events[0].name, FEEDBACK_EVENT);
  assert.deepEqual(list.body.result.events[0].delivery, ['poll', 'push']);
});

test('the mirrored headers: a mismatch or a missing one is 400 -32020; an unknown method 404; an unknown revision -32022', async () => {
  const mismatch = await post('h', modern('tools/list'), { 'mcp-method': 'tools/call' });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.body.error.code, -32020);
  const call = modern('tools/call', { name: 'Artifact', arguments: { action: 'list' } });
  const headers = headersOf('h', call);
  delete headers['Mcp-Name'];
  const missing = await fetch(`${state.url}/mcp`, { method: 'POST', headers, body: JSON.stringify(call) });
  assert.equal(missing.status, 400);
  assert.equal(((await missing.json()) as any).error.code, -32020);
  const unknown = await post('h', modern('nothing/here'));
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.error.code, -32601);
  const future = modern('tools/list');
  (future.params!._meta as Record<string, unknown>)[MCP_META.protocolVersion] = '2099-01-01';
  const unsupported = await post('h', future);
  assert.equal(unsupported.status, 400);
  assert.equal(unsupported.body.error.code, -32022);
  assert.deepEqual(unsupported.body.error.data, { supported: [VERSION], requested: '2099-01-01' });
});

test('an open stream takes a page request as it comes: via events, taken in the ledger, nothing waits, no nudge; heartbeats; closing it ends that', async () => {
  const owner = sessionOf('streamer');
  const key = sessionKeyOf(owner)!;
  const id = await owned(owner);
  const open = await stream('streamer', { cursor: null });
  assert.equal(open.status, 200);
  await until(() => open.frames.some((f) => f.method === 'notifications/events/active'));
  assert.equal(daemon.mcpEvents.open(key), 1);
  const sent = await askFromPage(id, 'Make the title bigger');
  assert.equal(sent.via, 'events');
  const [event] = await until(() => (eventsOf(open.frames).length ? eventsOf(open.frames) : undefined));
  assert.equal(event.name, FEEDBACK_EVENT);
  assert.equal(event.data.artifact.id, id);
  assert.equal(event.data.reason, 'request');
  assert.equal(event.data.requests[0].text, 'Make the title bigger');
  assert.match(event.cursor, /^[0-9a-f]{12}:\d+$/);
  assert.equal(daemon.inbox.count(key), 0, 'nothing waits');
  await until(() => daemon.requests.of(id).some((r) => r.state === 'taken') || undefined);
  assert.equal(nudges.length, 0, 'nobody is nudged');
  assert.ok(open.frames.every((f) => f.params?._meta?.[MCP_META.subscriptionId] !== undefined));
  await until(() => open.frames.some((f) => f.method === 'notifications/events/heartbeat'));
  open.stop.abort();
  await until(() => daemon.mcpEvents.open(key) === 0 || undefined);
  assert.equal((await askFromPage(id, 'Now nobody listens')).via, 'inbox');
  assert.equal(daemon.inbox.count(key), 1);
});

test('a tool call that declares the extension leaves feedback out; one of the earlier era still has it', async () => {
  const owner = sessionOf('caller');
  const key = sessionKeyOf(owner)!;
  const id = await owned(owner);
  assert.equal((await askFromPage(id, 'Feedback for later')).via, 'inbox');
  const asEvents = await post('caller', modern('tools/call', { name: 'Artifact', arguments: { action: 'list' } }));
  assert.equal(asEvents.status, 200);
  assert.equal(asEvents.body.result.resultType, 'complete');
  assert.doesNotMatch(JSON.stringify(asEvents.body.result.content), /Feedback for later/);
  assert.equal(daemon.inbox.count(key), 1, 'it still waits, for the events');
  const legacy = await fetch(`${state.url}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${state.token}`, 'content-type': 'application/json', 'x-open-artifacts-harness': 'eventsapp', 'x-open-artifacts-session': 'caller', 'x-open-artifacts-workspace': encodeURIComponent(workspace) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'Artifact', arguments: { action: 'list' } } }),
  });
  assert.equal(legacy.headers.get('mcp-session-id'), 'open-artifacts');
  assert.match(JSON.stringify(((await legacy.json()) as any).result.content), /Feedback for later/);
  assert.equal(daemon.inbox.count(key), 0);
});

test('events/poll: a null cursor says what waits (hasMore), the next poll takes and has it, an earlier cursor has it again; another session never', async () => {
  const owner = sessionOf('poller');
  const id = await owned(owner);
  assert.equal((await askFromPage(id, 'Polled feedback')).via, 'inbox');
  const other = await post('someone-else', modern('events/poll', { name: FEEDBACK_EVENT, arguments: {}, cursor: null }));
  assert.equal(other.body.result.hasMore, false);
  const first = await post('poller', modern('events/poll', { name: FEEDBACK_EVENT, arguments: {}, cursor: null }));
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.result.events, []);
  assert.equal(first.body.result.hasMore, true);
  const second = await post('poller', modern('events/poll', { name: FEEDBACK_EVENT, arguments: {}, cursor: first.body.result.cursor }));
  assert.equal(second.body.result.events.length, 1);
  assert.equal(second.body.result.events[0].data.requests[0].text, 'Polled feedback');
  const again = await post('poller', modern('events/poll', { name: FEEDBACK_EVENT, arguments: {}, cursor: first.body.result.cursor }));
  assert.equal(again.body.result.events[0].eventId, second.body.result.events[0].eventId);
  const someone = await post('someone-else', modern('events/poll', { name: FEEDBACK_EVENT, arguments: {}, cursor: other.body.result.cursor }));
  assert.deepEqual(someone.body.result.events, []);
  const unknown = await post('poller', modern('events/poll', { name: 'nope', arguments: {}, cursor: null }));
  assert.equal(unknown.body.error.code, -32023);
  const hooks = await post('poller', modern('events/subscribe', { name: FEEDBACK_EVENT, arguments: {} }));
  assert.equal(hooks.body.error.code, -32026);
});
