/**
 * Webhook delivery's requests on Node (`src/node/webhook-fetch.ts`): the connection's own lookup is the address
 * check, so a name that resolved to a public address for the check and resolves to a private one for the connection
 * (DNS rebinding) is refused, as is a name with any private address and a private IP literal; with private addresses
 * allowed (a local app origin), the POST reaches a local server with its headers and body. No redirect is followed,
 * and the caller's signal ends a request that does not answer.
 */

import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { webhookAddressProblem } from '../src/core/mcp/webhooks.ts';
import { checkedLookup, nodeWebhookFetch, PRIVATE_ADDRESS_CODE } from '../src/node/webhook-fetch.ts';

let server: Server;
let port = 0;
const got: Array<{ method: string; path: string; headers: Record<string, unknown>; body: string }> = [];

before(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      got.push({ method: req.method ?? '', path: req.url ?? '', headers: req.headers, body });
      if (req.url === '/redirect') {
        res.writeHead(302, { location: '/in' });
        res.end();
      } else if (req.url === '/slow') {
        // Never answers: the caller's signal ends it.
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ echoed: body.length }));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const v4 = (...addresses: string[]) => async () => addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
const post = { method: 'POST', headers: { 'content-type': 'application/json', 'webhook-id': 'msg_1' }, body: '{"a":1}', redirect: 'manual' as const };
const refusedCause = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
  } catch (error) {
    return ((error as { cause?: { code?: string } }).cause?.code) ?? (error as { code?: string }).code;
  }
  return undefined;
};

test('with private addresses allowed, the POST reaches the server with its headers and body; no redirect is followed', async () => {
  const deps = nodeWebhookFetch({ allowPrivate: true, resolve: v4('127.0.0.1') });
  const response = await deps.fetch(`http://hook.test:${port}/in`, post);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { echoed: 7 });
  const last = got.at(-1)!;
  assert.equal(last.method, 'POST');
  assert.equal(last.headers['webhook-id'], 'msg_1');
  assert.equal(last.headers.host, `hook.test:${port}`);
  assert.equal(last.body, '{"a":1}');
  const redirected = await deps.fetch(`http://hook.test:${port}/redirect`, post);
  assert.equal(redirected.status, 302);
  assert.equal(got.at(-1)!.path, '/redirect', 'the location was not followed');
});

test('a name resolving to a private address, among others or after the check (rebinding), is never connected to', async () => {
  const before = got.length;
  assert.equal(await refusedCause(nodeWebhookFetch({ resolve: v4('127.0.0.1') }).fetch(`http://hook.test:${port}/in`, post)), PRIVATE_ADDRESS_CODE);
  assert.equal(await refusedCause(nodeWebhookFetch({ resolve: v4('93.184.216.34', '127.0.0.1') }).fetch(`http://hook.test:${port}/in`, post)), PRIVATE_ADDRESS_CODE);
  assert.equal(await refusedCause(nodeWebhookFetch({ resolve: v4('::ffff:7f00:1') }).fetch(`http://hook.test:${port}/in`, post)), PRIVATE_ADDRESS_CODE);
  // Rebinding: the check sees a public address, the connection's lookup a private one.
  let calls = 0;
  const rebinding = async () => (++calls === 1 ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '127.0.0.1', family: 4 }]);
  const deps = nodeWebhookFetch({ resolve: rebinding });
  assert.equal(await webhookAddressProblem(`https://hook.test:${port}/in`, deps, false), null, 'the check passed');
  assert.equal(await refusedCause(deps.fetch(`http://hook.test:${port}/in`, post)), PRIVATE_ADDRESS_CODE);
  // A private literal is not looked up: refused as written.
  assert.equal(await refusedCause(nodeWebhookFetch({ resolve: v4('93.184.216.34') }).fetch(`http://127.0.0.1:${port}/in`, post)), PRIVATE_ADDRESS_CODE);
  assert.equal(got.length, before, 'the server got nothing');
});

test('the lookup answers only checked addresses, all of them when asked, of the family asked', async () => {
  const lookup = checkedLookup(false, v4('93.184.216.34', '2606:4700::1111'));
  const all = await new Promise<unknown>((resolve, reject) => lookup('x.test', { all: true }, ((error: Error | null, addresses: unknown) => (error ? reject(error) : resolve(addresses))) as never));
  assert.deepEqual(all, [
    { address: '93.184.216.34', family: 4 },
    { address: '2606:4700::1111', family: 6 },
  ]);
  const six = await new Promise<unknown>((resolve, reject) => lookup('x.test', { family: 6 }, ((error: Error | null, address: string) => (error ? reject(error) : resolve(address))) as never));
  assert.equal(six, '2606:4700::1111');
});

test("the caller's signal ends a request that does not answer", async () => {
  const deps = nodeWebhookFetch({ allowPrivate: true, resolve: v4('127.0.0.1') });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(deps.fetch(`http://hook.test:${port}/slow`, { ...post, signal: controller.signal }));
});
