/**
 * The events worker: a `SharedWorker` that holds the daemon's event stream for every page of the origin that has no
 * Web Locks (a site over plain http on a LAN address), so they share one of the browser's six connections to it
 * (shared-events.ts). Built on its own as a classic script (`vite.config.ts`, `eventsWorker`).
 */
import { createEventsHub, type HubPort, type SourceLike } from './shared-events.ts';

const scope = globalThis as unknown as {
  onconnect: ((event: MessageEvent) => void) | null;
  EventSource?: new (url: string) => SourceLike;
};
const Source = typeof scope.EventSource === 'function' ? scope.EventSource : null;
const hub = createEventsHub(Source ? (url) => new Source(url) : null);
scope.onconnect = (event) => {
  for (const port of event.ports) hub.connect(port as unknown as HubPort);
};
