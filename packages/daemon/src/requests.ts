/**
 * The request ledger: where each request and comment thread a page sent to the agent stands, by its id, a file per
 * artifact. It is the one place that state is kept. The inbox and the wake router tell it every time a message comes
 * to wait or a session takes it (`Inbox`'s callbacks, a live delivery), and the Harness hub tells it when a session's
 * turn ends; pages, the Shell and the type servers read it and never work the state out themselves from counts or
 * from the order of events.
 *
 * A message carries the ids of what it holds in its `source` (`wakeItemsOf`). One without any (a finished long action,
 * a message an older adapter gave back as bare text) is not a request: the ledger does not follow it.
 *
 * An item is `waiting` from the moment the daemon accepts it (while it is merged with what follows, then in an inbox):
 *
 *     waiting ── a session takes it ──▶ taken ── that session's turn ends ──▶ done
 *        ▲                                │
 *        └──── it is put back ────────────┘── the session is not heard of for `goneMs` ──▶ stopped
 *     waiting ── gone from every inbox, taken by nobody (found after a restart), or it could not be routed ──▶ failed
 *     drafted: put in the agent's conversation for the person to send there; nothing more is heard of it.
 *
 * Settled entries are kept for `keepMs`, long enough for a page to say so, then dropped.
 */

import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ARTIFACT_ID, OpenArtifactsError, isRequestSettled, wakeItemsOf, type ArtifactRequest, type RequestState, type WakeItemIds } from '@openartifactsai/protocol';
import { cleanReplyText, HOOK_REPLY_MAX_BYTES } from './hook-reply.ts';
import { ensureDir, files, readJson, writeJson } from './paths.ts';

/** What the ledger reads of a message: the artifact it is about, the items it carries, and when it was sent. */
export interface LedgerMessage {
  artifactId?: string;
  source?:
    | (WakeItemIds & {
        requests?: ReadonlyArray<{ id: string; label?: string; userText?: string; attachments?: ReadonlyArray<{ name?: unknown }> }>;
      })
    | null;
  at?: string;
}

/** One entry as kept. */
export interface LedgerEntry extends ArtifactRequest {
  /** When it came to its state (ISO). */
  stateAt: string;
  /** The key of the session that took it, while `taken`. */
  takenBy?: string;
  /** The remote (a site) it was sent from, when it did not come from a page on this computer: told where it stands. */
  origin?: string;
}

/** Options of {@link RequestLedger}. */
export interface RequestLedgerOptions {
  /** An entry changed state (or is new). */
  changed?: (artifactId: string, entry: LedgerEntry) => void;
  /** How long a settled entry is kept, ms. Default ten minutes. */
  keepMs?: number;
  /** How long a settled Ask-pane exchange (with `text` or `reply`) is kept, ms. Default seven days. */
  askKeepMs?: number;
  /** After how long a taken entry whose session was not heard of counts as stopped, and a drafted one is dropped, ms. */
  goneMs?: () => number;
  now?: () => number;
}

const KEEP_MS = 10 * 60_000;
const ASK_KEEP_MS = 7 * 24 * 60 * 60_000;
const GONE_MS = 2 * 60 * 60_000;
/** Most entries kept for one artifact: the oldest settled ones go first. */
const MAX_ENTRIES = 200;
/** Most settled Ask-pane exchanges kept for one artifact. */
const MAX_ASK_ENTRIES = 50;

const keyOf = (item: Pick<ArtifactRequest, 'id' | 'kind'>): string => `${item.kind}:${item.id}`;

/** Where what pages sent to the agent stands. Synchronous, like the inbox it follows. */
export class RequestLedger {
  private readonly options: RequestLedgerOptions;
  /** Entries by artifact id, then by kind and id. */
  private readonly entries = new Map<string, Map<string, LedgerEntry>>();
  /** Where items not yet heard of come from ({@link from}), by artifact id and key; read when their entry is made. */
  private readonly origins = new Map<string, string>();

  constructor(options: RequestLedgerOptions = {}) {
    this.options = options;
    ensureDir(files.requests());
    let names: string[] = [];
    try {
      names = readdirSync(files.requests()).filter((name) => name.endsWith('.json'));
    } catch {
      /* none yet */
    }
    for (const name of names) {
      const artifactId = name.slice(0, -'.json'.length);
      if (!ARTIFACT_ID.test(artifactId)) continue;
      const kept = readJson<{ entries?: LedgerEntry[] }>(join(files.requests(), name), {});
      const list = (Array.isArray(kept.entries) ? kept.entries : []).filter((e) => e && typeof e.id === 'string' && typeof e.state === 'string');
      if (list.length) this.entries.set(artifactId, new Map(list.map((entry) => [keyOf(entry), entry])));
    }
  }

  private get now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private get goneMs(): number {
    return this.options.goneMs?.() ?? GONE_MS;
  }

  /**
   * The items of `source` come from the remote `origin` (a site sent them here): their entries carry it, so whoever
   * listens to `changed` can tell that site where they stand. Called before the items are routed.
   */
  from(artifactId: string, source: WakeItemIds, origin: string): void {
    const entries = this.entries.get(artifactId);
    let changed = false;
    for (const item of wakeItemsOf({ source })) {
      const known = entries?.get(keyOf(item));
      if (!known) {
        this.origins.set(`${artifactId}|${keyOf(item)}`, origin);
        if (this.origins.size > MAX_ENTRIES) this.origins.delete(this.origins.keys().next().value!);
      } else if (known.origin !== origin) {
        known.origin = origin;
        changed = true;
      }
    }
    if (changed) this.save(artifactId);
  }

  /** The messages wait in an inbox (again, when they were put back): their items are `waiting`. */
  waiting(messages: readonly LedgerMessage[]): void {
    this.move(messages, 'waiting');
  }

  /** The session `by` has the messages: it took them from its inbox, or its adapter took them live. */
  taken(messages: readonly LedgerMessage[], by: string): void {
    this.move(messages, 'taken', by);
  }

  /** The messages went nowhere (their artifact is gone, or routing them threw): nobody will take them. */
  failed(messages: readonly LedgerMessage[]): void {
    this.move(messages, 'failed');
  }

  /** The messages were put in the agent's conversation for the person to send there. */
  drafted(messages: readonly LedgerMessage[]): void {
    this.move(messages, 'drafted');
  }

  /**
   * Records an explicit agent reply (`ArtifactComments {action: "reply", url, thread_id: "ask_…", text}`) on a request
   * of `artifactId` matched by full id or unique prefix (at least three characters). Returns `null` when no request of
   * `artifactId` matches (the caller may still look for a comment thread with that id).
   */
  reply(artifactId: string, idOrPrefix: string, rawText: string, options: { acknowledgeDuplicate?: boolean } = {}): LedgerEntry | null {
    const entries = this.entries.get(artifactId);
    const target = idOrPrefix.trim();
    if (!entries || !target) return null;
    const requests = [...entries.values()].filter((entry) => entry.kind === 'request');
    let match = requests.find((entry) => entry.id === target);
    if (!match && target.length >= 3) {
      const matches = requests.filter((entry) => entry.id.startsWith(target));
      if (matches.length > 1) {
        throw new OpenArtifactsError('invalid_argument', `"${target}" matches ${matches.length} requests (${matches.map((m) => m.id).join(', ')}): pass a longer prefix or the full request ID.`);
      }
      match = matches[0];
    }
    if (!match) return null;
    const bytes = Buffer.byteLength(rawText, 'utf8');
    if (bytes > HOOK_REPLY_MAX_BYTES) {
      throw new OpenArtifactsError('invalid_argument', `A reply is at most ${HOOK_REPLY_MAX_BYTES} bytes; this one is ${bytes}.`);
    }
    const text = cleanReplyText(rawText);
    if (!text) throw new OpenArtifactsError('invalid_argument', 'reply needs non-empty text.');
    if (!options.acknowledgeDuplicate && typeof match.reply === 'string' && match.reply.trim() === text.trim()) {
      throw new OpenArtifactsError('duplicate', 'This is the same as your last reply to this request: nothing was sent.');
    }
    match.reply = text;
    match.repliedAt = new Date(this.now).toISOString();
    try {
      this.options.changed?.(artifactId, { ...match });
    } catch {
      /* a listener's failure is not the ledger's */
    }
    this.save(artifactId);
    return { ...match };
  }

  /**
   * A turn of the session with one of `keys` ended: what it took is done. When `rawReply` carries the session's final
   * response (from its `Stop` hook), it is attached to the latest Ask/page request settled in this turn on each artifact
   * unless the session already replied explicitly to one of those requests.
   */
  turnEnded(keys: readonly (string | null | undefined)[], rawReply?: string | null): void {
    const mine = new Set(keys.filter((key): key is string => !!key));
    if (!mine.size) return;
    const reply = cleanReplyText(rawReply);
    for (const [artifactId, entries] of this.entries) {
      const taken: LedgerEntry[] = [];
      for (const entry of entries.values()) {
        if (entry.state === 'taken' && entry.takenBy && mine.has(entry.takenBy)) taken.push(entry);
      }
      if (!taken.length) continue;
      if (reply && !taken.some((entry) => !!entry.reply)) {
        const candidates = taken.filter((entry) => entry.kind === 'request');
        const askCandidates = candidates.filter((entry) => !!entry.text || entry.id.startsWith('ask_'));
        const target = (askCandidates.length ? askCandidates : candidates).sort((a, b) => a.at.localeCompare(b.at)).at(-1);
        if (target) {
          target.reply = reply;
          target.repliedAt = new Date(this.now).toISOString();
        }
      }
      for (const entry of taken) this.set(artifactId, entry, 'done');
      this.save(artifactId);
    }
  }

  /**
   * The agent stopped working on artifact `artifactId`: what a session took of it is done, unless the daemon `hears`
   * that session's turns end (then that settles it, {@link turnEnded}). For sessions known by their tool calls only.
   */
  quiet(artifactId: string, hears: (sessionKey: string) => boolean): void {
    const entries = this.entries.get(artifactId);
    if (!entries) return;
    let changed = false;
    for (const entry of entries.values()) {
      if (entry.state !== 'taken' || (entry.takenBy && hears(entry.takenBy))) continue;
      this.set(artifactId, entry, 'done');
      changed = true;
    }
    if (changed) this.save(artifactId);
  }

  /**
   * After a restart: an entry that says `waiting` while no inbox holds its message went nowhere (the process ended
   * between taking it out and handing it on). It `failed`, so its page stops saying it waits.
   */
  reconcile(inInbox: readonly LedgerMessage[]): void {
    const there = new Set<string>();
    for (const message of inInbox) if (message.artifactId) for (const item of wakeItemsOf(message)) there.add(`${message.artifactId}|${keyOf(item)}`);
    for (const [artifactId, entries] of this.entries) {
      let changed = false;
      for (const entry of entries.values()) {
        if (entry.state !== 'waiting' || there.has(`${artifactId}|${keyOf(entry)}`)) continue;
        this.set(artifactId, entry, 'failed');
        changed = true;
      }
      if (changed) this.save(artifactId);
    }
  }

  /**
   * Where the artifact's requests and threads stand: those not settled, those settled a moment ago, and recent Ask-pane
   * exchanges; oldest first. `summary: true` leaves out `text` and `reply` (for untrusted page presence).
   */
  of(artifactId: string, options: { summary?: boolean } = {}): ArtifactRequest[] {
    const entries = this.entries.get(artifactId);
    if (!entries) return [];
    if (this.age(artifactId, entries)) this.save(artifactId);
    const sorted = [...entries.values()].sort((a, b) => a.at.localeCompare(b.at));
    if (options.summary) return sorted.map(({ id, kind, state, at }) => ({ id, kind, state, at }));
    return sorted.map(({ id, kind, state, at, text, images, reply, repliedAt }) => ({
      id,
      kind,
      state,
      at,
      ...(text ? { text } : {}),
      ...(text && images?.length ? { images } : {}),
      ...(reply ? { reply, ...(repliedAt ? { repliedAt } : {}) } : {}),
    }));
  }

  /** Every entry the remote `origin` sent, as it stands now: what that site is told again after it was out of reach. */
  sentFrom(origin: string): Array<{ artifactId: string; id: string; kind: ArtifactRequest['kind']; state: RequestState }> {
    const found: Array<{ artifactId: string; id: string; kind: ArtifactRequest['kind']; state: RequestState }> = [];
    for (const [artifactId, entries] of this.entries) for (const entry of entries.values()) if (entry.origin === origin) found.push({ artifactId, id: entry.id, kind: entry.kind, state: entry.state });
    return found;
  }

  /** Whether anything is kept for the artifact (not aged: a cheap check before {@link of}). */
  has(artifactId: string): boolean {
    return this.entries.has(artifactId);
  }

  /** How many of the artifact's requests and threads wait for a session to take them. */
  waitingCount(artifactId: string): number {
    let count = 0;
    for (const entry of this.entries.get(artifactId)?.values() ?? []) if (entry.state === 'waiting') count += 1;
    return count;
  }

  /** The artifact is gone: so is what was sent from it. */
  forget(artifactId: string): void {
    if (!this.entries.delete(artifactId)) return;
    rmSync(this.fileOf(artifactId), { force: true });
  }

  private fileOf(artifactId: string): string {
    return join(files.requests(), `${artifactId}.json`);
  }

  private move(messages: readonly LedgerMessage[], state: RequestState, by?: string): void {
    const touched = new Set<string>();
    for (const message of messages) {
      const artifactId = message.artifactId;
      if (!artifactId || !ARTIFACT_ID.test(artifactId)) continue;
      const items = wakeItemsOf(message);
      if (!items.length) continue;
      const askTexts = new Map<string, string>();
      const askImages = new Map<string, string[]>();
      for (const req of Array.isArray(message.source?.requests) ? message.source.requests : []) {
        if (typeof req?.id === 'string' && req.id.startsWith('ask_') && !req.label && typeof req.userText === 'string' && req.userText.trim()) {
          askTexts.set(req.id, req.userText.trim());
          // The names only: where the images are kept is the agent's to read, not the pages'.
          const attached: ReadonlyArray<{ name?: unknown }> = Array.isArray(req.attachments) ? req.attachments : [];
          const names = attached.map((a) => a?.name).filter((name): name is string => typeof name === 'string' && name !== '');
          if (names.length) askImages.set(req.id, names);
        }
      }
      let entries = this.entries.get(artifactId);
      if (!entries) this.entries.set(artifactId, (entries = new Map()));
      for (const item of items) {
        const known = entries.get(keyOf(item));
        const askText = item.kind === 'request' ? askTexts.get(item.id) : undefined;
        const images = askText ? askImages.get(item.id) : undefined;
        const entry: LedgerEntry = known ?? {
          ...item,
          state,
          at: message.at ?? new Date(this.now).toISOString(),
          stateAt: '',
          ...(askText ? { text: askText } : {}),
          ...(images ? { images } : {}),
        };
        if (known && askText && !known.text) known.text = askText;
        if (known && images && !known.images) known.images = images;
        if (known && known.state === state && known.takenBy === by) continue;
        if (!known) {
          entries.set(keyOf(item), entry);
          const origin = this.origins.get(`${artifactId}|${keyOf(item)}`);
          if (origin) {
            entry.origin = origin;
            this.origins.delete(`${artifactId}|${keyOf(item)}`);
          }
        }
        this.set(artifactId, entry, state, by);
        touched.add(artifactId);
      }
    }
    for (const artifactId of touched) this.save(artifactId);
  }

  private set(artifactId: string, entry: LedgerEntry, state: RequestState, by?: string): void {
    entry.state = state;
    entry.stateAt = new Date(this.now).toISOString();
    if (state === 'taken' && by) entry.takenBy = by;
    else delete entry.takenBy;
    try {
      this.options.changed?.(artifactId, { ...entry });
    } catch {
      /* a listener's failure is not the ledger's */
    }
  }

  /** Ages an artifact's entries: a session not heard of stops what it took; old settled and drafted ones go. True when any changed. */
  private age(artifactId: string, entries: Map<string, LedgerEntry>): boolean {
    const now = this.now;
    const keepMs = this.options.keepMs ?? KEEP_MS;
    const askKeepMs = this.options.askKeepMs ?? ASK_KEEP_MS;
    let changed = false;
    for (const [key, entry] of entries) {
      const since = now - Date.parse(entry.stateAt);
      const isAsk = !!(entry.text || entry.reply);
      if (entry.state === 'taken' && since > this.goneMs) {
        this.set(artifactId, entry, 'stopped');
        changed = true;
      } else if ((isRequestSettled(entry.state) && since > (isAsk ? askKeepMs : keepMs)) || (entry.state === 'drafted' && since > (isAsk ? askKeepMs : this.goneMs))) {
        entries.delete(key);
        changed = true;
      }
    }
    const settledAsks = [...entries.entries()]
      .filter(([, entry]) => (entry.text || entry.reply) && isRequestSettled(entry.state))
      .sort((a, b) => a[1].at.localeCompare(b[1].at));
    if (settledAsks.length > MAX_ASK_ENTRIES) {
      for (const [key] of settledAsks.slice(0, settledAsks.length - MAX_ASK_ENTRIES)) entries.delete(key);
      changed = true;
    }
    if (entries.size > MAX_ENTRIES) {
      const oldest = [...entries.entries()].sort((a, b) => Number(isRequestSettled(b[1].state)) - Number(isRequestSettled(a[1].state)) || a[1].stateAt.localeCompare(b[1].stateAt));
      for (const [key] of oldest.slice(0, entries.size - MAX_ENTRIES)) entries.delete(key);
      changed = true;
    }
    return changed;
  }

  private save(artifactId: string): void {
    const entries = this.entries.get(artifactId);
    if (!entries) return;
    this.age(artifactId, entries);
    if (!entries.size) {
      this.entries.delete(artifactId);
      rmSync(this.fileOf(artifactId), { force: true });
      return;
    }
    ensureDir(files.requests());
    writeJson(this.fileOf(artifactId), { entries: [...entries.values()] });
  }
}
