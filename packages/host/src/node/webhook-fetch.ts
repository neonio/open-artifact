/**
 * Webhook delivery's requests on Node (`WebhookFetch`), made so that the address connected to is the address checked:
 * the connection's own DNS lookup resolves every address of the name, refuses the name when any of them is private or
 * local (unless the app's origin is local), and hands the socket only those checked addresses. A name that resolves
 * to a public address for the check and to a private one a moment later (DNS rebinding) cannot reach the private one.
 * An IP literal is never looked up: it is judged as written. Each request opens its own connection (a pooled socket
 * would skip the lookup). No redirect is followed (`node:http` follows none); the
 * caller's signal ends the request (its 5 s limit) and reads only the start of the answer.
 */

import { lookup as dnsLookup } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { Readable } from 'node:stream';
import { isPrivateAddress } from '../core/mcp/config.ts';
import type { WebhookFetch } from '../core/mcp/webhooks.ts';

/** The refusal a lookup gives for a name that resolves to a private or local address. */
export const PRIVATE_ADDRESS_CODE = 'EOA_PRIVATE_ADDRESS';

type Resolve = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const resolveAll: Resolve = (hostname) =>
  new Promise((resolve, reject) => dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => (error ? reject(error) : resolve(addresses))));

function privateAddressError(hostname: string): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(`${hostname} resolves to a private or local address.`);
  error.code = PRIVATE_ADDRESS_CODE;
  return error;
}

/** A socket lookup that resolves every address, refuses the name if any is private (unless allowed), and answers only those. */
export function checkedLookup(allowPrivate: boolean, resolve: Resolve = resolveAll): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname).then(
      (all) => {
        const family = typeof options === 'object' && options ? Number(options.family ?? 0) : 0;
        const addresses = family === 4 || family === 6 ? all.filter((a) => a.family === family) : all;
        if (addresses.length === 0) return callback(Object.assign(new Error(`${hostname} has no address.`), { code: 'ENOTFOUND' }), '', 0);
        if (!allowPrivate && all.some((a) => isPrivateAddress(a.address))) return callback(privateAddressError(hostname), '', 0);
        if (typeof options === 'object' && options?.all) (callback as unknown as (e: null, a: typeof addresses) => void)(null, addresses);
        else callback(null, addresses[0]!.address, addresses[0]!.family);
      },
      (error: NodeJS.ErrnoException) => callback(error, '', 0),
    );
  };
}

/** Webhook delivery's `fetch` and lookup on Node. `allowPrivate`: the app's origin is local (development, tests). */
export function nodeWebhookFetch(options: { allowPrivate?: boolean; resolve?: Resolve } = {}): WebhookFetch {
  const allowPrivate = options.allowPrivate === true;
  const resolve = options.resolve ?? resolveAll;
  return {
    lookup: async (hostname) => (await resolve(hostname)).map((a) => a.address),
    fetch: (url, init) => pinnedFetch(url, init, allowPrivate, resolve),
  };
}

function pinnedFetch(href: string, init: RequestInit, allowPrivate: boolean, resolve: Resolve): Promise<Response> {
  return new Promise((done, fail) => {
    const url = new URL(href);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return fail(new TypeError(`fetch failed: ${url.protocol} is not http(s)`));
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && !allowPrivate && isPrivateAddress(host)) return fail(new TypeError('fetch failed', { cause: privateAddressError(host) }));
    const signal = init.signal ?? undefined;
    if (signal?.aborted) return fail(signal.reason ?? new DOMException('aborted', 'AbortError'));
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const body = typeof init.body === 'string' ? init.body : init.body == null ? undefined : String(init.body);
    if (body !== undefined) headers['content-length'] = String(Buffer.byteLength(body));
    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      method: init.method ?? 'GET',
      headers,
      lookup: checkedLookup(allowPrivate, resolve),
      // A connection of its own each time: a pooled socket would skip the lookup, and so the check.
      agent: false,
      ...(signal ? { signal } : {}),
    });
    request.on('error', (error) => fail(new TypeError('fetch failed', { cause: error })));
    request.on('response', (response: IncomingMessage) => {
      const status = response.statusCode ?? 0;
      if (status < 200 || status > 599) {
        response.destroy();
        return fail(new TypeError(`fetch failed: status ${status}`));
      }
      const responseHeaders = new Headers();
      for (const [name, value] of Object.entries(response.headers)) {
        if (value === undefined) continue;
        for (const one of Array.isArray(value) ? value : [value]) responseHeaders.append(name, one);
      }
      const empty = status === 204 || status === 205 || status === 304;
      if (empty) response.resume();
      done(new Response(empty ? null : (Readable.toWeb(response) as ReadableStream<Uint8Array>), { status, headers: responseHeaders }));
    });
    request.end(body);
  });
}
