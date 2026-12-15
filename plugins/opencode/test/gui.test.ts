/**
 * The GUI part for OpenCode Desktop (`src/gui.ts`), as Desktop runs it: the bundle `scripts/build-gui.mjs` builds,
 * evaluated as CommonJS with Desktop's modules given by `require` (fakes of `@opencode/plugin/gui` and the Browser
 * contract), in a fake window: its sessions and tabs, the browser pane, and the plugin's RPC. No OpenCode runs.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { OpenEvent, OpenState } from '../src/gui-rpc.ts';

/** The bundle as Desktop gets it, built in memory. */
const { buildGui } = (await import(new URL('../scripts/build-gui.mjs', import.meta.url).href)) as { buildGui(options: { write: false }): Promise<string> };
const CODE = await buildGui({ write: false });

/** The registries and the contract, as tokens: what the fake window keys its items by. */
const REGISTRY = { Command: { kind: 'registry', id: 'command' }, MenuItem: { kind: 'registry', id: 'menu' }, LinkHandler: { kind: 'registry', id: 'link' } };
const BROWSER = { kind: 'contract', id: 'browser' };

/** Evaluates the bundle as Desktop does: CommonJS, with `require` answering only the modules given. */
function evaluate(modules: Record<string, unknown>) {
  const required: string[] = [];
  const module = { exports: {} as Record<string, unknown> };
  const require = (name: string) => {
    required.push(name);
    if (!(name in modules)) throw new Error(`the bundle requires ${name}, which Desktop does not give it`);
    return modules[name];
  };
  new Function('module', 'exports', 'require', CODE)(module, module.exports, require);
  return { exports: module.exports, required };
}

/** The window's modules: `Plugin.define` hands the definition back. */
const windowModules = () => ({
  '@opencode/plugin/gui': { Plugin: { define: (plugin: unknown) => plugin }, ...REGISTRY },
  '@opencode/plugin/gui/browser': { Browser: BROWSER },
});

type Session = { key: string; id: string; tab: string; server: { id: string; builtin: boolean; local: boolean }; location: { directory: string } | undefined };
type Live = { status: 'pending' } | { status: 'active'; value: unknown; generation: number } | { status: 'inactive'; reason: 'disabled' | 'failed' };
type Item = Record<string, unknown> & { run?: (input?: string) => unknown; match?: (link: unknown) => boolean; open?: (link: unknown) => void; priority?: number };
type Definition = { i18n: Record<string, Record<string, string>>; setup(ctx: unknown): () => void };

const session = (id: string, options: { builtin?: boolean; directory?: string } = {}): Session => ({
  key: `${options.builtin === false ? 'remote' : 'local'}\n${id}`,
  id,
  tab: `tab-${id}`,
  server: { id: options.builtin === false ? 'remote' : 'local', builtin: options.builtin !== false, local: true },
  location: { directory: options.directory ?? `/work/${id}` },
});

const ORIGIN = 'http://127.0.0.1:4801';

/**
 * A fake Desktop window: its sessions, the current one, the browser pane (`live`), the items the plugin added, and the
 * plugin's RPC (its `state` answer, the `opened` answers, and a feed of `open` events).
 */
function fakeWindow(options: { sessions?: Session[]; current?: string; state?: OpenState } = {}) {
  const controller = new AbortController();
  const sessions = options.sessions ?? [];
  const pane = {
    opened: [] as Array<{ session: string; url: string }>,
    attached: () => true,
    canOpen: () => true,
    open: (s: Session, url: string) => pane.opened.push({ session: s.key, url }),
  };
  const record = {
    live: { status: 'active', value: pane, generation: 1 } as Live,
    current: options.current,
    state: options.state ?? { origin: ORIGIN, libraryUrl: `${ORIGIN}/` },
    states: [] as Array<{ input: unknown; options: unknown }>,
    answers: [] as Array<{ input: unknown; options: unknown }>,
    focused: [] as string[],
    external: [] as string[],
    toasts: [] as unknown[],
    items: new Map<string, Item[]>(),
    subscribed: 0,
  };
  // The `open` events, as the client's subscription yields them.
  const queue: unknown[] = [];
  let wake: (() => void) | null = null;
  const push = (event: unknown) => {
    queue.push(event);
    wake?.();
  };
  const rpc = {
    state: async (input: unknown, opts: unknown) => {
      record.states.push({ input, options: opts });
      return record.state;
    },
    opened: async (input: unknown, opts: unknown) => {
      record.answers.push({ input, options: opts });
      return { ok: true };
    },
    events: {
      subscribe: (name: string, opts: { signal?: AbortSignal } = {}) => {
        assert.equal(name, 'open');
        record.subscribed++;
        return (async function* () {
          while (!opts.signal?.aborted) {
            while (queue.length) yield queue.shift();
            await new Promise<void>((resolve) => {
              wake = resolve;
              opts.signal?.addEventListener('abort', () => resolve(), { once: true });
            });
            wake = null;
          }
        })();
      },
    },
  };
  const ctx = {
    id: 'open-artifacts',
    signal: controller.signal,
    client: {
      rpc: (definition: { id: string }) => {
        assert.equal(definition.id, 'open-artifacts');
        return rpc;
      },
    },
    use: (token: unknown) => {
      assert.equal(token, BROWSER);
      return () => record.live;
    },
    add: (registry: { id: string }, item: Item | (() => Item)) => {
      const list = record.items.get(registry.id) ?? [];
      list.push(typeof item === 'function' ? item() : item);
      record.items.set(registry.id, list);
      return () => undefined;
    },
    t: (key: string) => `t:${key}`,
    sessions: {
      list: () => sessions,
      current: () => sessions.find((s) => s.id === record.current),
    },
    tabs: { focus: (key: string) => record.focused.push(key) },
    system: { openExternal: (url: string) => record.external.push(url) },
    toast: { show: (toast: unknown) => record.toasts.push(toast) },
  };
  return { ctx, pane, record, push, abort: () => controller.abort() };
}

const until = async (check: () => boolean, what: string, ms = 3000): Promise<void> => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
};
const tick = (ms = 30) => new Promise((done) => setTimeout(done, ms));

let cleanup: Array<() => unknown> = [];
afterEach(async () => {
  for (const step of cleanup.reverse()) await step();
  cleanup = [];
});

/** The plugin set up in a fake window, which has said hello once its subscription started. */
async function opened(options: Parameters<typeof fakeWindow>[0] = {}) {
  const window = fakeWindow(options);
  const definition = evaluate(windowModules()).exports.default as Definition;
  const done = definition.setup(window.ctx);
  cleanup.push(() => {
    done();
    window.abort();
  });
  await until(() => window.record.subscribed === 1 && window.record.states.length === 1, 'the hello');
  await tick(10);
  return window;
}

const event = (data: Partial<OpenEvent>, directory = '/work/ses_a') => ({ type: 'rpc.open-artifacts.open', location: { directory }, data });

describe('the GUI part for OpenCode Desktop', () => {
  it('is one CommonJS file that requires only what Desktop gives a plugin, and evaluates in the main process too', () => {
    const { exports, required } = evaluate(windowModules());
    assert.deepEqual([...new Set(required)].sort(), ['@opencode/plugin/gui', '@opencode/plugin/gui/browser']);
    const definition = exports.default as Definition;
    assert.equal(typeof definition.setup, 'function');
    assert.ok(!('main' in definition), 'no main-process part');
    assert.deepEqual(Object.keys(definition.i18n).sort(), ['en', 'zh']);
    assert.deepEqual(Object.keys(definition.i18n.zh!).sort(), Object.keys(definition.i18n.en!).sort());
    // Desktop's main process: the window-only exports are not there, and nothing runs.
    const main = evaluate({ '@opencode/plugin/gui': { Plugin: { define: (plugin: unknown) => plugin } }, '@opencode/plugin/gui/browser': {} });
    assert.equal(typeof (main.exports.default as Definition).setup, 'function');
  });

  it('says hello when it starts, from a folder of its sessions, and adds the link handler, the command and the menu item', async () => {
    const { record } = await opened({ sessions: [session('ses_a')], current: 'ses_a' });
    assert.deepEqual(record.states[0], { input: { start: false }, options: { location: { directory: '/work/ses_a' } } });
    assert.equal(record.items.get('link')?.[0]?.priority, 7);
    assert.deepEqual(
      record.items.get('command')?.map(({ id, title }) => ({ id, title })),
      [{ id: 'library', title: 't:library' }],
    );
    assert.deepEqual(
      record.items.get('menu')?.map(({ menu, id, title, icon }) => ({ menu, id, title, icon })),
      [{ menu: 'session.panel', id: 'library', title: 't:library', icon: 'globe' }],
    );
  });

  it('shows the page of an open event in the side browser of a session it holds, its tab forward, and answers opened', async () => {
    const a = session('ses_a');
    const b = session('ses_b');
    const { record, pane, push } = await opened({ sessions: [a, b], current: 'ses_b' });
    push(event({ id: 'r1', session: 'ses_a', url: `${ORIGIN}/a/x`, title: 'X' }));
    await until(() => record.answers.length === 1, 'the answer');
    assert.deepEqual(pane.opened, [{ session: a.key, url: `${ORIGIN}/a/x` }]);
    assert.deepEqual(record.focused, [a.tab]);
    assert.deepEqual(record.answers[0], { input: { id: 'r1', opened: true }, options: { location: { directory: '/work/ses_a' } } });
    // The current session's tab is in front already.
    push(event({ id: 'r2', session: 'ses_b', url: `${ORIGIN}/a/y`, title: 'Y' }, '/work/ses_b'));
    await until(() => record.answers.length === 2, 'the second answer');
    assert.deepEqual(record.focused, [a.tab]);
    assert.deepEqual(pane.opened.at(-1), { session: b.key, url: `${ORIGIN}/a/y` });
  });

  it('leaves an open event for a session it does not hold, or one of another server, to the other windows', async () => {
    const { record, pane, push } = await opened({ sessions: [session('ses_a'), session('ses_r', { builtin: false })], current: 'ses_a' });
    push(event({ id: 'r1', session: 'ses_other', url: `${ORIGIN}/a/x`, title: 'X' }));
    push(event({ id: 'r2', session: 'ses_r', url: `${ORIGIN}/a/x`, title: 'X' }));
    push(event({ id: 'r3', session: 'ses_a' }));
    await tick(80);
    assert.deepEqual(pane.opened, []);
    assert.deepEqual(record.answers, []);
    assert.deepEqual(record.focused, []);
  });

  it('answers not opened when its browser pane is off', async () => {
    const window = await opened({ sessions: [session('ses_a')], current: 'ses_a' });
    window.record.live = { status: 'inactive', reason: 'disabled' };
    window.push(event({ id: 'r1', session: 'ses_a', url: `${ORIGIN}/a/x`, title: 'X' }));
    await until(() => window.record.answers.length === 1, 'the answer');
    assert.deepEqual(window.record.answers[0]?.input, { id: 'r1', opened: false });
    assert.deepEqual(window.pane.opened, []);
  });

  it('opens links to the daemon’s pages in the session’s side browser, and in the computer’s browser with no session', async () => {
    const a = session('ses_a');
    const { record, pane } = await opened({ sessions: [a], current: 'ses_a' });
    const handler = record.items.get('link')![0]!;
    const match = (href: string, extra: Record<string, unknown> = {}) => handler.match!({ href, ...extra });
    assert.equal(match(`${ORIGIN}/a/x`), true);
    assert.equal(match('http://localhost:4801/'), true);
    assert.equal(match('http://[::1]:4801/a/x?panel=export'), true);
    assert.equal(match('open-artifacts://artifact/abc'), true);
    assert.equal(match('http://127.0.0.1:4802/a/x'), false, 'another port');
    assert.equal(match('https://127.0.0.1:4801/a/x'), false, 'another scheme');
    assert.equal(match('http://example.com:4801/a/x'), false, 'not this computer');
    assert.equal(match('https://open-artifacts.ai/'), false);
    assert.equal(match('not a url'), false);
    assert.equal(match(`${ORIGIN}/a/x`, { origin: 'browser' }), false, 'a link another plugin made');
    assert.equal(match(`${ORIGIN}/a/x`, { session: session('ses_r', { builtin: false }) }), false, 'a session of another server');
    handler.open!({ href: 'open-artifacts://artifact/abc', session: a });
    await until(() => pane.opened.length === 1, 'the page');
    assert.deepEqual(pane.opened, [{ session: a.key, url: `${ORIGIN}/a/abc` }]);
    assert.deepEqual(record.focused, []);
    record.current = undefined;
    handler.open!({ href: `${ORIGIN}/a/x` });
    await until(() => record.external.length === 1, 'the browser');
    assert.deepEqual(record.external, [`${ORIGIN}/a/x`]);
  });

  it('matches no link before it knows where the daemon is', async () => {
    const { record } = await opened({ sessions: [], state: { origin: '', libraryUrl: '' } });
    assert.equal(record.items.get('link')![0]!.match!({ href: `${ORIGIN}/a/x` }), false);
    assert.equal(record.items.get('link')![0]!.match!({ href: 'open-artifacts://artifact/abc' }), false);
  });

  it('opens the library in the current session’s side browser, starting the daemon, or in the computer’s browser on Home', async () => {
    const a = session('ses_a');
    const { record, pane } = await opened({ sessions: [a], current: 'ses_a' });
    const command = record.items.get('command')![0]!;
    await command.run!();
    assert.deepEqual(record.states.at(-1), { input: { start: true }, options: { location: { directory: '/work/ses_a' } } });
    assert.deepEqual(pane.opened, [{ session: a.key, url: `${ORIGIN}/` }]);
    record.current = undefined;
    record.items.get('menu')![0]!.run!();
    await until(() => record.external.length === 1, 'the browser');
    assert.deepEqual(record.external, [`${ORIGIN}/`]);
  });

  it('says so when the daemon could not start for the library', async () => {
    const { record } = await opened({ sessions: [], state: { origin: '', libraryUrl: '' } });
    await record.items.get('command')![0]!.run!();
    assert.deepEqual(record.toasts, [{ title: 't:library.unavailable', variant: 'error' }]);
    assert.deepEqual(record.external, []);
  });
});
