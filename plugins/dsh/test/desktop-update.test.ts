import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { httpApi } from '../src/client/api.ts';
import { followHostOpens } from '../src/client/host-open.ts';
import { PATHS, SHELL_EVENT } from '../src/shared/routes.ts';

type State = { phase: string };
const globals = globalThis as { dshDesktop?: unknown; EventSource?: unknown };
const desktop = globals.dshDesktop;
const source = globals.EventSource;

afterEach(() => {
  if (desktop === undefined) delete globals.dshDesktop;
  else globals.dshDesktop = desktop;
  if (source === undefined) delete globals.EventSource;
  else globals.EventSource = source;
});

function setup(status: () => Promise<State> = async () => ({ phase: 'ready' })) {
  const listeners = new Set<(state: State) => void>();
  const streams: Stream[] = [];
  class Stream extends EventTarget {
    url: string;
    closed = false;
    onmessage?: (event: MessageEvent<string>) => void;
    constructor(url: string) {
      super();
      this.url = url;
      streams.push(this);
    }
    close() {
      this.closed = true;
    }
  }
  globals.EventSource = Stream;
  globals.dshDesktop = {
    protocolVersion: 1,
    updates: {
      status,
      subscribe(listener: (state: State) => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
  const phase = (phase: string) => listeners.forEach((listen) => listen({ phase }));
  const live = () => streams.filter((s) => !s.closed).map((s) => s.url);
  return { phase, live, streams, listeners };
}

const both = [PATHS.hostOpens.slice(1), PATHS.events.slice(1)];
const idle = { get: () => undefined };

describe('DSH desktop update', () => {
  it('releases both requests for task inspection and reopens each once on cancellation or failure', async () => {
    const { phase, live, streams, listeners } = setup();
    const events: unknown[] = [];
    const stopOpens = followHostOpens(idle);
    const stopLibrary = httpApi.events((event) => events.push(event), () => assert.fail('intentional pause'))!;
    await Promise.resolve();
    phase('downloading');
    phase('ready');
    assert.deepEqual(live(), both);
    for (const next of ['ready', 'error']) {
      phase('installing');
      phase('installing');
      assert.deepEqual(live(), []);
      phase(next);
      phase(next);
      assert.deepEqual(live(), both);
      const library = streams.at(-1)!;
      library.dispatchEvent(new Event('open'));
      library.onmessage!(new MessageEvent('message', { data: '{"type":"folders/changed"}' }));
    }
    assert.equal(streams.length, 6);
    assert.deepEqual(events, [undefined, { type: 'folders/changed' }, undefined, { type: 'folders/changed' }]);
    phase('installing');
    stopLibrary();
    stopOpens();
    phase('ready');
    assert.deepEqual(live(), []);
    assert.equal(listeners.size, 0);
  });

  it('keeps the Shell of an already open tab connected across a cancelled installation', async () => {
    const { phase, streams } = setup();
    const sessions: string[] = [];
    const services: Record<string, unknown> = {
      sidebarRight: { openTabIn() {} },
      sidebarRightTabs: { get: () => ({}) },
      uiWorkspace: { openSession: (id: string) => sessions.push(id) },
    };
    const fetch = globalThis.fetch;
    globalThis.fetch = async () => new Response();
    const stop = followHostOpens({ get: (name) => services[name] });
    try {
      await Promise.resolve();
      const request = { id: 'r1', session: 's1', view: 'v1', url: 'http://127.0.0.1:4100/a/a1/?oa_view=v1' };
      streams[0]!.onmessage!(new MessageEvent('message', { data: JSON.stringify(request) }));
      await new Promise<void>((resolve) => setImmediate(resolve));
      phase('installing');
      phase('ready');
      const data = JSON.stringify({ view: 'v1', session: 's1', event: { openArtifacts: 'open_session', session: null, harness: 'dsh' } });
      assert.equal(streams.length, 2, 'the open tab gets a fresh event stream');
      streams[1]!.dispatchEvent(new MessageEvent(SHELL_EVENT, { data }));
      assert.deepEqual(sessions, ['s1']);
    } finally {
      stop();
      globalThis.fetch = fetch;
    }
  });

  it('stays disconnected when mounted during installation', async () => {
    const { phase, streams, live } = setup(async () => ({ phase: 'installing' }));
    const stop = followHostOpens(idle);
    await Promise.resolve();
    assert.equal(streams.length, 0);
    phase('ready');
    assert.deepEqual(live(), both.slice(0, 1));
    stop();
  });

  it('ignores a late initial status after a newer notification or disposal', async () => {
    let ready!: (state: State) => void;
    const initial = new Promise<State>((resolve) => { ready = resolve; });
    const { phase, live } = setup(() => initial);
    const stop = followHostOpens(idle);
    const off = httpApi.events(() => {}, () => {})!;
    off();
    phase('installing');
    ready({ phase: 'ready' });
    await initial;
    assert.deepEqual(live(), []);
    phase('ready');
    assert.deepEqual(live(), both.slice(0, 1));
    stop();
  });

  it('still streams in the web app and when the initial desktop status fails', async () => {
    const { phase, live } = setup(async () => { throw new Error('status unavailable'); });
    const stop = followHostOpens(idle);
    await Promise.resolve();
    assert.deepEqual(live(), both.slice(0, 1));
    phase('installing');
    assert.deepEqual(live(), []);
    stop();
    delete globals.dshDesktop;
    const off = followHostOpens(idle);
    assert.deepEqual(live(), both.slice(0, 1));
    off();
    assert.deepEqual(live(), []);
  });
});
