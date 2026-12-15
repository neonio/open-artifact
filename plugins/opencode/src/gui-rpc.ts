/**
 * The RPC between the plugin's two parts, registered under the plugin's id: the server part (`open.ts`, in OpenCode's
 * own process) and the GUI part (`gui.ts`, in OpenCode Desktop's windows). Plain data with JSON Schemas, so both parts
 * import it and neither needs a copy of OpenCode: `Rpc.define` of `@opencode/plugin/rpc` only checks a definition.
 *
 * - `state` (a window's hello, and the daemon's address): `{ origin, libraryUrl }` of the running daemon, `''` while none
 *   runs; `start: true` starts one first (the library command).
 * - `opened`: a window showed the page of an `open` event (`opened: false`: it holds the session but could not show it).
 * - Event `open`: show `url` in the side browser of `session`, then answer `opened` with `id`.
 */

/** The RPC's id: the plugin's own. */
export const RPC_ID = 'open-artifacts';

/** What `state` answers: the daemon's origin (`http://127.0.0.1:<port>`) and its library page, `''` with no daemon. */
export interface OpenState {
  origin: string;
  libraryUrl: string;
}

/** What `state` takes. */
export interface OpenStateInput {
  /** Start the daemon when none runs (the person asked for the library). */
  start?: boolean;
}

/** What `opened` takes: the `id` of an `open` event. */
export interface OpenedInput {
  id: string;
  /** `false`: the window holds the session but could not show the page (default `true`). */
  opened?: boolean;
}

/** What `opened` answers: whether the server part was still waiting for that answer. */
export interface OpenedOutput {
  ok: boolean;
}

/** The `open` event: a page to show in the side browser of an OpenCode session. */
export interface OpenEvent {
  /** What `opened` names. */
  id: string;
  /** The OpenCode session (`ses_…`). */
  session: string;
  /** The page: the artifact's `view_url`. */
  url: string;
  title: string;
}

const text = { type: 'string' } as const;
const flag = { type: 'boolean' } as const;
const object = (properties: Record<string, unknown>, required: readonly string[] = []) => ({ type: 'object', properties, required: [...required] }) as const;

/** The definition both parts pass to OpenCode (`ctx.rpc.register`, `ctx.client.rpc`). */
export const OPEN_RPC = {
  id: RPC_ID,
  methods: {
    state: { input: object({ start: flag }), output: object({ origin: text, libraryUrl: text }, ['origin', 'libraryUrl']) },
    opened: { input: object({ id: text, opened: flag }, ['id']), output: object({ ok: flag }, ['ok']) },
  },
  events: {
    open: { schema: object({ id: text, session: text, url: text, title: text }, ['id', 'session', 'url', 'title']) },
  },
};
