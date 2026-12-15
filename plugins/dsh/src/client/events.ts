/** The desktop app's own updater, separate from the plugin updates on the Artifacts page. */
interface UpdateState {
  phase: string;
}

interface DesktopUpdates {
  status(): Promise<UpdateState>;
  subscribe(listener: (state: UpdateState) => void): () => void;
}

/**
 * DSH waits for admitted HTTP requests to finish before installing a desktop update. Close the event source (including
 * its automatic retries) for that whole phase. A cancelled or failed install leaves the same window running.
 */
export function followEvents(url: string, bind: (source: EventSource, resumed: boolean) => void): () => void {
  let source: EventSource | undefined;
  let paused = false;
  let stopped = false;
  const sync = (state?: UpdateState) => {
    if (stopped) return;
    if (state?.phase === 'installing') {
      paused = true;
      source?.close();
      source = undefined;
    } else if (!source) {
      source = new EventSource(url);
      bind(source, paused);
      paused = false;
    }
  };

  const desktop = (globalThis as { dshDesktop?: { protocolVersion?: number; updates?: DesktopUpdates } }).dshDesktop;
  const updates = desktop?.protocolVersion === 1 ? desktop.updates : undefined;
  let unsubscribe: (() => void) | undefined;
  if (typeof updates?.subscribe === 'function') {
    // A page can mount during installation. Subscribe first so a late snapshot cannot undo a newer notification.
    let notified = false;
    const initial = (state?: UpdateState) => {
      if (!notified) sync(state);
    };
    try {
      unsubscribe = updates.subscribe((state) => {
        notified = true;
        sync(state);
      });
      void updates.status().then(initial, () => initial());
    } catch {
      initial();
    }
  } else {
    sync();
  }

  return () => {
    stopped = true;
    unsubscribe?.();
    source?.close();
  };
}
