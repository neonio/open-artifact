/**
 * The GUI part of the plugin, for OpenCode Desktop: the package's `./gui-experimental`, built by
 * `scripts/build-gui.mjs` into one CommonJS file, `dist/gui-experimental.cjs`. Desktop loads it in each of its windows,
 * from its own background server, for a plugin listed in the global `opencode.json(c)` (where `open-artifacts agents
 * install opencode` puts it). It has a window part only; Desktop's main process evaluates the file and runs nothing.
 *
 * - Pages the agent opens (`Artifact {action: "open"}`, and the daemon's own opening after the first write): the server
 *   part sends the RPC event `open` (`open.ts`); the window that has the session's tab brings that tab forward, shows the
 *   page in the session's side browser (the Browser contract of Desktop's built-in browser) and answers `opened`. Other
 *   windows leave it; with no answer the daemon opens the computer's browser.
 * - Links to the daemon's pages in messages open in the session's side browser too, whatever the person chose for
 *   other links.
 * - "Open Artifacts library", in the command palette and the side panel's + menu: the library page, in the current
 *   session's side browser (in the computer's browser on Home), starting the daemon when none runs.
 * - Each window says hello (`state`) when it starts and every minute, which also tells it the daemon's address: the
 *   server part sends `open` only while a window is there.
 *
 * No JSX and no Solid: only the modules Desktop provides (`@opencode/plugin/gui`, `@opencode/plugin/gui/browser`),
 * typed in `opencode-gui.d.ts`.
 */
import { Command, LinkHandler, MenuItem, Plugin, type Context, type Link, type RpcCallOptions, type RpcEvent, type SessionRef } from '@opencode/plugin/gui';
import { Browser } from '@opencode/plugin/gui/browser';
import { OPEN_RPC, type OpenedInput, type OpenedOutput, type OpenEvent, type OpenState, type OpenStateInput } from './gui-rpc.ts';

/** How often a window says hello (and reads the daemon's address again). */
export const HELLO_MS = 60_000;
/** How long before following `open` again once the server went away. */
export const RESUBSCRIBE_MS = 2_000;
/** How long a page waits for the browser pane to start (it may still load as a window opens). */
export const PANE_WAIT_MS = 3_000;
/** Above Desktop's own handler of http(s) links (5) and of its server's artifact links (6), below the browser's (10). */
export const LINK_PRIORITY = 7;

/** The window's words; `en` fills what a locale lacks. */
export const I18N = {
  en: {
    library: 'Open Artifacts library',
    'library.description': 'Your artifacts: slides, designs, boards, docs and more',
    'library.unavailable': 'Open Artifacts could not start',
  },
  zh: {
    library: 'Open Artifacts 作品库',
    'library.description': '你的作品：幻灯片、设计、白板、文档等',
    'library.unavailable': 'Open Artifacts 没能启动',
  },
};

/** The names a loopback address goes by. */
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
/** An artifact's link as the daemon writes it in messages and cards. */
const ARTIFACT_LINK = /^open-artifacts:\/\/artifact\/([^/?#\s]+)/;

/** Whether `href` is a page of the daemon at `origin` (`http://127.0.0.1:<port>`), by any loopback name, or an artifact's link. */
export function isDaemonPage(href: string, origin: string): boolean {
  if (!origin || typeof href !== 'string') return false;
  if (ARTIFACT_LINK.test(href)) return true;
  try {
    const page = new URL(href);
    const daemon = new URL(origin);
    return page.protocol === daemon.protocol && page.port === daemon.port && LOOPBACK.has(page.hostname) && LOOPBACK.has(daemon.hostname);
  } catch {
    return false;
  }
}

/** The page a link opens: an artifact's link becomes its page on the daemon (`/a/<id>`), any other stays. */
export function pageOf(href: string, origin: string): string {
  const id = ARTIFACT_LINK.exec(href)?.[1];
  return id && origin ? `${origin}/a/${id}` : href;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/** The RPC as a window calls it. */
interface OpenRpcClient {
  state(input: OpenStateInput, options?: RpcCallOptions): Promise<OpenState>;
  opened(input: OpenedInput, options?: RpcCallOptions): Promise<OpenedOutput>;
  readonly events: { subscribe(name: 'open', options?: { readonly signal?: AbortSignal }): AsyncIterable<RpcEvent<Partial<OpenEvent> | undefined>> };
}

/** The window setup. */
export function setup(ctx: Context): () => void {
  const browser = ctx.use(Browser);
  /** The daemon's address, as the server part last said. */
  let known: OpenState = { origin: '', libraryUrl: '' };
  // Read `ctx.client` where it is called: it is a new one after Desktop's server restarts.
  const rpc = () => ctx.client.rpc(OPEN_RPC) as unknown as OpenRpcClient;
  /** The sessions of this window's tabs on Desktop's own server, the one that runs the plugin and its daemon. */
  const ours = (): SessionRef[] => ctx.sessions.list().filter((session) => session?.server?.builtin);
  const current = (): SessionRef | undefined => {
    const session = ctx.sessions.current();
    return session?.server?.builtin ? session : undefined;
  };
  /** Which instance of the plugin to call: the session's folder, else one of this window's, else OpenCode's default. */
  const where = (session?: SessionRef): RpcCallOptions => {
    const location = session?.location ?? ours().find((s) => s.location)?.location;
    return location ? { location: { directory: location.directory } } : {};
  };
  const state = async (start = false, session?: SessionRef): Promise<OpenState> => {
    const answer = await rpc().state({ start }, where(session));
    if (answer && typeof answer.origin === 'string') known = { origin: answer.origin, libraryUrl: String(answer.libraryUrl ?? '') };
    return known;
  };
  const hello = () => void state().catch(() => undefined);

  /** The browser pane, once it has started; `null` when it is off (or never starts). */
  const pane = async () => {
    const end = Date.now() + PANE_WAIT_MS;
    for (;;) {
      const live = browser();
      if (live.status === 'active') return live.value;
      if (live.status !== 'pending' || Date.now() > end || ctx.signal.aborted) return null;
      await sleep(100, ctx.signal);
    }
  };

  /** Shows `url` in the session's side browser (its tab brought forward first, when `focus`); false when it cannot. */
  const show = async (session: SessionRef, url: string, focus: boolean): Promise<boolean> => {
    const value = await pane();
    if (!value) return false;
    if (focus && ctx.sessions.current()?.key !== session.key) ctx.tabs.focus(session.tab);
    value.open(session, url);
    return true;
  };

  /** An `open` event: shown here when this window has the session's tab; any other window's, or none's, is left. */
  const onOpen = async (event: RpcEvent<Partial<OpenEvent> | undefined>): Promise<void> => {
    const { id, session: sessionID, url } = event?.data ?? {};
    if (typeof id !== 'string' || typeof sessionID !== 'string' || typeof url !== 'string' || !id || !url) return;
    const session = ours().find((s) => s.id === sessionID);
    if (!session) return;
    let opened = false;
    try {
      opened = await show(session, url, true);
    } catch {
      opened = false;
    }
    const location = event.location?.directory ? { location: { directory: event.location.directory } } : where(session);
    await rpc()
      .opened({ id, opened }, location)
      .catch(() => undefined);
  };

  // Follows `open` while the window and the plugin are there, again after Desktop's server went away and came back.
  void (async () => {
    while (!ctx.signal.aborted) {
      try {
        const events = rpc().events.subscribe('open', { signal: ctx.signal });
        hello();
        for await (const event of events) void onOpen(event);
      } catch {
        // the server is away: again in a moment
      }
      if (!ctx.signal.aborted) await sleep(RESUBSCRIBE_MS, ctx.signal);
    }
  })();
  const timer = setInterval(hello, HELLO_MS);

  ctx.add(LinkHandler, {
    priority: LINK_PRIORITY,
    // A link in a message (no plugin made it) of a session on Desktop's own server, or of none.
    match: (link: Link) => link.origin === undefined && (!link.session || !!link.session.server?.builtin) && isDaemonPage(link.href, known.origin),
    open: (link: Link) => {
      const url = pageOf(link.href, known.origin);
      const session = link.session ?? current();
      void (async () => {
        if (!(session && (await show(session, url, false).catch(() => false)))) ctx.system.openExternal(url);
      })();
    },
  });

  const library = async (): Promise<void> => {
    const session = current();
    const { libraryUrl } = await state(true, session).catch(() => ({ libraryUrl: '' }));
    if (!libraryUrl) {
      ctx.toast.show({ title: ctx.t('library.unavailable'), variant: 'error' });
      return;
    }
    if (!(session && (await show(session, libraryUrl, false).catch(() => false)))) ctx.system.openExternal(libraryUrl);
  };
  ctx.add(Command, () => ({ id: 'library', title: ctx.t('library'), description: ctx.t('library.description'), keywords: 'open artifacts library', run: () => library() }));
  ctx.add(MenuItem, () => ({ menu: 'session.panel' as const, id: 'library', title: ctx.t('library'), icon: 'globe', run: () => void library() }));

  return () => clearInterval(timer);
}

export default Plugin.define({ i18n: I18N, setup });
