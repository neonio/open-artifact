/**
 * The runtime a page artifact finds as `window.openArtifacts` (and `window.claude`, the same object), as frame-host serves it on this
 * computer. See capabilities.md for what each call does here.
 */

/** A rejected call: `code` says why, `message` is for people. */
export interface CapabilityError extends Error {
  code: string;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Unsubscribe = () => void;

// ---- db -----------------------------------------------------------------------------------------------------------

export interface DocSnapshot {
  id: string;
  ref: DocRef;
  exists: boolean;
  data(): Record<string, Json> | undefined;
  get(field: string): Json | undefined;
}

export interface DocChange {
  type: 'added' | 'modified' | 'removed';
  doc: DocSnapshot;
  oldIndex: number;
  newIndex: number;
}

export interface QuerySnapshot {
  docs: DocSnapshot[];
  size: number;
  empty: boolean;
  forEach(fn: (doc: DocSnapshot) => void): void;
  docChanges(): DocChange[];
}

export type WhereOp = '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'not-in' | 'array-contains';

export interface Query {
  where(field: string, op: WhereOp, value: Json): Query;
  orderBy(field: string, dir?: 'asc' | 'desc'): Query;
  limit(n: number): Query;
  get(): Promise<QuerySnapshot>;
  onSnapshot(next: (snap: QuerySnapshot) => void, error?: (err: CapabilityError) => void): Unsubscribe;
}

export interface CollectionRef extends Query {
  id: string;
  path: string;
  parent: DocRef | null;
  doc(id?: string): DocRef;
  add(data: Record<string, Json>): Promise<DocRef>;
}

export interface DocRef {
  id: string;
  path: string;
  parent: CollectionRef;
  collection(name: string): CollectionRef;
  get(): Promise<DocSnapshot>;
  set(data: Record<string, Json>): Promise<void>;
  update(patch: Record<string, Json>): Promise<void>;
  delete(): Promise<void>;
  acquire(options?: { holder?: string; ttlMs?: number; data?: Json }): Promise<unknown>;
  release(holder?: string): Promise<unknown>;
  onSnapshot(next: (snap: DocSnapshot) => void, error?: (err: CapabilityError) => void): Unsubscribe;
}

export interface Db {
  collection(path: string): CollectionRef;
  doc(path: string): DocRef;
}

// ---- artifact -----------------------------------------------------------------------------------------------------

export type FileContent = string | Blob | ArrayBuffer | ArrayBufferView;

export interface PublishResult {
  version: string;
  changed: { path: string; sha256: string | null }[];
  shas: Record<string, string>;
  unchanged?: true;
}

export interface ArtifactSelf {
  readonly id: string;
  /** A whole new index.html; every open view reloads. Sent from `outerHTML`, the runtime served in `<head>` is left out. */
  publish(html: string): Promise<PublishResult>;
  /** Files beside the page; `null` deletes one. */
  publish(
    files: Record<string, FileContent | null | { content: FileContent; contentType?: string; ifMatch?: string | null } | { delete: true; ifMatch?: string | null }>,
    options?: { ifMatch?: Record<string, string | null> },
  ): Promise<PublishResult>;
  sync(): Promise<{ version: string; files: Record<string, { sha256: string; size: number; contentType: string }> }>;
  metadata(refs: string | string[]): Promise<Record<string, { id: string; title: string; type: string | null }>>;
}

// ---- assets, downloads, permissions -------------------------------------------------------------------------------

export interface Asset {
  id: string;
  url: string;
  sizeBytes: number;
  contentType: string;
  createdAt: string;
}

export interface Assets {
  upload(blob: Blob, options?: { type?: string }): Promise<Asset>;
  list(): Promise<{ assets: Asset[]; usage: { files: number; bytes: number; maxFiles: number; maxBytes: number } }>;
  delete(idOrUrl: string | { id?: string; url?: string }): Promise<{ deleted: boolean }>;
}

export interface Downloads {
  save(options: { filename?: string; data: FileContent | Json }): Promise<{ status: 'saved' }>;
}

/**
 * `granted`, `denied`, `prompt` (a `sample` call, or a first call to an `mcp:<server>`, would ask first), or a browser
 * permission's own state.
 */
export type PermissionState = 'granted' | 'denied' | 'prompt' | 'unavailable';

export interface Permissions {
  state(): Promise<Record<string, PermissionState>>;
  state(name: string): Promise<PermissionState>;
  /** `request('sample')` opens the person's consent dialog (no model call); a bare `request()` asks nothing. */
  request(names?: string | string[]): Promise<Record<string, PermissionState>>;
  /** Opens the AI models panel for a page that declares `sample`; otherwise does nothing. */
  manage(): Promise<void>;
}

// ---- sample -------------------------------------------------------------------------------------------------------

export type SampleModelTier = 'default' | 'quick' | 'complex' | 'inherit';

/** A prompt string, or turns that start and end with a `user` turn. */
export type SampleInput = string | { role: 'user' | 'assistant'; content: string }[];

export interface SampleTool {
  /** Letters, digits, `_` and `-`, at most 128; unique in the list. */
  name: string;
  description: string;
  /** JSON Schema of the one object argument. */
  inputSchema?: { type: 'object'; properties?: Record<string, unknown>; required?: string[]; [keyword: string]: unknown };
  /** Runs in the page; a string, or data that is JSON-encoded, goes back to the model. `signal` aborts after 150 s. */
  execute(input: Record<string, unknown>, context: { signal: AbortSignal }): unknown;
}

export interface SampleOptions {
  onText?: (update: { text: string; delta: string }) => void;
  signal?: AbortSignal;
  modelTier?: SampleModelTier;
  model?: string;
  effort?: 'low' | 'medium' | 'high';
  fast?: 'auto' | false | null;
  /** On by default (5 minutes); `false`, or `{ gcTime, refresh }`. Leave it out (or `false`) with `tools`. */
  cache?: boolean | { gcTime?: number; refresh?: boolean };
  tools?: SampleTool[];
  /** Needs `capabilities: {"sample": {"images": true}}`; downsized in the page before they are sent. */
  images?: Blob | Blob[] | ArrayLike<Blob>;
}

export interface SampleResult {
  text: string;
  truncated: boolean;
  modelTierApplied: 'default' | 'quick' | 'complex';
  modelApplied?: string;
}

/** What a call rejects with: a plain object, not an `Error`. */
export interface SampleError {
  code:
    | 'cancelled' | 'invalid_request' | 'prompt_too_large' | 'transform_error' | 'queue_overflow' | 'not_granted'
    | 'sampling_disabled' | 'not_declared' | 'capability_disabled' | 'capability_removed' | 'images_unavailable'
    | 'tools_unavailable' | 'rate_limited' | 'session_expired' | 'image_rejected' | 'refused' | 'empty_completion'
    | 'invalid_json' | 'upstream_error';
  message: string;
  /** What had streamed, or the raw reply on `invalid_json`. */
  text?: string;
}

export interface SampleLimits {
  maxPromptBytes: number;
  images?: { maxCount: number; maxInputBytes: number; mediaTypes: string[]; maxSide?: number; maxBytes?: number; maxTotalBytes?: number };
  tools?: { maxCount: number };
  modelTiers?: SampleModelTier[];
}

/** `use('sample')`: a function, with `json` and `limits` on it. */
export interface Sample {
  (input: SampleInput, options?: SampleOptions): Promise<SampleResult>;
  json<T = unknown>(input: SampleInput, options?: SampleOptions): Promise<T>;
  limits(): Promise<SampleLimits>;
}

// ---- mcp ----------------------------------------------------------------------------------------------------------

/** Why a connector call failed. Treat a code you do not know as `upstream_error`. */
export type McpErrorCode =
  | 'not_in_manifest' | 'server_not_found' | 'server_not_connected' | 'server_unavailable' | 'needs_reauth'
  | 'consent_required' | 'approval_required' | 'not_granted' | 'tool_error' | 'bad_request' | 'cancelled'
  | 'rate_limited' | 'upstream_error' | 'capability_disabled' | 'capability_removed';

/** One content block of a tool's answer (`text`, `image`, `audio`, `resource`, `resource_link`). */
export interface McpContent {
  type: string;
  text?: string;
  [key: string]: unknown;
}

/** A tool's answer as the connector gave it. */
export interface McpToolResult {
  content: McpContent[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
}

/** What a call rejects with: an `Error` named `McpError`. */
export interface McpError extends Error {
  code: McpErrorCode;
  server?: string;
  tool?: string;
  retryable?: boolean;
  retryAfterMs?: number;
  /** `tool_error`: the tool's whole answer. */
  result?: McpToolResult;
}

export interface McpCallResult extends McpToolResult {
  /** `structuredContent`; else the first text block, parsed when it is JSON; else that text; else null. */
  payload: unknown;
  /** Set when the answer came from this view's cache. */
  cache?: { storedAt: number; revalidating: boolean };
}

/** The tool's hints. Only `readOnlyHint: true` lets a call run without the person confirming it. */
export interface McpToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpToolInfo {
  name: string;
  description?: string;
  annotations?: McpToolAnnotations;
}

export interface McpToolDescription extends McpToolInfo {
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

export interface McpListResult {
  servers: Array<{
    server: string;
    /** `connector`: set up on this computer; `host`: lent by an agent app (`host:<name>`). */
    kind: 'connector' | 'host';
    /** `unknown`: not allowed yet, or not answering; only the declared names are listed. */
    authStatus: 'connected' | 'needs_reauth' | 'unknown';
    tools: McpToolInfo[];
  }>;
}

/**
 * Read-only answers only. `false`: no cache. `staleTime` (ms, default 0): use a stored answer as it is, without a call.
 * `gcTime` (ms, default 5 minutes, at most 7 days): how long it is kept after its last use. `refresh`: call now.
 */
export type McpCacheOptions = false | { staleTime?: number; gcTime?: number; refresh?: boolean };

export interface McpCallOptions {
  cache?: McpCacheOptions;
  /** Aborting rejects `cancelled` and stops the call on the connector. */
  signal?: AbortSignal;
}

export interface McpWatchOptions {
  cache?: McpCacheOptions;
  /** ms between polls: at least 30,000 (the default), at most 86,400,000. */
  refetchInterval?: number;
}

export type McpWatchEvent = { type: 'data'; result: McpCallResult } | { type: 'error'; error: McpError };

/** `mcp.server(name)`: each declared tool as a method resolving to the answer's `payload`. */
export type McpServerHandle = Readonly<Record<string, (input?: Record<string, unknown>, options?: McpCallOptions) => Promise<unknown>>>;

/** `use('mcp')`: tools of the person's connectors, as declared in `capabilities.mcp.servers`. */
export interface Mcp {
  callTool(server: string, tool: string, input?: Record<string, unknown>, options?: McpCallOptions): Promise<McpCallResult>;
  listTools(server?: string): Promise<McpListResult>;
  describeTool(server: string, tool: string): Promise<McpToolDescription>;
  server(name: string): McpServerHandle;
  /** Never asks the person; returns the function that stops it. */
  watchTool(server: string, tool: string, input: Record<string, unknown> | undefined, handler: (event: McpWatchEvent) => void, options?: McpWatchOptions): () => void;
  invalidate(server?: string, tool?: string, input?: Record<string, unknown>): void;
}

// ---- user ---------------------------------------------------------------------------------------------------------

export interface Me {
  id: string | null;
  name: string;
  avatarUrl: string | null;
  color: string;
  email: string | null;
  isOwner: boolean;
  canEdit: boolean;
}

export interface User {
  me(): Promise<Me>;
  id(): Promise<string | null>;
  name(): Promise<string>;
  avatarUrl(): Promise<string | null>;
  email(): Promise<string | null>;
  isOwner(): Promise<boolean>;
  canEdit(): Promise<boolean>;
  can(permission: string): Promise<boolean | null>;
  profiles(ids: string | string[]): Promise<Record<string, unknown>>;
  access(ids: string | string[]): Promise<Record<string, string | null>>;
  search(q: string): Promise<unknown[]>;
}

// ---- room ---------------------------------------------------------------------------------------------------------

export interface Peer {
  peer: string;
  by: string | null;
  name: string;
  presence: Record<string, Json>;
  isMe: boolean;
}

export interface Room {
  emit(topic: string, data: Json): Promise<unknown>;
  on(topic: string, handler: (data: Json, from: { peer: string; by: string | null; isMe: boolean }) => void): Unsubscribe;
  presence(patch: Record<string, Json>): Promise<unknown>;
  peers(): Peer[];
  onPeers(fn: (peers: Peer[]) => void): Unsubscribe;
  connected(): boolean;
  onConnection(fn: (connected: boolean) => void): Unsubscribe;
  join(name: string): Room;
  sendToAgentSession(data: Json, options?: { onStatus?: (status: 'sending' | 'sent' | 'failed') => void }): Promise<{ to: string }>;
  canSendToAgentSession(): Promise<boolean>;
}

// ---- comments -----------------------------------------------------------------------------------------------------

export interface CommentSendDecision {
  handled?: boolean;
  reply?: string;
}

export interface Comments {
  list(): Promise<unknown[]>;
  create(options: { anchor?: Json; label?: string; text: string }): Promise<{ threadId: string; commentId: string }>;
  reply(threadId: string, text: string): Promise<{ threadId: string; commentId: string }>;
  resolve(threadId: string, resolved?: boolean): Promise<void>;
  delete(threadId: string, commentId?: string): Promise<void>;
  openComposer(options?: { element?: Element }): Promise<unknown>;
  anchorFor(element: Element): { path: string; x: number; y: number };
  /** Unsubscribe with the returned function. A handled send ends on the page. */
  onSendToAgent(listener: (payload: { threadId?: string; text?: string; anchor?: Json; label?: string; detail?: string }) => void | CommentSendDecision | Promise<void | CommentSendDecision>): () => void;
  sendToAgent(options: { threadId?: string; text?: string; label?: string; anchor?: Json; detail?: string; operation?: string }): Promise<
    | { status: 'handled'; reply?: string }
    | { status: 'delivered' | 'resumed' | 'inbox' | 'failed' | 'unknown'; threadId: string; commentId: string; thread: unknown; reply?: string }
  >;
  canSendToAgent(): Promise<'available' | 'no_session' | 'off' | 'writers_only'>;
}

// ---- the object -----------------------------------------------------------------------------------------------------

export interface Network {
  /** External origins the host grants this type. */
  origins(): Promise<string[]>;
}

export interface Capabilities {
  network: Network;
  db: Db;
  artifact: ArtifactSelf;
  self: ArtifactSelf;
  assets: Assets;
  downloads: Downloads;
  user: User;
  room: Room;
  comments: Comments;
  permissions: Permissions;
  sample: Sample;
  mcp: Mcp;
  /** Always there, never declared. */
  hot: Hot;
}

/** How the replaced view's state came through: `ok`, or why there is none. */
export type HotHandoff = 'ok' | 'empty' | 'snapshot_error' | 'snapshot_timeout' | 'unclonable' | 'oversize' | 'unavailable';

export interface HotRestartOptions {
  /** Lowercase letters, digits and `._:-`, at most 64: the next view's `from.note`. */
  note?: string;
  /** Start fresh, with nothing handed over. */
  required?: 'hard-reload';
}

/** A change of the artifact's files, offered to a page that called `hot.accept`. */
export interface HotUpdate {
  readonly from: { readonly ver: string };
  readonly to: { readonly ver: string };
  /** The changed files, relative to the artifact, or null when not known. */
  readonly changed: readonly string[] | null;
  /** Stay: the address moves to the new version, so relative URLs load the new files. */
  adopt(): void;
  /** Stay as it is until the page calls `hot.restart()`. */
  defer(): void;
  /** Reload now (also what happens when the handler decides nothing). */
  restart(options?: HotRestartOptions): void;
}

/** What the page keeps across a reload for a change of its files. */
export interface Hot {
  /** What the replaced view's `snapshot` returned, or `{}` on a fresh load. */
  readonly data: unknown;
  /** The replaced view, or null on a fresh load. */
  readonly from: { readonly ver: string; readonly handoff: HotHandoff; readonly note?: string } | null;
  /** How many handovers led to this view. */
  readonly gen: number;
  /** Aborted as this view is about to be replaced. */
  readonly signal: AbortSignal;
  /** What to hand over: plain JSON, at most 256 KB, returned or resolved within `timeoutMs`. */
  snapshot(take: (options: { readonly timeoutMs: number }) => unknown): void;
  /** Runs `start(data)` once; a promise it returns holds the view back until it settles (at most 5 s). */
  ready(start: (data: unknown) => unknown): void;
  /** Lets the page decide what a change of its files does. */
  accept(handle: (update: HotUpdate) => unknown): void;
  /** Reloads now, handing the snapshot over unless `required` is `hard-reload`. */
  restart(options?: HotRestartOptions): void;
}

export interface PageRuntime {
  /** The runtime contract this computer serves. */
  readonly contract: string;
  /** What the page keeps across a reload for a change of its files. */
  readonly hot: Hot;
  /** A capability's namespace, or null (not declared, or not available here). */
  use<K extends keyof Capabilities>(name: K): Promise<Capabilities[K] | null>;
  use(name: string): Promise<unknown | null>;
}

declare global {
  interface Window {
    readonly openArtifacts: PageRuntime;
    /** The same object, for a page written for claude.ai. */
    readonly claude: PageRuntime;
    /** The same object, under its name before the rename. */
    readonly openArtifact: PageRuntime;
  }
}
