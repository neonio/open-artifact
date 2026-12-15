/**
 * One port for everything: a type server that says it answers by name (`ReadyLine.localNames`) is reached through the
 * daemon's port as `<label>.type.localhost`, and its artifacts' own origins as `<id>.frame.localhost`, so a single
 * forwarded port (`ssh -L 4801:127.0.0.1:4800`) carries the Shell, the editors and their pages. The daemon passes such
 * requests on as they came (Host included), streamed, WebSockets once the server accepts them, and never one of the
 * server's own `/__open-artifacts/*` routes; addresses it hands out follow the port the browser used.
 */

import { tempDir, until } from './helpers.ts';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { artifactIdOf, type DaemonState, type ShellBoot, type ToolCallResult } from '@openartifactsai/protocol';
import { localTypeOrigin, typeHostLabel } from '@openartifactsai/protocol/local-names';
import { api, readDaemon } from '../src/client.ts';
import { embedOrigins } from '../src/harness-embed.ts';
import { proxiedTarget } from '../src/local-proxy.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';

let daemon: Daemon;
let state: DaemonState;

/**
 * A type server: `/__open-artifacts/*` behind its secret (health, open), `/echo` answers what it was sent, `/stream`
 * sends two parts 400 ms apart, `/exit` ends the process (as an idle server does), `/ws` takes a WebSocket and echoes
 * its bytes, `/no-ws` refuses one. With `named`, its ready line says it answers by name.
 */
function serverSource(named: boolean): string {
  return `
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
const secret = process.env.OPEN_ARTIFACTS_SECRET;
const json = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/__open-artifacts/')) {
    if (req.headers.authorization !== 'Bearer ' + secret) return json(res, 401, { code: 'unauthorized' });
    if (url.pathname === '/__open-artifacts/health') return json(res, 200, { openArtifacts: 1 });
    if (url.pathname === '/__open-artifacts/open') {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const { id, shell } = JSON.parse(raw);
        json(res, 200, { url: '/editor/' + id + '/?shell=' + encodeURIComponent(shell ?? ''), page_url: '/editor/' + id + '/' });
      });
      return;
    }
    return json(res, 404, { code: 'not_found' });
  }
  if (url.pathname === '/stream') {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: one\\n\\n');
    setTimeout(() => res.end('data: two\\n\\n'), 400);
    return;
  }
  if (url.pathname === '/exit') {
    res.on('finish', () => setTimeout(() => process.exit(0), 20));
    return json(res, 200, { bye: true });
  }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => json(res, 200, { pid: process.pid, method: req.method, url: req.url, host: req.headers.host, origin: req.headers.origin ?? null, auth: req.headers.authorization ?? null, connection: req.headers.connection ?? null, body }));
});
server.on('upgrade', (req, socket) => {
  if (req.url !== '/ws') return void socket.end('HTTP/1.1 403 Forbidden\\r\\nContent-Length: 0\\r\\n\\r\\n');
  const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: ' + accept + '\\r\\nX-Host: ' + req.headers.host + '\\r\\n\\r\\n');
  socket.on('data', (d) => socket.write(d));
});
server.listen(0, '127.0.0.1', () => {
  console.log(JSON.stringify({ openArtifacts: 'ready', url: 'http://127.0.0.1:' + server.address().port + '/'${named ? ', localNames: true' : ''} }));
});
process.once('SIGTERM', () => { server.close(); process.exit(0); });
`;
}

function addType(id: string, files: Record<string, string>): void {
  const dir = join(process.env.OPEN_ARTIFACTS_USER_TYPES!, id);
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
}

const serverType = (id: string, named: boolean): Record<string, string> => ({
  'server.mjs': serverSource(named),
  'artifact-type.json': JSON.stringify({ name: id, description: 'A test type with a server.', entry: { start: { command: 'node', args: ['server.mjs'] }, open: true } }),
});

before(async () => {
  addType('named', serverType('named', true));
  addType('plainsrv', serverType('plainsrv', false));
  addType('plainpage', { 'index.html': '<!doctype html><title>plain</title><p>static page</p>' });
  daemon = await startDaemon({ port: 0, quiet: true, homeDir: tempDir('open-artifacts-no-home-') });
  state = (await readDaemon())!;
});

after(() => daemon.close());

const caller = { harness: 'dsh', session: 'names-1', workspace: tempDir('open-artifacts-ws-') };

async function create(type: string, title: string): Promise<string> {
  const made = await api<ToolCallResult>(state, 'tools.call', { name: 'Artifact', arguments: { action: 'publish', type_url: `open-artifacts://type/${type}`, title }, caller });
  assert.equal(made.error, undefined, JSON.stringify(made.error));
  return artifactIdOf(String(made.url))!;
}

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

/** A request to the daemon's port with any Host (fetch cannot set one). */
function send(host: string, path: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Answer> {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port: daemon.port, path, method: options.method ?? 'GET', headers: { Host: host, ...options.headers } }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.end(options.body);
  });
}

const json = <T>(answer: Answer): T => JSON.parse(answer.body) as T;

/** The finished Shell boot, asked on `host` (the port a forward gives the daemon). */
async function boot(id: string, host = `127.0.0.1:${daemon.port}`): Promise<ShellBoot> {
  const answer = await send(host, `/api/open-artifacts.artifacts.boot?id=${id}`);
  assert.equal(answer.status, 200, answer.body);
  return json<ShellBoot>(answer);
}

describe('names on the daemon port', () => {
  let id = '';
  const name = (port: number | string = daemon.port): string => `named.type.localhost:${port}`;

  before(async () => {
    id = await create('named', 'Named');
  });

  test("a server that answers by name gets its pages' addresses on the daemon's port", async () => {
    const opened = await boot(id);
    assert.equal(opened.page, `${localTypeOrigin('named', String(daemon.port))}/editor/${id}/?shell=${encodeURIComponent(`http://127.0.0.1:${daemon.port}`)}`);
    assert.equal(opened.pageUrl, `${localTypeOrigin('named', String(daemon.port))}/editor/${id}/`);
    // Behind a forward the Shell is on another port: its addresses are too, and the server registers that Shell.
    const forwarded = await boot(id, '127.0.0.1:4801');
    assert.equal(forwarded.page, `http://named.type.localhost:4801/editor/${id}/?shell=${encodeURIComponent('http://127.0.0.1:4801')}`);
    assert.equal(forwarded.pageUrl, `http://named.type.localhost:4801/editor/${id}/`);
    assert.ok(daemon.servers.answersByName('named'));
  });

  test('requests on the name reach the server as they came, on any port', async () => {
    const answer = await send(name(4801), '/echo/x?y=1', { method: 'POST', headers: { Origin: 'http://named.type.localhost:4801', 'Content-Type': 'text/plain' }, body: 'hello' });
    assert.equal(answer.status, 200, answer.body);
    const seen = json<{ method: string; url: string; host: string; origin: string; body: string }>(answer);
    assert.deepEqual([seen.method, seen.url, seen.host, seen.origin, seen.body], ['POST', '/echo/x?y=1', 'named.type.localhost:4801', 'http://named.type.localhost:4801', 'hello']);
    const bare = json<{ host: string }>(await send('named.type.localhost', '/echo'));
    assert.equal(bare.host, 'named.type.localhost', 'no port (a forward on port 80)');
    assert.equal(json<{ host: string }>(await send('NAMED.Type.LocalHost:4801', '/echo')).host, 'NAMED.Type.LocalHost:4801');
  });

  test("never one of the daemon's routes, nor the server's own", async () => {
    // The daemon's API and Shell are not on a server's name: what comes back is the server's.
    for (const path of ['/api/open-artifacts.artifacts.list', `/a/${id}`, '/__open-artifacts/health']) {
      const answer = await send(name(), path);
      if (path.startsWith('/__open-artifacts')) continue;
      assert.equal(json<{ url: string }>(answer).url, path, path);
    }
    for (const path of ['/__open-artifacts/health', '/__open-artifact/health', '/%5F_open-artifacts/health', '/%255f_open-artifacts/health', '//__open-artifacts/health', '/x/../__open-artifacts/health', '/x/%2e%2e/__open-artifacts/health', '/__OPEN-ARTIFACTS/open']) {
      const answer = await send(name(), path, { headers: { Authorization: 'Bearer nothing' } });
      assert.equal(answer.status, 404, path);
      assert.equal(answer.body, 'Not found', `${path}: the daemon answered, the server was not asked`);
    }
  });

  test('a server that did not say so is not reached by name, and its addresses stay its own', async () => {
    const plain = await create('plainsrv', 'Plain server');
    const opened = await boot(plain);
    assert.match(opened.page ?? '', /^http:\/\/127\.0\.0\.1:\d+\/editor\//);
    assert.notEqual(new URL(opened.page!).port, String(daemon.port));
    assert.equal(daemon.servers.answersByName('plainsrv'), false);
    assert.equal((await send(`plainsrv.type.localhost:${daemon.port}`, '/echo')).status, 404);
    assert.equal((await send(`nothing.type.localhost:${daemon.port}`, '/echo')).status, 404);
    // The artifact's own host is not passed on to it either.
    assert.equal((await send(`${plain}.frame.localhost:${daemon.port}`, '/echo')).status, 404);
  });

  test("an artifact's own origin reaches its type's server", async () => {
    const answer = await send(`${id}.frame.localhost:4801`, '/echo');
    assert.equal(answer.status, 200, answer.body);
    assert.equal(json<{ host: string }>(answer).host, `${id}.frame.localhost:4801`);
    assert.equal((await send(`art_nothere.frame.localhost:4801`, '/echo')).status, 404);
  });

  test('answers stream as they come', async () => {
    const parts: Array<{ at: number; text: string }> = [];
    const start = Date.now();
    await new Promise<void>((done, fail) => {
      const req = request({ host: '127.0.0.1', port: daemon.port, path: '/stream', headers: { Host: name() } }, (res) => {
        assert.equal(res.headers['content-type'], 'text/event-stream');
        res.setEncoding('utf8');
        res.on('data', (text: string) => parts.push({ at: Date.now() - start, text }));
        res.on('end', done);
      });
      req.on('error', fail);
      req.end();
    });
    assert.ok(parts.length >= 2, JSON.stringify(parts));
    assert.match(parts[0]!.text, /one/);
    assert.ok(parts.at(-1)!.at - parts[0]!.at >= 300, `the first part came before the second was sent: ${JSON.stringify(parts)}`);
  });

  /** A WebSocket handshake on the daemon's port: the status line and headers, then what comes back for `message`. */
  function upgrade(host: string, path: string, message: string): Promise<{ status: number; headers: IncomingHttpHeaders; echo: string | null }> {
    return new Promise((done, fail) => {
      const req = request({
        host: '127.0.0.1',
        port: daemon.port,
        path,
        headers: { Host: host, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' },
      });
      req.on('upgrade', (res, socket) => {
        socket.once('data', (data: Buffer) => {
          socket.destroy();
          done({ status: res.statusCode ?? 0, headers: res.headers, echo: data.toString() });
        });
        socket.write(message);
      });
      req.on('response', (res) => {
        res.resume();
        done({ status: res.statusCode ?? 0, headers: res.headers, echo: null });
      });
      req.on('error', fail);
      req.end();
    });
  }

  test('a WebSocket is joined once the server accepts it', async () => {
    const ok = await upgrade(name(4801), '/ws', 'ping');
    assert.equal(ok.status, 101);
    assert.equal(ok.headers['x-host'], 'named.type.localhost:4801');
    assert.equal(ok.echo, 'ping');
    const refused = await upgrade(name(), '/no-ws', 'GET /echo HTTP/1.1\r\nHost: x\r\n\r\n');
    assert.equal(refused.status, 403, 'the refusal comes back, and nothing sent after it is read as a request');
    assert.equal((await upgrade(name(), '/__open-artifacts/health', 'x')).status, 404);
    assert.equal((await upgrade('nothing.type.localhost', '/ws', 'x')).status, 404);
  });

  test('a server that went idle starts again when its name is asked', async () => {
    const first = json<{ pid: number }>(await send(name(), '/echo'));
    assert.equal((await send(name(), '/exit')).status, 200);
    await until(() => !daemon.servers.answersByName('named'));
    const again = await send(name(), '/echo');
    assert.equal(again.status, 200, again.body);
    assert.notEqual(json<{ pid: number }>(again).pid, first.pid);
  });

  test('OPEN_ARTIFACTS_EDITOR_ADDRESSES=ports keeps each server on its own port', async () => {
    process.env.OPEN_ARTIFACTS_EDITOR_ADDRESSES = 'ports';
    try {
      const answer = await send(`127.0.0.1:${daemon.port}`, `/api/open-artifacts.artifacts.boot?id=${id}&fresh=1`);
      const opened = json<ShellBoot>(answer);
      assert.match(opened.page ?? '', /^http:\/\/127\.0\.0\.1:\d+\/editor\//);
      assert.notEqual(new URL(opened.page!).port, String(daemon.port));
    } finally {
      delete process.env.OPEN_ARTIFACTS_EDITOR_ADDRESSES;
    }
  });
});

describe('a forward that gives the daemon another port', () => {
  test("the Shell's own writes on that port pass the origin check, another port's do not", async () => {
    const id = await create('plainpage', 'Forwarded');
    const at = (host: string, origin: string): Promise<Answer> =>
      send(host, '/api/open-artifacts.artifacts.preview', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
    const own = await at('127.0.0.1:4801', 'http://127.0.0.1:4801');
    assert.equal(own.status, 200, own.body);
    assert.equal(json<{ page_url: string }>(own).page_url, `http://${id}.frame.localhost:4801/`);
    assert.equal((await at('127.0.0.1:4801', 'http://127.0.0.1:4802')).status, 403);
    assert.equal((await at('127.0.0.1:4801', 'http://localhost:4801')).status, 403);
    // A name that is not this computer's is refused before anything else (DNS rebinding).
    assert.equal((await at('evil.example:4801', 'http://evil.example:4801')).status, 421);
  });

  test("a static entry's page on another port, and its Shell when visited as a page", async () => {
    const id = await create('plainpage', 'Static elsewhere');
    const host = `${id}.frame.localhost:4801`;
    const page = await send(host, '/', { headers: { 'Sec-Fetch-Dest': 'iframe' } });
    assert.equal(page.status, 200);
    assert.match(page.body, /static page/);
    const framed = (shell: string): string => `/?open_artifacts_shell=${encodeURIComponent(shell)}&open_artifacts_id=${id}`;
    const back = await send(host, framed('http://127.0.0.1:4801'), { headers: { 'Sec-Fetch-Dest': 'document' } });
    assert.equal(back.status, 302);
    assert.equal(back.headers.location, `http://127.0.0.1:4801/a/${id}`);
    const elsewhere = await send(host, framed('https://evil.example'), { headers: { 'Sec-Fetch-Dest': 'document' } });
    assert.equal(elsewhere.headers.location, `http://127.0.0.1:${daemon.port}/a/${id}`, 'never a Shell elsewhere');
  });
});

test('proxiedTarget: the path as sent, never the routes the daemon calls a server by', () => {
  assert.equal(proxiedTarget('/a/b?c=d%2F'), '/a/b?c=d%2F');
  assert.equal(proxiedTarget('/a/./b/../c'), '/a/c');
  for (const target of ['/__open-artifacts/open', '/__open-artifact/x', '///__open-artifacts/x', '/%5f%5fopen-artifacts/x', '/a/%2e%2e/__open-artifacts', '/%2525%35f_open-artifacts/x', 'http://x/__open-artifacts', '//evil/x', '*', '/a\\b', '/a\nb', '/%zz', undefined]) {
    assert.equal(proxiedTarget(target), null, String(target));
  }
});

test('embed.origins names the pages of servers that answer by name on the daemon port', () => {
  const out = embedOrigins({ daemon: 'http://127.0.0.1:4800', port: 4800, types: [], running: [{ type: 'named', base: 'http://127.0.0.1:39200/', named: true }, { type: 'plain', base: 'http://127.0.0.1:39201/' }] });
  const of = (type: string): unknown[] => out.entries.filter((e) => (e as { type?: string }).type === type);
  assert.ok(of('named').some((e) => (e as { origin?: string }).origin === 'http://named.type.localhost:4800'), JSON.stringify(of('named')));
  assert.ok(of('named').some((e) => (e as { pattern?: string }).pattern === 'http://*.frame.localhost:4800'));
  assert.ok(!of('plain').some((e) => /type\.localhost/.test(JSON.stringify(e))));
  assert.equal(typeHostLabel('named'), 'named');
});
