/**
 * Webhook delivery in the Events extension (`mcp-events.ts`): the Standard Webhooks signature (its published vector),
 * the receiver's check, the secret's form, the params of `events/subscribe` and `events/unsubscribe`, and `serveMcp`
 * handing them to an endpoint that offers webhooks (one that does not still answers `-32026`).
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MCP_META,
  McpEventsError,
  canonicalJson,
  constantTimeEqual,
  mcpWebhookEnvelope,
  serveMcp,
  signWebhook,
  verifyWebhook,
  webhookMessageId,
  webhookSecretBytes,
  webhookSubscribeRequest,
  webhookUnsubscribeRequest,
  type McpEndpoint,
  type McpEventType,
  type McpMessage,
  type McpWebhookSubscribeRequest,
  type McpWebhookUnsubscribeRequest,
} from '../src/index.ts';

const VECTOR = {
  secret: 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
  id: 'msg_p5jXN8AQM9LWM0D4loKWxJek',
  timestamp: 1614265330,
  body: '{"test": 2432232314}',
  signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
};
const SECRET = `whsec_${Buffer.alloc(32, 7).toString('base64')}`;

const FEEDBACK: McpEventType = {
  name: 'artifact.feedback',
  description: 'Feedback.',
  delivery: ['poll', 'push', 'webhook'],
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  payloadSchema: { type: 'object' },
};
const POLL_ONLY: McpEventType = { ...FEEDBACK, name: 'poll.only', delivery: ['poll'] };

test('signWebhook matches the Standard Webhooks vector; several secrets sign space separated', async () => {
  assert.equal(await signWebhook(VECTOR.secret, VECTOR.id, VECTOR.timestamp, VECTOR.body), VECTOR.signature);
  const both = await signWebhook([SECRET, VECTOR.secret], VECTOR.id, VECTOR.timestamp, VECTOR.body);
  const parts = both.split(' ');
  assert.equal(parts.length, 2);
  assert.equal(parts[1], VECTOR.signature);
  await assert.rejects(signWebhook('whsec_short', 'id', 1, ''), /secret/);
});

test('verifyWebhook: a matching signature within the tolerance; any of several; not a changed body, id or an old timestamp', async () => {
  const headers = { id: VECTOR.id, timestamp: String(VECTOR.timestamp), signature: VECTOR.signature };
  const nowSec = VECTOR.timestamp + 10;
  assert.equal(await verifyWebhook(VECTOR.secret, headers, VECTOR.body, { nowSec }), true);
  assert.equal(await verifyWebhook(VECTOR.secret, { ...headers, signature: `v1,AAAA ${VECTOR.signature}` }, VECTOR.body, { nowSec }), true);
  assert.equal(await verifyWebhook(VECTOR.secret, headers, '{"test": 1}', { nowSec }), false);
  assert.equal(await verifyWebhook(VECTOR.secret, { ...headers, id: 'msg_other' }, VECTOR.body, { nowSec }), false);
  assert.equal(await verifyWebhook(SECRET, headers, VECTOR.body, { nowSec }), false);
  assert.equal(await verifyWebhook(VECTOR.secret, headers, VECTOR.body, { nowSec: VECTOR.timestamp + 301 }), false);
  assert.equal(await verifyWebhook(VECTOR.secret, { ...headers, timestamp: '1e9' }, VECTOR.body, { nowSec }), false);
});

test('webhookSecretBytes: whsec_ and the base64 of 24 to 64 bytes', () => {
  assert.equal(webhookSecretBytes(SECRET)?.length, 32);
  assert.equal(webhookSecretBytes(VECTOR.secret)?.length, 24);
  assert.equal(webhookSecretBytes(`whsec_${Buffer.alloc(64, 1).toString('base64')}`)?.length, 64);
  for (const bad of [undefined, 42, '', 'whsec_', SECRET.slice('whsec_'.length), `whsec_${Buffer.alloc(23).toString('base64')}`, `whsec_${Buffer.alloc(65).toString('base64')}`, 'whsec_not base64!']) {
    assert.equal(webhookSecretBytes(bad), null, String(bad));
  }
});

test('the small helpers: canonicalJson sorts keys, constantTimeEqual, message ids, the envelopes', () => {
  assert.equal(canonicalJson({ b: 1, a: [{ d: 2, c: null }], e: undefined }), '{"a":[{"c":null,"d":2}],"b":1}');
  assert.equal(constantTimeEqual('abc', 'abc'), true);
  assert.equal(constantTimeEqual('abc', 'abd'), false);
  assert.equal(constantTimeEqual('abc', 'abcd'), false);
  assert.match(webhookMessageId(), /^msg_[A-Za-z0-9_-]{24}$/);
  assert.match(webhookMessageId('verification'), /^msg_verification_[A-Za-z0-9_-]{24}$/);
  assert.notEqual(webhookMessageId(), webhookMessageId());
  assert.deepEqual(mcpWebhookEnvelope.verification('c'), { type: 'verification', challenge: 'c' });
  assert.deepEqual(mcpWebhookEnvelope.gap('1.2'), { type: 'gap', cursor: '1.2' });
  assert.deepEqual(mcpWebhookEnvelope.terminated(-32024, 'Forbidden', { reason: 'x' }), { type: 'terminated', error: { code: -32024, message: 'Forbidden', data: { reason: 'x' } } });
});

test('webhookSubscribeRequest and webhookUnsubscribeRequest check the params against the types offered', () => {
  const types = [FEEDBACK, POLL_ONLY];
  const delivery = { mode: 'webhook', url: 'https://hooks.example/in', secret: SECRET };
  assert.deepEqual(webhookSubscribeRequest({ name: 'artifact.feedback', delivery }, types), { name: 'artifact.feedback', arguments: {}, url: delivery.url, secret: SECRET, cursor: null });
  assert.deepEqual(webhookSubscribeRequest({ name: 'artifact.feedback', delivery, cursor: '3.4', maxAgeMs: 1000, ttlMs: null }, types), {
    name: 'artifact.feedback',
    arguments: {},
    url: delivery.url,
    secret: SECRET,
    cursor: '3.4',
    maxAgeMs: 1000,
    ttlMs: null,
  });
  assert.equal(webhookSubscribeRequest({ name: 'artifact.feedback', delivery, ttlMs: 120_000 }, types).ttlMs, 120_000);
  const code = (fn: () => unknown): number => {
    try {
      fn();
    } catch (error) {
      return (error as McpEventsError).code;
    }
    return 0;
  };
  assert.equal(code(() => webhookSubscribeRequest({ name: 'nope', delivery }, types)), -32023);
  assert.equal(code(() => webhookSubscribeRequest({ name: 'poll.only', delivery }, types)), -32026);
  assert.equal(code(() => webhookSubscribeRequest({ name: 'artifact.feedback', delivery: { ...delivery, mode: 'push' } }, types)), -32026);
  assert.equal(code(() => webhookSubscribeRequest({ name: 'artifact.feedback' }, types)), -32602);
  assert.equal(code(() => webhookSubscribeRequest({ name: 'artifact.feedback', delivery: { ...delivery, url: 'not a url' } }, types)), -32602);
  assert.equal(code(() => webhookSubscribeRequest({ name: 'artifact.feedback', delivery: { ...delivery, secret: 'whsec_abc' } }, types)), -32602);
  assert.equal(code(() => webhookSubscribeRequest({ name: 'artifact.feedback', delivery, cursor: 5 }, types)), -32602);
  assert.equal(code(() => webhookSubscribeRequest({ name: 'artifact.feedback', delivery, ttlMs: -1 }, types)), -32602);
  assert.equal(code(() => webhookSubscribeRequest({ name: 'artifact.feedback', arguments: { x: 1 }, delivery }, types)), -32602);
  assert.deepEqual(webhookUnsubscribeRequest({ name: 'artifact.feedback', delivery: { url: delivery.url } }, types), { name: 'artifact.feedback', arguments: {}, url: delivery.url });
  assert.equal(code(() => webhookUnsubscribeRequest({ name: 'artifact.feedback' }, types)), -32602);
});

test('serveMcp hands events/subscribe and events/unsubscribe to an endpoint that offers them, and its refusals back', async () => {
  const subscribed: McpWebhookSubscribeRequest[] = [];
  const unsubscribed: McpWebhookUnsubscribeRequest[] = [];
  const e: McpEndpoint = {
    version: '9.9.9',
    apps: () => false,
    instructions: () => 'plain',
    tools: () => [],
    call: async () => ({}),
    modern: true,
    events: {
      list: () => [FEEDBACK],
      poll: () => ({ events: [], cursor: null, truncated: false, hasMore: false, nextPollMs: 1000 }),
      subscribe: async (request) => {
        subscribed.push(request);
        if (request.url.includes('busy')) throw new McpEventsError(-32025, 'Busy.', { limit: 'subscriptions', max: 1 });
        return { id: 'sub_1', refreshBefore: '2026-12-08T01:00:00.000Z', cursor: '1.2', truncated: false };
      },
      unsubscribe: async (request) => {
        unsubscribed.push(request);
      },
    },
  };
  const meta = { [MCP_META.protocolVersion]: '2026-07-28', [MCP_META.clientCapabilities]: { extensions: { 'io.modelcontextprotocol/events': {} } } };
  const call = async (method: string, params: Record<string, unknown>) =>
    (await serveMcp({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: meta } } as McpMessage, e)) as { result?: Record<string, unknown>; error?: { code: number; data?: unknown } };
  const delivery = { mode: 'webhook', url: 'https://hooks.example/in', secret: SECRET };

  const ok = await call('events/subscribe', { name: 'artifact.feedback', delivery });
  assert.equal(ok.result?.id, 'sub_1');
  assert.equal(ok.result?.cursor, '1.2');
  assert.equal(ok.result?.resultType, 'complete');
  assert.equal(subscribed[0]?.secret, SECRET);

  const busy = await call('events/subscribe', { name: 'artifact.feedback', delivery: { ...delivery, url: 'https://busy.example/' } });
  assert.deepEqual(busy.error && { code: busy.error.code, data: busy.error.data }, { code: -32025, data: { limit: 'subscriptions', max: 1 } });

  const bad = await call('events/subscribe', { name: 'artifact.feedback', delivery: { ...delivery, secret: 'x' } });
  assert.equal(bad.error?.code, -32602);
  assert.equal(subscribed.length, 2, 'a malformed request never reaches the endpoint');

  const gone = await call('events/unsubscribe', { name: 'artifact.feedback', delivery: { url: delivery.url } });
  assert.equal(gone.result?.resultType, 'complete');
  assert.deepEqual(unsubscribed, [{ name: 'artifact.feedback', arguments: {}, url: delivery.url }]);
});
