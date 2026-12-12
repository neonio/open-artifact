/**
 * `fetchJson`, the providers' outbound JSON: a request Cloudflare Workers accept, and a redirect refused, not followed.
 */

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { fetchJson } from '../src/core/auth/fetch.ts';
import { onWorkers } from './auth-fixture.ts';

// 2026-12-08, issue #137: `redirect: 'error'` made every provider sign-in fail on the Cloudflare host (Workers refuse it
// before sending the request); with `manual`, a redirect must still be refused.
test('fetchJson makes a request Workers accept, and refuses a redirect without following it', async () => {
  const hits: string[] = [];
  const server = createServer((request, response) => {
    hits.push(request.url ?? '');
    if (request.url === '/moved') {
      response.writeHead(302, { location: '/keys' });
      response.end('moved');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{"keys":[]}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const fetcher = onWorkers(fetch);
    assert.deepEqual(await fetchJson(fetcher, `${base}/keys`), { keys: [] });
    await assert.rejects(fetchJson(fetcher, `${base}/moved`), /^Error: GET http:\/\/127\.0\.0\.1:\d+\/moved answered 302$/);
    assert.deepEqual(hits, ['/keys', '/moved'], 'the redirect is not followed');
  } finally {
    server.close();
  }
});
