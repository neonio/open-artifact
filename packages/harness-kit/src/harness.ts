/**
 * `createHarness`: everything an agent app's adapter does with the daemon, behind one object.
 *
 * It finds or starts the daemon, connects, and keeps the connection: a dropped one comes back with backoff, attaches
 * every session again and hands what waited in their inboxes to the `wake` callback. The app answers two callbacks,
 * `wake` (give a message to a session) and `open` (show a page in its own UI), and calls the rest: sessions, tools,
 * files its agent wrote, and the artifacts its sessions make.
 */

import {
  LIBRARY_ROUTES,
  LEGACY_URL_SCHEME,
  OpenArtifactsError,
  TOOL_DEFINITIONS,
  artifactIdOf,
  artifactUrl,
  type AdapterCaps,
  type AdapterSampleCaps,
  type ArtifactDetail,
  type AttachParams,
  type CommandEntry,
  type EmbedOriginsResult,
  type DaemonState,
  type HarnessEvent,
  type HarnessesResponse,
  type HostToShell,
  type ShellEventParams,
  type HarnessPolicy,
  type HarnessProfile,
  type HarnessRuntime,
  type HarnessSampleCreateParams,
  type HarnessSampleCreateResult,
  type HelloResult,
  type HostOpenParams,
  type InboxMessage,
  type RuntimeStatus,
  type RuntimeUpdateResult,
  type SampleRoundStop,
  type SessionModelsResult,
  type SessionParams,
  type SessionStartParams,
  type SessionStartResult,
  type SessionStatus,
  type ToolCallResult,
  type ToolDefinition,
  type WakeDeliverParams,
  type WakeDeliverResult,
  type WakeDeliverStatus,
  type WakeSource,
  wakeSourceOf,
} from '@openartifactsai/protocol';
import { HarnessClient, NO_REPLY, type HarnessConnectionState } from './client.ts';
import { api, ensureDaemon, readDaemon, restartDaemon, stopDaemon, type EnsureDaemonOptions } from './daemon.ts';
import { realOrResolved } from './runtimes.ts';
import { envValue } from './legacy.ts';
import { commands, keepSkillInstalled, type InstallSkillOptions, type InstallSkillResult } from './skill.ts';
import { contextBlock, readContext, type ArtifactContext } from './context.ts';
import { remoteGate, remotePolicyOf, type AllowRemote, type RemotePage, type RemotePagePolicy } from './embed/remote.ts';
import pkg from '../package.json' with { type: 'json' };
import { mcpLender, type McpOptions } from './mcp.ts';

/** This kit's name and version, said in `hello` (`kit`). */
export const KIT = { name: '@openartifactsai/harness-kit', version: (pkg as { version?: string }).version ?? '0.0.0' } as const;

/** What the `wake` callback answers: a status, or a status with the session that took the message instead. */
export type WakeAnswer = WakeDeliverStatus | WakeDeliverResult;

/** What the `open` callback gets: show this artifact for this session. */
export interface OpenRequest {
  /** The session that asked, or `null` when no session did. */
  session: string | null;
  /** `open-artifacts://artifact/<id>`. */
  url: string;
  /** The Shell page. */
  viewUrl: string;
  /** What a top-level view loads: `viewUrl` with a view ticket when the daemon gave one, else `viewUrl`. */
  embedUrl: string;
  /** The view ticket, when the daemon gave one. */
  view?: string;
  title?: string;
  /**
   * The artifact's type is on another computer: its page comes from these origins. Present only once the host's
   * `embed.remote` policy let it through (`allow`, or `ask` answered yes); the host lets these origins in to show it.
   */
  remote?: RemotePage;
}

/** An artifact as `on('artifact')` reports it. */
export interface HarnessArtifact {
  /** `open-artifacts://artifact/<id>`: what to store in messages and cards (it does not change with the daemon's port). */
  url: string;
  id: string;
  title: string;
  /** The type id. */
  type: string;
  /** The local Shell page (also when it is published: the person's own copy); `null` once removed. */
  viewUrl: string | null;
  /** Its address on the site it is published to, or `null` when it is not published. */
  publicUrl?: string | null;
  /** The Library API address of its thumbnail, when one was captured. */
  thumbnail: string | null;
  updatedAt: string;
}

/** What changed about an artifact. */
export type ArtifactChange = 'created' | 'updated' | 'removed';

/** An `on('artifact')` report. */
export interface ArtifactReport {
  /** The session of this harness that owns the artifact, or `null` when it is not one of this harness's sessions. */
  session: string | null;
  /** That session's workspace, when known. */
  workspace: string | null;
  artifact: HarnessArtifact;
  change: ArtifactChange;
  /** Who changed it, as the daemon said (`agent`, or the person's page). */
  author?: string;
  /** The files that changed, when the daemon said. */
  paths?: string[];
}

/** One model round, as {@link SampleOptions.run} gets it: `sample.create`'s params. */
export type SampleRound = HarnessSampleCreateParams;

/** What {@link SampleOptions.run} resolves with: `sample.create`'s answer. */
export type SampleRoundResult = HarnessSampleCreateResult;

/** The second argument of {@link SampleOptions.run}. */
export interface SampleRunContext {
  /**
   * Hands over more of the answer as it is written (the delta, not the whole). Sent as `sample.delta` when
   * `caps.stream` is true, else dropped; dropped too once the round ended or was cancelled. Empty strings are dropped.
   */
  onText(delta: string): void;
  /** Aborts when the daemon cancels the round (`sample.cancel`) or the connection drops: stop, and spend no more. */
  signal: AbortSignal;
}

/**
 * The `sample` option of {@link createHarness}: the app answers a page's model calls with its own model, one round at
 * a time. The daemon keeps consent, limits, the cache and the tool loop; `run` only answers the round it is given.
 */
export interface SampleOptions {
  /** What `hello` declares as `caps.sample`. */
  caps: AdapterSampleCaps;
  /**
   * Answers one round. Throw an error whose `code` is one of {@link SAMPLE_REFUSAL_CODES} to refuse for that reason
   * (`session_expired`: the app's own sign-in or key was rejected; `prompt_too_large`: the round does not fit the
   * model's context); any other throw is a failed round. Several rounds may run at once.
   */
  run(round: SampleRound, context: SampleRunContext): Promise<SampleRoundResult>;
}

/** The codes a `sample.create` refusal may carry; anything else a `run` throws answers `error`. */
export const SAMPLE_REFUSAL_CODES = Object.freeze(['rate_limited', 'unavailable', 'not_granted', 'session_expired', 'prompt_too_large'] as const);

const ROUND_STOPS: readonly SampleRoundStop[] = ['end', 'length', 'tools', 'refusal'];

/** Options of {@link createHarness}. */
export interface HarnessOptions {
  /** The harness name (`^[a-z0-9][a-z0-9._-]{0,40}$`). */
  harness: string;
  /** What the harness calls its agent. */
  agentName?: string;
  /** The harness's command names, e.g. `['artifact']`. */
  commands?: string[];
  /** Capabilities beyond what the callbacks and options imply (see {@link createHarness}). */
  caps?: AdapterCaps;
  /** The harness's rules that are data (the daemon writes its instructions by them, or refuses calls). */
  policy?: HarnessPolicy;
  /** The harness's rules that are only text. */
  rules?: string;
  /** More of the harness's profile, reported in `hello` (`nudge` is never sent). */
  profile?: Omit<Partial<HarnessProfile>, 'nudge' | 'name' | 'source'>;
  /**
   * The runtime the harness carries (`@openartifactsai/cli`): it starts the daemon when none runs. One declared
   * `update: "bundled"` is in a folder the app's package manager replaces in place, so it starts from its copy in
   * `<home>/runtime/<version>/` (`OwnRuntime.copy`).
   */
  runtime?: HarnessRuntime;
  /**
   * How the harness embeds pages, when it shows them itself (`open`). `remote` is what it does with a remote type's
   * page (one on another computer): `allow` shows it, `deny` answers not-opened without calling `open`, `ask` (the
   * default) asks `allowRemote`, keeping a yes per origin for the life of the process and asking again after a no.
   */
  embed?: { origins: string[]; mode?: 'frame' | 'view'; remote?: RemotePagePolicy };
  /** Asked under `embed.remote: 'ask'` before a remote type's page is shown; without it the answer is no. */
  allowRemote?: AllowRemote;
  /** An Open Artifacts home of the harness's own: its own daemon and library, apart from the other apps'. */
  home?: string;
  /** Start the daemon when none runs (default `true`). */
  autoStart?: boolean;
  /** More options for starting the daemon (`env`, `bin`, `timeoutMs`, and `spawn` for a host that starts the process itself). */
  daemon?: EnsureDaemonOptions;
  /** Gives a message to a session (`wake.deliver`); see {@link createHarness}. */
  wake?: (params: WakeDeliverParams) => WakeAnswer | Promise<WakeAnswer>;
  /** Shows a page in the harness's own UI (`host.open`). `false`: it was not shown. */
  open?: (request: OpenRequest) => boolean | void | Promise<boolean | void>;
  /**
   * Answers a page's model calls with the app's own model (`sample.create`, feature `sample.create`); `hello` declares
   * `caps.sample` from it. Without it the adapter declares no `sample` and refuses the call as an unknown method.
   */
  sample?: SampleOptions;
  /**
   * Lends the app's own MCP servers to pages as `host:<server>` (feature `mcp.proxy`); `hello` declares `caps.mcp`.
   * The daemon asks the person before any call reaches `callTool`.
   */
  mcp?: McpOptions;
  /**
   * Starts a new session of the app whose first turn is `text` (`session.start`, feature `session.start`); `hello`
   * declares `caps.sessions.start` from it, and the person is then offered the app ("New session") for an artifact no
   * session owns, also while none of its sessions is attached. Only ever called because the person picked the app in
   * the artifact's page. Return the new session's id (and its `workspace`) when the app knows it at once: the daemon
   * makes that session the artifact's owner; without an id, the session takes the artifact over itself, as `text`
   * tells it to. `false`, or a throw: no session was started. Answer within 30 s. `model` and `effort` are what the
   * person picked from {@link HarnessOptions.sessionModels} (an id of a model it listed, and one of that model's
   * efforts); both are left out when they picked nothing, and the session then runs on the app's default. Check them
   * against what the app offers now, and return `false` or throw for a model it does not know: the daemon does not.
   */
  startSession?: (request: {
    text: string;
    artifact: SessionStartParams['artifact'];
    model?: string;
    effort?: string;
  }) => Promise<{ session?: string; workspace?: string } | false | void> | { session?: string; workspace?: string } | false | void;
  /**
   * The models a session started by {@link HarnessOptions.startSession} can run on, and the reasoning efforts each
   * offers (`session.models`, feature `session.models`); `hello` declares `caps.sessions.models` from it, and the
   * person picks one before the session starts. Asked each time the person is about to pick the app; answer within
   * 10 s. A throw is answered as no models: the person starts the session on the app's default. Without
   * `startSession` it is ignored: nothing is declared and nothing is asked.
   */
  sessionModels?: () => SessionModelsResult | Promise<SessionModelsResult>;
  /** How long `wake` may take before the daemon is told it failed (and keeps the message), ms. Default 25 s. */
  wakeTimeoutMs?: number;
  /** Reconnect delays, ms: from `minMs` (default 1 s) doubling to `maxMs` (default 30 s). */
  reconnect?: { minMs?: number; maxMs?: number };
  /** Diagnostic log. */
  log?: (line: string) => void;
}

/**
 * The runtime calls (feature `runtime.update`): what runtimes this computer has and which starts, and the host's yes
 * to an update. Both connect first, and throw `unsupported` when the daemon does not list the feature.
 */
export interface HarnessRuntimeCalls {
  /** `runtime.status`: the runtimes here, the update policy, the last check and a waiting switch. */
  status(): Promise<RuntimeStatus>;
  /**
   * `runtime.update`: downloads the newest compatible runtime (or `version`) into the shared folder; the daemon
   * switches once idle. Refused (`not_granted`) when updates are off for the whole computer.
   */
  update(version?: string): Promise<RuntimeUpdateResult>;
}

/** Another app's connection to the daemon, as {@link HarnessDaemonCalls.stop} found it (the daemon's `harnesses`). */
export interface HarnessDaemonPeer {
  /** The daemon's id of the connection. */
  connection: string;
  /** The harness name it said in `hello`. */
  harness: string;
  /** Its display name (the harness profile's title, else the name). */
  title: string;
  /** An HTTP polling adapter rather than a WebSocket. */
  polling: boolean;
  /** How many sessions were attached through it. */
  sessions: number;
}

/** What {@link HarnessDaemonCalls.stop} did. */
export interface HarnessDaemonStopResult {
  /** The daemon it stopped (`pid`, `url`, `version`; not its token), or `null` when none ran. */
  stopped: Omit<DaemonState, 'token'> | null;
  /**
   * The other connections the daemon had when it was stopped (this harness's own left out), or `null` when that could
   * not be read (no daemon ran, or an older daemon). They reconnect, and one with `autoStart` (the default) starts the
   * daemon again: the person's "stop" holds only while no other app wants it. Not listed: command lines, MCP bridges
   * and hooks, which start a daemon whenever they run.
   */
  others: HarnessDaemonPeer[] | null;
}

/** The daemon itself, as the harness reaches it (`Harness.daemon`). */
export interface HarnessDaemonCalls {
  /**
   * Restarts the daemon of the harness's home: stops it, waits for its process to exit, starts one (the newest
   * compatible runtime, as a first start does) and reconnects, attaching the sessions again. With no daemon running it
   * only starts one, also under `autoStart: false`. Resolves with the new daemon (its `pid`, `url`, `version`; not its
   * token) once the harness has said hello to it. Not inside an agent's own command: it is the person's to ask for.
   */
  restart(): Promise<Omit<DaemonState, 'token'>>;
  /**
   * The person's stop: stops the daemon of the harness's home and waits for its process to exit; from then on this
   * harness does not start it again by itself (no reconnecting, and calls that would connect fail with `disconnected`),
   * until {@link start}, {@link restart} or `Harness.ready()`. `on('state')` gets `stopped` (not `disconnected`), and
   * {@link stopped} is true. Resolves with the daemon it stopped (`null`: none ran) and the other apps connected to it.
   * Refused (`invalid_argument`) for a daemon in this process; one that does not exit in time fails (`daemon_failed`) and
   * the harness goes back to reconnecting. Not inside an agent's own command: it is the person's to ask for.
   */
  stop(): Promise<HarnessDaemonStopResult>;
  /**
   * Starts the daemon of the harness's home (the newest compatible runtime, also under `autoStart: false`) when none
   * runs, and connects to it, attaching the sessions again: the second half of {@link restart}. Ends a {@link stop}.
   * Resolves with the daemon (`pid`, `url`, `version`; not its token) once the harness has said hello to it.
   */
  start(): Promise<Omit<DaemonState, 'token'>>;
  /** Whether this harness stopped the daemon ({@link stop}) and has not started it again (another app may have). */
  readonly stopped: boolean;
}

/** The connection to the daemon, as {@link createHarness} returns it. */
export interface Harness {
  /** The underlying connection, for calls the kit does not wrap (`client.request(method, params)`). */
  readonly client: HarnessClient;
  /** Whether the connection is up. */
  readonly connected: boolean;
  /** The daemon's features (see `HarnessFeature`); empty while not connected. */
  readonly features: readonly string[];
  /**
   * Connects now if it is not connected (starting the daemon unless `autoStart` is false). After `daemon.stop()` it is
   * the person's ask for the daemon again: it ends the stop.
   */
  ready(): Promise<HelloResult>;
  /**
   * Attaches a session; a reconnect attaches it again. What waited in its inbox goes to the `wake` callback; the
   * answer's `inbox` holds what the callback did not take (all of it without a callback). What the callback does not
   * take on a reconnect's attach goes back to the session's inbox (`inbox.return`), so the session's next tool call,
   * wait or attach has it; a daemon without that feature leaves it with the kit, which adds it to the session's next
   * {@link Harness.call} (or this attach's `inbox`).
   */
  attach(params: AttachParams): Promise<{ key: string; inbox: InboxMessage[] }>;
  /** The session's agent is `running` or `idle` now. */
  status(session: string | SessionParams, status: SessionStatus): Promise<void>;
  /** Detaches a session. */
  detach(session: string | SessionParams): Promise<void>;
  /** Renames a session. */
  rename(session: string | SessionParams, title: string): Promise<void>;
  /** The tool definitions: the daemon's when connected, else the ones this kit carries. */
  tools(): Promise<ToolDefinition[]>;
  /** Calls a tool for a session. */
  call(name: string, args: Record<string, unknown>, caller?: SessionParams): Promise<ToolCallResult>;
  /** The agent wrote these files (absolute paths) with its own tools. */
  wrote(paths: string[], caller?: SessionParams): Promise<{ ok: true; artifacts?: string[] }>;
  /** Shows an artifact for a session (through `open`, when the harness shows pages). */
  open(url: string, options?: SessionParams): Promise<{ opened: boolean; view_url?: string }>;
  /** Whether a tool call is about an Open Artifacts link (`url` or `type_url` is `open-artifacts://…`). */
  owns(args: Record<string, unknown> | null | undefined): boolean;
  /**
   * The artifact's local Shell page (stable while the daemon keeps its port; also for a published artifact), or `null`
   * when the daemon does not know it. The published address is {@link Harness.publicUrl}.
   */
  viewUrl(url: string): Promise<string | null>;
  /** The artifact's address on the site it is published to, or `null` (not published, or unknown). */
  publicUrl(url: string): Promise<string | null>;
  /** The origins a host must let in to show pages (feature `embed.origins`); `on('event')` gets `embed/origins` changes. */
  embedOrigins(): Promise<EmbedOriginsResult>;
  /**
   * A view of one of the daemon's artifacts for the host to show on its own, with no tool call and no session (feature
   * `view.open`): the person picked it in the host's own library. `url`: `open-artifacts://artifact/<id>` or the
   * daemon's own `/a/<id>` address; any other address is refused (`invalid_argument`), an artifact it does not keep is
   * `not_found`. The answer is what `open` gets (`session: null`; `view` and the ticket on `embedUrl` for an
   * `embed.mode: 'view'` harness). A remote type's page passes the `embed.remote` policy first: refused, it throws
   * `not_granted`.
   */
  view(url: string): Promise<OpenRequest>;
  /** Sends a host message to the Shell of a top-level view this harness opened (feature `shell.command`). */
  shellCommand(view: string, command: HostToShell): Promise<void>;
  /**
   * What the person selected on the artifact's page, read as its owner session (feature `view.context`); turn it into
   * prompt text with {@link Harness.contextBlock}. `on('event')` gets `view/context` when it changes (best effort).
   */
  context(url: string, options?: { session?: string | null; workspace?: string | null }): Promise<ArtifactContext>;
  /** The prompt block of a context (see `contextBlock`): `''` when there is nothing to say. */
  contextBlock(context: ArtifactContext | null | undefined): string;
  /** Saves a captured thumbnail (JPEG bytes) for the artifact, for libraries and cards. */
  saveThumbnail(url: string, jpeg: Uint8Array): Promise<void>;
  /** What the Shell of a top-level view this harness opened says (`shell.event`). Returns a function that stops. */
  on(event: 'shell', listener: (event: ShellEventParams) => void): () => void;
  /** Reports artifacts created, changed or removed. Returns a function that stops. */
  on(event: 'artifact', listener: (report: ArtifactReport) => void): () => void;
  /** Every event the daemon sends. Returns a function that stops. */
  on(event: 'event', listener: (event: HarnessEvent) => void): () => void;
  /**
   * The connection went up (`connected`), dropped (`disconnected`: it reconnects by itself) or ended with the person's
   * `daemon.stop()` (`stopped`). Returns a function that stops.
   */
  on(event: 'state', listener: (state: HarnessConnectionState) => void): () => void;
  /**
   * Writes the skill for this harness into `<dir>/<command>/SKILL.md` (rendered by the daemon, `skill.get`, else by
   * this kit), only when it changed; again after a reconnect to another runtime.
   */
  installSkill(options: InstallSkillOptions): Promise<InstallSkillResult>;
  /** One command per installed type, for the harness's command menu (`commands.list`; `[]` without it). */
  commands(options?: { command?: string; locale?: string }): Promise<CommandEntry[]>;
  /** The runtime's status and updates (feature `runtime.update`); `on('event')` gets `runtime/update` when one exists. */
  readonly runtime: HarnessRuntimeCalls;
  /** The daemon process: restart, stop or start it. */
  readonly daemon: HarnessDaemonCalls;
  /** Closes the connection for good. */
  close(): void;
}

/** Default of {@link HarnessOptions.wakeTimeoutMs}: under the daemon's own 30 s wait for an answer. */
const WAKE_TIMEOUT_MS = 25_000;

const sessionParams = (session: string | SessionParams): SessionParams => (typeof session === 'string' ? { session } : session);

/** A string that is an Open Artifacts link (or one as written before the rename, `open-artifact://`, still in transcripts). */
const isLink = (value: unknown): boolean => typeof value === 'string' && (value.trim().startsWith('open-artifacts://') || value.trim().startsWith(LEGACY_URL_SCHEME));

/** Whether a tool call is about an Open Artifacts link (`url` or `type_url`), so a harness with its own tools can route it. */
export function ownsCall(args: Record<string, unknown> | null | undefined): boolean {
  return !!args && (isLink(args.url) || isLink(args.type_url));
}

/** The caps `hello` says: `options.caps`, plus what the callbacks and options imply. */
function capsOf(options: HarnessOptions): AdapterCaps {
  const caps: AdapterCaps = { ...options.caps };
  if (options.agentName && !caps.agentName) caps.agentName = options.agentName;
  // Without a callback the adapter cannot answer the call, so it does not claim it.
  if (options.wake) caps.wake = caps.wake ?? {};
  else delete caps.wake;
  if (options.open) {
    if (caps.open === undefined || caps.open === true) caps.open = options.embed ? { embed: options.embed.mode ?? 'frame', origins: [...options.embed.origins], remote: remotePolicyOf(options.embed.remote) } : true;
  } else delete caps.open;
  if (options.commands?.length && !caps.commands) caps.commands = { names: [...options.commands] };
  if (options.sample) caps.sample = { ...options.sample.caps, ...(options.sample.caps.tiers ? { tiers: [...options.sample.caps.tiers] } : {}) };
  else delete caps.sample;
  if (options.mcp) caps.mcp = true;
  else delete caps.mcp;
  // The models are those of a session `startSession` starts: without it, `sessionModels` declares nothing.
  if (options.startSession) caps.sessions = options.sessionModels ? { start: true, models: true } : { start: true };
  else delete caps.sessions;
  return caps;
}

/** The profile `hello` reports, or `undefined` when there is nothing to say. */
function profileOf(options: HarnessOptions, caps: AdapterCaps): Omit<Partial<HarnessProfile>, 'nudge'> | undefined {
  const { nudge: _nudge, ...given } = (options.profile ?? {}) as Partial<HarnessProfile>;
  const profile: Omit<Partial<HarnessProfile>, 'nudge'> = {
    ...given,
    ...(options.agentName ? { agentName: options.agentName } : {}),
    ...(options.commands?.length ? { commands: [...options.commands] } : {}),
    ...(options.policy ? { policy: options.policy } : {}),
    ...(options.rules ? { rules: options.rules } : {}),
    ...(Object.keys(caps).length ? { caps } : {}),
  };
  return Object.keys(profile).length ? profile : undefined;
}

/** Runs `work`, or gives `fallback` when it takes longer than `ms`. */
function within<T>(work: Promise<T>, ms: number, fallback: () => T): Promise<T> {
  return new Promise((resolveIt, rejectIt) => {
    const timer = setTimeout(() => resolveIt(fallback()), ms);
    (timer as { unref?: () => void }).unref?.();
    work.then(
      (value) => {
        clearTimeout(timer);
        resolveIt(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        rejectIt(error);
      },
    );
  });
}

/** `host.open`'s (or `view.open`'s) `remote`, reduced to its fields; `undefined` when there is none. */
function remotePageOf(remote: HostOpenParams['remote'] | undefined): RemotePage | undefined {
  return remote && typeof remote.type === 'string' && Array.isArray(remote.origins) ? { type: remote.type, origins: remote.origins.filter((o) => typeof o === 'string') } : undefined;
}

/** What the `open` callback (and `view`) gets for a `host.open` (or `view.open`) answer. */
function openRequestOf(params: Omit<HostOpenParams, 'session'> & { session?: string | null }, remote: RemotePage | undefined): OpenRequest {
  return {
    session: params.session ?? null,
    url: params.url,
    viewUrl: params.view_url,
    embedUrl: params.embed_url || params.view_url,
    ...(params.view ? { view: params.view } : {}),
    ...(params.title !== undefined ? { title: params.title } : {}),
    ...(remote?.origins.length ? { remote } : {}),
  };
}

/** The wake to hand to the `wake` callback for one inbox message, or `null` when it is not a whole wake. */
function inboxWake(message: InboxMessage, ref: SessionParams): WakeDeliverParams | null {
  if (message.kind !== 'wake' || typeof message.text !== 'string' || !message.text || !message.source || typeof message.source !== 'object') return null;
  return {
    session: ref.session ?? null,
    workspace: ref.workspace ?? null,
    artifact: message.artifact ?? (message.source as WakeSource).url ?? '',
    artifactId: message.artifactId ?? (message.source as WakeSource).artifactId ?? '',
    text: message.text,
    source: message.source as WakeSource,
  };
}

/**
 * Connects an agent app to the daemon. Resolves once the first connection attempt is over: when it failed (no daemon
 * and `autoStart: false`, say), the harness keeps trying in the background and calls connect on demand.
 *
 * What `hello` says follows from the options: `caps.wake` when there is a `wake` callback, `caps.open` when there is
 * an `open` callback (`{ embed, origins }` with `embed`), `caps.commands` from `commands`, `caps.agentName` from
 * `agentName`, `caps.sample` from `sample`, `caps.mcp` from `mcp`, `caps.sessions.start` when there is a `startSession`
 * callback (and `caps.sessions.models` when there is a `sessionModels` one too); `options.caps` adds the rest (`tools`, `library`, `wake.resume`, `wake.mode`). The profile carries
 * `agentName`, `commands`, `policy`, `rules`, the caps and `options.profile`.
 *
 * `wake` answers how it handed the message over: `resumed` (started a turn), `delivered` (put it into the running
 * turn), `drafted` (put it in the session's draft, for a harness whose `caps.wake.mode` is `draft`), `held` (left in
 * the inbox: the app starts the session's turn itself, so the daemon does not nudge it; sent as `failed` to a daemon
 * without the `wake.held` feature) or `failed` (the daemon keeps it for later). It may name the session that took it instead: `{ status, session }`. A callback that
 * throws, or takes longer than `wakeTimeoutMs`, answers `failed`.
 */
export async function createHarness(options: HarnessOptions): Promise<Harness> {
  const log = options.log ?? (() => undefined);
  const caps = capsOf(options);
  // A remote type's page passes this gate before `open` sees it (the policy `hello` said; `ask` by default).
  const remoteOk = remoteGate(typeof caps.open === 'object' && caps.open.remote ? caps.open.remote : remotePolicyOf(options.embed?.remote), options.allowRemote);
  const profile = profileOf(options, caps);
  const daemon: EnsureDaemonOptions = {
    ...options.daemon,
    ...(options.home ? { home: options.home } : {}),
  };
  // The harness's runtime is one candidate: the newest compatible runtime on this computer starts (`runtimes.ts`);
  // `daemon.bin` and $OPEN_ARTIFACTS_DAEMON_BIN override the choice.
  if (!daemon.bin && !daemon.own && options.runtime?.dir) daemon.own = { dir: options.runtime.dir.replace(/[\\/]+$/, ''), version: options.runtime.version };
  // The app's package manager updates a `bundled` runtime by replacing its folder: the daemon runs from a copy of it.
  if (daemon.own?.dir && daemon.own.copy === undefined && options.runtime?.update === 'bundled' && options.runtime.dir && realOrResolved(daemon.own.dir) === realOrResolved(options.runtime.dir.replace(/[\\/]+$/, ''))) {
    daemon.own = { ...daemon.own, copy: true };
  }
  if (!daemon.version && options.runtime?.version) daemon.version = options.runtime.version;

  const listeners = {
    artifact: new Set<(report: ArtifactReport) => void>(),
    event: new Set<(event: HarnessEvent) => void>(),
    state: new Set<(state: HarnessConnectionState) => void>(),
    shell: new Set<(event: ShellEventParams) => void>(),
  };
  const emit = (kind: keyof typeof listeners, value: unknown): void => {
    for (const listener of listeners[kind] as Set<(value: unknown) => void>) {
      try {
        listener(value);
      } catch (error) {
        log(`open-artifacts ${kind} listener: ${(error as Error)?.message ?? error}`);
      }
    }
  };

  /**
   * Inbox messages the `wake` callback did not take on a re-attach, when the daemon could not take them back
   * (`inbox.return`): the session's next call or attach returns them.
   */
  const leftovers = new Map<string, InboxMessage[]>();
  const sessionKey = (ref: SessionParams): string => (ref.session ? `s:${ref.session}` : `w:${ref.workspace ?? ''}`);
  const timeout = options.wakeTimeoutMs ?? WAKE_TIMEOUT_MS;

  /** Asks the `wake` callback; never throws. */
  const wake = async (params: WakeDeliverParams): Promise<WakeDeliverResult> => {
    if (!options.wake) return { status: 'failed' };
    try {
      // An older daemon's wake has no `reason` or `from`: they are read from its text, so the callback always has them.
      const filled: WakeDeliverParams = { ...params, source: wakeSourceOf(params.source, params.text) };
      const answer = await within(Promise.resolve(options.wake(filled)), timeout, () => {
        log(`open-artifacts wake for ${params.session ?? params.workspace}: no answer in ${timeout} ms`);
        return 'failed' as WakeAnswer;
      });
      const result = typeof answer === 'string' ? { status: answer } : answer;
      if (!result || typeof result.status !== 'string') return { status: 'failed' };
      // A daemon without `wake.held` would not know the answer: `failed` keeps the message in the inbox there too.
      if (result.status === 'held' && !client.features.includes('wake.held')) return { status: 'failed' };
      return { status: result.status, ...(typeof result.session === 'string' && result.session ? { session: result.session } : {}) };
    } catch (error) {
      log(`open-artifacts wake for ${params.session ?? params.workspace}: ${(error as Error)?.message ?? error}`);
      return { status: 'failed' };
    }
  };

  /** Hands an attach's inbox to `wake`; returns what it did not take. */
  const handOver = async (ref: SessionParams, inbox: InboxMessage[] | undefined): Promise<InboxMessage[]> => {
    const left: InboxMessage[] = [];
    for (const message of inbox ?? []) {
      const params = options.wake ? inboxWake(message, ref) : null;
      const status = params ? (await wake(params)).status : 'failed';
      // `held`: the app starts the session's turn itself, which takes the inbox; the message goes back there.
      if (status === 'failed' || status === 'held') left.push(message);
    }
    return left;
  };

  // ---- sample rounds ----

  /** The rounds running now, by id: aborting one cancels it, and a cancelled one is never answered. */
  const rounds = new Map<string, { controller: AbortController; cancelled: boolean }>();
  /** Aborts round `id` (its signal's reason is the standard `AbortError`, as `fetch` and model SDKs expect). */
  const cancelRound = (id: string, why: string): void => {
    const round = rounds.get(id);
    if (!round || round.cancelled) return;
    round.cancelled = true;
    log(`open-artifacts sample ${id}: ${why}`);
    round.controller.abort();
  };
  const cancelAllRounds = (why: string): void => {
    for (const id of [...rounds.keys()]) cancelRound(id, why);
  };

  /** Answers `sample.create`: calls `run`, streams its text as `sample.delta`, maps what it throws. */
  const sampleCreate = async (params: HarnessSampleCreateParams): Promise<HarnessSampleCreateResult | typeof NO_REPLY> => {
    const sample = options.sample!;
    const id = params?.id;
    if (typeof id !== 'string' || !id) throw new OpenArtifactsError('invalid_argument', 'sample.create: id is required.');
    if (!Array.isArray(params.turns)) throw new OpenArtifactsError('invalid_argument', 'sample.create: turns is an array.');
    if (rounds.has(id)) throw new OpenArtifactsError('invalid_argument', `sample.create: round ${id} is already running.`);
    const round = { controller: new AbortController(), cancelled: false };
    rounds.set(id, round);
    let open = true;
    const stream = sample.caps.stream === true;
    const onText = (delta: string): void => {
      if (!stream || !open || round.cancelled || typeof delta !== 'string' || !delta) return;
      client.notify('sample.delta', { id, text: delta });
    };
    try {
      const result = await sample.run(params, { onText, signal: round.controller.signal });
      if (round.cancelled) return NO_REPLY;
      if (!result || typeof result.text !== 'string' || !ROUND_STOPS.includes(result.stop)) {
        throw new OpenArtifactsError('error', 'sample.create: run resolved without { text, stop }.');
      }
      return {
        text: result.text,
        stop: result.stop,
        ...(Array.isArray(result.toolCalls) && result.toolCalls.length ? { toolCalls: result.toolCalls } : {}),
        ...(typeof result.model === 'string' && result.model ? { model: result.model } : {}),
        ...(result.usage && typeof result.usage.input === 'number' && typeof result.usage.output === 'number' ? { usage: { input: result.usage.input, output: result.usage.output } } : {}),
      };
    } catch (error) {
      if (round.cancelled) return NO_REPLY;
      const code = (error as { code?: unknown } | null)?.code;
      const message = (error as Error)?.message || String(error);
      log(`open-artifacts sample ${id}: ${message}`);
      if (typeof code === 'string' && (SAMPLE_REFUSAL_CODES as readonly string[]).includes(code)) throw new OpenArtifactsError(code, message);
      throw new OpenArtifactsError('error', message);
    } finally {
      open = false;
      rounds.delete(id);
    }
  };

  /** Answers `session.start`: asks the `startSession` callback; never throws. */
  const startSession = async (params: SessionStartParams): Promise<SessionStartResult> => {
    const artifact = params?.artifact;
    try {
      const picked = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);
      const model = picked(params?.model);
      // An effort is one of a model's: without a model there is none to pass on.
      const effort = model ? picked(params?.effort) : undefined;
      const answer = await options.startSession!({ text: String(params?.text ?? ''), artifact, ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
      if (answer === false) return { started: false };
      const session = answer && typeof answer.session === 'string' && answer.session ? answer.session : undefined;
      const workspace = answer && typeof answer.workspace === 'string' && answer.workspace ? answer.workspace : undefined;
      return { started: true, ...(session ? { session } : {}), ...(workspace ? { workspace } : {}) };
    } catch (error) {
      log(`open-artifacts session.start for ${artifact?.url ?? 'an artifact'}: ${(error as Error)?.message ?? error}`);
      return { started: false };
    }
  };

  /** Answers `session.models`: asks the `sessionModels` callback; never throws (no models: the app's default). */
  const sessionModels = async (): Promise<SessionModelsResult> => {
    try {
      const answer = await options.sessionModels!();
      return answer && typeof answer === 'object' && Array.isArray(answer.models) ? answer : { models: [] };
    } catch (error) {
      log(`open-artifacts session.models: ${(error as Error)?.message ?? error}`);
      return { models: [] };
    }
  };

  // ---- lent MCP servers ----

  const lender = options.mcp ? mcpLender(options.mcp, log) : null;

  // ---- artifacts ----

  const known = new Map<string, HarnessArtifact>();
  let since = Date.now();
  const queued = new Map<string, { removed: boolean; author?: string; paths: Set<string> }>();
  const chains = new Map<string, Promise<void>>();

  const lookup = async (id: string): Promise<(ArtifactDetail & { code?: unknown }) | null> => {
    const state = client.state ?? (await client.connect().then(() => client.state));
    if (!state) return null;
    const record = await api<ArtifactDetail & { code?: unknown }>(state, LIBRARY_ROUTES.artifact, undefined, { query: { id } }).catch(() => null);
    return record && typeof record.id === 'string' && record.id === id ? record : null;
  };

  const toArtifact = (record: ArtifactDetail): HarnessArtifact => {
    const base = client.state?.url ?? '';
    return {
      url: record.url || artifactUrl(record.id),
      id: record.id,
      title: record.title,
      type: record.type,
      // The local Shell, also for a published artifact (its site's address is `publicUrl`).
      viewUrl: base ? `${base}/a/${encodeURIComponent(record.id)}` : record.view_url || null,
      publicUrl: record.remote?.url || null,
      thumbnail: record.thumbnail ? `${base}/api/open-artifacts.${LIBRARY_ROUTES.thumbnail}?id=${encodeURIComponent(record.id)}&v=${encodeURIComponent(record.thumbnail)}` : null,
      updatedAt: record.updatedAt,
    };
  };

  const report = async (id: string): Promise<void> => {
    const item = queued.get(id);
    queued.delete(id);
    if (!item) return;
    const extra = { ...(item.author ? { author: item.author } : {}), ...(item.paths.size ? { paths: [...item.paths] } : {}) };
    if (item.removed) {
      const last = known.get(id);
      known.delete(id);
      const artifact: HarnessArtifact = last ? { ...last, viewUrl: null, publicUrl: null } : { url: artifactUrl(id), id, title: '', type: '', viewUrl: null, publicUrl: null, thumbnail: null, updatedAt: new Date().toISOString() };
      emit('artifact', { session: null, workspace: null, artifact, change: 'removed', ...extra });
      return;
    }
    const record = await lookup(id);
    if (!record) return;
    const artifact = toArtifact(record);
    // The first report of an artifact made since the kit started following is its creation.
    const change: ArtifactChange = !known.has(id) && Date.parse(record.createdAt) >= since - 1000 ? 'created' : 'updated';
    known.set(id, artifact);
    const owner = record.owner && record.owner.harness === options.harness ? record.owner : null;
    emit('artifact', { session: owner?.session ?? null, workspace: owner?.workspace ?? null, artifact, change, ...extra });
  };

  const onEvent = (event: HarnessEvent): void => {
    emit('event', event);
    if (event.type !== 'artifacts/changed' || !listeners.artifact.size) return;
    const waiting = queued.get(event.id);
    if (waiting) {
      // Not looked up yet: one report covers both.
      waiting.removed ||= !!event.removed;
      if (event.author) waiting.author = event.author;
      for (const path of event.paths ?? []) waiting.paths.add(path);
      return;
    }
    queued.set(event.id, { removed: !!event.removed, ...(event.author ? { author: event.author } : {}), paths: new Set(event.paths ?? []) });
    const next = (chains.get(event.id) ?? Promise.resolve()).then(() => report(event.id)).catch((error: Error) => log(`open-artifacts artifact ${event.id}: ${error.message}`));
    chains.set(event.id, next);
    void next.finally(() => {
      if (chains.get(event.id) === next) chains.delete(event.id);
    });
  };

  // ---- the connection ----

  const client = new HarnessClient({
    harness: options.harness,
    caps,
    hello: { kit: { ...KIT }, ...(profile ? { profile } : {}), ...(options.runtime ? { runtime: options.runtime } : {}) },
    daemon,
    ...(options.autoStart !== undefined ? { autoStart: options.autoStart } : {}),
    reconnect: { minMs: options.reconnect?.minMs ?? 1000, maxMs: options.reconnect?.maxMs ?? 30_000 },
    log,
    onEvent,
    onState: (state) => {
      // A round's answer could only go to the connection it came on, which is gone: stop them all.
      if (state !== 'connected') cancelAllRounds('The connection to the daemon dropped.');
      if (state !== 'connected') lender?.cancelAll('The connection to the daemon dropped.');
      emit('state', state);
    },
    onNotification: (method, params) => {
      if (method === 'sample.cancel' && params && typeof params.id === 'string') cancelRound(params.id, 'The daemon cancelled the round.');
      if (method === 'mcp.cancel') lender?.onCancel(params);
    },
    onReattach: async (params, result) => {
      const left = await handOver(params, result.inbox);
      if (!left.length) return;
      const who = params.session ?? params.workspace;
      // Back to the daemon, which keeps them on disk for the session's next tool call, wait or attach.
      if (client.features.includes('inbox.return')) {
        try {
          await client.request('inbox.return', { session: params.session ?? null, workspace: params.workspace ?? null, messages: left });
          log(`open-artifacts: ${left.length} message(s) for ${who} were not taken; they wait in its inbox again`);
          return;
        } catch (error) {
          log(`open-artifacts inbox.return for ${who}: ${(error as Error)?.message ?? error}`);
        }
      }
      const key = sessionKey(params);
      leftovers.set(key, [...(leftovers.get(key) ?? []), ...left]);
      log(`open-artifacts: ${left.length} message(s) for ${who} were not taken; the session's next call or attach returns them`);
    },
    handlers: {
      ...(options.wake ? { 'wake.deliver': (params: WakeDeliverParams) => wake(params) } : {}),
      ...(options.sample ? { 'sample.create': sampleCreate } : {}),
      ...(lender ? lender.handlers : {}),
      ...(options.startSession ? { 'session.start': startSession } : {}),
      ...(options.startSession && options.sessionModels ? { 'session.models': sessionModels } : {}),
      'shell.event': (params: ShellEventParams) => {
        emit('shell', params);
        return { ok: true } as const;
      },
      ...(options.open
        ? {
            'host.open': async (params: HostOpenParams) => {
              const remote = remotePageOf(params.remote);
              try {
                if (!(await remoteOk(remote, params.title))) {
                  log(`open-artifacts open ${params.url}: a page from ${remote!.origins.join(', ')} (another computer) was not allowed`);
                  return { opened: false };
                }
              } catch {
                return { opened: false };
              }
              const request = openRequestOf(params, remote);
              try {
                return { opened: (await options.open!(request)) !== false };
              } catch (error) {
                log(`open-artifacts open ${params.url}: ${(error as Error)?.message ?? error}`);
                return { opened: false };
              }
            },
          }
        : {}),
    },
  });
  // Events are only asked for while someone listens.
  await client.subscribe(false);

  try {
    await client.connect();
  } catch (error) {
    log(`open-artifacts connect: ${(error as Error)?.message ?? error}`);
    client.reconnect();
  }

  /** A restart under way: a second call waits for the same one. */
  let restarting: Promise<Omit<DaemonState, 'token'>> | null = null;
  /** Restart, stop and start run one after another. */
  let lifecycle: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const next = lifecycle.then(run, run);
    lifecycle = next.catch(() => undefined);
    return next;
  };
  const homeOf = (): string | undefined => daemon.home ?? envValue(daemon.env, 'OPEN_ARTIFACTS_HOME') ?? undefined;
  const withoutToken = ({ token: _token, ...state }: DaemonState): Omit<DaemonState, 'token'> => state;
  /** The other connections of a running daemon (`harnesses`), this harness's own left out; `null` when unreadable. */
  const peersOf = async (state: DaemonState): Promise<HarnessDaemonPeer[] | null> => {
    try {
      const answer = await api<Partial<HarnessesResponse>>(state, LIBRARY_ROUTES.harnesses, undefined, { signal: AbortSignal.timeout(3000) });
      if (!Array.isArray(answer?.adapters)) return null;
      const own = client.hello?.connection;
      const titles = new Map((Array.isArray(answer.harnesses) ? answer.harnesses : []).map((h) => [h.name, h.title]));
      return answer.adapters
        .filter((a) => a && typeof a.id === 'string' && a.id !== own)
        .map((a) => ({ connection: a.id, harness: a.harness, title: titles.get(a.harness) || a.harness, polling: a.polling === true, sessions: Array.isArray(a.sessions) ? a.sessions.length : 0 }));
    } catch (error) {
      log(`open-artifacts harnesses: ${(error as Error)?.message ?? error}`);
      return null;
    }
  };

  /** Connects if needed, then throws `unsupported` unless the daemon lists `feature`. */

  const needs = async (feature: string, method: string): Promise<void> => {
    if (!client.connected) await client.connect();
    if (!client.features.includes(feature)) {
      throw new OpenArtifactsError('unsupported', `${method} needs feature ${feature}, which daemon ${client.hello?.daemon ?? '(unknown)'} does not list.`, { fix: 'Update the Open Artifacts runtime this computer runs.' });
    }
  };

  const harness: Harness = {
    client,
    get connected() {
      return client.connected;
    },
    get features() {
      return client.features;
    },
    ready: () => {
      client.resume();
      return client.connect();
    },
    async attach(params) {
      const result = await client.attach(params);
      const key = sessionKey(params);
      const earlier = leftovers.get(key) ?? [];
      leftovers.delete(key);
      return { key: result.key, inbox: [...earlier, ...(await handOver(params, result.inbox))] };
    },
    async status(session, status) {
      await client.status({ ...sessionParams(session), status });
    },
    async detach(session) {
      leftovers.delete(sessionKey(sessionParams(session)));
      await client.detach(sessionParams(session));
    },
    async rename(session, title) {
      await client.rename({ ...sessionParams(session), title });
    },
    async tools() {
      if (client.connected) {
        try {
          return await client.tools();
        } catch (error) {
          log(`open-artifacts tools.list: ${(error as Error)?.message ?? error}`);
        }
      }
      return TOOL_DEFINITIONS.map((tool) => ({ ...tool }));
    },
    async call(name, args, caller) {
      // What an older daemon could not take back goes along, as the daemon adds what waited in the inbox.
      const key = caller && (caller.session || caller.workspace) ? sessionKey(caller) : null;
      const held = key ? leftovers.get(key) : undefined;
      if (!key || !held?.length) return client.callTool(name, args, caller);
      leftovers.delete(key);
      const texts = held.map((message) => message.text);
      // A wait would only return what is there: these are.
      if (name === 'ArtifactComments' && args.action === 'wait') return { messages: texts };
      let result: ToolCallResult;
      try {
        result = await client.callTool(name, args, caller);
      } catch (error) {
        leftovers.set(key, [...held, ...(leftovers.get(key) ?? [])]);
        throw error;
      }
      const more = Array.isArray(result.messages) ? result.messages : [];
      return { ...result, messages: [...texts, ...more] };
    },
    wrote: (paths, caller) => client.request('agent.wrote', { paths, ...(caller ? { caller } : {}) }),
    open: (url, opts) => client.request('artifact.open', { url, ...(opts ? { caller: opts } : {}) }),
    owns: ownsCall,
    async viewUrl(url) {
      const id = artifactIdOf(url);
      if (!id) throw new OpenArtifactsError('invalid_argument', `Not an artifact: ${url}`);
      const record = await lookup(id);
      return record ? toArtifact(record).viewUrl : null;
    },
    async publicUrl(url) {
      const id = artifactIdOf(url);
      if (!id) throw new OpenArtifactsError('invalid_argument', `Not an artifact: ${url}`);
      const record = await lookup(id);
      return record?.remote?.url || null;
    },
    embedOrigins: () => client.request('embed.origins', {}),
    async view(url) {
      await needs('view.open', 'view');
      const params = await client.request('view.open', { url });
      const remote = remotePageOf(params.remote);
      if (remote && !(await remoteOk(remote, params.title).catch(() => false))) {
        throw new OpenArtifactsError('not_granted', `The page of ${params.url} comes from ${remote.origins.join(', ')} (another computer), which this app does not let in.`);
      }
      return openRequestOf(params, remote);
    },
    async shellCommand(view, command) {
      await client.request('shell.command', { view, command });
    },
    context: (url, opts) => readContext(client, url, opts),
    contextBlock,
    async saveThumbnail(url, jpeg) {
      const id = artifactIdOf(url);
      if (!id) throw new OpenArtifactsError('invalid_argument', `Not an artifact: ${url}`);
      const state = client.state ?? (await client.connect().then(() => client.state));
      if (!state) throw new OpenArtifactsError('no_daemon', 'Not connected to the daemon.');
      const target = new URL(`/api/open-artifacts.${LIBRARY_ROUTES.thumbnail}`, state.url);
      target.searchParams.set('id', id);
      const response = await fetch(target, { method: 'POST', headers: { Authorization: `Bearer ${state.token}`, 'Content-Type': 'image/jpeg' }, body: new Blob([new Uint8Array(jpeg)]) });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { code?: string; message?: string };
        throw new OpenArtifactsError((body.code as never) ?? 'error', body.message ?? `thumbnail: HTTP ${response.status}`);
      }
    },
    on(kind: 'artifact' | 'event' | 'state' | 'shell', listener: (value: never) => void) {
      const set = listeners[kind] as Set<(value: never) => void>;
      const wantsEvents = (): boolean => listeners.artifact.size + listeners.event.size > 0;
      const before = wantsEvents();
      set.add(listener);
      if (!before && wantsEvents()) {
        since = Date.now();
        void client.subscribe(true).catch((error: Error) => log(`open-artifacts subscribe: ${error.message}`));
      }
      return () => {
        if (!set.delete(listener)) return;
        if (kind !== 'state' && kind !== 'shell' && !wantsEvents()) void client.subscribe(false).catch(() => undefined);
      };
    },
    async installSkill(opts) {
      // With an `open` handler the app shows pages itself: the kit's own rendering says so, as the daemon's does.
      const withOpens = options.open && opts.opens === undefined ? { ...opts, opens: 'host' as const } : opts;
      return (await keepSkillInstalled(client, withOpens, (listener) => harness.on('state', listener), log)).result;
    },
    commands: (opts) => commands(client, opts),
    runtime: {
      async status() {
        await needs('runtime.update', 'runtime.status');
        return client.request('runtime.status', {});
      },
      async update(version) {
        await needs('runtime.update', 'runtime.update');
        return client.request('runtime.update', version ? { version } : {});
      },
    },
    daemon: {
      async restart() {
        if (!restarting) {
          restarting = inTurn(() => client.across(() => restartDaemon(daemon)))
            .then(({ result }) => withoutToken(result.daemon))
            .finally(() => (restarting = null));
        }
        return restarting;
      },
      stop: () =>
        inTurn(async () => {
          const running = await readDaemon(homeOf());
          const others = running ? await peersOf(running) : null;
          const stopped = await client.halt(() => stopDaemon({ home: homeOf(), ...(daemon.env ? { env: daemon.env } : {}) }));
          return { stopped: stopped ? withoutToken(stopped) : null, others };
        }),
      start: () =>
        inTurn(async () => {
          if (client.connected && !client.stopped && client.state) return withoutToken(client.state);
          const { result } = await client.across(() => ensureDaemon(daemon));
          return withoutToken(client.state ?? result);
        }),
      get stopped() {
        return client.stopped;
      },
    },
    close: () => {
      cancelAllRounds('The harness was closed.');
      client.close();
    },
  };
  return harness;
}
