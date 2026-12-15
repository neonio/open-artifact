import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { daemonApi } from '../src/home/library/page.ts';
import { subscribeLibraryEvents } from '../src/lib/api.ts';
import {
  createEventsHub,
  createSharedStream,
  createWorkerStream,
  type ChannelLike,
  type HubPort,
  type LocksLike,
  type PortLike,
  type SharedStreamEnv,
  type SourceLike,
  type WorkerStreamEnv,
} from '../src/lib/shared-events.ts';

/** A browser's worth of fakes: an exclusive lock manager, broadcast channels and event sources. */
function fakeBrowser() {
  const sources: (SourceLike & { url: string; closed: boolean; emit(data: string): void })[] = [];
  const channels = new Map<string, Set<ChannelLike>>();
  const held = new Set<string>();
  const waiting = new Map<string, (() => void)[]>();

  const locks: LocksLike = {
    async request(name, options, callback) {
      if (held.has(name)) {
        await new Promise<void>((resolve, reject) => {
          const queue = waiting.get(name) ?? [];
          queue.push(resolve);
          waiting.set(name, queue);
          options.signal?.addEventListener('abort', () => {
            waiting.set(name, (waiting.get(name) ?? []).filter((r) => r !== resolve));
            reject(new DOMException('aborted', 'AbortError'));
          });
        });
      }
      held.add(name);
      try {
        return await callback();
      } finally {
        held.delete(name);
        waiting.get(name)?.shift()?.();
      }
    },
  };

  /** One page: its own channels, the browser's locks and sources. */
  const page = (): SharedStreamEnv => ({
    locks,
    openSource(url) {
      const source = {
        url,
        closed: false,
        onmessage: null as SourceLike['onmessage'],
        close() {
          this.closed = true;
        },
        emit(data: string) {
          if (!this.closed) this.onmessage?.({ data } as MessageEvent<string>);
        },
      };
      sources.push(source);
      return source;
    },
    openChannel(name) {
      const peers = channels.get(name) ?? new Set<ChannelLike>();
      channels.set(name, peers);
      const channel: ChannelLike = {
        onmessage: null,
        postMessage(message) {
          for (const peer of peers) if (peer !== channel) peer.onmessage?.({ data: message } as MessageEvent<unknown>);
        },
        close() {
          peers.delete(channel);
        },
      };
      peers.add(channel);
      return channel;
    },
  });

  const open = () => sources.filter((s) => !s.closed);
  return { page, sources, open };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('createSharedStream', () => {
  it('opens one stream for all the pages and hands it on when its page stops', async () => {
    const browser = fakeBrowser();
    const a = createSharedStream('/api/open-artifacts.events', browser.page());
    const b = createSharedStream('/api/open-artifacts.events', browser.page());
    const c = createSharedStream('/api/open-artifacts.events', browser.page());
    const seen: Record<string, string[]> = { a: [], b: [], c: [] };

    const stopA = a.listen((data) => seen.a!.push(data));
    const stopB = b.listen((data) => seen.b!.push(data));
    const stopC = c.listen((data) => seen.c!.push(data));
    await tick();
    assert.equal(browser.open().length, 1, 'three pages, one stream');

    browser.open()[0]!.emit('one');
    assert.deepEqual(seen, { a: ['one'], b: ['one'], c: ['one'] });

    stopA();
    await tick();
    assert.equal(browser.sources[0]!.closed, true);
    assert.equal(browser.open().length, 1, 'the next page took over');
    browser.open()[0]!.emit('two');
    assert.deepEqual(seen, { a: ['one'], b: ['one', 'two'], c: ['one', 'two'] });

    // A reconnect on the tab holding the stream wakes the other tab too, even if no file changed.
    browser.open()[0]!.onopen?.();
    assert.deepEqual(seen, { a: ['one'], b: ['one', 'two', ''], c: ['one', 'two', ''] });

    stopC();
    stopB();
    await tick();
    assert.equal(browser.open().length, 0);
  });

  it('opens it once for several listeners on one page, and again after they all left', async () => {
    const browser = fakeBrowser();
    const stream = createSharedStream('/events', browser.page());
    const seen: string[] = [];
    const stop1 = stream.listen((data) => seen.push(`1:${data}`));
    const stop2 = stream.listen((data) => seen.push(`2:${data}`));
    await tick();
    assert.equal(browser.sources.length, 1);
    browser.open()[0]!.emit('x');
    assert.deepEqual(seen, ['1:x', '2:x']);
    stop1();
    stop2();
    await tick();
    assert.equal(browser.open().length, 0);
    const stop3 = stream.listen((data) => seen.push(`3:${data}`));
    await tick();
    assert.equal(browser.open().length, 1);
    stop3();
  });

  it('lets a page that stops while waiting drop out of the line', async () => {
    const browser = fakeBrowser();
    const a = createSharedStream('/events', browser.page());
    const b = createSharedStream('/events', browser.page());
    const stopA = a.listen(() => {});
    const stopB = b.listen(() => {});
    await tick();
    stopB();
    stopA();
    await tick();
    assert.equal(browser.sources.length, 1, 'the page that left never opened one');
    assert.equal(browser.open().length, 0);
  });
});

describe("the daemon's home page", () => {
  // Issue #157: each open home page held a stream of its own, so six of them took all six connections to the daemon.
  it('listens on the stream the Shell pages share, not on one of its own', async () => {
    const browser = fakeBrowser();
    const env = browser.page();
    const home: unknown[] = [];
    const shell: string[] = [];
    const stopHome = daemonApi(undefined, undefined, { shared: env }).events((event) => home.push(event), () => {});
    const stopShell = subscribeLibraryEvents((event) => shell.push(event.type), { shared: env });
    await tick();
    assert.equal(typeof stopHome, 'function', 'the home page listens');
    assert.deepEqual(
      browser.sources.map((s) => s.url),
      ['/api/open-artifacts.events'],
      'one stream for the home page and the Shell',
    );

    // Every event goes to the home page as it was sent, a folder's share progress too.
    const progress = { type: 'folders/progress', id: 'fol_1', site: 'team', progress: { phase: 'sending' } };
    browser.open()[0]!.emit(JSON.stringify(progress));
    browser.open()[0]!.emit(JSON.stringify({ type: 'artifacts/changed' }));
    assert.deepEqual(home, [progress, { type: 'artifacts/changed' }]);
    assert.deepEqual(shell, ['artifacts/changed']);

    // The stream opened again (a reconnect, or another page took it over): the home page reads its list again.
    browser.open()[0]!.onopen?.();
    assert.equal(home.length, 3);
    assert.equal(home[2], undefined);

    stopHome!();
    stopShell();
    await tick();
    assert.equal(browser.open().length, 0);
  });
});

/**
 * A browser without Web Locks (a page over plain http on a LAN address): one events worker for all the pages, each page
 * with its own port to it, and the event sources it opens (or the pages open, when they fall back).
 */
function fakeWorkerBrowser({ workerHasEventSource = true } = {}) {
  const sources: (SourceLike & { url: string; closed: boolean; emit(data: string): void; refuse(): void })[] = [];
  const openSource = (url: string) => {
    const source = {
      url,
      closed: false,
      onopen: null as SourceLike['onopen'],
      onmessage: null as SourceLike['onmessage'],
      onerror: null as SourceLike['onerror'],
      readyState: 0,
      close() {
        this.closed = true;
      },
      emit(data: string) {
        if (!this.closed) this.onmessage?.({ data } as MessageEvent<string>);
      },
      /** The connection was refused: it gives up. */
      refuse() {
        this.readyState = 2;
        this.onerror?.();
      },
    };
    sources.push(source);
    return source;
  };
  const hub = createEventsHub(workerHasEventSource ? openSource : null);
  const closers: (() => void)[] = [];

  /** One page: `connect` gives it a port to the worker (none when `noWorker`); `hide` and `show` put it away and back. */
  const page = ({ noWorker = false } = {}) => {
    let hide = () => {};
    let show = () => {};
    let fail = () => {};
    const env: WorkerStreamEnv = {
      connect(failed) {
        if (noWorker) return null;
        fail = failed;
        let workerEnd: HubPort | null = null;
        const pageEnd: PortLike = {
          onmessage: null,
          postMessage: (message) => workerEnd!.onmessage?.({ data: message } as MessageEvent<unknown>),
        };
        const listeners: (() => void)[] = [];
        workerEnd = {
          onmessage: null,
          postMessage: (message) => pageEnd.onmessage?.({ data: message } as MessageEvent<unknown>),
          addEventListener: (_type, listener) => listeners.push(listener),
        };
        closers.push(() => listeners.forEach((l) => l()));
        hub.connect(workerEnd);
        return pageEnd;
      },
      openSource,
      lifecycle(onHide, onShow) {
        hide = onHide;
        show = onShow;
      },
    };
    return { env, hide: () => hide(), show: () => show(), failWorker: () => fail() };
  };
  const open = () => sources.filter((s) => !s.closed);
  return { page, sources, open, closeAllPorts: () => closers.forEach((c) => c()) };
}

describe('createWorkerStream (no Web Locks)', () => {
  // Issue #157: over plain http on a LAN address a page has no Web Locks, so each page held a stream of its own and six
  // pages took all six connections to the site.
  it('opens one stream for all the pages through the events worker, and closes it when the last page stops', () => {
    const browser = fakeWorkerBrowser();
    const pages = Array.from({ length: 7 }, () => browser.page());
    const seen = pages.map(() => [] as string[]);
    const stops = pages.map((p, i) => createWorkerStream('/api/open-artifacts.events', p.env).listen((data) => seen[i]!.push(data)));
    assert.equal(browser.open().length, 1, 'seven pages, one stream');

    browser.open()[0]!.onopen?.();
    browser.open()[0]!.emit('one');
    for (const got of seen) assert.deepEqual(got, ['', 'one']);

    for (const stop of stops.slice(0, 6)) stop();
    assert.equal(browser.open().length, 1, 'one page still listens');
    browser.open()[0]!.emit('two');
    assert.deepEqual(seen[6], ['', 'one', 'two']);
    assert.deepEqual(seen[0], ['', 'one']);
    stops[6]!();
    assert.equal(browser.open().length, 0);
  });

  it('lets go of a closed page without a word from it', () => {
    const browser = fakeWorkerBrowser();
    createWorkerStream('/events', browser.page().env).listen(() => {});
    assert.equal(browser.open().length, 1);
    browser.closeAllPorts();
    assert.equal(browser.open().length, 0);
  });

  it('a page put away leaves the stream, and coming back joins it again and reads what it missed', () => {
    const browser = fakeWorkerBrowser();
    const a = browser.page();
    const b = browser.page();
    const seenA: string[] = [];
    createWorkerStream('/events', a.env).listen((data) => seenA.push(data));
    createWorkerStream('/events', b.env).listen(() => {});
    a.hide();
    browser.open()[0]!.emit('while away');
    assert.deepEqual(seenA, []);
    b.hide();
    assert.equal(browser.open().length, 0, 'no page left listening');
    a.show();
    assert.equal(browser.open().length, 1);
    assert.deepEqual(seenA, [''], 'back: the page is told to read what it missed');
  });

  it('a page falls back to a stream of its own when there is no worker, it cannot start, or it has no EventSource', () => {
    const none = fakeWorkerBrowser();
    const seen: string[] = [];
    const stop = createWorkerStream('/events', none.page({ noWorker: true }).env).listen((data) => seen.push(data));
    assert.equal(none.open().length, 1);
    none.open()[0]!.emit('x');
    assert.deepEqual(seen, ['x']);
    stop();
    assert.equal(none.open().length, 0);

    const failing = fakeWorkerBrowser();
    const page = failing.page();
    const got: string[] = [];
    createWorkerStream('/events', page.env).listen((data) => got.push(data));
    page.failWorker();
    assert.equal(failing.open().length, 1, 'the worker opened none; the page did');
    failing.open()[0]!.emit('y');
    assert.deepEqual(got, ['y']);

    // The worker's own stream refused before it ever opened (its script's CSP, say): the pages open theirs.
    const refused = fakeWorkerBrowser();
    const seenR = [[], []] as string[][];
    for (const [i, p] of [refused.page(), refused.page()].entries()) createWorkerStream('/events', p.env).listen((data) => seenR[i]!.push(data));
    assert.equal(refused.open().length, 1);
    refused.open()[0]!.refuse();
    assert.equal(refused.open().length, 2, 'a stream per page instead of none');
    for (const source of refused.open()) source.emit('z');
    assert.deepEqual(seenR, [['z'], ['z']]);

    const old = fakeWorkerBrowser({ workerHasEventSource: false });
    const pages = [old.page(), old.page()];
    for (const p of pages) createWorkerStream('/events', p.env).listen(() => {});
    assert.equal(old.open().length, 2, 'a stream per page, as without the worker');
  });
});
