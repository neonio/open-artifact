/**
 * One event stream for all the daemon's pages in a browser.
 *
 * A browser opens at most six HTTP/1.1 connections to one host. Every Shell
 * and home page used to hold its own `EventSource` on
 * `/api/open-artifacts.events`, so six open pages (easy in a harness that keeps
 * artifact tabs and panels around) took every connection, and any other
 * request to the daemon, the Share panel's for one, waited forever.
 *
 * Now the pages elect one of them with a Web Lock: it holds the stream and
 * passes each message to the others on a `BroadcastChannel`. When it closes,
 * the lock goes to the next page waiting, which opens the stream.
 *
 * A page that is not a secure context (a site over plain http on a LAN
 * address) has no Web Locks. There one `SharedWorker`, the events worker
 * (`events-worker.ts`), holds the stream for all the pages and passes each
 * message to them on their ports. The browser keeps a single such worker per
 * origin and ends it with the last page, so no page has to be elected and no
 * timer keeps a claim alive. Where there is no worker, or it cannot start, or
 * it has no `EventSource`, each page keeps a stream of its own.
 */

/** The parts of `EventSource` used here. */
export interface SourceLike {
  onopen?: (() => void) | null;
  onmessage: ((event: MessageEvent<string>) => void) | null;
  onerror?: (() => void) | null;
  /** 2 (`CLOSED`): it gave up and will not connect again. */
  readonly readyState?: number;
  close(): void;
}

/** The parts of `BroadcastChannel` used here. */
export interface ChannelLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: unknown): void;
  close(): void;
}

/** The parts of `navigator.locks` used here. */
export interface LocksLike {
  request(name: string, options: { signal?: AbortSignal }, callback: () => Promise<unknown>): Promise<unknown>;
}

/** What {@link createSharedStream} runs on; tests pass fakes. */
export interface SharedStreamEnv {
  openSource: (url: string) => SourceLike;
  openChannel: (name: string) => ChannelLike;
  locks: LocksLike;
}

/** The browser's, or `null` where it lacks a lock manager or broadcast channels. */
export function browserEnv(): SharedStreamEnv | null {
  const locks = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { locks?: LocksLike }).locks;
  if (!locks || typeof BroadcastChannel === 'undefined' || typeof EventSource === 'undefined') return null;
  return {
    openSource: (url) => new EventSource(url) as unknown as SourceLike,
    openChannel: (name) => new BroadcastChannel(name) as unknown as ChannelLike,
    locks,
  };
}

/** A stream shared by the pages: `listen` adds a listener of raw `data:` strings and returns a function that removes it. */
export interface SharedStream {
  listen(listener: (data: string) => void): () => void;
}

/**
 * The stream of `url`, shared with the other pages of this origin. It joins the
 * election with the first listener and leaves it (closing the stream if it was
 * holding it) when the last one goes.
 */
export function createSharedStream(url: string, env: SharedStreamEnv): SharedStream {
  const name = `open-artifacts.events ${url}`;
  const listeners = new Set<(data: string) => void>();
  let channel: ChannelLike | null = null;
  let abort: AbortController | null = null;
  let resign: (() => void) | null = null;

  const deliver = (data: string): void => {
    for (const listener of [...listeners]) {
      try {
        listener(data);
      } catch {
        // One listener's failure does not keep the message from the others.
      }
    }
  };

  const start = (): void => {
    channel = env.openChannel(name);
    channel.onmessage = (event) => {
      if (typeof event.data === 'string') deliver(event.data);
    };
    const own = new AbortController();
    abort = own;
    env.locks
      .request(name, { signal: own.signal }, async () => {
        // Granted after this page stopped listening: let the next page have it.
        if (own.signal.aborted) return;
        const source = env.openSource(url);
        // A stream reopened after a disconnect, or a new tab took over. Consumers can refresh any missed changes.
        source.onopen = () => {
          deliver('');
          channel?.postMessage('');
        };
        source.onmessage = (event) => {
          // A broadcast does not come back to its sender: this page hears it here.
          deliver(event.data);
          channel?.postMessage(event.data);
        };
        await new Promise<void>((resolve) => (resign = resolve));
        source.close();
      })
      .catch(() => {
        // Aborted while waiting for the lock.
      });
  };

  const stop = (): void => {
    abort?.abort();
    abort = null;
    resign?.();
    resign = null;
    channel?.close();
    channel = null;
  };

  return {
    listen(listener) {
      listeners.add(listener);
      if (listeners.size === 1) start();
      return () => {
        if (!listeners.delete(listener)) return;
        if (!listeners.size) stop();
      };
    },
  };
}

// ---- Without Web Locks: the events worker holds the stream ------------------------------------------------------------

/** A page's port to the events worker: the parts of `MessagePort` used here. */
export interface PortLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: unknown): void;
  start?(): void;
}

/** What {@link createWorkerStream} runs on; tests pass fakes. */
export interface WorkerStreamEnv {
  /** A port to the pages' events worker, calling `failed` if the worker cannot start; null where there is none. */
  connect(failed: () => void): PortLike | null;
  /** A stream of the page's own, when the worker cannot hold one. */
  openSource: (url: string) => SourceLike;
  /** Calls `hide` when the page is closed or kept for Back, and `show` when it comes back from Back. */
  lifecycle?(hide: () => void, show: () => void): void;
}

/** A page asks the worker for the messages of `url`, or stops. */
type ToWorker = { type: 'listen' | 'leave'; url: string };
/** The worker passes a message of `url` (`''`: the stream opened), or says it cannot open streams. */
type FromWorker = { type: 'data'; url: string; data: string } | { type: 'unsupported'; url: string };

/**
 * The stream of `url` through the events worker: the page joins it with the first listener and leaves with the last,
 * and while it is put away (closed, or kept for Back). Back again, it joins once more and hears `''`, so its consumers
 * read what they missed. When the worker is missing, fails to start or cannot open streams, the page opens its own.
 */
export function createWorkerStream(url: string, env: WorkerStreamEnv): SharedStream {
  const listeners = new Set<(data: string) => void>();
  let port: PortLike | null = null;
  let own: SourceLike | null = null;
  let joined = false;
  let away = false;
  /** The worker cannot hold this stream: the page holds its own from now on. */
  let alone = false;

  const deliver = (data: string): void => {
    for (const listener of [...listeners]) {
      try {
        listener(data);
      } catch {
        // One listener's failure does not keep the message from the others.
      }
    }
  };
  const post = (message: ToWorker): void => port?.postMessage(message);

  const openOwn = (): void => {
    if (own) return;
    own = env.openSource(url);
    own.onopen = () => deliver('');
    own.onmessage = (event) => deliver(event.data);
  };
  const goAlone = (): void => {
    if (alone) return;
    alone = true;
    if (joined) post({ type: 'leave', url });
    joined = false;
    if (listeners.size && !away) openOwn();
  };
  const connected = (): PortLike | null => {
    if (port || alone) return port;
    port = env.connect(goAlone);
    if (!port) {
      alone = true;
      return null;
    }
    port.onmessage = (event) => {
      const message = event.data as FromWorker | null;
      if (!message || typeof message !== 'object' || message.url !== url) return;
      if (message.type === 'unsupported') goAlone();
      else if (message.type === 'data' && typeof message.data === 'string' && joined) deliver(message.data);
    };
    port.start?.();
    return port;
  };
  const join = (): void => {
    if (!connected()) return openOwn();
    post({ type: 'listen', url });
    joined = true;
  };
  const leave = (): void => {
    if (joined) post({ type: 'leave', url });
    joined = false;
    own?.close();
    own = null;
  };

  env.lifecycle?.(
    () => {
      away = true;
      if (joined) leave();
    },
    () => {
      if (!away) return;
      away = false;
      if (!listeners.size || alone) return;
      join();
      deliver('');
    },
  );

  return {
    listen(listener) {
      listeners.add(listener);
      if (listeners.size === 1 && !away) join();
      return () => {
        if (!listeners.delete(listener)) return;
        if (!listeners.size) leave();
      };
    },
  };
}

/** The worker's end of a page's port: the parts of `MessagePort` used here (`close` where the browser has it). */
export interface HubPort {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: unknown): void;
  start?(): void;
  addEventListener?(type: 'close', listener: () => void): void;
}

/**
 * Inside the events worker: one stream per URL for every page that listens to it, opened with the first page and
 * closed when the last one leaves or its port closes. `openSource` null: this worker has no `EventSource`, and the
 * pages are told so.
 */
export function createEventsHub(openSource: ((url: string) => SourceLike) | null): { connect(port: HubPort): void } {
  const streams = new Map<string, { source: SourceLike; ports: Set<HubPort> }>();

  const send = (url: string, data: string): void => {
    const stream = streams.get(url);
    if (!stream) return;
    for (const port of [...stream.ports]) {
      try {
        port.postMessage({ type: 'data', url, data } satisfies FromWorker);
      } catch {
        drop(port);
      }
    }
  };
  const leave = (url: string, port: HubPort): void => {
    const stream = streams.get(url);
    if (!stream?.ports.delete(port) || stream.ports.size) return;
    streams.delete(url);
    stream.source.close();
  };
  const drop = (port: HubPort): void => {
    for (const url of [...streams.keys()]) leave(url, port);
  };
  const listen = (url: string, port: HubPort): void => {
    if (!openSource) {
      port.postMessage({ type: 'unsupported', url } satisfies FromWorker);
      return;
    }
    let stream = streams.get(url);
    if (!stream) {
      const source = openSource(url);
      const opened = { ever: false };
      stream = { source, ports: new Set() };
      streams.set(url, stream);
      // Opened, or opened again after a break: the pages can read what they missed.
      source.onopen = () => {
        opened.ever = true;
        send(url, '');
      };
      source.onmessage = (event) => send(url, event.data);
      // It never opened and gave up (refused by the worker's own CSP, or by the server): the pages open their own
      // rather than hear nothing.
      source.onerror = () => {
        if (opened.ever || source.readyState !== 2 || streams.get(url)?.source !== source) return;
        const ports = streams.get(url)!.ports;
        streams.delete(url);
        source.close();
        for (const each of ports) {
          try {
            each.postMessage({ type: 'unsupported', url } satisfies FromWorker);
          } catch {
            // A page gone meanwhile.
          }
        }
      };
    }
    stream.ports.add(port);
  };

  return {
    connect(port) {
      port.onmessage = (event) => {
        const message = event.data as ToWorker | null;
        if (!message || typeof message !== 'object' || typeof message.url !== 'string') return;
        if (message.type === 'listen') listen(message.url, port);
        else if (message.type === 'leave') leave(message.url, port);
      };
      // A page closed or gone without a word (where the browser says so).
      port.addEventListener?.('close', () => drop(port));
      port.start?.();
    },
  };
}

/** Where the build put the events worker (`vite.config.ts`); not defined outside a built page. */
declare const __OA_EVENTS_WORKER__: string | undefined;

/** The browser's events worker, or `null` where there is no `SharedWorker` (or no built worker to start). */
export function workerEnv(): WorkerStreamEnv | null {
  const script = typeof __OA_EVENTS_WORKER__ === 'string' ? __OA_EVENTS_WORKER__ : null;
  if (!script || typeof SharedWorker === 'undefined' || typeof EventSource === 'undefined') return null;
  return {
    connect(failed) {
      try {
        const worker = new SharedWorker(script, { name: 'open-artifacts.events' });
        worker.onerror = () => failed();
        return worker.port;
      } catch {
        return null;
      }
    },
    openSource: (url) => new EventSource(url) as unknown as SourceLike,
    lifecycle(hide, show) {
      addEventListener('pagehide', hide);
      addEventListener('pageshow', (event) => {
        if ((event as PageTransitionEvent).persisted) show();
      });
    },
  };
}

/** How a page shares its streams: a Web Lock where it has one, else the events worker. */
export type StreamEnv = SharedStreamEnv | WorkerStreamEnv;

/** This page's way to share a stream, or `null` where it has none (each listener then opens its own). */
export function pageStreamEnv(): StreamEnv | null {
  return browserEnv() ?? workerEnv();
}

const streams = new Map<string, SharedStream>();

/** This page's shared stream of `url` (one per URL, whoever asks). */
export function sharedStream(url: string, env: StreamEnv): SharedStream {
  let stream = streams.get(url);
  if (!stream) {
    stream = 'connect' in env ? createWorkerStream(url, env) : createSharedStream(url, env);
    streams.set(url, stream);
  }
  return stream;
}
