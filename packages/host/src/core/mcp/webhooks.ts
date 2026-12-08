/**
 * Feedback as MCP events by webhook (the Events extension's `events/subscribe`, while `OA_MCP_EVENTS` names
 * `webhook`): the host POSTs each `artifact.feedback` event, signed (Standard Webhooks), to a URL an MCP connection
 * subscribed, so a client with no stream open is still told.
 *
 * - Who subscribes is one MCP connection (one agent token, with the `comments` scope), as for `events/poll` and
 *   `events/stream` (`events.ts`), and it gets the same wakes: its person's, on artifacts it read or wrote. One
 *   subscription per token and event name: the same key again (token, URL, name, arguments) is a refresh (a new
 *   secret, a new expiry, active again); another URL is refused (`-32025`) until the first is unsubscribed.
 *   Subscriptions live {@link WEBHOOK_TTL} (an hour unless the client asks otherwise, a day at most) and are removed
 *   when expired; a client keeps one by subscribing again.
 * - A URL is https, carries no user name or password, and is no private, loopback or link-local address, by name and,
 *   where a resolver is given (Node), by what the name resolves to; an app on a local origin (development, tests) may
 *   use local addresses and http. It is checked when subscribing and again before every POST. A POST follows no
 *   redirect (a 3xx is a failure), waits {@link WEBHOOK_TIMEOUT_MS} at most, and reads little of the answer.
 * - Before the first delivery to a URL, the subscribe request itself POSTs a `verification` envelope: the endpoint
 *   proves it wants the deliveries by echoing the challenge (`-32027` otherwise). A refresh does not verify again.
 * - Taking is in two steps, since only a 2xx says the endpoint has an event. A reservation is bound to the delivery
 *   that made it: a release while its POST is under way leaves it to the runner, which confirms it on a 2xx (the
 *   endpoint may so get one event after an unsubscribe) or gives it back; no wake is ever taken twice. A wake is first reserved: taken for every
 *   other taker (Links, tool calls, `wait`, other connections) but pending, so no poll or stream replays it and its
 *   requests are not taken. The endpoint's 2xx confirms it: it joins the connection's log and its requests are taken
 *   (the page says so). A failed POST is tried again after {@link WEBHOOK_RETRY_MS}; when the attempts run out the wake
 *   goes back to the outbox for any other taker and the subscription is suspended (nothing more is reserved for it)
 *   until a refresh. A 410 or 413 is not retried: that wake goes back, and the subscription does not reserve it again.
 * - A subscription sends one event at a time, in its log's order: the next waits while one is retried.
 * - Subscribing (or refreshing a suspended one) with a cursor sends the log after it again; those POSTs are no
 *   reservations. The cursor a subscribe answers, and each event's, never passes an event not yet confirmed.
 * - Before each POST the token is checked: revoked, without `comments`, or its person disabled ends the subscription
 *   (its reservations go back; the endpoint is sent a `terminated` envelope if it can be).
 *
 * The state is all in the catalog (`McpStore`), so any runner may work it; the runtime only says when ({@link
 * McpWebhooks.run}): on the person's `outbox` event (a new wake, a subscription made, a connection that touched an
 * artifact with feedback waiting), and at the next delivery's due time. Never on a timer of its own.
 */

import {
  FEEDBACK_EVENT,
  MCP_EVENTS_ERRORS,
  MCP_WEBHOOK_ERROR_CATEGORIES,
  MCP_WEBHOOK_HEADERS,
  McpEventsError,
  canonicalJson,
  constantTimeEqual,
  mcpWebhookEnvelope,
  shellPath,
  signWebhook,
  webhookMessageId,
  type McpEventOccurrence,
  type McpWebhookDeliveryStatus,
  type McpWebhookErrorCategory,
  type McpWebhookSubscribeRequest,
  type McpWebhookSubscribeResult,
  type McpWebhookUnsubscribeRequest,
} from '@openartifactsai/protocol';
import type { Catalog } from '../catalog/catalog.ts';
import { decryptString, encryptString, randomToken, sha256Hex } from '../crypto.ts';
import type { HostEvents } from '../events.ts';
import type { AgentPrincipal } from '../types.ts';
import { isLocalHostname, isPrivateAddress, type McpConfig } from './config.ts';
import { HOST_EVENT_POLL_MAX, eventCursorOf, feedbackEventIdOf, feedbackRefusal, hostFeedbackData, refusalMessage, replayStartOf } from './events.ts';
import { McpStore, type EventWakeRecord, type WebhookDeliveryRecord, type WebhookSubscriptionRecord } from './store.ts';

/** A subscription's lifetime, ms: the client's suggestion within these bounds, else the default; "no expiry" is the longest. */
export const WEBHOOK_TTL = Object.freeze({ minMs: 60_000, maxMs: 24 * 3600_000, defaultMs: 3600_000 });

/** The waits before each retry of a failed POST, ms: five attempts in all, over about eight minutes. */
export const WEBHOOK_RETRY_MS: readonly number[] = [10_000, 30_000, 120_000, 300_000];

/** How long a POST may take, ms. */
export const WEBHOOK_TIMEOUT_MS = 5_000;

/** The most of an endpoint's answer read (the challenge's echo is small), bytes. */
export const WEBHOOK_MAX_ANSWER_BYTES = 4 * 1024;

/** How long a replaced secret still signs after a refresh (both signatures are sent), ms. */
export const WEBHOOK_SECRET_GRACE_MS = 5 * 60_000;

/** How long an attempt holds its delivery: a runner that stopped mid-POST leaves it due again after this, ms. */
export const WEBHOOK_LEASE_MS = 60_000;

/** How long a runner waits before it runs again after a run failed, ms. */
export const WEBHOOK_RUN_RETRY_MS = 30_000;

/** The most rows of a log a subscribe sends again (the newest; `truncated` when there were more). */
export const WEBHOOK_REPLAY_MAX = HOST_EVENT_POLL_MAX;

/** The purpose a secret is sealed under (`encryptString`). */
const SECRET_PURPOSE = 'mcp-webhook-secret';

/** Wakes reserved for one subscription in one statement. */
const RESERVE_PAGE = 100;

/** The outbound requests webhook delivery makes, and a resolver for the address check (Node; Workers have none). */
export interface WebhookFetch {
  fetch(url: string, init: RequestInit): Promise<Response>;
  lookup?(hostname: string): Promise<string[]>;
}

/** Why a URL may not receive webhooks, or null. `local`: the app's own origin is local (development and tests). */
export function webhookUrlProblem(value: string, local: boolean): string | null {
  if (value.length > 2000) return 'is too long.';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'is not an absolute URL.';
  }
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return 'must use https.';
  if (url.username || url.password) return 'may not carry a user name or password.';
  if (!local && isLocalHostname(url.hostname)) return 'names a private or local address.';
  return null;
}

/** {@link webhookUrlProblem}, and with a resolver, whether the name resolves to a private or local address. */
export async function webhookAddressProblem(value: string, deps: Pick<WebhookFetch, 'lookup'>, local: boolean): Promise<string | null> {
  const problem = webhookUrlProblem(value, local);
  if (problem || local || !deps.lookup) return problem;
  const host = new URL(value).hostname.replace(/^\[|\]$/g, '');
  let addresses: string[];
  try {
    addresses = await deps.lookup(host);
  } catch {
    return 'names a host that does not resolve.';
  }
  return addresses.length === 0 || addresses.some((address) => isPrivateAddress(address)) ? 'resolves to a private or local address.' : null;
}

/** A subscription's id: `sub_` and a digest of its key (the token, the URL, the event name and the arguments). */
export async function webhookSubscriptionId(tokenId: string, url: string, name: string, args: Record<string, unknown>): Promise<string> {
  return `sub_${(await sha256Hex(canonicalJson([tokenId, url, name, args]))).slice(0, 32)}`;
}

/** What one POST came to. */
type PostOutcome = { ok: true; status: number; text: string } | { ok: false; status?: number; category: McpWebhookErrorCategory };

/** The category of a failed `fetch` (never the error's own words: they could tell a caller about the endpoint). */
function failureOf(error: unknown, timedOut: boolean): McpWebhookErrorCategory {
  if (timedOut) return 'timeout';
  const text = `${error instanceof Error ? `${error.message} ${String((error as { cause?: { code?: unknown; message?: unknown } }).cause?.code ?? '')} ${String((error as { cause?: { message?: unknown } }).cause?.message ?? '')}` : String(error)}`;
  return /cert|ssl|tls|handshake/i.test(text) ? 'tls_error' : 'connection_refused';
}

/** At most `max` bytes of an answer's body, as text; the rest is not read. */
async function readSome(response: Response, max: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size <= max) {
      const step = await reader.read();
      if (step.done) break;
      chunks.push(step.value);
      size += step.value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const out = new Uint8Array(Math.min(size, max));
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, Math.min(chunk.byteLength, out.byteLength - offset));
    out.set(part, offset);
    offset += part.byteLength;
    if (offset >= out.byteLength) break;
  }
  return new TextDecoder().decode(out);
}

export interface McpWebhooksOptions {
  catalog: Catalog;
  config: McpConfig;
  /** The site's signing keys: a secret is sealed with the first, and opened with any. */
  signingKeys: readonly string[];
  /** The host's events: `outbox` when a wake goes back to the outbox or a subscription is made; `request-state` when a delivery takes requests. */
  events: Pick<HostEvents, 'emit'>;
  deps: WebhookFetch;
  now?: () => Date;
  log?: (line: string) => void;
  retryMs?: readonly number[];
  timeoutMs?: number;
}

/** What a run did, and when the next one is wanted. */
export interface WebhookRun {
  /** POSTs made. */
  posts: number;
  /** The run stopped at its cap with deliveries still due: run again now. */
  more: boolean;
  /** When the next delivery is due (ms since the epoch), or null for none. */
  next: number | null;
}

/** Webhook delivery of feedback events (see the module comment): subscribing, and the runs that deliver. */
export class McpWebhooks {
  readonly #store: McpStore;
  readonly #catalog: Catalog;
  readonly #o: McpWebhooksOptions;
  readonly #now: () => Date;
  readonly #retry: readonly number[];

  constructor(options: McpWebhooksOptions) {
    this.#o = options;
    this.#catalog = options.catalog;
    this.#now = options.now ?? (() => new Date());
    this.#store = new McpStore(options.catalog, this.#now);
    this.#retry = options.retryMs ?? WEBHOOK_RETRY_MS;
  }

  #iso(offsetMs = 0): string {
    return new Date(this.#now().getTime() + offsetMs).toISOString();
  }

  #log(line: string): void {
    (this.#o.log ?? (() => undefined))(line);
  }

  #local(): boolean {
    return this.#o.config.local;
  }

  // ---- Subscribing --------------------------------------------------------------------------------------------------

  /** One `events/subscribe` of a connection (params checked by `webhookSubscribeRequest`). */
  async subscribe(agent: AgentPrincipal, request: McpWebhookSubscribeRequest): Promise<McpWebhookSubscribeResult> {
    if (!agent.scopes.includes('comments')) {
      throw new McpEventsError(MCP_EVENTS_ERRORS.forbidden, 'This connection was not allowed to hear comments (it lacks the comments scope). Ask the person to connect the app again and allow it.', {
        reason: 'insufficient_scope',
      });
    }
    const problem = await webhookAddressProblem(request.url, this.#o.deps, this.#local());
    if (problem) throw new McpEventsError(MCP_EVENTS_ERRORS.invalidParams, `delivery.url ${problem}`);
    const id = await webhookSubscriptionId(agent.id, request.url, request.name, request.arguments);
    let existing = await this.#store.webhookSubscriptionOf(agent.id, request.name);
    if (existing && existing.expiresAt <= this.#iso()) {
      // Lapsed: as if it had never been (a fresh subscription, verified again).
      await this.#remove(existing);
      existing = undefined;
    }
    if (existing && existing.id !== id) {
      throw new McpEventsError(MCP_EVENTS_ERRORS.resourceExhausted, `This connection already has a webhook subscription to ${request.name} at another URL; unsubscribe it first.`, { limit: 'subscriptions', max: 1 });
    }
    const verifiedAt = existing?.verifiedAt ?? (await this.#verify(id, request.url, request.secret));
    const ttl = request.ttlMs === undefined ? WEBHOOK_TTL.defaultMs : request.ttlMs === null ? WEBHOOK_TTL.maxMs : Math.min(WEBHOOK_TTL.maxMs, Math.max(WEBHOOK_TTL.minMs, request.ttlMs));
    const expiresAt = this.#iso(ttl);
    // A new secret: the one it replaces signs too for a while, so a POST signed before the client switched still verifies.
    const before = existing ? await decryptString(existing.secretEnc, this.#o.signingKeys, SECRET_PURPOSE) : null;
    let previous: { enc: string | null; until: string | null } = { enc: null, until: null };
    if (existing && before !== null && before !== request.secret) previous = { enc: existing.secretEnc, until: this.#iso(WEBHOOK_SECRET_GRACE_MS) };
    else if (existing?.previousUntil && existing.previousUntil > this.#iso()) previous = { enc: existing.previousSecretEnc, until: existing.previousUntil };
    await this.#store.putWebhookSubscription({
      id,
      tokenId: agent.id,
      userId: agent.user.id,
      name: request.name,
      arguments: request.arguments,
      url: request.url,
      secretEnc: await encryptString(request.secret, this.#o.signingKeys, SECRET_PURPOSE),
      previousSecretEnc: previous.enc,
      previousUntil: previous.until,
      expiresAt,
      verifiedAt,
    });
    // A cursor starts delivery from there when delivery is not going on already (a new subscription, or one suspended);
    // for a live one it is behind what is in flight, and changes nothing.
    let truncated = false;
    if (request.cursor !== null && (!existing || !existing.active)) {
      const since = request.maxAgeMs === undefined ? undefined : this.#iso(-request.maxAgeMs);
      const start = await replayStartOf(this.#store, agent.id, request.cursor, since);
      const rows = await this.#store.replayWakes(agent.id, start.after, { ...(since ? { since } : {}), limit: WEBHOOK_REPLAY_MAX + 1, newest: true });
      truncated = start.truncated || rows.length > WEBHOOK_REPLAY_MAX;
      await this.#store.queueReplays({ id, tokenId: agent.id }, rows.slice(-WEBHOOK_REPLAY_MAX).map((row) => row.id), this.#iso());
    }
    // Where the connection's log stands, or just before the first delivery still to make when that is earlier.
    const head = await this.#store.eventsHead(agent.id);
    const backlog = await this.#store.webhookBacklogStart(id);
    const cursor = eventCursorOf(backlog && (backlog.seq < head.seq || (backlog.seq === head.seq && backlog.id < head.id)) ? backlog : head);
    // Whatever waits for the connection now has somewhere to go.
    this.#o.events.emit('outbox', { userId: agent.user.id });
    return { id, refreshBefore: expiresAt, cursor, truncated, ...(existing ? { deliveryStatus: deliveryStatusOf(existing) } : {}) };
  }

  /** One `events/unsubscribe`: the subscription goes, and what it reserved and had not confirmed goes back to the outbox. */
  async unsubscribe(agent: AgentPrincipal, request: McpWebhookUnsubscribeRequest): Promise<void> {
    const id = await webhookSubscriptionId(agent.id, request.url, request.name, request.arguments);
    const subscription = await this.#store.webhookSubscription(id);
    if (!subscription || subscription.tokenId !== agent.id) throw new McpEventsError(MCP_EVENTS_ERRORS.notFound, 'No such subscription.', { kind: 'subscription' });
    await this.#remove(subscription);
  }

  /** The verification handshake: the time it passed (ISO), or `-32027` with why it did not. */
  async #verify(id: string, url: string, secret: string): Promise<string> {
    const challenge = randomToken(24);
    const outcome = await this.#post(url, [secret], webhookMessageId('verification'), id, JSON.stringify(mcpWebhookEnvelope.verification(challenge)));
    let echoed: unknown;
    if (outcome.ok) {
      try {
        echoed = (JSON.parse(outcome.text) as { challenge?: unknown } | null)?.challenge;
      } catch {
        echoed = undefined;
      }
    }
    const reason: McpWebhookErrorCategory | null = !outcome.ok ? outcome.category : typeof echoed === 'string' && constantTimeEqual(echoed, challenge) ? null : 'challenge_failed';
    if (reason) throw new McpEventsError(MCP_EVENTS_ERRORS.callbackEndpoint, `The callback endpoint failed verification (${reason}).`, { reason });
    return this.#iso();
  }

  // ---- Delivering ---------------------------------------------------------------------------------------------------

  /**
   * One run: reserves what waits for the active subscriptions of `users` (`'all'`: everyone's; `[]`: no one's, only the
   * deliveries due), then makes the deliveries that are due, at most `maxPosts` POSTs.
   */
  async run(users: readonly string[] | 'all', options: { maxPosts?: number } = {}): Promise<WebhookRun> {
    const max = options.maxPosts ?? Infinity;
    let posts = 0;
    for (const subscription of await this.#store.activeWebhookSubscriptions(users === 'all' ? null : users)) {
      const refusal = await feedbackRefusal(this.#catalog, subscription.tokenId, subscription.userId);
      if (!refusal) {
        await this.#reserve(subscription);
        continue;
      }
      // A `terminated` POST counts against the cap; a subscription left over is ended by the next run.
      if (posts >= max) return { posts, more: true, next: await this.#store.nextWebhookDue() };
      posts += await this.#terminate(subscription, refusal);
    }
    for (;;) {
      const due = await this.#store.dueWebhookDeliveries(20);
      let worked = false;
      for (const delivery of due) {
        if (posts >= max) return { posts, more: true, next: await this.#store.nextWebhookDue() };
        if (!(await this.#store.leaseWebhookDelivery(delivery, this.#iso(WEBHOOK_LEASE_MS)))) continue;
        posts += await this.#deliver({ ...delivery, attempts: delivery.attempts + 1 });
        worked = true;
      }
      if (!worked) break;
    }
    return { posts, more: false, next: await this.#store.nextWebhookDue() };
  }

  /** Removes the subscriptions whose time ran out (their reservations go back to the outbox); how many. */
  async purgeExpired(): Promise<number> {
    let removed = 0;
    for (;;) {
      const expired = await this.#store.expiredWebhookSubscriptions();
      for (const subscription of expired) await this.#remove(subscription);
      removed += expired.length;
      if (expired.length < 100) return removed;
    }
  }

  /** The upkeep's pass: expired subscriptions removed, then a run for everyone. */
  async sweep(options: { maxPosts?: number } = {}): Promise<WebhookRun & { expired: number }> {
    const expired = await this.purgeExpired();
    return { ...(await this.run('all', options)), expired };
  }

  /** Reserves the wakes waiting for a subscription, a page at a time. */
  async #reserve(subscription: WebhookSubscriptionRecord): Promise<void> {
    for (;;) {
      const candidates = await this.#store.reservableWakes(subscription, RESERVE_PAGE);
      if (candidates.length === 0) return;
      const seq = await this.#store.nextEventsSeq();
      const reserved = await this.#store.reserveWakes(subscription, candidates.map((row) => row.id), seq, this.#iso());
      if (candidates.length < RESERVE_PAGE || reserved.length === 0) return;
    }
  }

  /** One attempt of a delivery (its lease taken): how many POSTs it made. */
  async #deliver(delivery: WebhookDeliveryRecord): Promise<number> {
    const subscription = await this.#store.webhookSubscription(delivery.subscriptionId);
    if (!subscription || !subscription.active) {
      await this.#giveBack(delivery, subscription?.userId);
      return 0;
    }
    if (subscription.expiresAt <= this.#iso()) {
      await this.#remove(subscription, delivery.id);
      return 0;
    }
    const refusal = await feedbackRefusal(this.#catalog, subscription.tokenId, subscription.userId);
    if (refusal) return this.#terminate(subscription, refusal, delivery.id);
    const secrets = await this.#secrets(subscription);
    if (!secrets) {
      // Sealed with keys the site no longer has: a refresh brings the secret again.
      this.#log(`mcp webhooks: the secret of ${subscription.id} cannot be opened with the signing keys; suspended until the client subscribes again`);
      await this.#suspend(subscription, 'secret_unreadable', delivery.id);
      return 0;
    }
    const row = await this.#store.eventWake(delivery.outboxId);
    const occurrence = row ? await this.#occurrence(row) : null;
    if (!row) {
      await this.#store.dropWebhookDelivery(delivery);
      return 0;
    }
    if (!occurrence) {
      // A wake with nothing to say is no event: taken as if delivered.
      await this.#confirm(delivery, subscription);
      return 0;
    }
    // An address that is no longer safe is a failed attempt, with no POST made.
    const problem = await webhookAddressProblem(subscription.url, this.#o.deps, this.#local());
    const outcome: PostOutcome = problem ? { ok: false, category: 'connection_refused' } : await this.#post(subscription.url, secrets, delivery.id, subscription.id, JSON.stringify(occurrence));
    const posts = problem ? 0 : 1;
    if (outcome.ok) {
      // Confirms only what this delivery still holds (bound to it): an unsubscribe meanwhile left it to this runner.
      await this.#confirm(delivery, subscription);
      return posts;
    }
    // Unsubscribed, expired or suspended while the POST was under way: what it holds goes back now.
    const now = await this.#store.webhookSubscription(subscription.id);
    if (!now || !now.active) {
      await this.#giveBack(delivery, subscription.userId);
      return posts;
    }
    if (outcome.status === 410 || outcome.status === 413) {
      await this.#store.declineWebhookDelivery(delivery);
      if (!delivery.replay) this.#o.events.emit('outbox', { userId: subscription.userId });
      return posts;
    }
    if (delivery.attempts > this.#retry.length) {
      this.#log(`mcp webhooks: ${subscription.id} failed ${delivery.attempts} times (${outcome.category}); suspended until the client subscribes again`);
      await this.#suspend(subscription, outcome.category, delivery.id);
      return posts;
    }
    await this.#store.retryWebhookDelivery(delivery, this.#iso(this.#retry[delivery.attempts - 1]!), outcome.category);
    return posts;
  }

  async #confirm(delivery: WebhookDeliveryRecord, subscription: WebhookSubscriptionRecord): Promise<void> {
    const taken = await this.#store.confirmWebhookDelivery(delivery, subscription.tokenId);
    for (const item of taken) this.#o.events.emit('request-state', { id: item.artifactId, request: item.id, kind: item.kind, state: 'taken' });
  }

  /** Drops a delivery whose subscription went or is suspended; the row it holds goes back, and its person's takers are told. */
  async #giveBack(delivery: WebhookDeliveryRecord, userId: string | undefined): Promise<void> {
    const row = userId ? undefined : await this.#store.eventWake(delivery.outboxId);
    await this.#store.dropWebhookDelivery(delivery);
    const user = userId ?? row?.toUser;
    if (user) this.#o.events.emit('outbox', { userId: user });
  }

  /** `own`: the delivery whose attempt is the caller's (released too; others under way are left to their runners). */
  async #suspend(subscription: WebhookSubscriptionRecord, error: string, own?: string): Promise<void> {
    await this.#store.suspendWebhookSubscription(subscription.id, error, own);
    this.#o.events.emit('outbox', { userId: subscription.userId });
  }

  async #remove(subscription: WebhookSubscriptionRecord, own?: string): Promise<void> {
    await this.#store.deleteWebhookSubscription(subscription.id, own);
    this.#o.events.emit('outbox', { userId: subscription.userId });
  }

  /** Ends a subscription whose token may no longer hear feedback, and tries once to tell its endpoint: POSTs made. */
  async #terminate(subscription: WebhookSubscriptionRecord, reason: Parameters<typeof refusalMessage>[0], own?: string): Promise<number> {
    await this.#remove(subscription, own);
    const secrets = await this.#secrets(subscription);
    if (!secrets || (await webhookAddressProblem(subscription.url, this.#o.deps, this.#local()))) return 0;
    const body = JSON.stringify(mcpWebhookEnvelope.terminated(MCP_EVENTS_ERRORS.forbidden, 'Forbidden', { reason: refusalMessage(reason) }));
    await this.#post(subscription.url, secrets, webhookMessageId('terminated'), subscription.id, body);
    return 1;
  }

  /** The secrets a POST is signed with now (the current one, and the replaced one during its grace), or null when sealed with keys gone. */
  async #secrets(subscription: WebhookSubscriptionRecord): Promise<string[] | null> {
    const current = await decryptString(subscription.secretEnc, this.#o.signingKeys, SECRET_PURPOSE);
    if (current === null) return null;
    if (!subscription.previousSecretEnc || !subscription.previousUntil || subscription.previousUntil <= this.#iso()) return [current];
    const previous = await decryptString(subscription.previousSecretEnc, this.#o.signingKeys, SECRET_PURPOSE);
    return previous === null ? [current] : [current, previous];
  }

  /** A log row as the event a webhook POSTs (with the row's place as its cursor), or null for a wake with nothing to say. */
  async #occurrence(row: EventWakeRecord): Promise<McpEventOccurrence | null> {
    const artifact = (await this.#catalog.getArtifacts([row.artifactId])).get(row.artifactId);
    const data = hostFeedbackData(row, { id: row.artifactId, title: artifact?.title ?? row.artifactId }, this.#o.config.issuer + shellPath(row.artifactId));
    if (!data) return null;
    return { eventId: feedbackEventIdOf(row), name: FEEDBACK_EVENT, timestamp: row.createdAt, data, cursor: eventCursorOf({ seq: row.eventsSeq, id: row.id }) };
  }

  /** One signed POST (see the module comment for what it does not do). */
  async #post(url: string, secrets: readonly string[], messageId: string, subscriptionId: string, body: string): Promise<PostOutcome> {
    const timestamp = Math.floor(this.#now().getTime() / 1000);
    const headers = {
      'content-type': 'application/json',
      [MCP_WEBHOOK_HEADERS.id]: messageId,
      [MCP_WEBHOOK_HEADERS.timestamp]: String(timestamp),
      [MCP_WEBHOOK_HEADERS.signature]: await signWebhook(secrets, messageId, timestamp, body),
      [MCP_WEBHOOK_HEADERS.subscription]: subscriptionId,
    };
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.#o.timeoutMs ?? WEBHOOK_TIMEOUT_MS);
    try {
      const response = await this.#o.deps.fetch(url, { method: 'POST', headers, body, redirect: 'manual', signal: controller.signal, credentials: 'omit' });
      const status = response.status;
      if (status >= 200 && status < 300) return { ok: true, status, text: await readSome(response, WEBHOOK_MAX_ANSWER_BYTES) };
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, status, category: status >= 500 ? 'http_5xx' : 'http_4xx' };
    } catch (error) {
      return { ok: false, category: failureOf(error, timedOut) };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** How a subscription's deliveries went, as a refresh answers it (`lastError` only ever one of the extension's categories). */
function deliveryStatusOf(subscription: WebhookSubscriptionRecord): McpWebhookDeliveryStatus {
  const lastError = MCP_WEBHOOK_ERROR_CATEGORIES.includes(subscription.lastError as McpWebhookErrorCategory) ? (subscription.lastError as McpWebhookErrorCategory) : null;
  return {
    active: subscription.active,
    lastDeliveryAt: subscription.lastDeliveryAt,
    lastError,
    ...(subscription.failedSince ? { failedSince: subscription.failedSince } : {}),
  };
}

/**
 * Runs webhook delivery in a process that hears the host's events (the Node host): a run on each `outbox` event of a
 * person (for that person's subscriptions), one at start for everyone (deliveries left unfinished), and one at the
 * next delivery's due time; one run at a time. Returns the deliverer (for the upkeep's `purgeExpired`) and what stops
 * it (it waits for a run under way).
 */
export function startMcpWebhooks(input: Omit<McpWebhooksOptions, 'events'> & { events: Pick<HostEvents, 'emit' | 'on'>; runRetryMs?: number }): { webhooks: McpWebhooks; stop(): Promise<void>; idle(): Promise<void> } {
  const webhooks = new McpWebhooks(input);
  const log = input.log ?? (() => undefined);
  const now = input.now ?? (() => new Date());
  const wanted = new Set<string>();
  let everyone = true;
  let stopped = false;
  let running: Promise<void> | null = null;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const arm = (at: number | null): void => {
    clearTimeout(timer);
    if (stopped || at === null) return;
    timer = setTimeout(kick, Math.max(0, Math.min(at - now().getTime(), 2 ** 31 - 1)));
    (timer as { unref?: () => void }).unref?.();
  };
  const pass = async (): Promise<void> => {
    do {
      again = false;
      const users = everyone ? 'all' : [...wanted];
      everyone = false;
      wanted.clear();
      try {
        const result = await webhooks.run(users, { maxPosts: 50 });
        if (result.more) again = true;
        else arm(result.next);
      } catch (error) {
        log(`mcp webhooks: ${error instanceof Error ? error.message : String(error)}`);
        // Who it was for is wanted again, by the retry.
        if (users === 'all') everyone = true;
        else for (const user of users) wanted.add(user);
        arm(now().getTime() + (input.runRetryMs ?? WEBHOOK_RUN_RETRY_MS));
      }
    } while (again && !stopped);
  };
  function kick(): void {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = pass().finally(() => {
      running = null;
    });
  }
  const off = input.events.on('outbox', ({ userId }) => {
    wanted.add(userId);
    kick();
  });
  kick();
  return {
    webhooks,
    async stop() {
      stopped = true;
      off();
      clearTimeout(timer);
      await running;
    },
    async idle() {
      while (running) await running;
    },
  };
}
