/**
 * The daemon's port carries the type servers too: a request on `<label>.type.localhost` or `<id>.frame.localhost`
 * (`@openartifactsai/protocol/local-names`) is passed to that type's server on this computer as it came: same Host,
 * Origin, Referer and fetch metadata, so the server's own checks (same origin, the Shell's broker, who framed the
 * page) see what the browser sent. Answers stream back as they come (event streams, downloads); a WebSocket is joined
 * to the server's once the server has accepted it.
 *
 * The routes the daemon itself calls a server by (`/__open-artifacts/*`, guarded by the server's secret) are never
 * passed on: through here a request comes from loopback like the daemon's own.
 */

import { Agent, request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';

/** Where a type's server listens on this computer. */
export interface ProxyTarget {
  host: string;
  port: number;
}

/** Kept-alive connections to the servers (an editor asks for many small files). */
const agent = new Agent({ keepAlive: true, maxSockets: Infinity });

/** Headers of one hop only (RFC 9110 7.6.1), never passed on. */
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

/** A path under the daemon's routes on a server, current or from before the rename. */
const CONTROL_PATH = /^\/+__open-artifacts?(?:\/|$)/i;

/** A path decoded until it stops changing (a server may decode once more than its router); null when it cannot be. */
function decodedPath(path: string): string | null {
  let out = path;
  for (let i = 0; i < 4; i++) {
    let next: string;
    try {
      next = decodeURIComponent(out);
    } catch {
      return null;
    }
    if (next === out) return out;
    out = next;
  }
  return null;
}

/**
 * The request target to pass on, as the servers' routers read it (path segments resolved, `%2e` taken for a dot), or
 * `null` to refuse it: not a plain path (`//host/…`, an absolute URL, `*`, a backslash, a control character), or a
 * path that is, decoded or not, under the daemon's routes.
 */
export function proxiedTarget(target: string | undefined): string | null {
  const raw = String(target ?? '');
  if (!raw.startsWith('/') || raw.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, 'http://local');
  } catch {
    return null;
  }
  if (url.host !== 'local') return null;
  const decoded = decodedPath(url.pathname);
  if (decoded === null || decoded.includes('\\')) return null;
  let resolved: string;
  try {
    resolved = new URL(decoded, 'http://local').pathname;
  } catch {
    return null;
  }
  if ([url.pathname, decoded, resolved].some((path) => CONTROL_PATH.test(path))) return null;
  return url.pathname + url.search;
}

/** The headers to pass on: all but one hop's own and those its `Connection` header names. */
function passedHeaders(headers: IncomingMessage['headers']): OutgoingHttpHeaders {
  const named = new Set(
    String(headers.connection ?? '')
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
  );
  const out: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || HOP_BY_HOP.has(name) || named.has(name)) continue;
    out[name] = value;
  }
  return out;
}

/** A plain-text answer of the daemon's own, when the request was not passed on. */
function refuse(res: ServerResponse, status: number, text: string): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).end(text);
}

/** Passes one HTTP request to the server at `target` and its answer back, both streamed. */
export function proxyRequest(req: IncomingMessage, res: ServerResponse, target: ProxyTarget): void {
  const path = proxiedTarget(req.url);
  if (path === null) {
    req.resume();
    refuse(res, 404, 'Not found');
    return;
  }
  const upstream = httpRequest({ host: target.host, port: target.port, method: req.method, path, headers: passedHeaders(req.headers), agent });
  upstream.on('response', (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.statusMessage, passedHeaders(answer.headers));
    // An event stream's first lines go out at once, not when a buffer fills.
    res.flushHeaders();
    answer.pipe(res);
    answer.on('error', () => res.destroy());
  });
  upstream.on('error', () => refuse(res, 502, "The type's server did not answer."));
  // The browser went away (a closed tab, a stream it ended): so does the request to the server.
  res.on('close', () => {
    if (!res.writableFinished) upstream.destroy();
  });
  req.on('error', () => upstream.destroy());
  req.pipe(upstream);
}

/**
 * Passes a WebSocket upgrade to the server at `target`. Only once the server answers `101 Switching Protocols` are
 * the two sockets joined; any other answer ends the browser's socket with its status, so nothing more it sends is
 * read as requests of the server's.
 */
export function proxyUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, target: ProxyTarget): void {
  const path = proxiedTarget(req.url);
  if (path === null || String(req.headers.upgrade ?? '').toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    return;
  }
  const headers = { ...passedHeaders(req.headers), connection: 'Upgrade', upgrade: 'websocket' };
  const upstream = httpRequest({ host: target.host, port: target.port, method: 'GET', path, headers, agent: false });
  let joined: Duplex | null = null;
  const end = (): void => {
    upstream.destroy();
    joined?.destroy();
  };
  socket.on('error', end);
  socket.on('close', end);
  upstream.on('upgrade', (answer: IncomingMessage, server: Duplex, serverHead: Buffer) => {
    joined = server;
    if (socket.destroyed) {
      server.destroy();
      return;
    }
    const lines = [`HTTP/1.1 101 ${answer.statusMessage || 'Switching Protocols'}`];
    for (let i = 0; i < answer.rawHeaders.length; i += 2) lines.push(`${answer.rawHeaders[i]}: ${answer.rawHeaders[i + 1]}`);
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (serverHead.length) socket.write(serverHead);
    if (head.length) server.write(head);
    server.on('error', () => socket.destroy());
    server.on('close', () => socket.destroy());
    server.pipe(socket);
    socket.pipe(server);
  });
  upstream.on('response', (answer: IncomingMessage) => {
    answer.resume();
    socket.end(`HTTP/1.1 ${answer.statusCode ?? 502} ${answer.statusMessage ?? ''}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  });
  upstream.on('error', () => {
    if (!joined && socket.writable) socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
  upstream.end();
}
