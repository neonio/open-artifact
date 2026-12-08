/**
 * `serveMcp` and revision 2026-07-28 (`mcp-modern.ts`) with the Events extension (`mcp-events.ts`): each method of the
 * revision, an unsupported revision, the headers a request mirrors, and `events/list` / `events/poll` handed to the
 * endpoint with their errors. An endpoint without `modern` answers as it did before.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MCP_EVENTS_EXTENSION,
  MCP_META,
  McpEventsError,
  decodeHeaderValue,
  encodeHeaderValue,
  eventsRequest,
  mcpEventsStream,
  modernHeaderMismatch,
  modernHttpStatus,
  modernRequestHeaders,
  requestEra,
  serveMcp,
  MCP_PROTOCOL_VERSIONS,
  type McpEndpoint,
  type McpEventType,
  type McpEventsRequest,
  type McpMessage,
} from '../src/index.ts';

const FEEDBACK: McpEventType = {
  name: 'artifact.feedback',
  description: 'Feedback.',
  delivery: ['poll', 'push'],
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  payloadSchema: { type: 'object' },
};

const POLL_ONLY: McpEventType = { ...FEEDBACK, name: 'poll.only', delivery: ['poll'], inputSchema: { type: 'object', properties: { tag: { type: 'string' } } } };

function endpoint(extra: Partial<McpEndpoint> = {}): McpEndpoint & { calls: unknown[]; polls: Array<{ request: McpEventsRequest; meta: unknown }> } {
  const calls: unknown[] = [];
  const polls: Array<{ request: McpEventsRequest; meta: unknown }> = [];
  return {
    calls,
    polls,
    version: '9.9.9',
    apps: (_method, capabilities) => !!(capabilities as { extensions?: Record<string, unknown> } | undefined)?.extensions?.['io.modelcontextprotocol/ui'],
    instructions: (apps) => (apps ? 'with apps' : 'plain'),
    tools: (apps) => [{ name: 'Artifact', description: 'a', inputSchema: { type: 'object' } }, ...(apps ? [{ name: 'ShowArtifact', description: 's', inputSchema: { type: 'object' } }] : [])],
    call: async (name, args, meta) => {
      calls.push({ name, args, meta });
      return { ok: true };
    },
    resources: { list: () => [{ uri: 'ui://x' }], read: (uri) => (uri === 'ui://x' ? { uri, text: 'x' } : null) },
    modern: true,
    events: {
      list: () => [FEEDBACK, POLL_ONLY],
      poll: (request, meta) => {
        polls.push({ request, meta });
        return { events: [], cursor: 'c1', truncated: false, hasMore: false, nextPollMs: 3000 };
      },
    },
    ...extra,
  };
}

const MODERN = '2026-07-28';
const meta = (capabilities: Record<string, unknown> = {}, version = MODERN): Record<string, unknown> => ({
  [MCP_META.protocolVersion]: version,
  [MCP_META.clientCapabilities]: capabilities,
  [MCP_META.clientInfo]: { name: 'test', version: '1' },
});
const request = (method: string, params: Record<string, unknown> = {}, capabilities: Record<string, unknown> = {}, version = MODERN): McpMessage =>
  ({ jsonrpc: '2.0', id: 7, method, params: { ...params, _meta: meta(capabilities, version) } }) as McpMessage;
const result = (reply: unknown): Record<string, any> => (reply as { result: Record<string, any> }).result;
const error = (reply: unknown): { code: number; message: string; data?: any } => (reply as { error: { code: number; message: string; data?: any } }).error;

test('server/discover: revisions, capabilities with the events extension, instructions, cache fields, resultType, serverInfo', async () => {
  const answer = result(await serveMcp(request('server/discover'), endpoint()));
  assert.deepEqual(answer.supportedVersions, ['2026-07-28']);
  assert.deepEqual(answer.capabilities, { tools: {}, extensions: { [MCP_EVENTS_EXTENSION]: {} } });
  assert.equal(answer.instructions, 'plain');
  assert.equal(answer.resultType, 'complete');
  assert.equal(answer.ttlMs, 0);
  assert.equal(answer.cacheScope, 'private');
  assert.deepEqual(answer._meta, { [MCP_META.serverInfo]: { name: 'open-artifacts', version: '9.9.9' } });
  // MCP Apps from this request's own capabilities: resources, and the instructions that say so.
  const apps = result(await serveMcp(request('server/discover', {}, { extensions: { 'io.modelcontextprotocol/ui': {} } }), endpoint()));
  assert.deepEqual(apps.capabilities.resources, {});
  assert.equal(apps.instructions, 'with apps');
  // Without the extension: no events in the capabilities.
  const plain = result(await serveMcp(request('server/discover'), endpoint({ events: undefined })));
  assert.deepEqual(plain.capabilities, { tools: {} });
});

test('an unsupported revision is -32022 with the revisions served and the one asked', async () => {
  const reply = await serveMcp(request('tools/list', {}, {}, '2099-01-01'), endpoint());
  assert.deepEqual(error(reply), { code: -32022, message: 'Unsupported protocol version', data: { supported: ['2026-07-28'], requested: '2099-01-01' } });
  assert.equal(modernHttpStatus(reply as never), 400);
  // A revision of the earlier era named in _meta is served as before.
  const legacy = result(await serveMcp(request('tools/list', {}, {}, '2025-06-18'), endpoint()));
  assert.equal(legacy.resultType, undefined);
});

test('the lists and calls of revision 2026-07-28: resultType, cache fields where the schema asks, per-request capabilities', async () => {
  const e = endpoint();
  const tools = result(await serveMcp(request('tools/list'), e));
  assert.deepEqual(tools.tools.map((t: { name: string }) => t.name), ['Artifact']);
  assert.equal(tools.resultType, 'complete');
  assert.equal(tools.ttlMs, 0);
  assert.equal(tools.cacheScope, 'private');
  const withApps = result(await serveMcp(request('tools/list', {}, { extensions: { 'io.modelcontextprotocol/ui': {} } }), e));
  assert.deepEqual(withApps.tools.map((t: { name: string }) => t.name), ['Artifact', 'ShowArtifact']);
  for (const method of ['resources/list', 'resources/templates/list']) {
    const listed = result(await serveMcp(request(method), e));
    assert.equal(listed.resultType, 'complete');
    assert.equal(listed.cacheScope, 'private');
  }
  const read = result(await serveMcp(request('resources/read', { uri: 'ui://x' }), e));
  assert.equal(read.contents[0].uri, 'ui://x');
  assert.equal(read.ttlMs, 0);
  const called = result(await serveMcp(request('tools/call', { name: 'Artifact', arguments: { action: 'list' } }), e));
  assert.equal(called.resultType, 'complete');
  assert.equal(called.isError, false);
  assert.equal(called.ttlMs, undefined, 'a tool result is not cacheable');
  assert.equal((e.calls[0] as { meta: Record<string, unknown> }).meta[MCP_META.protocolVersion], MODERN, 'the call sees the request\'s _meta');
  assert.equal(result(await serveMcp(request('ping'), e)).resultType, 'complete');
  assert.equal(await serveMcp({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1, _meta: meta() } } as McpMessage, e), null);
  const unknown = await serveMcp(request('prompts/list'), e);
  assert.equal(error(unknown).code, -32601);
  assert.equal(modernHttpStatus(unknown as never), 404);
});

test('events/list and events/poll go to the endpoint; their params are checked first', async () => {
  const e = endpoint();
  const listed = result(await serveMcp(request('events/list'), e));
  assert.deepEqual(listed.events.map((t: McpEventType) => t.name), ['artifact.feedback', 'poll.only']);
  assert.equal(listed.resultType, 'complete');

  const polled = result(await serveMcp(request('events/poll', { name: 'artifact.feedback', arguments: {}, maxEvents: 5 }), e));
  assert.deepEqual(polled, { events: [], cursor: 'c1', truncated: false, hasMore: false, nextPollMs: 3000, resultType: 'complete', _meta: { [MCP_META.serverInfo]: { name: 'open-artifacts', version: '9.9.9' } } });
  // An absent cursor is null, as the extension says; the request's _meta goes along (who polls).
  assert.deepEqual(e.polls[0]!.request, { name: 'artifact.feedback', arguments: {}, cursor: null, maxEvents: 5 });
  assert.equal((e.polls[0]!.meta as Record<string, unknown>)[MCP_META.protocolVersion], MODERN);

  assert.deepEqual(error(await serveMcp(request('events/poll', { name: 'nope' }), e)), { code: -32023, message: 'No event type nope.', data: { kind: 'event' } });
  assert.equal(error(await serveMcp(request('events/poll', { name: 'artifact.feedback', arguments: { artifact: 'x' } }), e)).code, -32602);
  assert.equal(error(await serveMcp(request('events/poll', { name: 'artifact.feedback', cursor: 5 }), e)).code, -32602);
  assert.equal(error(await serveMcp(request('events/poll', { name: 'artifact.feedback', maxEvents: -1 }), e)).code, -32602);
  // A poll the endpoint refuses (no session, say).
  const refusing = endpoint({
    events: {
      list: () => [FEEDBACK],
      poll: () => {
        throw new McpEventsError(-32024, 'No session.', { reason: 'no_session' });
      },
    },
  });
  assert.deepEqual(error(await serveMcp(request('events/poll', { name: 'artifact.feedback' }), refusing)), { code: -32024, message: 'No session.', data: { reason: 'no_session' } });
  assert.equal(e.polls.length, 1, 'only the valid poll reached the endpoint');
});

test('events/stream outside its transport, and webhook delivery, are Unsupported; without the extension events/* is not found', async () => {
  const e = endpoint();
  assert.deepEqual(error(await serveMcp(request('events/stream', { name: 'artifact.feedback' }), e)).data, { feature: 'deliveryMode', value: 'push' });
  for (const method of ['events/subscribe', 'events/unsubscribe']) {
    assert.deepEqual(error(await serveMcp(request(method, { name: 'artifact.feedback' }), e)), { code: -32026, message: 'Webhook delivery is not offered.', data: { feature: 'deliveryMode', value: 'webhook' } });
  }
  const none = endpoint({ events: undefined });
  for (const method of ['events/list', 'events/poll', 'events/stream', 'events/subscribe']) assert.equal(error(await serveMcp(request(method, { name: 'x' }), none)).code, -32601, method);
});

test('without modern, and for initialize, nothing changes', async () => {
  const off = endpoint({ modern: false });
  const on = endpoint();
  // A request that names 2026-07-28 is answered as the earlier era answers it.
  assert.deepEqual(await serveMcp(request('tools/list'), off), { jsonrpc: '2.0', id: 7, result: { tools: [{ name: 'Artifact', description: 'a', inputSchema: { type: 'object' } }] } });
  assert.equal(error(await serveMcp(request('server/discover'), off)).code, -32601);
  assert.equal(error(await serveMcp(request('events/list'), off)).code, -32601);
  // initialize, and a request with no revision in _meta, are the same with modern on or off.
  const initialize: McpMessage = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } };
  assert.deepEqual(await serveMcp(initialize, on), await serveMcp(initialize, off));
  for (const method of ['tools/list', 'resources/list', 'ping', 'server/discover', 'events/list']) {
    const plain = { jsonrpc: '2.0', id: 3, method, params: {} } as McpMessage;
    assert.deepEqual(await serveMcp(plain, on), await serveMcp(plain, off), method);
  }
  const call = { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'Artifact', arguments: {} } } as McpMessage;
  assert.deepEqual(await serveMcp(call, on), await serveMcp(call, off));
});

test('requestEra: modern only for a revision in _meta that is not of the initialize era', () => {
  assert.deepEqual(requestEra(request('tools/list'), MCP_PROTOCOL_VERSIONS), { era: 'modern', version: MODERN, supported: true });
  assert.deepEqual(requestEra(request('tools/list', {}, {}, '2030-01-01'), MCP_PROTOCOL_VERSIONS), { era: 'modern', version: '2030-01-01', supported: false });
  assert.deepEqual(requestEra(request('tools/list', {}, {}, '2025-11-25'), MCP_PROTOCOL_VERSIONS), { era: 'legacy' });
  assert.deepEqual(requestEra({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, MCP_PROTOCOL_VERSIONS), { era: 'legacy' });
});

test('the mirrored headers: what a client sets, what a server checks, and the Base64 form', () => {
  const poll = request('events/poll', { name: 'artifact.feedback' });
  const headers = modernRequestHeaders(poll);
  assert.deepEqual(headers, { 'MCP-Protocol-Version': MODERN, 'Mcp-Method': 'events/poll', 'Mcp-Name': 'artifact.feedback' });
  const lower = (sent: Record<string, string>) => (name: string) => Object.entries(sent).find(([k]) => k.toLowerCase() === name)?.[1];
  assert.equal(modernHeaderMismatch(poll, lower(headers)), null);
  assert.match(modernHeaderMismatch(poll, lower({ ...headers, 'Mcp-Name': 'other' }))!, /Mcp-Name header value 'other' does not match body value 'artifact.feedback'/);
  const { 'Mcp-Name': _name, ...noName } = headers;
  assert.match(modernHeaderMismatch(poll, lower(noName))!, /Mcp-Name header is missing/);
  const { 'MCP-Protocol-Version': _v, ...noVersion } = headers;
  assert.match(modernHeaderMismatch(poll, lower(noVersion))!, /MCP-Protocol-Version header is missing/);
  assert.match(modernHeaderMismatch(poll, lower({ ...headers, 'MCP-Protocol-Version': '2025-06-18' }))!, /does not match/);
  assert.match(modernHeaderMismatch(poll, lower({ ...headers, 'Mcp-Method': 'events/stream' }))!, /Mcp-Method/);
  // A method that mirrors no name needs none; resources/read mirrors its uri.
  assert.equal(modernHeaderMismatch(request('events/list'), lower({ 'MCP-Protocol-Version': MODERN, 'Mcp-Method': 'events/list' })), null);
  assert.deepEqual(modernRequestHeaders(request('resources/read', { uri: 'ui://x' }))['Mcp-Name'], 'ui://x');

  assert.equal(encodeHeaderValue('us-west1'), 'us-west1');
  assert.equal(encodeHeaderValue('Hello, 世界'), '=?base64?SGVsbG8sIOS4lueVjA==?=');
  assert.equal(encodeHeaderValue(' padded '), '=?base64?IHBhZGRlZCA=?=');
  assert.equal(encodeHeaderValue('line1\nline2'), '=?base64?bGluZTEKbGluZTI=?=');
  assert.equal(encodeHeaderValue('=?base64?literal?='), '=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?=');
  for (const value of ['us-west1', 'Hello, 世界', ' padded ', 'line1\nline2', '=?base64?literal?=']) assert.equal(decodeHeaderValue(encodeHeaderValue(value)), value);
  assert.equal(decodeHeaderValue('=?base64?!!!?='), null);
  const named = request('tools/call', { name: '工具' });
  assert.equal(modernHeaderMismatch(named, lower(modernRequestHeaders(named))), null);
});

test('eventsRequest and the stream notifications have the shapes of the extension', () => {
  assert.deepEqual(eventsRequest({ name: 'artifact.feedback', cursor: 'a:1', maxAgeMs: 10, heartbeatMs: 5000 }, [FEEDBACK], 'push'), { name: 'artifact.feedback', arguments: {}, cursor: 'a:1', maxAgeMs: 10, heartbeatMs: 5000 });
  assert.equal(eventsRequest({ name: 'artifact.feedback', heartbeatMs: 5000 }, [FEEDBACK], 'poll').heartbeatMs, undefined, 'a poll has no heartbeat');
  assert.throws(() => eventsRequest({ name: 'poll.only' }, [POLL_ONLY], 'push'), (e: McpEventsError) => e.code === -32026 && e.data?.value === 'push');
  assert.equal(eventsRequest({ name: 'poll.only', arguments: { tag: 'x', more: 1 } }, [POLL_ONLY], 'poll').arguments.more, 1, 'a schema that allows more allows it');
  assert.throws(() => eventsRequest({}, [FEEDBACK], 'poll'), (e: McpEventsError) => e.code === -32602);

  const sub = { 'io.modelcontextprotocol/subscriptionId': 4 };
  assert.deepEqual(mcpEventsStream.active(4, 'c', false, 30000), { jsonrpc: '2.0', method: 'notifications/events/active', params: { cursor: 'c', truncated: false, heartbeatMs: 30000, _meta: sub } });
  assert.deepEqual(mcpEventsStream.event(4, { eventId: 'e', name: 'n', timestamp: 't', data: {}, cursor: 'c' }), {
    jsonrpc: '2.0',
    method: 'notifications/events/event',
    params: { eventId: 'e', name: 'n', timestamp: 't', data: {}, cursor: 'c', _meta: sub },
  });
  assert.deepEqual(mcpEventsStream.heartbeat(4, 'c'), { jsonrpc: '2.0', method: 'notifications/events/heartbeat', params: { cursor: 'c', _meta: sub } });
  assert.deepEqual(mcpEventsStream.terminated(4, -32024, 'Forbidden', { reason: 'r' }), { jsonrpc: '2.0', method: 'notifications/events/terminated', params: { error: { code: -32024, message: 'Forbidden', data: { reason: 'r' } }, _meta: sub } });
  assert.deepEqual(mcpEventsStream.result(4), { jsonrpc: '2.0', id: 4, result: { resultType: 'complete', _meta: sub } });
});
