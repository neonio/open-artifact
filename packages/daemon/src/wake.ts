/**
 * The wake router: comments and page requests sent to the agent find the
 * artifact's owner session. Messages for one artifact that arrive within the
 * merge window go out as one wake, rendered by the protocol's
 * `wakeMessage`, and are delivered:
 *
 * 1. **live**: the owner's adapter is connected and takes `wake.deliver`;
 * 2. **inbox**: queued for the session, taken when it attaches, on its next
 *    tool call, or by a wait (which takes it at once: `via: 'wait'`), or by an
 *    MCP client's open event stream (at once too: `via: 'events'`). A
 *    session whose harness hands over its inbox only while a turn runs is then
 *    nudged (`nudge`), which starts a turn there.
 *
 * An adapter's answer counts as delivered unless it is `failed` or `held`: `drafted` (put in the session's draft for
 * the person to send) too, so it never also goes to the inbox. `held` goes to the inbox like `failed`, without the
 * nudge: the adapter starts the session's turn itself. When the answer names another session that took it (a thread that
 * ended handed it to its coordinator), that session of the same harness becomes the artifact's owner (`handOver` in
 * `ownership.ts`), and later wakes go straight to it.
 *
 * An artifact no session owns (the person made it on the home page, or opened its folder) has its wakes in the unowned
 * inbox, each with its `artifactId`. They follow the artifact: when a session becomes its owner (`adopt`, a write
 * through the tools, or the person's `artifacts.assign`), {@link WakeRouter.handOff} moves that artifact's messages to
 * the session's inbox, with a first line that says why it has them ({@link wakeHandOffLine}); from there they go the
 * usual ways. Nothing else reads the unowned inbox.
 *
 * What waits for an artifact follows the artifact, not the session it was sent to: when its owner changes (another
 * session adopts it or takes it over by writing it, an adapter hands it to another session, it is left with no owner),
 * the wakes of that artifact still in the earlier owner's inbox move to the new owner's ({@link WakeRouter.ownerChanged}),
 * which the store tells of every such change.
 */

import {
  OpenArtifactsError,
  WAKE_MERGE_MS,
  WAKE_PER_MINUTE,
  artifactUrl,
  wakeHandOffLine,
  wakeMessage,
  withHandOffLine,
  withRequestParts,
  type InboxMessage,
  type LibraryEvent,
  type SessionRef,
  type WakeDeliverResult,
  type WakeDeliverStatus,
  type WakeAttachment,
  type WakePayload,
  type WakeRequestItem,
  type WakeThread,
  type WakeVia,
} from '@openartifactsai/protocol';
import { randomBytes } from 'node:crypto';
import { localAskAttachments } from './ask-attachments.ts';
import { localWakePictures } from './comment-pictures.ts';
import type { Inbox, InboxItem } from './inbox.ts';
import type { RequestLedger } from './requests.ts';
import { handOver } from './ownership.ts';
import { sessionKeyOf, type ArtifactStore } from './store.ts';

/** Session key of the inbox that takes wakes of artifacts with no owner. */
export const UNOWNED_KEY = 'unowned';

/**
 * How long a nudge counts as still on its way, ms: while it is and the session has not taken its inbox, another wake
 * joins that inbox without a nudge of its own (the turn the first one starts hands over every waiting message).
 */
export const NUDGE_REPEAT_MS = 5 * 60_000;

/** How one wake ended up. */
export interface WakeResult {
  via: WakeVia;
  /** The adapter's answer, for `live`. */
  status?: WakeDeliverStatus;
  /** The session that took it, for `live`, when the adapter named another one than the target. */
  session?: string;
  /** The id of the request, for one the person asked ({@link WakeRouter.ask}): where it stands is read by it. */
  id?: string;
  /** For `inbox`: a nudge was triggered to wake the session now (or is already on its way). */
  nudged?: boolean;
}

/** What delivers a wake live: the Harness hub. */
export interface LiveDelivery {
  /** The adapter's answer (a status, or a status and the session that took it), or `null` when no adapter can take it. */
  deliver(ref: SessionRef, payload: WakePayload): Promise<WakeDeliverResult | WakeDeliverStatus | null>;
  /**
   * Offers a wake of an unowned artifact to a connected wake-capable host adapter (used in embedded hosts like Chill
   * so comments on newly created artifacts route immediately instead of waiting in the unowned inbox).
   */
  deliverUnowned?(payload: WakePayload): Promise<{ harness: string; workspace: string | null; answer: WakeDeliverResult | WakeDeliverStatus | null } | null>;
}

/** {@link WakeRouter}'s mark for an answer of `held`: to the inbox, without a nudge. */
const HELD = Symbol('held');
/** {@link WakeRouter}'s mark for an explicit refusal (`failed`) from a live host in direct-routing mode. */
const REJECTED = Symbol('rejected');

const STATUSES = new Set<WakeDeliverStatus>(['delivered', 'resumed', 'queued', 'drafted', 'held', 'failed']);

/** An adapter's answer, checked: a known status, and a session id when it names one. */
export function deliverAnswer(answer: unknown): (WakeDeliverResult & { pending?: true }) | null {
  const raw = typeof answer === 'string' ? { status: answer } : answer && typeof answer === 'object' ? (answer as Record<string, unknown>) : null;
  if (!raw || !STATUSES.has(raw.status as WakeDeliverStatus)) return null;
  const session = typeof raw.session === 'string' && raw.session.length > 0 && raw.session.length <= 256 && !/[\x00-\x1f]/.test(raw.session) ? raw.session : null;
  // `pending`: it waits in the daemon for a polling adapter's next poll (the hub's own mark, never an adapter's).
  return { status: raw.status as WakeDeliverStatus, ...(session ? { session } : {}), ...(raw.pending === true ? { pending: true as const } : {}) };
}

/** Options of {@link WakeRouter}. */
export interface WakeRouterOptions {
  store: ArtifactStore;
  inbox: Inbox;
  /** Live delivery; `null` until the hub exists. */
  live: () => LiveDelivery | null;
  /** The Shell address of an artifact. */
  viewUrl: (id: string) => string;
  log: (line: string) => void;
  emit?: (event: LibraryEvent) => void;
  /** Wakes an idle session after its wake went to the inbox (see `nudge.ts`); returns `false` when it has no nudge. */
  nudge?: (target: SessionRef, payload: WakePayload) => unknown;
  /** Merge window, ms. Default `$OPEN_ARTIFACTS_WAKE_MERGE_MS`, else the protocol's. */
  mergeMs?: number;
  /** A session's adapter took a message about artifact `artifactId` live (the session that took it). */
  delivered?: (session: SessionRef, artifactId: string) => void;
  /** The request ledger: told what an adapter took live or drafted (the inbox tells it the rest). */
  requests?: Pick<RequestLedger, 'waiting' | 'taken' | 'drafted' | 'failed'>;
  /** Route unowned wakes through a connected live host adapter and surface explicit `failed` answers immediately. */
  routeUnowned?: boolean;
  /** An unowned artifact was claimed by `owner` during live delivery. */
  claimed?: (artifactId: string, owner: SessionRef) => void;
}

/** One queued item. */
export type WakeItem = { thread: WakeThread } | { request: WakeRequestItem };

interface Pending {
  threads: Map<string, WakeThread>;
  requests: WakeRequestItem[];
  timer: ReturnType<typeof setTimeout> | undefined;
  waiters: Array<(result: WakeResult) => void>;
}

/**
 * Whether a waiting message is for whoever owns its artifact (a request or comments from its page), so that it moves
 * with the artifact. The end of a long action is for the session that started it, owner or not: it stays there.
 */
const forOwner = (message: InboxMessage): boolean => message.kind === 'wake' && !message.source?.task;

/** Merges and routes wakes. */
export class WakeRouter {
  private readonly options: WakeRouterOptions;
  private readonly pending = new Map<string, Pending>();
  /** Send times in the last minute, by artifact id. */
  private readonly sent = new Map<string, number[]>();
  /** When each session key was last nudged. */
  private readonly nudged = new Map<string, number>();

  constructor(options: WakeRouterOptions) {
    this.options = options;
    options.store.on('owner', (record, from) => this.ownerChanged(record.id, from, record.owner ?? null));
  }

  private get mergeMs(): number {
    if (this.options.mergeMs !== undefined) return this.options.mergeMs;
    const fromEnv = Number(process.env.OPEN_ARTIFACTS_WAKE_MERGE_MS);
    return Number.isFinite(fromEnv) && process.env.OPEN_ARTIFACTS_WAKE_MERGE_MS ? fromEnv : WAKE_MERGE_MS;
  }

  /**
   * The person asked from the Shell or the home page, with the images they attached in the Ask pane (kept in the
   * artifact's agent channel, `ask-attachments.ts`).
   */
  ask(id: string, text: string, label?: string, userText = text, attachments: WakeAttachment[] = []): Promise<WakeResult> {
    // A hand-over can include instructions for the agent after the person's own words.
    // A random id: the request is followed by it (the ledger), and two sent in one millisecond are two requests.
    const request: WakeRequestItem = { id: `ask_${randomBytes(6).toString('hex')}`, text, userText, sentAt: new Date().toISOString() };
    if (label) request.label = label;
    if (attachments.length) request.attachments = attachments;
    return this.queue(id, { request }, { attachments: true }).then((result) => ({ ...result, id: request.id }));
  }

  /**
   * Queues a thread or request; resolves once the merged wake was routed. Throws `rate_limited`. A request's images
   * are kept only from the daemon's own Ask (`own.attachments`): those a page or a site names are dropped.
   */
  queue(id: string, given: WakeItem, own: { attachments?: boolean } = {}): Promise<WakeResult> {
    // A comment's picture is opened in the artifact folder on this computer, whatever path its server gave.
    const root = this.options.store.get(id)?.root;
    const item = ownAttachments(root ? localWakePictures(given, root) : given, root, own.attachments === true);
    const recent = (this.sent.get(id) ?? []).filter((t) => Date.now() - t < 60_000);
    if (recent.length >= WAKE_PER_MINUTE) {
      throw new OpenArtifactsError('rate_limited', 'Too many messages to the agent from this artifact in the last minute.', { status: 429 });
    }
    let pending = this.pending.get(id);
    if (!pending) this.pending.set(id, (pending = { threads: new Map(), requests: [], timer: undefined, waiters: [] }));
    if ('thread' in item) pending.threads.set(item.thread.id, item.thread);
    // A type server may be anyone's (installed, remote, a hosted page's): what an app shows is checked here, once.
    else pending.requests.push(withRequestParts(item.request));
    // Accepted: it waits for a session from here on, and its page can read that by its id at once.
    this.options.requests?.waiting([{ artifactId: id, source: 'thread' in item ? { threads: [item.thread] } : { requests: [item.request] } }]);
    clearTimeout(pending.timer);
    pending.timer = setTimeout(() => void this.flush(id), this.mergeMs);
    pending.timer.unref?.();
    const waiters = pending.waiters;
    return new Promise((resolveQueue) => waiters.push(resolveQueue));
  }

  /**
   * A request a page sent without the person's click behind it: it waits in the owner's inbox (the unowned inbox when
   * the artifact has no owner) for the session's next turn. No adapter is asked to take it now, and nothing nudges the
   * session. Before this such a request was written into the artifact's folder, where no session of a harness looks.
   */
  stage(id: string, given: WakeRequestItem): WakeResult {
    const record = this.options.store.get(id);
    if (!record) return { via: 'dropped' };
    const { request } = ownAttachments(localWakePictures({ request: given }, record.root), record.root, false) as { request: WakeRequestItem };
    const message = wakeMessage(record, [], [withRequestParts(request)], { viewUrl: this.options.viewUrl(id) });
    const payload: WakePayload = { artifact: artifactUrl(id), artifactId: id, text: message.text, source: message.source };
    return this.inboxed(sessionKeyOf(record.owner) ? record.owner! : null, { kind: 'wake', ...payload }, payload, { nudge: false });
  }

  private async flush(id: string): Promise<void> {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    const recent = (this.sent.get(id) ?? []).filter((t) => Date.now() - t < 60_000);
    recent.push(Date.now());
    this.sent.set(id, recent);
    let result: WakeResult;
    try {
      result = await this.deliver(id, [...pending.threads.values()], pending.requests);
    } catch (error) {
      this.options.log(`wake ${id} failed: ${(error as Error)?.stack ?? error}`);
      result = { via: 'failed' };
    }
    // It went nowhere (the artifact is gone, routing threw): its page hears that, not that it still waits.
    if (result.via === 'failed' || result.via === 'dropped') {
      this.options.requests?.failed([{ artifactId: id, source: { threads: [...pending.threads.values()], requests: pending.requests } }]);
    }
    for (const done of pending.waiters) done(result);
  }

  /** Renders and routes one merged wake. */
  async deliver(id: string, threads: WakeThread[], requests: WakeRequestItem[]): Promise<WakeResult> {
    const record = this.options.store.get(id);
    if (!record) return { via: 'dropped' };
    const owner = record.owner;
    // Stored without a word on who gets it: that is known when a session takes the artifact (handOff).
    const message = wakeMessage(record, threads, requests, { viewUrl: this.options.viewUrl(id) });
    const payload: WakePayload = { artifact: artifactUrl(id), artifactId: id, text: message.text, source: message.source };
    const result = await this.send(owner, payload);
    // The adapter handed it to another session of the harness: that one owns the artifact from now on.
    if (owner && result.session) handOver(this.options.store, id, owner, result.session, this.options.log);
    return result;
  }

  /**
   * Delivers a rendered message to one session: live when its adapter takes
   * it, else into its inbox (the unowned inbox when `target` is `null`).
   * Wakes go to the owner; a finished long action goes to the caller that
   * started it.
   */
  async send(target: SessionRef | null, payload: WakePayload): Promise<WakeResult> {
    const live = await this.live(target, payload);
    if (live === REJECTED) return { via: 'failed' };
    return live === HELD || !live ? this.inboxed(target, { kind: 'wake', ...payload }, payload, { nudge: live !== HELD }) : live;
  }

  /**
   * Delivers a message live when `target`'s adapter takes it (any answer but `failed` or `held`); `null` when none did,
   * {@link HELD} when the adapter left it in the inbox and starts the turn itself, {@link REJECTED} when an embedded
   * direct-routing host explicitly refused delivery.
   */
  private async live(target: SessionRef | null, payload: WakePayload): Promise<WakeResult | typeof HELD | typeof REJECTED | null> {
    const { log, emit } = this.options;
    const id = payload.artifactId;
    const live = this.options.live();
    if (!live) return null;
    if (!target) {
      if (!this.options.routeUnowned || !live.deliverUnowned) return null;
      const unowned = await live.deliverUnowned(payload).catch((error: unknown) => {
        log(`wake.deliver (unowned) for ${id}: ${(error as Error)?.message ?? error}`);
        return null;
      });
      if (!unowned) return null;
      const answer = deliverAnswer(unowned.answer);
      const status = answer?.status;
      if (status === 'held') return HELD;
      if (status === 'failed') {
        log(`wake ${id} -> unowned rejected by ${unowned.harness}`);
        return REJECTED;
      }
      if (!status || !answer?.session) return null;
      const taker: SessionRef = { harness: unowned.harness, session: answer.session, workspace: unowned.workspace };
      log(`wake ${id} -> claimed by ${sessionKeyOf(taker)} (${status})`);
      this.options.claimed?.(id, taker);
      if (status === 'drafted') this.options.requests?.drafted([payload]);
      else if (!answer.pending) this.options.requests?.taken([payload], sessionKeyOf(taker)!);
      emit?.({ type: 'wake/state', artifactId: id, via: 'live', status });
      if (id) this.options.delivered?.(taker, id);
      return { via: 'live', status, session: answer.session };
    }
    const answer = deliverAnswer(
      await live.deliver(target, payload).catch((error: unknown) => {
        log(`wake.deliver to ${sessionKeyOf(target)}: ${(error as Error)?.message ?? error}`);
        return null;
      }),
    );
    const status = answer?.status;
    if (status === 'held') {
      log(`wake ${id} -> ${sessionKeyOf(target)} held: its adapter starts the turn`);
      return HELD;
    }
    if (status === 'failed' && this.options.routeUnowned) {
      log(`wake ${id} -> ${sessionKeyOf(target)} rejected by live host`);
      return REJECTED;
    }
    if (!status || status === 'failed') return null;
    const session = answer.session && answer.session !== target.session ? answer.session : undefined;
    log(`wake ${id} -> ${sessionKeyOf(target)} (${status}${session ? `, taken by ${session}` : ''})`);
    const taker = session ? { ...target, session } : target;
    // In the session's hands now, or in its conversation for the person to send: the ledger hears it here, the one
    // place a message is handed over live.
    // One that waits in the daemon for a polling adapter's next poll is still waiting: the hub says when a poll took it.
    if (status === 'drafted') this.options.requests?.drafted([payload]);
    else if (!answer.pending) this.options.requests?.taken([payload], sessionKeyOf(taker) ?? sessionKeyOf(target)!);
    emit?.({ type: 'wake/state', artifactId: id, via: 'live', status });
    if (id) this.options.delivered?.(taker, id);
    return { via: 'live', status, ...(session ? { session } : {}) };
  }

  /**
   * Puts a message in `target`'s inbox (the unowned inbox when `target` is `null`), where an open wait takes it at
   * once, and nudges the session when its harness needs that (not when its adapter held it: `nudge: false`). `item`
   * keeps its `at` when it has one.
   */
  private inboxed(target: SessionRef | null, item: InboxItem, payload: WakePayload, how: { nudge?: boolean } = {}): WakeResult {
    const { inbox, log, emit } = this.options;
    const id = payload.artifactId;
    const key = (target && sessionKeyOf(target)) || UNOWNED_KEY;
    const waiting = inbox.count(key) > 0;
    const { taken, by } = inbox.append(key, item);
    log(`wake ${id} -> inbox ${key}${taken ? (by === 'listener' ? ' (taken by an event stream)' : ' (taken by a wait)') : ''}`);
    let nudged = false;
    if (!taken && target && this.options.nudge && how.nudge !== false) {
      // A nudge still on its way starts a turn that takes this message too; a second one would only queue an empty turn.
      const last = this.nudged.get(key);
      if (waiting && last !== undefined && Date.now() - last < NUDGE_REPEAT_MS) {
        log(`wake ${id}: ${key} already nudged; joins its inbox`);
        nudged = true;
      } else {
        const sent = this.options.nudge(target, payload);
        if (sent !== false) {
          this.nudged.set(key, Date.now());
          nudged = true;
        }
      }
    }
    const via: WakeVia = by === 'listener' ? 'events' : taken ? 'wait' : 'inbox';
    emit?.({ type: 'wake/state', artifactId: id, via });
    return { via, ...(nudged ? { nudged: true } : {}) };
  }

  /**
   * `target`'s session was just nudged by the caller itself (the person handed it an artifact, and the nudge said so):
   * what comes to wait for it in the next moments joins that turn's inbox, without a nudge of its own.
   */
  nudgedNow(target: SessionRef): void {
    const key = sessionKeyOf(target);
    if (key) this.nudged.set(key, Date.now());
  }

  /**
   * `owner` became the owner of artifact `id` (`how`: by `adopt`, by writing it, or the person assigned it): the
   * artifact's messages in the unowned inbox move to `owner`'s inbox, each wake with its first line. They are written
   * there first and taken out of the unowned inbox after, in one synchronous step, so each is handed over once; a
   * process killed between the two writes leaves a copy in both rather than losing one. Each wake's first line says
   * when it was sent (its `at`), which may be long ago: an imported artifact may wait for a session for weeks. All of
   * them move, however many: nothing here counts against the per-minute limit, which is on what the page sends.
   * Returns what moved.
   */
  handOff(id: string, owner: SessionRef, how: 'adopt' | 'wrote' | 'assign'): InboxMessage[] {
    const { inbox, store, log, emit } = this.options;
    const key = sessionKeyOf(owner);
    if (!key || key === UNOWNED_KEY) return [];
    const mine = (message: InboxMessage): boolean => message.artifactId === id;
    const waiting = inbox.peek(UNOWNED_KEY).filter(mine);
    if (!waiting.length) return [];
    const why = how === 'assign' ? 'assigned' : store.get(id)?.createdBy ? 'gone' : 'made';
    const now = Date.now();
    const moved = waiting.map((message) =>
      message.kind === 'wake'
        ? { ...message, text: withHandOffLine(message.text, wakeHandOffLine(why, artifactUrl(id), { adopted: how === 'adopt', sentAt: message.at, now })) }
        : message,
    );
    // An open wait of the session takes what comes at once (the inbox says so: `wake/state` `taken`).
    const waited = moved.filter((message) => !inbox.append(key, message).taken).length;
    inbox.takeWhere(UNOWNED_KEY, mine);
    log(`wake ${id}: ${moved.length} waiting message(s) from the unowned inbox -> ${key} (${how})`);
    if (waited) emit?.({ type: 'wake/state', artifactId: id, via: 'inbox' });
    return moved;
  }

  /**
   * The owner of artifact `id` changed from the session `from` to `to` (`null`: no session owns it now): the artifact's
   * wakes that still wait in `from`'s inbox move to `to`'s (the unowned inbox when `to` is `null`), each with a first
   * line that says why this session has it. Before this they stayed in the inbox of a session that no longer had the
   * artifact, and its new owner never got them. What a session started itself (the end of a long action) stays with
   * it. From no owner to one is {@link handOff}'s, which knows how the session came to own it.
   *
   * As {@link handOff}: written to the new inbox first and taken out of the old one after, in one synchronous step. An
   * open wait of the new owner takes what comes at once (the inbox says so: `wake/state` `taken`).
   */
  ownerChanged(id: string, from: SessionRef | null, to: SessionRef | null): InboxMessage[] {
    const fromKey = sessionKeyOf(from);
    if (!fromKey || fromKey === UNOWNED_KEY) return [];
    return this.moveWaiting(id, fromKey, to);
  }

  /**
   * Messages came to wait in the inbox `key` (appended, or put back by an adapter): those about an artifact another
   * session owns by now go on to that session's inbox. The owner may have changed while the message was on its way (a
   * session took it, the artifact moved, the session's adapter gave it back; or a live delivery was awaited meanwhile).
   * The inbox calls this for everything that comes to wait, so no way in leaves a message with a session that does not
   * have the artifact: with no owner by now it waits in the unowned inbox, for whoever takes the artifact next. One of
   * an artifact that is gone stays where it is.
   */
  follow(key: string, messages: readonly InboxMessage[]): void {
    const ids = new Set(messages.filter((m) => forOwner(m) && m.artifactId).map((m) => m.artifactId!));
    for (const id of ids) {
      const record = this.options.store.get(id);
      if (!record) continue;
      const owner = sessionKeyOf(record.owner) ? record.owner! : null;
      // From the unowned inbox to an owner is `handOff`'s: it knows how the session came to own the artifact.
      if (key === UNOWNED_KEY || (sessionKeyOf(owner) ?? UNOWNED_KEY) === key) continue;
      this.moveWaiting(id, key, owner);
    }
  }

  private moveWaiting(id: string, fromKey: string, to: SessionRef | null): InboxMessage[] {
    const { inbox, log, emit } = this.options;
    const toKey = sessionKeyOf(to) || UNOWNED_KEY;
    if (toKey === fromKey) return [];
    const mine = (message: InboxMessage): boolean => forOwner(message) && message.artifactId === id;
    const waiting = inbox.peek(fromKey).filter(mine);
    if (!waiting.length) return [];
    const now = Date.now();
    // In the unowned inbox it waits as it was sent: the session that takes the artifact gets the line then.
    const moved = to ? waiting.map((message) => ({ ...message, text: withHandOffLine(message.text, wakeHandOffLine('moved', artifactUrl(id), { sentAt: message.at, now })) })) : waiting;
    const waited = moved.filter((message) => !inbox.append(toKey, message).taken).length;
    inbox.takeWhere(fromKey, mine);
    log(`wake ${id}: ${moved.length} waiting message(s) follow the artifact, ${fromKey} -> ${toKey}`);
    if (waited) emit?.({ type: 'wake/state', artifactId: id, via: 'inbox' });
    return moved;
  }

  /**
   * Delivers the wakes of artifact `id` waiting in `owner`'s inbox now, as a new wake would go (live, else they stay in
   * the inbox and the session is nudged): after the person assigned the artifact, or after an adapter saw the session
   * write it. One per `wake.deliver`, however many waited: the per-minute limit and the merge window are on what the
   * page sends ({@link queue}), not on these.
   *
   * Each is taken out of the inbox just before it is sent, and put back (with its `at`) when no adapter took it live.
   * So a session that takes its inbox meanwhile (a tool call, a hook, an attach while a `wake.deliver` is awaited) has
   * every message once, from one place or the other, and a process killed while one is sent loses that one only (the
   * others are still on disk). Not all taken first: that kept them only in memory for as long as every delivery took.
   */
  async deliverWaiting(id: string, owner: SessionRef): Promise<WakeResult[]> {
    const key = sessionKeyOf(owner);
    if (!key) return [];
    const { inbox, log, emit } = this.options;
    const mine = (message: InboxMessage): boolean => message.artifactId === id && message.kind === 'wake' && !!message.source;
    const results: WakeResult[] = [];
    for (const waiting of inbox.peek(key).filter(mine)) {
      const message = inbox.takeFirst(key, (m) => mine(m) && m.at === waiting.at && m.text === waiting.text);
      // The session took its inbox meanwhile: it has this one.
      if (!message) continue;
      const payload: WakePayload = { artifact: message.artifact ?? artifactUrl(id), artifactId: id, text: message.text, source: message.source! };
      let result: WakeResult | null = null;
      let held = false;
      try {
        const live = await this.live(owner, payload);
        held = live === HELD;
        if (live === REJECTED) {
          this.options.requests?.failed([payload]);
          result = { via: 'failed' };
        } else {
          result = live === HELD ? null : live;
        }
      } finally {
        // Not taken live (or the delivery threw): back in the inbox as it was.
        if (!result) result = this.inboxed(owner, message, payload, { nudge: !held });
      }
      results.push(result);
    }
    if (results.length) log(`wake ${id}: ${results.length} waiting message(s) delivered to ${key}: ${results.map((r) => r.status ?? r.via).join(', ')}`);
    // Handed over live and none of the artifact's wakes waits for the session now: the page's Ask pane shows it.
    if (results.some((r) => r.via === 'live') && !inbox.peek(key).some(mine)) emit?.({ type: 'wake/state', artifactId: id, via: 'taken' });
    return results;
  }
}

/**
 * `item` with its request's images as paths in the artifact folder `root` when they come from the daemon's own Ask
 * (`own`), and without them otherwise: a page or a site cannot point the agent at a file as the person's image.
 */
function ownAttachments(item: WakeItem, root: string | undefined, own: boolean): WakeItem {
  if (!('request' in item) || !('attachments' in item.request)) return item;
  if (own && root) return { request: localAskAttachments(item.request, root) };
  const { attachments: _dropped, ...request } = item.request;
  return { request };
}
