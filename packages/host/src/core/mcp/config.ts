/**
 * The remote MCP endpoint's settings, from environment variables (Node passes `process.env`, Workers pass `env`):
 *
 * | Variable | Default |
 * |---|---|
 * | `OA_MCP_ORIGINS` | none: comma-separated browser origins that may call `/mcp` besides the app origin |
 * | `OA_OAUTH_CLIENTS` | none: a JSON array of pre-registered clients, `[{"client_id", "client_name", "redirect_uris"}]` |
 * | `OA_TEST_SNAPSHOT_TTL_SECONDS` | none: for tests only, a shorter life (1 to 300 s) for the `snapshot` call's page addresses |
 * | `OA_MCP_EVENTS` | off: `1` serves MCP revision 2026-07-28 too, with the Events extension (`artifact.feedback` by `poll` and `push`); or a comma-separated list of the delivery modes to offer (`poll`, `push`, `webhook`). Webhook delivery (the host POSTs events to a URL a client subscribes) is offered only when the list names it |
 *
 * The resource is always `<app origin>/mcp` and the authorization server the app origin itself.
 */

import type { McpEventDelivery } from '@openartifactsai/protocol';
import { ConfigError } from '../config.ts';
import { SNAPSHOT_TOKEN_TTL_SECONDS } from '../page-token.ts';
import type { HostConfig } from '../types.ts';

/** The path of the MCP endpoint on the app origin. */
export const MCP_PATH = '/mcp';

/** A client listed in `OA_OAUTH_CLIENTS`. */
export interface PreregisteredClient {
  clientId: string;
  name: string;
  redirectUris: string[];
}

export interface McpConfig {
  /** The protected resource (the audience of every MCP token): `<app origin>/mcp`. */
  resource: string;
  /** The authorization server's issuer: the app origin. */
  issuer: string;
  /** Browser origins let in besides the app origin (`OA_MCP_ORIGINS`). */
  origins: string[];
  clients: PreregisteredClient[];
  /**
   * Whether the app origin is a local one (localhost, a `.localhost` name or a loopback address): only then may a
   * client metadata document live on a private or loopback address, and a webhook be POSTed to one (or over http).
   */
  local: boolean;
  /**
   * The life of a `snapshot` page address, seconds, when shorter than the default (`SNAPSHOT_TOKEN_TTL_SECONDS`): set
   * by tests (`OA_TEST_SNAPSHOT_TTL_SECONDS`) to see one expire without waiting. It can only shorten it.
   */
  snapshotTtlSeconds?: number;
  /**
   * The MCP Events extension (`OA_MCP_EVENTS`), and with it revision 2026-07-28: the delivery modes offered. Absent:
   * `/mcp` speaks the `initialize` era only, as before.
   */
  events?: { delivery: McpEventDelivery[] };
}

/** The delivery modes `OA_MCP_EVENTS=1` offers. */
export const MCP_EVENT_DELIVERIES: readonly McpEventDelivery[] = ['poll', 'push'];

/** Every delivery mode this host can offer: `webhook` only when `OA_MCP_EVENTS` names it, since it makes the host send requests out. */
export const MCP_EVENT_DELIVERY_MODES: readonly McpEventDelivery[] = ['poll', 'push', 'webhook'];

/** `OA_MCP_EVENTS`: off when unset, empty or `0`; `1` (or `true`) for {@link MCP_EVENT_DELIVERIES}; else a list of modes. */
export function parseMcpEvents(value: string | undefined): McpConfig['events'] {
  const text = value?.trim().toLowerCase() ?? '';
  if (text === '' || text === '0' || text === 'false') return undefined;
  if (text === '1' || text === 'true') return { delivery: [...MCP_EVENT_DELIVERIES] };
  const delivery: McpEventDelivery[] = [];
  for (const mode of text.split(',').map((s) => s.trim()).filter(Boolean)) {
    if (!MCP_EVENT_DELIVERY_MODES.includes(mode as McpEventDelivery)) {
      throw new ConfigError('OA_MCP_EVENTS', `"${mode}" is not a delivery mode this host offers (${MCP_EVENT_DELIVERY_MODES.join(', ')}); or set it to 1 for ${MCP_EVENT_DELIVERIES.join(' and ')}.`);
    }
    if (!delivery.includes(mode as McpEventDelivery)) delivery.push(mode as McpEventDelivery);
  }
  return delivery.length ? { delivery } : undefined;
}

/** Whether a host name is this machine or a private network's (`localhost`, loopback and private literals). */
export function isLocalHostname(hostname: string): boolean {
  // A fully qualified name (`localhost.`) is the same name.
  const name = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  return name === 'localhost' || name.endsWith('.localhost') || isPrivateAddress(name);
}

/** Whether a dotted IPv4 address (four decimal parts) is loopback, private, link-local, CGNAT or another non-public range. */
function isPrivateV4(a: number, b: number): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** An IPv6 literal's 16 bytes (a trailing dotted IPv4 part allowed), or null when it is not one. */
export function ipv6Bytes(text: string): Uint8Array | null {
  let ip = text;
  const zone = ip.indexOf('%');
  if (zone >= 0) ip = ip.slice(0, zone);
  if (!/^[0-9a-f:.]+$/.test(ip) || !ip.includes(':')) return null;
  const words: number[] = [];
  const v4 = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) {
    const parts = v4.slice(2, 6).map(Number);
    if (parts.some((p) => p > 255)) return null;
    ip = `${v4[1]}${((parts[0]! << 8) | parts[1]!).toString(16)}:${((parts[2]! << 8) | parts[3]!).toString(16)}`;
  }
  if (ip.includes('.')) return null;
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const parse = (half: string): number[] | null => {
    if (half === '') return [];
    const out: number[] = [];
    for (const group of half.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
      out.push(parseInt(group, 16));
    }
    return out;
  };
  const head = parse(halves[0]!);
  const tail = halves.length === 2 ? parse(halves[1]!) : [];
  if (!head || !tail) return null;
  if (halves.length === 2) {
    if (head.length + tail.length > 7) return null;
    words.push(...head, ...new Array<number>(8 - head.length - tail.length).fill(0), ...tail);
  } else {
    if (head.length !== 8) return null;
    words.push(...head);
  }
  const bytes = new Uint8Array(16);
  words.forEach((word, i) => {
    bytes[i * 2] = word >> 8;
    bytes[i * 2 + 1] = word & 0xff;
  });
  return bytes;
}

/**
 * Whether an IP literal is loopback, private, link-local, unspecified, CGNAT or another non-public range. An IPv6
 * literal is judged from its bytes, whatever its spelling: one that carries an IPv4 address (IPv4-mapped
 * `::ffff:0:0/96`, IPv4-translated `::ffff:0:0:0/96`, IPv4-compatible `::/96`, NAT64 `64:ff9b::/96`, 6to4 `2002::/16`)
 * is judged by that address; NAT64's local-use `64:ff9b:1::/48` and Teredo `2001::/32` (which hide where they lead)
 * count as private, as do unique-local, link-local, site-local and multicast addresses. Text that has a colon and is
 * no IPv6 address counts as private. Runtime-neutral (Node and Workers).
 */
export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, '');
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) return isPrivateV4(Number(v4[1]), Number(v4[2]));
  if (!ip.includes(':')) return false;
  const b = ipv6Bytes(ip);
  if (!b) return true;
  const zeros = (from: number, to: number): boolean => b.slice(from, to).every((x) => x === 0);
  const embedded = (at: number): boolean => isPrivateV4(b[at]!, b[at + 1]!);
  // ::/96 (with :: and ::1): IPv4-compatible; 0.0.0.0/8 makes the unspecified and loopback addresses private.
  if (zeros(0, 12)) return embedded(12);
  // ::ffff:0:0/96 mapped, ::ffff:0:0:0/96 translated.
  if (zeros(0, 10) && b[10] === 0xff && b[11] === 0xff) return embedded(12);
  if (zeros(0, 8) && b[8] === 0xff && b[9] === 0xff && b[10] === 0 && b[11] === 0) return embedded(12);
  const w0 = (b[0]! << 8) | b[1]!;
  const w1 = (b[2]! << 8) | b[3]!;
  // NAT64: the well-known prefix carries an IPv4 address; the local-use one leads anywhere.
  if (w0 === 0x64 && w1 === 0xff9b) return zeros(4, 12) ? embedded(12) : true;
  if (w0 === 0x2002) return embedded(2);
  if (w0 === 0x2001 && w1 === 0) return true;
  // fc00::/7 unique local, fe80::/10 link-local, fec0::/10 site-local, ff00::/8 multicast.
  return (w0 & 0xfe00) === 0xfc00 || (w0 & 0xffc0) === 0xfe80 || (w0 & 0xffc0) === 0xfec0 || (w0 & 0xff00) === 0xff00;
}

/** A redirect URI a client may register: absolute, no fragment, https, http on a loopback host, or an app's own scheme. */
export function redirectUriProblem(value: unknown): string | null {
  if (typeof value !== 'string' || !value || value.length > 2000) return 'is not a URL';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'is not an absolute URL';
  }
  if (url.hash || value.includes('#')) return 'has a fragment';
  if (url.protocol === 'https:') return null;
  if (url.protocol === 'http:') return isLoopbackHost(url.hostname) ? null : 'is http on a host other than this computer (use https)';
  if (/^(javascript|data|file|blob|vbscript|about):$/.test(url.protocol)) return 'has a scheme that cannot be a redirect';
  // A native app's private scheme (com.example.app:/callback, cursor://…).
  return /^[a-z][a-z0-9+.-]*:$/.test(url.protocol) ? null : 'has an unusable scheme';
}

/** Whether a host name is this computer: `localhost`, `127.0.0.0/8` or `::1`. */
export function isLoopbackHost(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return name === 'localhost' || name.endsWith('.localhost') || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(name) || name === '::1';
}

/** The MCP settings for a host configuration and its environment. */
export function parseMcpConfig(env: Record<string, string | undefined>, config: Pick<HostConfig, 'appOrigin'>): McpConfig {
  const origins: string[] = [];
  for (const raw of (env.OA_MCP_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    let origin: string;
    try {
      origin = new URL(raw).origin;
    } catch {
      throw new ConfigError('OA_MCP_ORIGINS', `"${raw}" is not an origin.`);
    }
    if (origin === 'null' || origin !== raw.replace(/\/$/, '')) throw new ConfigError('OA_MCP_ORIGINS', `"${raw}" is not an origin (scheme://host[:port], no path).`);
    origins.push(origin);
  }

  const clients: PreregisteredClient[] = [];
  const text = env.OA_OAUTH_CLIENTS?.trim();
  if (text) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new ConfigError('OA_OAUTH_CLIENTS', 'is not JSON.');
    }
    if (!Array.isArray(parsed)) throw new ConfigError('OA_OAUTH_CLIENTS', 'must be a JSON array of {"client_id", "client_name", "redirect_uris"}.');
    for (const entry of parsed as unknown[]) {
      const record = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
      const clientId = record.client_id;
      if (typeof clientId !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(clientId) || /^https?:/.test(clientId)) {
        throw new ConfigError('OA_OAUTH_CLIENTS', 'each client_id is 1-100 letters, digits, ".", "_", ":" or "-", and not a URL.');
      }
      const uris = record.redirect_uris;
      if (!Array.isArray(uris) || uris.length === 0) throw new ConfigError('OA_OAUTH_CLIENTS', `${clientId}: redirect_uris must list at least one URL.`);
      for (const uri of uris) {
        const problem = redirectUriProblem(uri);
        if (problem) throw new ConfigError('OA_OAUTH_CLIENTS', `${clientId}: the redirect URI ${String(uri)} ${problem}.`);
      }
      const name = typeof record.client_name === 'string' && record.client_name.trim() ? record.client_name.trim().slice(0, 100) : clientId;
      clients.push({ clientId, name, redirectUris: uris as string[] });
    }
  }

  const ttlText = env.OA_TEST_SNAPSHOT_TTL_SECONDS?.trim();
  let snapshotTtlSeconds: number | undefined;
  if (ttlText) {
    const ttl = Number(ttlText);
    if (!Number.isInteger(ttl) || ttl < 1 || ttl > SNAPSHOT_TOKEN_TTL_SECONDS) throw new ConfigError('OA_TEST_SNAPSHOT_TTL_SECONDS', `must be a whole number of seconds from 1 to ${SNAPSHOT_TOKEN_TTL_SECONDS}.`);
    snapshotTtlSeconds = ttl;
  }

  const events = parseMcpEvents(env.OA_MCP_EVENTS);

  return {
    resource: `${config.appOrigin}${MCP_PATH}`,
    issuer: config.appOrigin,
    origins,
    clients,
    local: isLocalHostname(new URL(config.appOrigin).hostname),
    ...(snapshotTtlSeconds !== undefined ? { snapshotTtlSeconds } : {}),
    ...(events ? { events } : {}),
  };
}
