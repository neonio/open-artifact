/**
 * Sign-in through Cloudflare Access: the site sits behind an Access application, which signs people in before a
 * request reaches the host and sends who they are as a JWT in the `Cf-Access-Jwt-Assertion` header.
 *
 * The header is never trusted as it comes (a request could reach the host some other way, e.g. the `workers.dev`
 * address, or name the header itself). It counts only when:
 *
 * - it is a compact JWS signed RS256 (or ES256) by a key of the team's JWKS
 *   (`<teamDomain>/cdn-cgi/access/certs`, cached an hour, fetched with the same 10-second timeout as the other
 *   providers' requests; a token naming an unknown `kid` refetches it once, for key rotation);
 * - `iss` is the team domain, `aud` contains the configured AUD (another Access application's token is refused);
 * - `exp` is in the future and `nbf`, when present, is not (with a minute's leeway);
 * - it names a person: a `sub` and an `email`. A service token's assertion (no `sub`, a `common_name`) is no person
 *   and signs nobody in.
 *
 * The identity is `sub`, `email` (Access has checked it with its identity provider, so it counts as verified) and
 * `groups` when the token carries them (group names, or `{ name }` objects). `authenticate` (`session.ts`) turns a
 * valid assertion into a session; sign-out explains that Access keeps its own session and links to the team's
 * logout address ({@link accessLogoutUrl}).
 */

import type { AuthConfig } from '../types.ts';
import { fetchJson } from './fetch.ts';
import { audienceOf, decodeJwt, jwkFits, sameIssuer, timeClaimsProblem, trimSlash, verifyJws, type JwtAlgorithm, type PublicJwk } from './jwt.ts';
import type { ExternalIdentity, IdentityProvider } from './provider.ts';

/** The request header Access puts its assertion in. */
export const ACCESS_JWT_HEADER = 'cf-access-jwt-assertion';
/** The provider id (identities are stored under it). */
export const CLOUDFLARE_ACCESS_PROVIDER = 'cloudflare-access';
/** How long the team's keys are kept, ms. */
export const ACCESS_KEYS_MS = 3600_000;

export type CloudflareAccessConfig = Extract<AuthConfig, { kind: 'cloudflare-access' }>;

/** The team's logout address (ends the Access session; the host's own cookie is cleared separately). */
export function accessLogoutUrl(config: Pick<CloudflareAccessConfig, 'teamDomain'>): string {
  return `${trimSlash(config.teamDomain)}/cdn-cgi/access/logout`;
}

/** The team's key set address. */
export function accessCertsUrl(config: Pick<CloudflareAccessConfig, 'teamDomain'>): string {
  return `${trimSlash(config.teamDomain)}/cdn-cgi/access/certs`;
}

/** Group names from a token's `groups` claim (strings, or objects with a `name`). */
function groupsOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const names = value
    .map((entry) => (typeof entry === 'string' ? entry : entry && typeof entry === 'object' && typeof (entry as { name?: unknown }).name === 'string' ? (entry as { name: string }).name : ''))
    .map((name) => name.trim())
    .filter((name) => name !== '' && name.length <= 200);
  return [...new Set(names)].slice(0, 100);
}

/**
 * How long one kind of refusal stays out of the host's log once written there, ms. Access sends its assertion with
 * every request, so a key fetch that keeps failing would otherwise write a line per request.
 */
export const ACCESS_REFUSAL_LOG_MS = 600_000;

/** A value from the token's header, as a log line shows it (quoted, short: anyone can send the header). */
const shown = (value: unknown): string => JSON.stringify(String(value).slice(0, 64));

/**
 * The Access provider. `fetcher` fetches the team's keys (tests stub it); `log` hears why `verify` refused an
 * assertion. A request's refused assertion (`fromRequest`) goes to the host's log, one line per kind of refusal every
 * {@link ACCESS_REFUSAL_LOG_MS} from each process (each isolate, on Workers): a person who passed Access but is not signed in shows up there with the reason.
 */
export function cloudflareAccessProvider(config: CloudflareAccessConfig, fetcher: typeof fetch, log?: (line: string) => void): IdentityProvider & {
  verify(token: string, nowMs: number): Promise<ExternalIdentity | null>;
} {
  let keys: { value: PublicJwk[]; at: number } | null = null;
  let loading: Promise<PublicJwk[]> | null = null;

  async function load(): Promise<PublicJwk[]> {
    const doc = await fetchJson(fetcher, accessCertsUrl(config));
    const list = typeof doc === 'object' && doc !== null ? (doc as { keys?: unknown }).keys : undefined;
    if (!Array.isArray(list)) throw new Error(`${accessCertsUrl(config)} is not a JWKS`);
    return list.filter((key): key is PublicJwk => typeof key === 'object' && key !== null);
  }

  async function jwks(nowMs: number, refresh: boolean): Promise<PublicJwk[]> {
    if (keys && !refresh && nowMs - keys.at < ACCESS_KEYS_MS) return keys.value;
    // One fetch at a time, however many requests ask together.
    loading ??= load().finally(() => {
      loading = null;
    });
    const value = await loading;
    keys = { value, at: nowMs };
    return value;
  }

  const pick = (list: PublicJwk[], alg: JwtAlgorithm, kid: string | undefined): PublicJwk[] => {
    const fitting = list.filter((key) => jwkFits(key, alg));
    return kid !== undefined ? fitting.filter((key) => key.kid === kid) : fitting;
  };

  const line = (why: string): string => `cloudflare access: assertion refused (${why})`;
  /** When each kind of refusal last went to the host's log. */
  const logged = new Map<string, number>();

  /** Verifies `token`; a refusal tells `report` why, and its kind (a fixed word: the reason without what the token said). */
  async function check(token: string, nowMs: number, report: (why: string, kind: string) => void): Promise<ExternalIdentity | null> {
    const refuse = (why: string, kind: string = why): null => {
      report(why, kind);
      return null;
    };
    const jwt = decodeJwt(token.trim());
    if (!jwt) return refuse('not a JWT');
    const alg = jwt.header.alg;
    if (alg !== 'RS256' && alg !== 'ES256') return refuse(`alg ${shown(alg)}`, 'alg');
    let candidates: PublicJwk[];
    try {
      candidates = pick(await jwks(nowMs, false), alg, jwt.header.kid);
      if (candidates.length === 0) candidates = pick(await jwks(nowMs, true), alg, jwt.header.kid);
    } catch (error) {
      return refuse(`keys: ${error instanceof Error ? error.message : String(error)}`, 'keys');
    }
    if (candidates.length === 0) return refuse(`no key ${jwt.header.kid === undefined ? '(no kid)' : shown(jwt.header.kid)}`, 'no key');
    let verified = false;
    for (const key of candidates) if ((verified = await verifyJws(jwt, key))) break;
    if (!verified) return refuse('bad signature');

    const c = jwt.claims;
    const now = Math.floor(nowMs / 1000);
    if (!sameIssuer(c.iss, config.teamDomain)) return refuse('wrong iss');
    if (!audienceOf(c).includes(config.aud)) return refuse('wrong aud');
    const timeProblem = timeClaimsProblem(c, now);
    if (timeProblem) return refuse(timeProblem);
    if (typeof c.sub !== 'string' || c.sub === '') return refuse('no sub (a service token?)');
    const email = typeof c.email === 'string' && c.email.includes('@') ? c.email.trim().toLowerCase() : undefined;
    if (!email) return refuse('no email');
    const groups = groupsOf(c.groups);
    const name = typeof c.name === 'string' && c.name.trim() ? c.name.trim().slice(0, 80) : undefined;
    return { provider: CLOUDFLARE_ACCESS_PROVIDER, subject: c.sub, email, emailVerified: true, ...(name ? { name } : {}), ...(groups ? { groups } : {}) };
  }

  function verify(token: string, nowMs: number): Promise<ExternalIdentity | null> {
    return check(token, nowMs, (why) => log?.(line(why)));
  }

  return {
    id: CLOUDFLARE_ACCESS_PROVIDER,
    name: 'Cloudflare Access',
    async fromRequest(request, ctx) {
      const token = request.headers.get(ACCESS_JWT_HEADER);
      if (!token) return null;
      const nowMs = ctx.now().getTime();
      return check(token, nowMs, (why, kind) => {
        const last = logged.get(kind);
        if (last !== undefined && nowMs - last < ACCESS_REFUSAL_LOG_MS) return;
        logged.set(kind, nowMs);
        ctx.log(line(why));
      });
    },
    verify,
  };
}
