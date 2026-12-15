/**
 * The part of OpenCode Desktop's GUI plugin API (`@opencode/plugin/gui`, `@opencode/plugin/gui/browser`) that
 * `gui.ts` uses, declared here as `src/opencode.ts` declares the server API: the package depends on no copy of
 * OpenCode. Desktop provides these modules to a plugin's `./gui-experimental` bundle at runtime, which keeps them out
 * (`scripts/build-gui.mjs`). The GUI API is experimental in OpenCode (2.5.1 here).
 */

declare module '@opencode/plugin/gui' {
  /** A registry other plugins add items to (`ctx.add`). */
  export interface Registry<T> {
    readonly kind: 'registry';
    readonly id: string;
    /** The item type, at compile time only. */
    readonly item?: T;
  }

  /** A contract another plugin provides (`ctx.use`). */
  export interface Contract<T> {
    readonly kind: 'contract';
    readonly id: string;
    /** The contract's type, at compile time only. */
    readonly value?: T;
  }

  /** A provider as `ctx.use` follows it. */
  export type Live<T> = { readonly status: 'pending' } | { readonly status: 'active'; readonly value: T; readonly generation: number } | { readonly status: 'inactive'; readonly reason: 'disabled' | 'failed' };

  /** A server the app lists: `builtin` is the app's own (the one that runs this plugin). */
  export interface ServerRef {
    readonly id: string;
    readonly builtin: boolean;
    readonly local: boolean;
  }

  /** A session of an open shell tab. */
  export interface SessionRef {
    /** `<server id>\n<session id>`. */
    readonly key: string;
    /** The session's id on its server (`ses_…`). */
    readonly id: string;
    /** The key of the shell tab that owns it. */
    readonly tab: string;
    readonly server: ServerRef;
    /** Where it runs, once the server said. */
    readonly location: { readonly directory: string } | undefined;
  }

  /** A link the app routes to the handler of the highest priority that matches it. */
  export interface Link {
    readonly href: string;
    /** The plugin that made the linked item; none for a link in a message. */
    readonly origin?: string;
    readonly background?: boolean;
    readonly session?: SessionRef;
  }

  export interface LinkHandler {
    readonly priority?: number;
    match(link: Link): boolean;
    open(link: Link): void;
  }

  /** A command of the palette, published as `<plugin id>.<id>`. */
  export interface Command {
    readonly id: string;
    readonly title: string;
    readonly description?: string;
    readonly keywords?: string;
    run(input?: string): void | false | Promise<void>;
  }

  /** An item of the side panel's + menu (and its New tab launcher). */
  export interface SessionPanelMenuItem {
    readonly menu: 'session.panel';
    readonly id: string;
    readonly title: string;
    readonly order?: number;
    /** One of the app's icon names. */
    readonly icon?: string;
    readonly description?: string;
    run(): void;
  }

  /** How an RPC method is called: `location` picks the plugin instance (OpenCode's default location without it). */
  export interface RpcCallOptions {
    readonly location?: { readonly directory: string };
    readonly signal?: AbortSignal;
  }

  /** An RPC event as a client gets it. */
  export interface RpcEvent<T> {
    /** `rpc.<id>.<name>`. */
    readonly type: string;
    /** The location whose instance sent it. */
    readonly location: { readonly directory: string };
    readonly data: T;
  }

  /** The client of the server that runs the plugin, the app's own; a new one after that server restarts. */
  export interface Client {
    rpc(definition: unknown): {
      [method: string]: unknown;
      readonly events: { subscribe(name: string, options?: { readonly signal?: AbortSignal }): AsyncIterable<RpcEvent<unknown>> };
    };
  }

  /** What a window's `setup` gets. */
  export interface Context {
    /** The plugin's id: its server part's. */
    readonly id: string;
    readonly client: Client;
    /** Aborts when the plugin is turned off or reloaded, or the window closes. */
    readonly signal: AbortSignal;
    use<T>(token: Contract<T>): () => Live<T>;
    add<T>(registry: Registry<T>, item: T | (() => T | undefined)): () => void;
    t(key: string, params?: Record<string, string | number | boolean>): string;
    readonly sessions: {
      /** The sessions of the window's open tabs. */
      list(): readonly SessionRef[];
      /** The routed session, if any. */
      current(): SessionRef | undefined;
    };
    readonly tabs: { focus(key: string): void };
    readonly system: { openExternal(url: string): void };
    readonly toast: { show(options: { readonly title: string; readonly description?: string; readonly variant?: 'default' | 'success' | 'error' | 'loading' }): unknown };
  }

  /** A plugin's GUI: its copy by locale (`en` fills what a locale lacks) and its window setup. */
  export interface Definition {
    readonly i18n?: { readonly en: Readonly<Record<string, string>>; readonly [locale: string]: Readonly<Record<string, string>> };
    readonly setup?: (ctx: Context) => (() => void) | void;
  }

  export const Plugin: { define<const D extends Definition>(plugin: D): D };
  export const Command: Registry<Command>;
  export const MenuItem: Registry<SessionPanelMenuItem>;
  export const LinkHandler: Registry<LinkHandler>;
}

declare module '@opencode/plugin/gui/browser' {
  import type { Contract, SessionRef } from '@opencode/plugin/gui';

  /** The desktop browser pane of a session, which the app's built-in browser plugin provides. */
  export interface Browser {
    attached(session: SessionRef): boolean;
    canOpen(session: SessionRef, path?: string): boolean;
    /** Opens an http(s) page as a tab in the session's side panel. */
    open(session: SessionRef, url: string): void;
  }

  export const Browser: Contract<Browser>;
}
