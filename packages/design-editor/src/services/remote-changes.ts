/** Someone else's write to the project (the agent, another tab) reached this page: listeners hear of it. */

const listeners = new Set<() => void>();

export function subscribeRemoteChanges(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function noteRemoteChange(): void {
  for (const listener of listeners) listener();
}
