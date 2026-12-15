/**
 * What the person knows a session by in its app: its title there, the model it works with and its reasoning effort
 * ({@link SessionInfo}). The Shell and the pages show them, so the person sees which conversation what they send goes
 * to, and what works on it.
 *
 * A profile names how its sessions are read (`sessionInfo`, like `sessionWorkspace`: only from a profile file on disk,
 * never from one an adapter reports), since each app keeps them in its own records on this computer:
 *
 * - `antigravity`: the conversation's title from the running app (its language server, found by its hub file in
 *   `~/.gemini/antigravity/daemon`, as the nudge finds it); the model of its latest step from its log
 *   (`~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl`), named as the app's own model picker
 *   names it (`Gemini 4 Carbon (High)`: the model, then the thinking level as its effort).
 * - `codex`: the thread's name from `$CODEX_HOME/session_index.jsonl`; the model and effort of its latest turn from
 *   its rollout file (`turn_context`).
 * - `claude-code`: the session's title (`custom-title`), and the model and effort of its latest answer, from its
 *   transcript under `~/.claude/projects`.
 *
 * Reading is lazy and kept a while ({@link SessionInfos}): a hook of the session says it may have changed.
 */

import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionInfo, SessionInfoName, SessionRef } from '@openartifactsai/protocol';
import { sessionKeyOf } from './store.ts';
import { codexHome, codexThreadRolloutFile } from './codex.ts';
import { appHome, liveEnvFile } from './nudge.ts';
import { profileSessionModels } from './session-starter.ts';

/** How one strategy reads a session; never throws (an unknown part is left out). */
export type SessionInfoReader = (session: string, context: SessionInfoContext) => Promise<SessionInfo>;

export interface SessionInfoContext {
  /** The harness whose session it is (its profile names the strategy). */
  harness: string;
  /** The folder the session works in, when known. */
  workspace: string | null;
  /** The home folder `~/` stands for (default: `appHome`). */
  home?: string;
  /** Calls the running app (default: the global `fetch`). */
  fetch?: typeof fetch;
  /** The labels of the app's models by id, for `antigravity` (default: the ones its start's `modelsFrom` lists). */
  modelLabels?: (harness: string) => Promise<Map<string, string>>;
}

const TITLE_MAX = 120;
const MODEL_MAX = 80;
const EFFORT_MAX = 24;
/** How long a call to the running app may take, ms. */
const APP_TIMEOUT_MS = 2_000;

const SESSION_ID = /^[\w-]{1,128}$/;
const UNSAFE = /[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]+/g;

/** One line of plain text, at most `max` characters (an ellipsis when cut); `undefined` when there is none. */
export function plainLine(raw: unknown, max: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const text = raw.replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return undefined;
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

/** The efforts apps write as a word, as people read them. */
const EFFORT_WORDS: Record<string, string> = {
  none: '',
  off: '',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  'extra-high': 'XHigh',
  extra_high: 'XHigh',
  max: 'Max',
};

/** A reasoning effort as the person reads it: a known word capitalized (`xhigh` → `XHigh`), else as the app says it. */
export function effortLabel(raw: unknown): string | undefined {
  const text = plainLine(raw, EFFORT_MAX);
  if (!text) return undefined;
  const word = EFFORT_WORDS[text.toLowerCase()];
  if (word !== undefined) return word || undefined;
  return text;
}

/** A model label with its thinking level in brackets (`Gemini 4 Carbon (High)`), as the model and the effort. */
export function splitModelLabel(label: string): { model: string; effort?: string } {
  const bracket = /^(.+?)\s*\(([^()]{1,24})\)$/.exec(label.trim());
  if (bracket) {
    const effort = effortLabel(bracket[2]);
    if (effort && /^(minimal|low|medium|high|xhigh|max)$/i.test(effort)) return { model: bracket[1]!.trim(), effort };
  }
  return { model: label.trim() };
}

/** Only the parts that are there. */
function infoOf(title: unknown, model: unknown, effort: unknown): SessionInfo {
  const t = plainLine(title, TITLE_MAX);
  const m = plainLine(model, MODEL_MAX);
  const e = effortLabel(effort);
  return { ...(t ? { title: t } : {}), ...(m ? { model: m } : {}), ...(e ? { effort: e } : {}) };
}

/** How much of a file is read at a time, from its end, bytes. */
const CHUNK_BYTES = 256 * 1024;
/** The most of one file read looking for a line, bytes. */
const SCAN_MAX_BYTES = 32 * 1024 * 1024;

/**
 * The newest line of a JSON-lines file that contains `marker` and parses to a value `pick` takes, read backwards from
 * its end a chunk at a time (at most `maxBytes`); `undefined` when there is none or the file cannot be read.
 */
export function latestLine<T>(path: string, marker: string, pick: (entry: Record<string, unknown>) => T | undefined, maxBytes = SCAN_MAX_BYTES): T | undefined {
  let fd: number | null = null;
  try {
    fd = openSync(path, 'r');
    let end = statSync(path).size;
    const stop = Math.max(0, end - maxBytes);
    // The bytes of a line cut by the chunk before (the start of the line is in the next chunk read).
    let carry = Buffer.alloc(0);
    while (end > stop) {
      const start = Math.max(stop, end - CHUNK_BYTES);
      const chunk = Buffer.alloc(end - start);
      readSync(fd, chunk, 0, chunk.length, start);
      const bytes = Buffer.concat([chunk, carry]);
      let cut = start > stop ? bytes.indexOf(10) : -1;
      // A line longer than a chunk: read on.
      if (start > stop && cut < 0) {
        carry = bytes;
        end = start;
        continue;
      }
      carry = cut >= 0 ? bytes.subarray(0, cut) : Buffer.alloc(0);
      const lines = bytes.subarray(cut + 1).toString('utf8').split(/\r?\n/).reverse();
      const found = latest(lines, marker, pick);
      if (found !== undefined) return found;
      end = start;
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** The first of the lines (newest first) that contain `marker` and parse to a value `pick` takes. */
function latest<T>(lines: readonly string[], marker: string, pick: (entry: Record<string, unknown>) => T | undefined): T | undefined {
  for (const line of lines) {
    if (!line || !line.includes(marker)) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const found = pick(entry as Record<string, unknown>);
    if (found !== undefined) return found;
  }
  return undefined;
}

const record = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

// ---- antigravity ----------------------------------------------------------------------------------------------------

/** Where the Antigravity app says it listens (as its profile's nudge finds it). */
const ANTIGRAVITY_HUB = { dir: '~/.gemini/antigravity/daemon', pattern: '^hub_\\d+\\.json$', pid: 'pid' };

/** The conversation's title, as the running app gives it (its sidebar's name), else its first words. */
async function antigravityTitle(session: string, context: SessionInfoContext): Promise<string | undefined> {
  const hub = liveEnvFile(ANTIGRAVITY_HUB, ['httpPort', 'csrfToken'], context.home ?? appHome());
  const port = String(hub?.httpPort ?? '');
  const token = String(hub?.csrfToken ?? '');
  if (!/^\d{1,5}$/.test(port) || !token) return undefined;
  try {
    const response = await (context.fetch ?? fetch)(`http://127.0.0.1:${port}/product.v1.ConversationService/GetConversation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'connect-protocol-version': '1', 'x-antigravity-csrf-token': token },
      body: JSON.stringify({ conversationId: session }),
      redirect: 'error',
      signal: AbortSignal.timeout(APP_TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    const answer = record(await response.json());
    return plainLine(record(answer?.annotations)?.title, TITLE_MAX) ?? plainLine(record(answer?.state)?.summary, 60);
  } catch {
    return undefined;
  }
}

/** The labels of the models the app's picker lists, by id. */
async function startModelLabels(harness: string): Promise<Map<string, string>> {
  const { models } = await profileSessionModels(harness).catch(() => ({ models: [] }));
  return new Map(models.map((model) => [model.id, model.label]));
}

const readAntigravity: SessionInfoReader = async (session, context) => {
  const home = context.home ?? appHome();
  const log = join(home, '.gemini', 'antigravity', 'brain', session, '.system_generated', 'logs', 'transcript.jsonl');
  // The model of the latest step the model took: `{"source":"MODEL","type":"PLANNER_RESPONSE","model":"gemini-4-carbon-high"}`.
  const id = latestLine(log, '"PLANNER_RESPONSE"', (entry) => (entry.type === 'PLANNER_RESPONSE' && typeof entry.model === 'string' && entry.model ? entry.model : undefined));
  const [title, labels] = await Promise.all([antigravityTitle(session, context), id ? (context.modelLabels ?? startModelLabels)(context.harness) : Promise.resolve(new Map<string, string>())]);
  const label = id ? labels.get(id) : undefined;
  // Named as the app's picker names it; an id the picker does not list is shown as it is.
  const named: { model?: string; effort?: string } = label ? splitModelLabel(label) : id ? { model: id } : {};
  return infoOf(title, named.model, named.effort);
};

// ---- codex ----------------------------------------------------------------------------------------------------------

const readCodex: SessionInfoReader = async (session) => {
  const dir = codexHome();
  const title = latestLine(join(dir, 'session_index.jsonl'), session, (entry) => (entry.id === session && typeof entry.thread_name === 'string' ? entry.thread_name : undefined));
  const rollout = codexThreadRolloutFile(session, dir);
  // The latest turn: `{"type":"turn_context","payload":{"model":"gpt-6.2-sol","effort":"high"}}`.
  const turn = rollout ? latestLine(rollout, '"turn_context"', (entry) => (entry.type === 'turn_context' ? (record(entry.payload) ?? undefined) : undefined)) : undefined;
  return infoOf(title, turn?.model, turn?.effort ?? turn?.reasoning_effort);
};

// ---- claude-code ----------------------------------------------------------------------------------------------------

/** Each session's transcript once found, by home and session. */
const transcripts = new Map<string, string>();

/** A Claude Code session's transcript: `~/.claude/projects/<the folder, as a name>/<session>.jsonl`. */
function claudeTranscript(session: string, workspace: string | null, home: string): string | null {
  const key = `${home}\0${session}`;
  const known = transcripts.get(key);
  if (known && existsSync(known)) return known;
  const projects = join(home, '.claude', 'projects');
  const name = `${session}.jsonl`;
  const named = workspace ? join(projects, workspace.replace(/[^A-Za-z0-9]/g, '-'), name) : null;
  let found = named && existsSync(named) ? named : null;
  if (!found) {
    try {
      found = readdirSync(projects).map((dir) => join(projects, dir, name)).find((file) => existsSync(file)) ?? null;
    } catch {
      found = null;
    }
  }
  if (found) {
    if (transcripts.size > 500) transcripts.clear();
    transcripts.set(key, found);
  }
  return found;
}

const readClaudeCode: SessionInfoReader = async (session, context) => {
  const file = claudeTranscript(session, context.workspace, context.home ?? appHome());
  if (!file) return {};
  const title = latestLine(file, '"custom-title"', (entry) => (entry.type === 'custom-title' && typeof entry.customTitle === 'string' ? entry.customTitle : undefined));
  // The latest answer: `{"type":"assistant","message":{"model":"claude-opus-5-5"},"effort":"xhigh"}`.
  const answer = latestLine(file, '"assistant"', (entry) => {
    const model = record(entry.message)?.model;
    return entry.type === 'assistant' && typeof model === 'string' && model !== '<synthetic>' ? { model, effort: entry.effort ?? entry.perTurnEffort } : undefined;
  });
  return infoOf(title, answer?.model, answer?.effort);
};

/** How each named {@link SessionInfoName} reads a session. */
export const SESSION_INFO_READERS: Record<SessionInfoName, SessionInfoReader> = {
  antigravity: readAntigravity,
  codex: readCodex,
  'claude-code': readClaudeCode,
};

/** Reads one session with the named strategy, if its id is a plain one; nothing when it fails. */
export async function readSessionInfo(name: SessionInfoName, ref: SessionRef, context: Omit<SessionInfoContext, 'harness' | 'workspace'> = {}): Promise<SessionInfo> {
  if (!ref.session || !SESSION_ID.test(ref.session)) return {};
  try {
    return await SESSION_INFO_READERS[name](ref.session, { ...context, harness: ref.harness, workspace: ref.workspace });
  } catch {
    return {};
  }
}

// ---- kept ------------------------------------------------------------------------------------------------------------

/** How long what was read of a session is used before it is read again, when nothing said it changed, ms. */
export const SESSION_INFO_TTL_MS = 15_000;

export interface SessionInfosOptions {
  /** The strategy a harness's profile names, or `null`. */
  strategyOf(harness: string): SessionInfoName | null;
  /** Called when what is known of a session changed (once a read finds something new). */
  changed(): void;
  /** Reads a session (default: {@link readSessionInfo}). */
  read?: (name: SessionInfoName, ref: SessionRef) => Promise<SessionInfo>;
  now?: () => number;
}

const sameInfo = (a: SessionInfo, b: SessionInfo): boolean => a.title === b.title && a.model === b.model && a.effort === b.effort;

/**
 * What is known of each session, read lazily: {@link get} answers at once with what was read last (nothing the first
 * time) and starts a read when that is older than {@link SESSION_INFO_TTL_MS}, or {@link stale} said it may have
 * changed; a read that finds something new calls `changed`, so views are sent again.
 */
export class SessionInfos {
  private readonly kept = new Map<string, { at: number; info: SessionInfo; stale?: boolean }>();
  private readonly reading = new Set<string>();
  private readonly options: SessionInfosOptions;

  constructor(options: SessionInfosOptions) {
    this.options = options;
  }

  /** What is known of the session now; starts a read when it is due. */
  get(ref: SessionRef | null | undefined): SessionInfo {
    const name = ref?.session ? this.options.strategyOf(ref.harness) : null;
    const key = ref && name ? sessionKeyOf(ref) : null;
    if (!ref || !name || !key) return {};
    const kept = this.kept.get(key);
    const now = (this.options.now ?? Date.now)();
    if ((!kept || kept.stale || now - kept.at >= SESSION_INFO_TTL_MS) && !this.reading.has(key)) void this.read(key, name, ref, now);
    return kept?.info ?? {};
  }

  /** What is known of the session now, without reading it. */
  peek(ref: SessionRef | null | undefined): SessionInfo {
    const key = ref ? sessionKeyOf(ref) : null;
    return (key ? this.kept.get(key)?.info : undefined) ?? {};
  }

  /** The session did something (a hook ran): what was read may be old, so the next {@link get} reads again. */
  stale(ref: SessionRef | null | undefined): void {
    const key = ref ? sessionKeyOf(ref) : null;
    const kept = key ? this.kept.get(key) : undefined;
    if (kept) kept.stale = true;
  }

  private async read(key: string, name: SessionInfoName, ref: SessionRef, now: number): Promise<void> {
    this.reading.add(key);
    try {
      const info = await (this.options.read ?? readSessionInfo)(name, ref);
      const before = this.kept.get(key);
      if (this.kept.size > 500 && !before) this.kept.clear();
      this.kept.set(key, { at: now, info });
      if (!sameInfo(before?.info ?? {}, info)) this.options.changed();
    } catch {
      /* kept as it was; tried again when due */
    } finally {
      this.reading.delete(key);
    }
  }
}
