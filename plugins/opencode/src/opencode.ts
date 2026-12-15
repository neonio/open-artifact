/**
 * The part of OpenCode 2's plugin API this package uses (`@opencode/plugin`, its promise API), declared here so the
 * package needs no copy of OpenCode: OpenCode gives a plugin its context at load time, and the plugin is a plain
 * `{ id, setup }` object. Tool inputs are JSON Schema, which OpenCode sends to the model as it is, so the tools pass
 * the daemon's schemas unchanged.
 *
 * OpenCode loads one instance of a plugin per location (a folder it works in), all in the same process. What an
 * instance registers (tools, skills, commands, hooks) is its location's.
 */

/** What a transform or a hook returns: `dispose()` takes it away again. */
export interface OpenCodeRegistration {
  dispose(): Promise<void>;
}

/** Registers `callback`, which OpenCode runs on its registry whenever it builds it (again after a `reload()`). */
export type OpenCodeTransform<Editor> = (callback: (editor: Editor) => void) => Promise<OpenCodeRegistration>;

// ---- tools ----

/** One text block of a tool result. */
export interface OpenCodeTextContent {
  type: 'text';
  text: string;
}

/** What a tool's `execute` answers. Throwing fails the call, with the error's message as what the model reads. */
export interface OpenCodeToolResult {
  content?: string | OpenCodeTextContent[];
  /** Kept with the call; the model does not see it. */
  metadata?: Record<string, unknown>;
}

/** The context of one tool call. There is no folder in it: the session's comes from `session.get`. */
export interface OpenCodeToolContext {
  readonly sessionID: string;
  readonly agent: string;
  readonly messageID: string;
  /** The call's id. */
  readonly id: string;
  /**
   * Aborted when the call is interrupted, and when the person stops it once the tool has read this property: reading
   * it makes the stop cooperative, and what the tool then answers or throws is the call's result.
   */
  readonly signal: AbortSignal;
}

/** Tool options. `codemode: false` gives the tool to the model directly (the default lists it only in Code Mode). */
export interface OpenCodeToolOptions {
  readonly namespace?: string;
  readonly permission?: string;
  readonly codemode?: boolean;
}

/** A tool the model can call. */
export interface OpenCodeTool {
  readonly name: string;
  readonly description: string;
  /** JSON Schema of the input. */
  readonly input: unknown;
  readonly options?: OpenCodeToolOptions;
  readonly execute: (input: Record<string, unknown>, context: OpenCodeToolContext) => Promise<OpenCodeToolResult>;
}

/** What a tool transform gets. */
export interface OpenCodeToolEditor {
  add(tool: OpenCodeTool): void;
  remove?(id: string): void;
}

/** `tool.hook('execute.after')`: a tool call ended. `input` is what the model sent. */
export interface OpenCodeToolAfter {
  readonly tool: string;
  readonly sessionID: string;
  readonly id: string;
  readonly codemode?: boolean;
  readonly input: unknown;
  readonly status: 'completed' | 'error';
}

// ---- skills and commands ----

/** A skill. `content` is what the model gets; the folder of `path` is named to it as the skill's base directory. */
export interface OpenCodeSkill {
  id: string;
  name: string;
  description?: string;
  autoinvoke?: boolean;
  /** An absolute path. */
  path: string;
  content: string;
}

/** What a skill transform gets. */
export interface OpenCodeSkillEditor {
  add(skill: OpenCodeSkill): void;
  remove?(id: string): void;
}

/** A skill a prompt carries: the model gets its content with the message. */
export interface OpenCodeSkillAttachment {
  id: string;
  mention?: { start: number; end: number; text: string };
}

/** A prompt as the person typed it (a command's arguments are its `text`). */
export interface OpenCodePrompt {
  text: string;
  files?: readonly unknown[];
  agents?: readonly unknown[];
  skills?: readonly OpenCodeSkillAttachment[];
}

/** How a message enters a session: `steer` before the running turn's next model call, `queue` after the turn. */
export type OpenCodeDelivery = 'steer' | 'queue';

/** A command being run. */
export interface OpenCodeCommandInvocation {
  readonly sessionID: string;
  readonly prompt: OpenCodePrompt;
  readonly delivery: OpenCodeDelivery;
}

/** A slash command. */
export interface OpenCodeCommand {
  readonly name: string;
  readonly description?: string;
  readonly execute: (input: OpenCodeCommandInvocation) => Promise<void>;
}

/** What a command transform gets. */
export interface OpenCodeCommandEditor {
  add(command: OpenCodeCommand): void;
}

// ---- sessions and models ----

/** A model as a session names it. */
export interface OpenCodeModelRef {
  id: string;
  providerID: string;
  variant?: string;
}

/** A session (`session.get`). Subagent sessions have a `parentID`, and their parent's location. */
export interface OpenCodeSession {
  id: string;
  parentID?: string;
  title?: string;
  model?: OpenCodeModelRef;
  location: { directory: string };
}

/** Metadata kept with a message; the model does not see it. */
export type OpenCodeMetadata = Record<string, unknown>;

/** `session.prompt`: a user message. An idle session starts a turn with it. */
export interface OpenCodePromptInput extends OpenCodePrompt {
  sessionID: string;
  metadata?: OpenCodeMetadata;
  delivery?: OpenCodeDelivery;
  resume?: boolean;
}

/** `session.synthetic`: a message that is not the person's (the transcript marks it, `description` labels it). */
export interface OpenCodeSyntheticInput {
  sessionID: string;
  text: string;
  description?: string;
  metadata?: OpenCodeMetadata;
  delivery?: OpenCodeDelivery;
  resume?: boolean;
}

/** `session.create`. */
export interface OpenCodeSessionCreateInput {
  title?: string;
  agent?: string;
  model?: OpenCodeModelRef;
  location?: { directory: string };
  metadata?: OpenCodeMetadata;
}

/** One part of the system prompt. */
export interface OpenCodeSystemPart {
  type: 'text';
  text: string;
}

/** `session.hook('context')`: the agent loop's request, before it is sent. Runs in the session's location only. */
export interface OpenCodeSessionContext {
  readonly sessionID: string;
  system: OpenCodeSystemPart[];
}

/** A model OpenCode offers (`model.list`). `id` and `providerID` are what a session names it by. */
export interface OpenCodeModel {
  id: string;
  providerID: string;
  name: string;
  /** `chat` when left out. */
  type?: string;
  enabled?: boolean;
  capabilities?: { tools?: boolean };
  /** Its settings presets (`low`, `medium`, `high`, …): a session picks one as the model's `variant`. */
  variants?: Array<{ id: string }>;
}

// ---- generation ----

/** `generate.text`'s input: one user prompt, on `model` (OpenCode's default model when left out). */
export interface OpenCodeGenerateTextInput {
  prompt: string;
  model?: OpenCodeModelRef;
}

/** Options of one request: `signal` aborts it, and the model provider's request with it. */
export interface OpenCodeRequestOptions {
  signal?: AbortSignal;
}

/**
 * OpenCode's stateless generation: one prompt in, text out, with no session, history, tools, system prompt, output cap,
 * images, token counts or streaming.
 */
export interface OpenCodeGenerate {
  text(input: OpenCodeGenerateTextInput, options?: OpenCodeRequestOptions): Promise<{ text: string }>;
}

/**
 * What a generation rejects with. `_tag` is `Generate.<Name>` inside OpenCode (`<Name>` over its HTTP API):
 * `ModelNotFoundError` (`providerID`, `modelID`), `UnsupportedModelError`, `UnavailableError`, `InvalidRequestError`,
 * and `ProviderRequestError` (`status`, `reason`: `authentication`, `rate_limit`, `content_filter`, `invalid_request`,
 * `overloaded` or `provider`), whose `message` is the provider's.
 */
export interface OpenCodeGenerateError {
  readonly _tag?: string;
  readonly message?: string;
  readonly status?: number;
  readonly reason?: string;
  readonly providerID?: string;
  readonly modelID?: string;
}

// ---- events ----

/** The events this package reads (OpenCode sends many more). */
export type OpenCodeEvent =
  | { type: 'session.execution.started' | 'session.execution.succeeded' | 'session.execution.failed' | 'session.execution.interrupted'; data: { sessionID: string } }
  | { type: 'session.renamed'; data: { sessionID: string; title: string } }
  | { type: 'session.archived' | 'session.deleted'; data: { sessionID: string } }
  | { type: 'skill.updated'; location?: { directory: string }; data?: unknown }
  | { type: string; location?: { directory: string }; data?: unknown };

/** `event.subscribe`: every location's events, until `signal` aborts. */
export interface OpenCodeSubscribeOptions {
  types?: readonly string[];
  signal?: AbortSignal;
}

// ---- plugin RPC ----

/**
 * An RPC definition (`Rpc.define` of `@opencode/plugin/rpc`): methods with JSON Schemas of their input and output, and
 * events with the schema of their data (an object). Over HTTP a method is `POST /api/rpc/<id>/<method>` with
 * `{ input }`, answering `{ output }`; an event reaches every client of `/api/event` as `rpc.<id>.<event>`, with the
 * location that sent it.
 */
export interface OpenCodeRpcDefinition {
  readonly id: string;
  readonly methods: Readonly<Record<string, { readonly input: unknown; readonly output: unknown }>>;
  readonly events: Readonly<Record<string, { readonly schema: unknown }>>;
}

/** A method's handler: its input as the caller sent it (checked against the schema); it answers a JSON value. */
export type OpenCodeRpcHandler = (input: unknown, context: { readonly signal: AbortSignal }) => Promise<unknown>;

/** What `rpc.register` returns: `events.emit` sends one of the definition's events from this location. */
export interface OpenCodeRpcRegistration extends OpenCodeRegistration {
  readonly events: { emit(name: string, data: Record<string, unknown>): Promise<void> };
}

// ---- the context ----

/** The context `setup` is called with: one per location. */
export interface OpenCodeContext {
  readonly app?: { name?: string; version?: string };
  /** The folder this instance is for. */
  readonly location: { directory: string };
  readonly tool: {
    transform: OpenCodeTransform<OpenCodeToolEditor>;
    hook(name: 'execute.after', callback: (event: OpenCodeToolAfter) => void | Promise<void>): Promise<OpenCodeRegistration>;
  };
  readonly skill: {
    transform: OpenCodeTransform<OpenCodeSkillEditor>;
    /** Builds the skills again: the transforms run again. */
    reload(): Promise<void>;
    /** The skills the location offers now, after every transform. */
    list(): Promise<{ data: OpenCodeSkill[] }>;
  };
  readonly command: {
    transform: OpenCodeTransform<OpenCodeCommandEditor>;
  };
  readonly session: {
    get(input: { sessionID: string }): Promise<OpenCodeSession>;
    create(input?: OpenCodeSessionCreateInput): Promise<OpenCodeSession>;
    prompt(input: OpenCodePromptInput): Promise<unknown>;
    synthetic(input: OpenCodeSyntheticInput): Promise<unknown>;
    hook(name: 'context', callback: (event: OpenCodeSessionContext) => void | Promise<void>): Promise<OpenCodeRegistration>;
  };
  readonly event: {
    subscribe(options?: OpenCodeSubscribeOptions): AsyncIterable<OpenCodeEvent>;
  };
  readonly model: {
    list(input?: { location?: { directory?: string } }): Promise<{ data: OpenCodeModel[] }>;
    /** The model a new session runs on (the configuration's `model`), or `null`. */
    default?(input?: { location?: { directory?: string } }): Promise<{ data: OpenCodeModel | null }>;
  };
  /** `generate.text` (OpenCode 2.5); an OpenCode without it has none. */
  readonly experimental?: { readonly generate?: OpenCodeGenerate };
  /** The same `text`, under its older name (deprecated in OpenCode for `experimental.generate`). */
  readonly generate?: OpenCodeGenerate;
  /** The plugin's own RPC, which its GUI part in OpenCode Desktop calls (registered per location). */
  readonly rpc?: {
    register(definition: OpenCodeRpcDefinition, handlers: Record<string, OpenCodeRpcHandler>): Promise<OpenCodeRpcRegistration>;
  };
}

/** What `setup` may return: run when the location's instance goes away (or before the plugin is loaded again). */
export type OpenCodeCleanup = () => Promise<void> | void;

/** An OpenCode 2 plugin: the default export of the package. */
export interface OpenCodePlugin {
  readonly id: string;
  readonly setup: (context: OpenCodeContext) => Promise<OpenCodeCleanup | void> | OpenCodeCleanup | void;
}
