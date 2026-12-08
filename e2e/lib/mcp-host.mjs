// A remote MCP client of a cloud host, as the host tests drive it: the OAuth code flow with a signed-in person's session
// (consent approved with a same-origin form post), then requests of revision 2026-07-28 over `/mcp` with their
// headers, declaring the Events extension, and `events/stream` read as its frames arrive. And the other end of webhook
// delivery: an endpoint on 127.0.0.1 and a check of its signatures that does not use the code under test.
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';

export const MCP_VERSION = '2026-07-28';
export const EVENTS_EXTENSION = 'io.modelcontextprotocol/events';
export const FEEDBACK = 'artifact.feedback';
/** The client every host test registers with `OA_OAUTH_CLIENTS` (a loopback redirect nothing listens on). */
export const CLIENT = { client_id: 'e2e-mcp', client_name: 'E2E MCP client', redirect_uris: ['http://127.0.0.1:9/callback'] };

let nextId = 1;

/** Signs in with the owner key from Node (a form post the site takes as its own): the session cookie's value. */
export async function ownerSession(app, key) {
  const res = await fetch(`${app}/auth/owner-key`, {
    method: 'POST',
    redirect: 'manual',
    headers: { origin: app, 'sec-fetch-site': 'same-origin', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ key, return_to: '/' }).toString(),
  });
  const cookie = res.headers.getSetCookie().find(c => c.startsWith('oa_session='));
  assert.ok(cookie, `no session from the owner-key sign-in: ${res.status} ${await res.text()}`);
  return /^oa_session=([^;]+)/.exec(cookie)[1];
}

/** The OAuth code flow for the person whose session cookie is `session`: an access token for `<app>/mcp`. */
export async function connect(app, session) {
  const verifier = randomBytes(32).toString('base64url');
  const params = {
    response_type: 'code',
    client_id: CLIENT.client_id,
    redirect_uri: CLIENT.redirect_uris[0],
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state: 'e2e',
    resource: `${app}/mcp`,
  };
  const cookie = `oa_session=${session}`;
  const consent = await fetch(`${app}/oauth/authorize?${new URLSearchParams(params)}`, { headers: { cookie } });
  assert.equal(consent.status, 200, `the consent page: ${await consent.text()}`);
  const approved = await fetch(`${app}/oauth/authorize`, {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie, origin: app, 'sec-fetch-site': 'same-origin', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...params, decision: 'approve' }).toString(),
  });
  const code = new URL(approved.headers.get('location') ?? 'x:').searchParams.get('code');
  assert.ok(code, `no code: ${approved.status} ${approved.headers.get('location')} ${await approved.text()}`);
  const token = await fetch(`${app}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: CLIENT.client_id, redirect_uri: CLIENT.redirect_uris[0], code_verifier: verifier, resource: `${app}/mcp` }).toString(),
  });
  assert.equal(token.status, 200, `the token exchange: ${await token.clone().text()}`);
  return (await token.json()).access_token;
}

/** A request of revision 2026-07-28 that declares the Events extension, with the headers that mirror it. */
function request(method, params) {
  const message = {
    jsonrpc: '2.0',
    id: nextId++,
    method,
    params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': MCP_VERSION, 'io.modelcontextprotocol/clientCapabilities': { extensions: { [EVENTS_EXTENSION]: {} } }, 'io.modelcontextprotocol/clientInfo': { name: 'e2e', version: '1' } } },
  };
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': MCP_VERSION, 'Mcp-Method': method };
  if (typeof params.name === 'string') headers['Mcp-Name'] = params.name;
  return { message, headers };
}

/** An MCP connection of the token `token` to `<app>/mcp`. */
export function mcpClient(app, token) {
  const post = (method, params, init = {}) => {
    const { message, headers } = request(method, params);
    return fetch(`${app}/mcp`, { method: 'POST', headers: { ...headers, authorization: `Bearer ${token}` }, body: JSON.stringify(message), ...init });
  };
  const rpc = async (method, params = {}) => {
    const res = await post(method, params);
    const body = await res.json();
    assert.equal(res.status, 200, `${method}: ${JSON.stringify(body)}`);
    assert.ok(body.result, `${method}: ${JSON.stringify(body)}`);
    return body.result;
  };
  return {
    rpc,
    /** The whole JSON-RPC answer (a result or an error). */
    call: async (method, params = {}) => (await post(method, params)).json(),
    /** A tool's result: the JSON of its first text, with the texts after it as `messages`. */
    async tool(name, args) {
      const result = await rpc('tools/call', { name, arguments: args });
      assert.ok(!result.isError, JSON.stringify(result));
      return { ...JSON.parse(result.content[0].text), messages: result.content.slice(1).map(c => c.text) };
    },
    poll: (cursor, extra = {}) => rpc('events/poll', { name: FEEDBACK, arguments: {}, cursor, ...extra }),
    /** Opens `events/stream`; `next()` answers its next notification (a `data:` frame), `close()` leaves. */
    async stream(cursor = null) {
      const abort = new AbortController();
      const res = await post('events/stream', { name: FEEDBACK, arguments: {}, cursor }, { signal: abort.signal });
      // A refusal is JSON: read it only then (a stream's body does not end).
      if (!(res.headers.get('content-type') ?? '').startsWith('text/event-stream')) assert.fail(`events/stream answered ${res.status} ${res.headers.get('content-type')}: ${await res.text()}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const queue = [];
      const seen = [];
      let buffer = '';
      return {
        seen,
        async next(ms = 20000) {
          const deadline = Date.now() + ms;
          for (;;) {
            if (queue.length) return queue.shift();
            const left = deadline - Date.now();
            if (left <= 0) throw new Error(`no notification in ${ms} ms; had ${JSON.stringify(seen)}`);
            let timer;
            const step = await Promise.race([reader.read(), new Promise(r => (timer = setTimeout(() => r(null), left)))]);
            clearTimeout(timer);
            if (step === null) continue;
            if (step.done) throw new Error(`the stream ended; had ${JSON.stringify(seen)}`);
            buffer += decoder.decode(step.value, { stream: true }).replaceAll('\r\n', '\n');
            let end;
            while ((end = buffer.indexOf('\n\n')) >= 0) {
              const frame = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              const data = frame.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
              if (!data) continue;
              const message = JSON.parse(data);
              seen.push(message);
              queue.push(message);
            }
          }
        },
        /** The next notification that is not a heartbeat. */
        async nextEvent(ms = 20000) {
          for (;;) {
            const message = await this.next(ms);
            if (message.method !== 'notifications/events/heartbeat') return message;
          }
        },
        close() {
          abort.abort();
          return reader.cancel().catch(() => undefined);
        },
      };
    },
  };
}

/** A webhook endpoint on 127.0.0.1: records each POST, echoes a verification's challenge, answers an event 204. */
export async function webhookReceiver() {
  const got = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => (body += chunk));
    req.on('end', () => {
      const parsed = JSON.parse(body);
      got.push({ method: req.method, path: req.url, headers: req.headers, body, parsed });
      if (parsed.type === 'verification') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ challenge: parsed.challenge }));
      } else {
        res.writeHead(204);
        res.end();
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { got, url: `http://127.0.0.1:${server.address().port}/hook`, close: () => new Promise(resolve => server.close(resolve)) };
}

/** A receiver's check of a Standard Webhooks signature, with node:crypto (not the code under test). */
export function signedBy(secret, { headers, body }) {
  const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
  const expected = createHmac('sha256', key).update(`${headers['webhook-id']}.${headers['webhook-timestamp']}.${body}`).digest('base64');
  const fresh = Math.abs(Date.now() / 1000 - Number(headers['webhook-timestamp'])) <= 300;
  return fresh && headers['webhook-signature'].split(' ').includes(`v1,${expected}`);
}
