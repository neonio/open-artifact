/**
 * Pages in OpenCode Desktop, the server part (`src/open.ts`): the waits for a window's answer (shown, not shown, none in
 * time, no window there), the RPC a location registers, and the daemon's `host.open` through the plugin against a fake
 * OpenCode with plugin RPC and the kit's fake daemon. The window part is `gui.test.ts`.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { startFakeDaemon } from '@openartifactsai/harness-kit/testing';
import { OPEN_RPC, type OpenEvent } from '../src/gui-rpc.ts';
import { daemonPages, OPEN_WAIT_ENV, OPEN_WAIT_MS, openWaitFromEnv, PageOpens, registerOpenRpc } from '../src/open.ts';
import { openArtifacts, type OpenArtifactsOpenCodeOptions } from '../src/plugin.ts';
import type { OpenCodeCleanup, OpenCodeContext, OpenCodeEvent, OpenCodeRpcDefinition, OpenCodeRpcHandler } from '../src/opencode.ts';

let cleanup: Array<() => unknown> = [];
afterEach(async () => {
  for (const step of cleanup.reverse()) await step();
  cleanup = [];
});

const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const until = async (check: () => boolean, what: string, ms = 3000): Promise<void> => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
};

/** A location's RPC as OpenCode would register it: the definition, the handlers, and the events it sent. */
interface FakeRpc {
  definition: OpenCodeRpcDefinition | null;
  handlers: Record<string, OpenCodeRpcHandler>;
  events: Array<{ name: string; data: Record<string, unknown> }>;
  disposed: boolean;
  /** Calls a method as a window would (OpenCode checks the input against the schema first). */
  call(method: string, input: unknown): Promise<unknown>;
}

/**
 * One location of a fake OpenCode with plugin RPC: what the plugin registers otherwise is accepted and dropped, and
 * every session is in the location's folder.
 */
function fakeLocation(directory: string, onEvent?: (rpc: FakeRpc, name: string, data: Record<string, unknown>) => void) {
  const registration = () => Promise.resolve({ dispose: async () => undefined });
  const rpc: FakeRpc = {
    definition: null,
    handlers: {},
    events: [],
    disposed: false,
    call: (method, input) => rpc.handlers[method]!(input, { signal: new AbortController().signal }),
  };
  const ctx: OpenCodeContext = {
    app: { name: 'cli', version: '2.5.1' },
    location: { directory },
    tool: { transform: registration, hook: registration },
    skill: { transform: registration, reload: async () => undefined, list: async () => ({ data: [] }) },
    command: { transform: registration },
    session: {
      get: async ({ sessionID }) => ({ id: sessionID, location: { directory } }),
      create: async () => {
        throw new Error('no sessions are made here');
      },
      prompt: async () => undefined,
      synthetic: async () => undefined,
      hook: registration,
    },
    event: {
      subscribe: (options = {}) =>
        (async function* (): AsyncGenerator<OpenCodeEvent> {
          await new Promise<void>((done) => (options.signal?.aborted ? done() : options.signal?.addEventListener('abort', () => done(), { once: true })));
        })(),
    },
    model: { list: async () => ({ data: [] }) },
    rpc: {
      register: async (definition, handlers) => {
        rpc.definition = definition;
        rpc.handlers = handlers;
        return {
          dispose: async () => {
            rpc.disposed = true;
          },
          events: {
            emit: async (name, data) => {
              rpc.events.push({ name, data });
              onEvent?.(rpc, name, data);
            },
          },
        };
      },
    },
  };
  return { ctx, rpc };
}

describe('pages in OpenCode Desktop: the waits', () => {
  it('answers not opened at once, sending nothing, while no window said hello', async () => {
    const opens = new PageOpens(5_000);
    const sent: OpenEvent[] = [];
    const started = Date.now();
    assert.equal(await opens.open({ session: 'ses_a', url: 'http://127.0.0.1:1/a/x', title: 'X' }, (event) => sent.push(event)), false);
    assert.ok(Date.now() - started < 1000);
    assert.deepEqual(sent, []);
    assert.equal(opens.windows, false);
  });

  it('sends the page to the windows and waits for one to show it; an answer counts once', async () => {
    const opens = new PageOpens(5_000);
    opens.seen();
    const sent: OpenEvent[] = [];
    const result = opens.open({ session: 'ses_a', url: 'http://127.0.0.1:1/a/x', title: 'X' }, (event) => sent.push(event));
    assert.equal(sent.length, 1);
    const { id, ...rest } = sent[0]!;
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(rest, { session: 'ses_a', url: 'http://127.0.0.1:1/a/x', title: 'X' });
    assert.equal(opens.size, 1);
    assert.equal(opens.answer('nope'), false);
    assert.equal(opens.answer(id), true);
    assert.equal(await result, true);
    assert.equal(opens.answer(id), false, 'answered already');
    assert.equal(opens.size, 0);
  });

  it('answers not opened when the window could not show it, when none answers in time, or when sending fails', async () => {
    const opens = new PageOpens(40);
    opens.seen();
    let id = '';
    const declined = opens.open({ session: 's', url: 'u', title: '' }, (event) => (id = event.id));
    opens.answer(id, false);
    assert.equal(await declined, false);
    const started = Date.now();
    assert.equal(await opens.open({ session: 's', url: 'u', title: '' }, () => undefined), false);
    assert.ok(Date.now() - started >= 30, 'after the wait');
    assert.equal(opens.size, 0);
    assert.equal(await opens.open({ session: 's', url: 'u', title: '' }, () => Promise.reject(new Error('gone'))), false);
    assert.equal(
      await opens.open({ session: 's', url: 'u', title: '' }, () => {
        throw new Error('gone');
      }),
      false,
    );
    assert.equal(opens.size, 0);
  });

  it('forgets a window that has not said hello for a while', () => {
    let now = 1_000;
    const opens = new PageOpens(OPEN_WAIT_MS, 60_000, () => now);
    assert.equal(opens.windows, false);
    opens.seen();
    now += 59_000;
    assert.equal(opens.windows, true);
    now += 2_000;
    assert.equal(opens.windows, false);
  });

  it('answers what waits not opened when closed, and sends nothing after', async () => {
    const opens = new PageOpens(5_000);
    opens.seen();
    const waiting = opens.open({ session: 's', url: 'u', title: '' }, () => undefined);
    opens.close();
    assert.equal(await waiting, false);
    const sent: OpenEvent[] = [];
    assert.equal(await opens.open({ session: 's', url: 'u', title: '' }, (event) => sent.push(event)), false);
    assert.deepEqual(sent, []);
  });

  it('takes its wait from the environment for tests', () => {
    assert.equal(openWaitFromEnv({}), undefined);
    assert.equal(openWaitFromEnv({ [OPEN_WAIT_ENV]: '1500' }), 1500);
    assert.equal(openWaitFromEnv({ [OPEN_WAIT_ENV]: 'soon' }), undefined);
    assert.equal(openWaitFromEnv({ [OPEN_WAIT_ENV]: '0' }), undefined);
  });
});

describe('pages in OpenCode Desktop: the RPC', () => {
  it('registers nothing where OpenCode has no plugin RPC, or refuses it', async () => {
    const { ctx } = fakeLocation(tempDir('oa-oc-open-'));
    const handlers = { state: async () => ({ origin: '', libraryUrl: '' }), opened: () => ({ ok: true }) };
    assert.equal(await registerOpenRpc({ ...ctx, rpc: undefined }, handlers, () => undefined), null);
    const lines: string[] = [];
    const refused = await registerOpenRpc(
      {
        ...ctx,
        rpc: {
          register: async () => {
            throw new Error('rpc.invalid_definition');
          },
        },
      },
      handlers,
      (line) => lines.push(line),
    );
    assert.equal(refused, null);
    assert.match(lines.join('\n'), /rpc\.invalid_definition/);
  });

  it('registers the definition under the plugin id, passes the methods on, and sends the open event', async () => {
    const { ctx, rpc } = fakeLocation(tempDir('oa-oc-open-'));
    const asked: unknown[] = [];
    const registered = await registerOpenRpc(
      ctx,
      {
        state: async (input) => {
          asked.push(input);
          return { origin: 'http://127.0.0.1:9', libraryUrl: 'http://127.0.0.1:9/' };
        },
        opened: (input) => {
          asked.push(input);
          return { ok: true };
        },
      },
      () => undefined,
    );
    assert.ok(registered);
    assert.deepEqual(rpc.definition, OPEN_RPC);
    assert.equal(rpc.definition?.id, 'open-artifacts');
    assert.deepEqual(await rpc.call('state', {}), { origin: 'http://127.0.0.1:9', libraryUrl: 'http://127.0.0.1:9/' });
    await rpc.call('state', { start: true });
    assert.deepEqual(await rpc.call('opened', { id: 'r1' }), { ok: true });
    await rpc.call('opened', { id: 'r2', opened: false });
    assert.deepEqual(await rpc.call('opened', {}), { ok: false }, 'no id');
    assert.deepEqual(asked, [{ start: false }, { start: true }, { id: 'r1' }, { id: 'r2', opened: false }]);
    await registered.emit({ id: 'r3', session: 'ses_a', url: 'http://127.0.0.1:9/a/x', title: 'X' });
    assert.deepEqual(rpc.events, [{ name: 'open', data: { id: 'r3', session: 'ses_a', url: 'http://127.0.0.1:9/a/x', title: 'X' } }]);
    await registered.dispose();
    assert.equal(rpc.disposed, true);
  });

  it('says where the daemon is: its origin and library page, nothing while none runs', async () => {
    assert.deepEqual(await daemonPages(tempDir('oa-oc-home-')), { origin: '', libraryUrl: '' });
    const daemon = await startFakeDaemon();
    cleanup.push(() => daemon.close());
    const origin = new URL(daemon.url).origin;
    assert.deepEqual(await daemonPages(daemon.home), { origin, libraryUrl: `${origin}/` });
  });
});

describe('pages in OpenCode Desktop: host.open through the plugin', () => {
  /** The plugin loaded for one location of a fake OpenCode with plugin RPC, connected to a fake daemon. */
  async function loaded(onEvent?: Parameters<typeof fakeLocation>[1], openWaitMs = 3_000) {
    const daemon = await startFakeDaemon();
    cleanup.push(() => daemon.close());
    const location = fakeLocation(tempDir('oa-oc-loc-'), onEvent);
    const options: OpenArtifactsOpenCodeOptions = { home: daemon.home, runtime: null, key: Symbol('test hub'), openWaitMs };
    const done = (await openArtifacts(options).setup(location.ctx)) as OpenCodeCleanup;
    cleanup.push(() => done());
    await until(() => daemon.connected, 'the connection');
    return { daemon, ...location, done };
  }

  it('says hello with caps.open, and answers not opened at once while no Desktop window is there', async () => {
    const { daemon, rpc } = await loaded();
    assert.equal(daemon.hellos.at(-1)?.caps?.open, true);
    const started = Date.now();
    assert.deepEqual(await daemon.open({ url: 'open-artifacts://artifact/a1', session: 'ses_a', title: 'Deck' }), { opened: false });
    assert.ok(Date.now() - started < 2_000);
    assert.deepEqual(rpc.events, []);
  });

  it('sends the page to the windows once one said hello, and answers what the window answered', async () => {
    const { daemon, rpc } = await loaded((fake, _name, data) => void fake.call('opened', { id: data.id }));
    const origin = new URL(daemon.url).origin;
    // A window's hello: the daemon's address.
    assert.deepEqual(await rpc.call('state', {}), { origin, libraryUrl: `${origin}/` });
    assert.deepEqual(await daemon.open({ url: 'open-artifacts://artifact/a1', session: 'ses_a', title: 'Deck' }), { opened: true });
    assert.equal(rpc.events.length, 1);
    const { name, data } = rpc.events[0]!;
    assert.equal(name, 'open');
    assert.deepEqual({ ...data, id: undefined }, { id: undefined, session: 'ses_a', url: `${daemon.url}/a/a1`, title: 'Deck' });
    // No session: nothing to show it in.
    assert.deepEqual(await daemon.open({ url: 'open-artifacts://artifact/a1', title: 'Deck' }), { opened: false });
    assert.equal(rpc.events.length, 1);
  });

  it('answers not opened when the window could not show it, or none answered in the wait', async () => {
    let answer: boolean | null = false;
    const { daemon, rpc } = await loaded((fake, _name, data) => (answer === null ? undefined : void fake.call('opened', { id: data.id, opened: answer })), 200);
    await rpc.call('state', {});
    assert.deepEqual(await daemon.open({ url: 'open-artifacts://artifact/a1', session: 'ses_a' }), { opened: false });
    answer = null;
    const started = Date.now();
    assert.deepEqual(await daemon.open({ url: 'open-artifacts://artifact/a1', session: 'ses_a' }), { opened: false });
    assert.ok(Date.now() - started >= 150, 'after the wait');
    assert.equal(rpc.events.length, 2);
  });

  it('disposes the RPC with the instance', async () => {
    const { rpc, done } = await loaded();
    assert.equal(rpc.disposed, false);
    await done();
    assert.equal(rpc.disposed, true);
  });
});
