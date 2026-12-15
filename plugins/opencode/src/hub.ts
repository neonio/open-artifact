/**
 * What all of the plugin's instances in one OpenCode process share: the one connection to the daemon, the sessions
 * it knows, and the routing of messages from artifact pages to them.
 *
 * OpenCode loads one instance per location (folder), each with its own copy of this module, in one process. Were
 * each to connect, the daemon would hand a session's message to whichever connection came first, perhaps another
 * folder's, and every instance would pass on every event. So the first instance makes a hub and keeps it on
 * `globalThis` under {@link HUB_KEY} (named by the package's version, so a reload with another version makes its own);
 * the others join it, and the last to leave closes it.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createHarness, installSkill, localSkill, openArtifactsHome, readDaemon, renderSkill, type DaemonSpawn, type Harness, type HarnessOptions, type InstallSkillOptions, type OpenRequest } from '@openartifactsai/harness-kit';
import {
  AGENT_PROMPT,
  SKILL_GENERATED_BY,
  TOOL_DEFINITIONS,
  skillFileKey,
  toolCallContent,
  type SessionModelChoice,
  type SessionModelsResult,
  type ToolDefinition,
  type WakeDeliverParams,
  type WakeDeliverStatus,
} from '@openartifactsai/protocol';
import pkg from '../package.json' with { type: 'json' };
import type { OpenState } from './gui-rpc.ts';
import { findNode, spawnDaemon } from './node.ts';
import { daemonPages, openWaitFromEnv, PageOpens, type OpenRpc } from './open.ts';
import type { OpenCodeContext, OpenCodeEvent, OpenCodeModel, OpenCodeModelRef, OpenCodeSession, OpenCodeSkill, OpenCodeTextContent, OpenCodeToolAfter, OpenCodeToolResult } from './opencode.ts';
import { hostRuntime } from './runtime.ts';
import { generateOf, openCodeSample } from './sample.ts';

/** This package's version. */
export const VERSION: string = (pkg as { version?: string }).version ?? '0.0.0';
/** The harness name: the daemon's profile `opencode` (packages/daemon/harnesses/opencode.json). */
export const HARNESS = 'opencode';
/** What pages call the agent. */
export const AGENT_NAME = 'OpenCode';
/** The command, and the skill's id. */
export const COMMAND = 'open-artifacts';
/** The label of the messages that are not the person's own, in OpenCode's transcript. */
export const SYNTHETIC_LABEL = 'Open Artifacts';
/** Where the hub is kept on `globalThis`. */
export const HUB_KEY: symbol = Symbol.for(`open-artifacts.opencode/${VERSION}`);

/** How the skill reads for OpenCode: native tools, and pages shown in the computer's browser. */
export const SKILL: Omit<InstallSkillOptions, 'dir' | 'force'> = { command: COMMAND, agentName: AGENT_NAME, tools: 'native', opens: 'system' };

/**
 * OpenCode's profile, also reported in `hello`: a daemon that does not ship `harnesses/opencode.json` (an older one
 * already running) keeps it, so it still knows OpenCode's commands by their variables and refuses the person's
 * commands there. Only `OPENCODE_SESSION_ID` marks the agent: `OPENCODE=1` may be in a terminal of the person's.
 */
export const PROFILE = {
  title: 'OpenCode',
  level: 'L3',
  entry: 'harness-api',
  plugin: 'opencode-open-artifacts',
  sessionEnv: 'OPENCODE_SESSION_ID',
  markers: ['OPENCODE_SESSION_ID'],
  wake: ['live', 'inbox'],
  open: 'browser',
} as const;

/** The events the hub reads. */
export const EVENT_TYPES = [
  'session.execution.started',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
  'session.renamed',
  'session.archived',
  'session.deleted',
  'skill.updated',
] as const;

/**
 * OpenCode's own tools that write files: `write {path}`, `edit {path}`, `patch {patchText}`. OpenCode 2 gives GPT
 * models `patch` in place of `edit` and `write`; `apply_patch {patchText}` is its name from OpenCode 1, which OpenCode
 * 2 still maps to `patch` and which a call may still carry.
 */
const WRITING_TOOLS = new Set(['write', 'edit', 'patch', 'apply_patch']);
/** Those of {@link WRITING_TOOLS} whose input is a patch's text. */
const PATCH_TOOLS = new Set(['patch', 'apply_patch']);
/** How many tool calls' writes are remembered, so a call seen by more than one location is reported once. */
const REPORTED_MAX = 500;

/** Options of the hub, from the first instance's {@link OpenArtifactsOpenCodeOptions}. */
export interface HubOptions {
  /** The Open Artifacts home (default `$OPEN_ARTIFACTS_HOME`, else `~/.agents/open-artifacts`). */
  home?: string;
  /** The runtime this package carries (default {@link hostRuntime}); `null`: none, the kit finds one. */
  runtime?: { dir: string; version: string } | null;
  /** Where the skill is written (default `<home>/skills/opencode`). */
  skillsDir?: string;
  /** Diagnostic log (default: stderr when `OPENCODE_OPEN_ARTIFACTS_DEBUG` is set). */
  log?: (line: string) => void;
  /** Starts the daemon when none runs (default: `node <bin> daemon run` with the Node.js `findNode` finds). */
  spawn?: DaemonSpawn;
  /** Where the hub is kept on `globalThis` (default {@link HUB_KEY}). */
  key?: symbol;
  /** How long an OpenCode Desktop window has to show a page (default `open.ts`'s `OPEN_WAIT_MS`). */
  openWaitMs?: number;
}

/** The plugin's options. */
export type OpenArtifactsOpenCodeOptions = HubOptions;

/** One location's instance, as the hub sees it. */
export interface HubLocation {
  readonly ctx: OpenCodeContext;
  /** The location's folder. */
  readonly directory: string;
  /** The daemon describes the tools differently: register them again. */
  toolsChanged(definitions: ToolDefinition[]): void | Promise<void>;
  /** The skill's text changed: have OpenCode read it again. */
  skillChanged(): void | Promise<void>;
  /** The location's skills changed: see that the `open-artifacts` one is still this plugin's. */
  skillsUpdated(): void | Promise<void>;
  /** The location's RPC with the GUI part in OpenCode Desktop (`open.ts`), once registered; none without plugin RPC. */
  rpc?: OpenRpc | null;
}

/** What the hub knows of a session. */
interface SessionEntry {
  /** From OpenCode's events (and the hub's own wakes and tool calls); `idle` until one says otherwise. */
  status: 'running' | 'idle';
  /** The session's folder, once read. */
  directory?: string;
  /** The location whose instance last called a tool for it. */
  owner?: HubLocation;
  /** The attach, made once (with what waited in the inbox handed over); a failure lets the next try again. */
  attach?: Promise<void>;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Rejects when `signal` aborts first. */
export function untilAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) return Promise.reject(new Error('Cancelled.'));
  return new Promise<T>((done, fail) => {
    const onAbort = () => fail(new Error('Cancelled.'));
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        done(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        fail(error);
      },
    );
  });
}

/** A path as OpenCode's file tools take it (relative to the session's folder, or `~`), made absolute. */
export function absolutePath(path: string, cwd: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/')) return join(homedir(), path.slice(2));
  return resolve(cwd, path);
}

/** The files a `patch` call wrote: the added, updated and moved-to ones of its patch text. */
export function patchPaths(patch: string): string[] {
  const paths: string[] = [];
  for (const line of patch.split(/\r?\n/)) {
    const match = /^\*\*\* (?:Add File|Update File|Move to): (.+)$/.exec(line.trim());
    if (match?.[1]?.trim()) paths.push(match[1].trim());
  }
  return [...new Set(paths)];
}

/** The files (as the model wrote them) a call of OpenCode's own `write`, `edit` or `patch` wrote. */
export function writtenPaths(tool: string, input: unknown): string[] {
  if (!WRITING_TOOLS.has(tool) || !input || typeof input !== 'object') return [];
  const args = input as Record<string, unknown>;
  if (PATCH_TOOLS.has(tool)) return typeof args.patchText === 'string' ? patchPaths(args.patchText) : [];
  const path = args.path ?? args.filePath;
  return typeof path === 'string' && path ? [path] : [];
}

/** The id a model goes by in `session.models` and comes back with in `session.start`. */
export const modelId = (model: Pick<OpenCodeModel, 'providerID' | 'id'>): string => `${model.providerID}/${model.id}`;

/** OpenCode's models as `session.models` lists them: chat models that call tools, with their variants as efforts. */
export function modelChoices(models: readonly OpenCodeModel[]): SessionModelChoice[] {
  return usableModels(models).map((model) => {
    const efforts = (model.variants ?? []).filter((variant) => typeof variant?.id === 'string' && variant.id).map((variant) => ({ id: variant.id, label: variant.id }));
    return { id: modelId(model), label: model.name || model.id, group: model.providerID, ...(efforts.length ? { efforts } : {}) };
  });
}

/** The models a session started from a page can run on: enabled chat models that call tools. */
function usableModels(models: readonly OpenCodeModel[]): OpenCodeModel[] {
  return models.filter((model) => !!model && typeof model.id === 'string' && typeof model.providerID === 'string' && model.enabled !== false && model.capabilities?.tools === true && (model.type ?? 'chat') === 'chat');
}

/** Whether `folder` is `root` or inside it. */
const holds = (root: string, folder: string): boolean => {
  const rest = relative(root, folder);
  return rest === '' || (!rest.startsWith('..') && !isAbsolute(rest));
};

/** A skill file's front matter and body, or `null` when it has no front matter. */
function parseSkillFile(text: string): { name: string; description: string; body: string } | null {
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(text);
  const name = skillFileKey(text, 'name');
  const description = skillFileKey(text, 'description');
  if (!match || !name || description === null) return null;
  return { name, description, body: text.slice(match[0].length).replace(/^\s+/, '') };
}

/** The key two lists of tool definitions are compared by. */
const toolsKey = (definitions: readonly ToolDefinition[]): string => JSON.stringify(definitions.map((d) => [d.name, d.description, d.inputSchema]));

/** The process's hub. */
export class Hub {
  /** Where it is kept on `globalThis`. */
  readonly key: symbol;
  readonly log: (line: string) => void;
  /** Where the skill is written. */
  readonly skillsDir: string;
  /** The instances that are loaded now. */
  readonly locations = new Set<HubLocation>();
  /** The tool definitions: the daemon's once connected, the kit's before. */
  definitions: ToolDefinition[] = TOOL_DEFINITIONS.map((tool) => ({ ...tool }));
  /** The always-on prompt, with its `<open_artifacts>` tags: the daemon's once connected, the kit's before. */
  prompt: string = AGENT_PROMPT;
  /** The skill as OpenCode gets it. */
  skill: OpenCodeSkill;
  /** Resolves once the skill file is in place (written, or found from an earlier connection). */
  readonly skillReady: Promise<void>;
  /** The pages waiting for an OpenCode Desktop window to show them, and whether a window is there (`open.ts`). */
  readonly opens: PageOpens;

  private readonly options: HubOptions;
  private readonly sessions = new Map<string, SessionEntry>();
  /** `session.get`, once per session. */
  private readonly infos = new Map<string, Promise<OpenCodeSession>>();
  private harness: Harness | null = null;
  private pending: Promise<Harness> | null = null;
  private closedNow = false;
  private subscription: { location: HubLocation; controller: AbortController } | null = null;
  private resubscribe: ReturnType<typeof setTimeout> | null = null;
  /** The instance of the latest tool call: a session started from a page goes to its folder. */
  private lastUsed: HubLocation | null = null;
  /** The tool calls whose writes were reported (the newest {@link REPORTED_MAX}). */
  private readonly reported = new Set<string>();
  private registeredTools: string;
  /** The Node.js the daemon is started with, once found. */
  private node: string | null = null;

  /** The process's hub under `options.key`, made when there is none (or the last one closed). */
  static join(location: HubLocation, options: HubOptions = {}): Hub {
    const key = options.key ?? HUB_KEY;
    const store = globalThis as unknown as Record<symbol, Hub | undefined>;
    let hub = store[key];
    if (!hub || hub.closed) {
      hub = new Hub(options);
      store[key] = hub;
    }
    hub.add(location);
    return hub;
  }

  constructor(options: HubOptions = {}) {
    this.options = options;
    this.key = options.key ?? HUB_KEY;
    this.log = options.log ?? (process.env.OPENCODE_OPEN_ARTIFACTS_DEBUG ? (line: string) => process.stderr.write(`${line}\n`) : () => undefined);
    this.skillsDir = resolve(options.skillsDir ?? join(openArtifactsHome(options.home), 'skills', HARNESS));
    this.registeredTools = toolsKey(this.definitions);
    const kit = localSkill(SKILL);
    this.skill = { id: COMMAND, name: kit.name, description: kit.description, path: join(this.skillsDir, COMMAND, 'SKILL.md'), content: kit.body };
    this.skillReady = this.loadSkill();
    this.opens = new PageOpens(options.openWaitMs ?? openWaitFromEnv());
  }

  /** Whether the last instance left (or the hub was closed). */
  get closed(): boolean {
    return this.closedNow;
  }

  /** Whether the daemon connection is up. */
  get connected(): boolean {
    return !!this.harness?.connected;
  }

  // ---- instances ----

  /** An instance is loaded: it takes part in the events, and connects when a daemon already runs. */
  add(location: HubLocation): void {
    this.locations.add(location);
    this.subscribe();
    // Only a daemon that already runs: sessions then get the comments made while OpenCode was away, and new ones.
    void readDaemon(this.options.home)
      .then((state) => (state && !this.closedNow ? this.connect() : null))
      .catch((error: unknown) => this.closedNow || this.log(`open-artifacts connect: ${messageOf(error)}`));
  }

  /** An instance went away; the last one closes the hub and its connection. */
  remove(location: HubLocation): void {
    if (!this.locations.delete(location)) return;
    if (this.lastUsed === location) this.lastUsed = null;
    for (const entry of this.sessions.values()) if (entry.owner === location) delete entry.owner;
    if (!this.locations.size) {
      this.close();
      return;
    }
    if (this.subscription?.location === location) {
      // Its events end with it: the hub listens through another instance.
      const { controller } = this.subscription;
      this.subscription = null;
      controller.abort();
      this.subscribe();
    }
  }

  /** Closes the connection for good, and takes the hub off `globalThis`. */
  close(): void {
    if (this.closedNow) return;
    this.closedNow = true;
    this.opens.close();
    if (this.resubscribe) clearTimeout(this.resubscribe);
    this.resubscribe = null;
    this.subscription?.controller.abort();
    this.subscription = null;
    this.harness?.close();
    this.harness = null;
    void this.pending?.then(
      (h) => h.close(),
      () => undefined,
    );
    const store = globalThis as unknown as Record<symbol, Hub | undefined>;
    if (store[this.key] === this) delete store[this.key];
  }

  // ---- the connection ----

  /** The connection, made once (starting the daemon when none runs); a failure lets the next call try again. */
  connect(): Promise<Harness> {
    if (this.closedNow) return Promise.reject(new Error('OpenCode closed the Open Artifacts plugin.'));
    this.pending ??= this.open().catch((error: unknown) => {
      this.pending = null;
      throw error;
    });
    return this.pending;
  }

  private async open(): Promise<Harness> {
    const runtime = this.options.runtime === undefined ? hostRuntime() : this.options.runtime;
    const options: HarnessOptions = {
      harness: HARNESS,
      agentName: AGENT_NAME,
      commands: [COMMAND],
      caps: { tools: 'native', wake: { resume: true } },
      profile: { ...PROFILE, markers: [...PROFILE.markers], wake: [...PROFILE.wake] },
      wake: (params) => this.wake(params),
      // Pages in OpenCode Desktop's side browser, through the GUI part (open.ts); the browser when no window shows one.
      open: (request) => this.showPage(request),
      startSession: (request) => this.startSession(request),
      sessionModels: () => this.sessionModels(),
      // Pages' model calls, through OpenCode's `generate.text` in the location of the artifact's session (sample.ts).
      ...([...this.locations].some((location) => generateOf(location.ctx)) ? { sample: openCodeSample((round) => this.locationFor(round.session ?? null, round.workspace ?? null)?.ctx) } : {}),
      // OpenCode's own executable is not Node: the daemon starts with a Node.js found on this computer.
      daemon: { spawn: this.options.spawn ?? ((start) => spawnDaemon(start, (this.node ??= findNode()))) },
      log: this.log,
      ...(this.options.home ? { home: this.options.home } : {}),
      ...(runtime ? { runtime } : {}),
    };
    const h = await createHarness(options);
    try {
      // `createHarness` keeps trying in the background when its first try failed; this says why it could not.
      await h.ready();
      if (this.closedNow) throw new Error('OpenCode closed the Open Artifacts plugin.');
    } catch (error) {
      h.close();
      throw error;
    }
    this.harness = h;
    h.on('state', (state) => {
      if (state === 'connected') void this.refresh(h);
    });
    await this.refresh(h);
    return h;
  }

  /**
   * Runs `work` on the connection once it is made, if one is made or being made; never starts one. Work the hub's
   * own closing cut off is not an error.
   */
  private onceConnected(what: string, work: (h: Harness) => Promise<unknown>): void {
    void this.pending?.then(work, () => undefined).catch((error: unknown) => this.closedNow || this.log(`open-artifacts ${what}: ${messageOf(error)}`));
  }

  /** Tools, prompt and skill as the daemon has them now; each step on its own. */
  private async refresh(h: Harness): Promise<void> {
    try {
      const definitions = await h.tools();
      const key = toolsKey(definitions);
      if (key !== this.registeredTools) {
        this.registeredTools = key;
        this.definitions = definitions;
        for (const location of this.locations) await this.each('tools', () => location.toolsChanged(definitions));
      }
    } catch (error) {
      this.log(`open-artifacts tools: ${messageOf(error)}`);
    }
    try {
      const { skill } = await renderSkill(h.client, SKILL);
      if (skill.prompt) this.prompt = skill.prompt;
      let path = this.skill.path;
      try {
        path = (await installSkill(h.client, { dir: this.skillsDir, ...SKILL })).file;
      } catch (error) {
        this.log(`open-artifacts skill file: ${messageOf(error)}`);
      }
      await this.setSkill({ id: COMMAND, name: skill.name, description: skill.description, path, content: skill.body });
    } catch (error) {
      this.log(`open-artifacts skill: ${messageOf(error)}`);
    }
  }

  private async each(what: string, work: () => void | Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.log(`open-artifacts ${what}: ${messageOf(error)}`);
    }
  }

  // ---- the skill ----

  /** The skill the daemon rendered last time (it lists the installed types), else the kit's, written to disk. */
  private async loadSkill(): Promise<void> {
    const file = this.skill.path;
    try {
      const text = readFileSync(file, 'utf8');
      const found = skillFileKey(text, SKILL_GENERATED_BY) ? parseSkillFile(text) : null;
      if (found) {
        this.skill = { id: COMMAND, name: found.name, description: found.description, path: file, content: found.body };
        return;
      }
    } catch {
      // not written yet
    }
    try {
      await installSkill(null, { dir: this.skillsDir, ...SKILL });
    } catch (error) {
      this.log(`open-artifacts skill file: ${messageOf(error)}`);
    }
  }

  private async setSkill(next: OpenCodeSkill): Promise<void> {
    const now = this.skill;
    if (now.name === next.name && now.description === next.description && now.path === next.path && now.content === next.content) return;
    this.skill = next;
    for (const location of this.locations) await this.each('skill reload', () => location.skillChanged());
  }

  // ---- sessions ----

  private entry(sessionID: string): SessionEntry {
    let entry = this.sessions.get(sessionID);
    if (!entry) this.sessions.set(sessionID, (entry = { status: 'idle' }));
    return entry;
  }

  /** The instance to reach a session through: the one that called a tool for it, else its folder's, else any. */
  private locationFor(sessionID: string | null, workspace?: string | null): HubLocation | undefined {
    const entry = sessionID ? this.sessions.get(sessionID) : undefined;
    if (entry?.owner && this.locations.has(entry.owner)) return entry.owner;
    const directory = entry?.directory ?? workspace;
    if (directory) for (const location of this.locations) if (location.directory === directory) return location;
    return this.locations.values().next().value;
  }

  /** The session's record from OpenCode, read once; rejects for a session OpenCode does not know. */
  private sessionInfo(sessionID: string, via?: HubLocation): Promise<OpenCodeSession> {
    let found = this.infos.get(sessionID);
    if (found) return found;
    const location = via ?? this.locationFor(sessionID);
    if (!location) return Promise.reject(new Error('OpenCode has no folder open.'));
    const read: Promise<OpenCodeSession> = location.ctx.session.get({ sessionID }).then((info) => {
      if (!info?.location?.directory) throw new Error(`OpenCode has no folder for the session ${sessionID}.`);
      this.entry(sessionID).directory = info.location.directory;
      return info;
    });
    found = read.catch((error: unknown) => {
      if (this.infos.get(sessionID) === found) this.infos.delete(sessionID);
      throw error;
    });
    this.infos.set(sessionID, found);
    return found;
  }

  /**
   * Attaches the session, once, with its status; OpenCode's events keep that current. What waited in its inbox goes
   * to {@link wake} on the way; what wake did not take (a note, say) goes back to the daemon, for its next tool call.
   */
  track(sessionID: string, via?: HubLocation): Promise<void> {
    const entry = this.entry(sessionID);
    if (via) entry.owner = via;
    if (!entry.attach) {
      const attach: Promise<void> = this.attach(sessionID, entry).catch((error: unknown) => {
        if (entry.attach === attach) delete entry.attach;
        throw error;
      });
      entry.attach = attach;
    }
    return entry.attach;
  }

  private async attach(sessionID: string, entry: SessionEntry): Promise<void> {
    const info = await this.sessionInfo(sessionID, entry.owner).catch((error: unknown) => {
      this.log(`open-artifacts session ${sessionID}: ${messageOf(error)}`);
      return null;
    });
    const workspace = info?.location.directory ?? entry.owner?.directory ?? null;
    const h = await this.connect();
    const { inbox } = await h.attach({ session: sessionID, workspace, status: entry.status, ...(info?.title ? { title: info.title } : {}) });
    if (inbox.length && h.features.includes('inbox.return')) {
      await h.client
        .request('inbox.return', { session: sessionID, workspace, messages: inbox })
        .catch((error: unknown) => this.log(`open-artifacts inbox.return: ${messageOf(error)}`));
    }
  }

  /** Runs `work` once the session is attached, for a session that is attached or being attached. */
  private onceAttached(sessionID: string, what: string, work: (h: Harness, caller: { session: string; workspace: string | null }) => Promise<unknown>): void {
    const entry = this.sessions.get(sessionID);
    if (!entry?.attach) return;
    const caller = { session: sessionID, workspace: entry.directory ?? null };
    void entry.attach
      .then(() => (this.harness ? work(this.harness, caller) : undefined), () => undefined)
      .catch((error: unknown) => this.closedNow || this.log(`open-artifacts ${what}: ${messageOf(error)}`));
  }

  // ---- tool calls ----

  /** Calls a tool for the session: attaches it first, and fails the call with the daemon's whole answer on an error. */
  async call(location: HubLocation, name: string, args: Record<string, unknown>, sessionID: string, signal?: AbortSignal): Promise<OpenCodeToolResult> {
    this.lastUsed = location;
    const entry = this.entry(sessionID);
    entry.owner = location;
    entry.status = 'running';
    const info = await untilAborted(
      this.sessionInfo(sessionID, location).catch((error: unknown) => {
        this.log(`open-artifacts session ${sessionID}: ${messageOf(error)}`);
        return null;
      }),
      signal,
    );
    const caller = { session: sessionID, workspace: info?.location.directory ?? location.directory };
    const h = await untilAborted(this.connect(), signal);
    await untilAborted(this.track(sessionID, location), signal);
    const result = await untilAborted(h.call(name, args, caller), signal);
    const content = ((toolCallContent(result).content as OpenCodeTextContent[]) ?? []).filter((block) => block?.type === 'text');
    // The model reads a thrown error's message: it keeps all the daemon said (a conflict's `current`).
    if (result?.error) throw new Error(content.map((block) => block.text).join('\n\n'));
    return { content, metadata: { openArtifacts: true } };
  }

  /** A tool call ended: the files OpenCode's own `write`, `edit` and `patch` wrote go to the daemon (`agent.wrote`). */
  toolEnded(location: HubLocation, event: OpenCodeToolAfter): void {
    if (event.status !== 'completed') return;
    const written = writtenPaths(event.tool, event.input);
    if (!written.length || !this.pending) return;
    // More than one location may see the same call: it is reported once.
    const key = `${event.sessionID} ${event.id}`;
    if (this.reported.has(key)) return;
    this.reported.add(key);
    if (this.reported.size > REPORTED_MAX) this.reported.delete(this.reported.values().next().value!);
    this.onceConnected('wrote', async (h) => {
      const info = await this.sessionInfo(event.sessionID, location).catch(() => null);
      const workspace = info?.location.directory ?? location.directory;
      await h.wrote(
        written.map((path) => absolutePath(path, workspace)),
        { session: event.sessionID, workspace },
      );
    });
  }

  // ---- wakes ----

  /**
   * Gives a message from an artifact's page to its session: the owner's words as a user message, anyone else's (a
   * collaborator's, the system's) as a synthetic one, which the model reads but never takes for the person's words.
   * Either starts a turn when the session is idle and goes into the running turn otherwise.
   */
  async wake(params: WakeDeliverParams): Promise<WakeDeliverStatus> {
    const sessionID = params.session;
    if (this.closedNow || !sessionID) return 'failed';
    const location = this.locationFor(sessionID, params.workspace);
    if (!location) return 'failed';
    try {
      await this.sessionInfo(sessionID, location);
    } catch (error) {
      this.log(`open-artifacts wake for ${sessionID}: ${messageOf(error)}`);
      return 'failed';
    }
    const entry = this.entry(sessionID);
    const idle = entry.status !== 'running';
    const metadata = { openArtifacts: { artifact: params.artifact || null, reason: params.source?.reason ?? null, from: params.source?.from?.kind ?? null } };
    try {
      if (params.source?.from?.kind === 'owner') {
        await location.ctx.session.prompt({ sessionID, text: params.text, delivery: 'steer', metadata });
      } else {
        await location.ctx.session.synthetic({ sessionID, text: params.text, description: SYNTHETIC_LABEL, delivery: 'steer', metadata });
      }
    } catch (error) {
      this.log(`open-artifacts wake for ${sessionID}: ${messageOf(error)}`);
      return 'failed';
    }
    entry.status = 'running';
    // Woken, the session works again: attached, the page shows it live and working until it is idle.
    queueMicrotask(() => void this.track(sessionID).catch((error: unknown) => this.log(`open-artifacts attach ${sessionID}: ${messageOf(error)}`)));
    return idle ? 'resumed' : 'delivered';
  }

  // ---- OpenCode's events ----

  /** Listens to OpenCode's events through one instance (all of them see every location's). */
  private subscribe(): void {
    if (this.closedNow || this.subscription) return;
    const location: HubLocation | undefined = this.locations.values().next().value;
    if (!location) return;
    const controller = new AbortController();
    const subscription = { location, controller };
    this.subscription = subscription;
    void (async () => {
      try {
        for await (const event of location.ctx.event.subscribe({ types: EVENT_TYPES, signal: controller.signal })) {
          if (controller.signal.aborted) break;
          this.onEvent(event);
        }
      } catch (error) {
        if (!controller.signal.aborted) this.log(`open-artifacts events: ${messageOf(error)}`);
      }
      if (this.subscription !== subscription) return;
      // It ended by itself: again in a moment, through an instance that is still loaded.
      this.subscription = null;
      if (this.closedNow) return;
      this.resubscribe = setTimeout(() => {
        this.resubscribe = null;
        this.subscribe();
      }, 1000);
      (this.resubscribe as { unref?: () => void }).unref?.();
    })();
  }

  /** One of OpenCode's events: a session's state, title and end, passed on for the attached ones; skills changing. */
  onEvent(event: OpenCodeEvent): void {
    if (event?.type === 'skill.updated') {
      const directory = event.location?.directory;
      for (const location of this.locations) {
        if (!directory || location.directory === directory) void this.each('skills', () => location.skillsUpdated());
      }
      return;
    }
    const data = (event?.data ?? {}) as { sessionID?: unknown; title?: unknown };
    const sessionID = typeof data.sessionID === 'string' && data.sessionID ? data.sessionID : null;
    if (!sessionID) return;
    switch (event.type) {
      case 'session.execution.started':
        this.setStatus(sessionID, 'running');
        return;
      case 'session.execution.succeeded':
      case 'session.execution.failed':
      case 'session.execution.interrupted':
        this.setStatus(sessionID, 'idle');
        return;
      case 'session.renamed': {
        const title = data.title;
        if (typeof title === 'string' && title) this.onceAttached(sessionID, 'rename', (h, caller) => h.rename(caller, title));
        return;
      }
      case 'session.archived':
      case 'session.deleted':
        this.onceAttached(sessionID, 'detach', (h, caller) => h.detach(caller));
        this.sessions.delete(sessionID);
        this.infos.delete(sessionID);
        return;
    }
  }

  private setStatus(sessionID: string, status: 'running' | 'idle'): void {
    const entry = this.entry(sessionID);
    if (entry.status === status) return;
    entry.status = status;
    this.onceAttached(sessionID, 'status', (h, caller) => h.status(caller, status));
  }

  // ---- pages in OpenCode Desktop ----

  /**
   * `host.open`: shows the page in the session's side browser in OpenCode Desktop, through the `open` event of the
   * session's location (any location with the RPC, else); false (the daemon opens the browser) when no window there
   * showed it.
   */
  async showPage(request: OpenRequest): Promise<boolean> {
    const session = request.session;
    if (this.closedNow || !session) return false;
    const own = this.locationFor(session);
    const location = own?.rpc ? own : [...this.locations].find((l) => l.rpc);
    const rpc = location?.rpc;
    if (!rpc) return false;
    const opened = await this.opens.open({ session, url: request.viewUrl, title: request.title ?? '' }, (event) => rpc.emit(event));
    this.log(`open-artifacts open ${request.url}: ${opened ? 'shown in OpenCode Desktop' : this.opens.windows ? 'no OpenCode Desktop window showed it' : 'no OpenCode Desktop window'}`);
    return opened;
  }

  /** `state`, a window's hello: the daemon's address and library page, starting the daemon first when `start`. */
  async pageState(start = false): Promise<OpenState> {
    this.opens.seen();
    if (start && !this.closedNow) await this.connect().catch((error: unknown) => this.log(`open-artifacts library: ${messageOf(error)}`));
    return daemonPages(this.options.home);
  }

  // ---- new sessions from a page ----

  /** The instance whose folder holds `root` (the innermost), if any. */
  private locationHolding(root: string | undefined): HubLocation | undefined {
    if (!root) return undefined;
    return [...this.locations].filter((location) => holds(location.directory, root)).sort((a, b) => b.directory.length - a.directory.length)[0];
  }

  /**
   * Starts a session for an artifact the person handed to OpenCode on its page, in the folder that holds the artifact,
   * else the folder of the latest tool call, else any loaded one; `false` when none is loaded. Throws for a model or
   * effort OpenCode does not offer now.
   */
  async startSession(request: { text: string; artifact?: { root?: string } | null; model?: string; effort?: string }): Promise<{ session: string; workspace: string } | false> {
    const last = this.lastUsed && this.locations.has(this.lastUsed) ? this.lastUsed : undefined;
    const location = this.locationHolding(request.artifact?.root) ?? last ?? this.locations.values().next().value;
    if (!location) return false;
    let model: OpenCodeModelRef | undefined;
    if (request.model) {
      const { data } = await location.ctx.model.list();
      const found = usableModels(data ?? []).find((m) => modelId(m) === request.model);
      if (!found) throw new Error(`OpenCode does not offer the model ${request.model} now.`);
      if (request.effort && !(found.variants ?? []).some((variant) => variant.id === request.effort)) {
        throw new Error(`The model ${request.model} does not offer the variant ${request.effort}.`);
      }
      model = { id: found.id, providerID: found.providerID, ...(request.effort ? { variant: request.effort } : {}) };
    }
    // No title: OpenCode names the session from its first message, as it does one the person starts.
    const session = await location.ctx.session.create({ location: { directory: location.directory }, ...(model ? { model } : {}) });
    if (!session?.id) throw new Error('OpenCode started no session.');
    const workspace = session.location?.directory ?? location.directory;
    const entry = this.entry(session.id);
    entry.owner = location;
    entry.directory = workspace;
    entry.status = 'running';
    await location.ctx.session.prompt({ sessionID: session.id, text: request.text, delivery: 'steer' });
    queueMicrotask(() => void this.track(session.id, location).catch((error: unknown) => this.log(`open-artifacts attach ${session.id}: ${messageOf(error)}`)));
    return { session: session.id, workspace };
  }

  /** The models a session started from a page can run on, and OpenCode's default model when it lists it. */
  async sessionModels(): Promise<SessionModelsResult> {
    const last = this.lastUsed && this.locations.has(this.lastUsed) ? this.lastUsed : undefined;
    const location = last ?? this.locations.values().next().value;
    if (!location) return { models: [] };
    const { data } = await location.ctx.model.list();
    const models = modelChoices(data ?? []);
    let usual: OpenCodeModel | null = null;
    try {
      usual = (await location.ctx.model.default?.())?.data ?? null;
    } catch (error) {
      this.log(`open-artifacts default model: ${messageOf(error)}`);
    }
    const listed = usual ? models.find((model) => model.id === modelId(usual)) : undefined;
    return { models, ...(listed ? { default: { model: listed.id } } : {}) };
  }
}
