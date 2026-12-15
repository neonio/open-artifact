/**
 * Page-side Shell broker lifecycle tests: grant timer cleanup, AbortSignal
 * listener cleanup on settled/rewired calls, and retryable `room.self()`.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createShellProvider } from '../src/broker.ts';
import { validByteLimit, type ArtifactCapability, type AssetsCapability, type McpCapability, type RoomCapability } from '../src/capabilities.ts';
import type { CapabilityProvider } from '../src/client.ts';

function withFakeWindow<T>(fn: (env: {
  posted: { openArtifacts: string; id?: string; cap?: string; method?: string; args?: unknown[]; gen?: number }[];
  answer: (data: unknown) => void;
  provider: CapabilityProvider;
}) => Promise<T>, wantTimeoutMs = 1000): Promise<T> {
  const posted: { openArtifacts: string; id?: string; cap?: string; method?: string; args?: unknown[]; gen?: number }[] = [];
  const handlers: ((event: MessageEvent) => void)[] = [];
  const parent = { postMessage: (message: (typeof posted)[number]) => posted.push(message) } as unknown as Window;
  const realWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const realLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { value: { href: 'http://127.0.0.1:9/a/b/index.html' }, configurable: true });
  Object.defineProperty(globalThis, 'window', {
    value: { parent, addEventListener: (_: string, h: (event: MessageEvent) => void) => handlers.push(h) },
    configurable: true,
  });
  const provider = createShellProvider({ origin: 'http://shell.test', target: parent, fallback: { get: () => null }, wantTimeoutMs });
  const answer = (data: unknown): void => {
    for (const h of handlers) h({ source: parent, origin: 'http://shell.test', data } as MessageEvent);
  };
  return fn({ posted, answer, provider }).finally(() => {
    if (realWindow) Object.defineProperty(globalThis, 'window', realWindow);
    else delete (globalThis as { window?: unknown }).window;
    if (realLocation) Object.defineProperty(globalThis, 'location', realLocation);
    else delete (globalThis as { location?: unknown }).location;
  });
}

test('want clears its timeout once cap_grant arrives', async () => {
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const active = new Set<ReturnType<typeof setTimeout>>();
  globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
    const id = realSetTimeout(...args);
    active.add(id);
    return id;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
    active.delete(id);
    realClearTimeout(id);
  }) as typeof clearTimeout;

  try {
    await withFakeWindow(async ({ answer, provider }) => {
      const pending = provider.get('room');
      assert.equal(active.size, 1);
      answer({ openArtifacts: 'cap_grant', cap: 'room', ok: true, gen: 0 });
      const room = await pending;
      assert.ok(room);
      assert.equal(active.size, 0);
    }, 60_000);
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    for (const id of active) realClearTimeout(id);
  }
});

test('broker removes AbortSignal listeners when calls resolve or are rewired', async () => {
  await withFakeWindow(async ({ posted, answer, provider }) => {
    const pending = provider.get('mcp') as Promise<McpCapability | null>;
    answer({ openArtifacts: 'cap_grant', cap: 'mcp', ok: true, gen: 1 });
    const mcp = (await pending)!;

    const controller = new AbortController();
    const signal = controller.signal;
    let added = 0;
    let removed = 0;
    const origAdd = signal.addEventListener.bind(signal);
    const origRemove = signal.removeEventListener.bind(signal);
    signal.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      if (type === 'abort') added += 1;
      return origAdd(type, listener, options);
    }) as typeof signal.addEventListener;
    signal.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
      if (type === 'abort') removed += 1;
      return origRemove(type, listener, options);
    }) as typeof signal.removeEventListener;

    // 1. Settled via cap_r
    const first = mcp.callTool('files', 'read', {}, { signal });
    const firstMsg = posted.filter((m) => m.openArtifacts === 'cap')[0]!;
    answer({ openArtifacts: 'cap_r', id: firstMsg.id, result: { content: [] } });
    await first;
    assert.equal(added, 1);
    assert.equal(removed, 1);

    // 2. Cut via cap_rewired
    const second = mcp.callTool('files', 'read', {}, { signal });
    answer({ openArtifacts: 'cap_rewired', gen: 2 });
    await assert.rejects(second);
    assert.equal(added, 2);
    assert.equal(removed, 2);
  });
});

test('room.self retries after a failed attempt and caches once resolved', async () => {
  await withFakeWindow(async ({ posted, answer, provider }) => {
    const pending = provider.get('room') as Promise<RoomCapability | null>;
    answer({ openArtifacts: 'cap_grant', cap: 'room', ok: true, gen: 1 });
    const room = (await pending)!;

    // First call cut by cap_rewired.
    const failed = room.self();
    answer({ openArtifacts: 'cap_rewired', gen: 2 });
    await assert.rejects(failed);

    // Subsequent call retries on the new generation and caches its resolved id.
    const retried = room.self();
    const calls = posted.filter((m) => m.openArtifacts === 'cap' && m.method === 'self');
    assert.equal(calls.length, 2);
    assert.equal(calls[1]!.gen, 2);
    answer({ openArtifacts: 'cap_r', id: calls[1]!.id, result: 'peer-42' });
    assert.equal(await retried, 'peer-42');
    assert.equal(await room.self(), 'peer-42');
    assert.equal(posted.filter((m) => m.openArtifacts === 'cap' && m.method === 'self').length, 2);
  });
});

test('assets carries the upload limit the Shell grants with it', async () => {
  await withFakeWindow(async ({ answer, provider }) => {
    const pending = provider.get('assets') as Promise<AssetsCapability | null>;
    answer({ openArtifacts: 'cap_grant', cap: 'assets', ok: true, gen: 0, config: { maxBytes: 200 * 1024 * 1024 } });
    assert.equal((await pending)?.maxBytes, 200 * 1024 * 1024);
  });
  await withFakeWindow(async ({ answer, provider }) => {
    const pending = provider.get('assets') as Promise<AssetsCapability | null>;
    answer({ openArtifacts: 'cap_grant', cap: 'assets', ok: true, gen: 0, config: { maxBytes: -1 } });
    assert.equal((await pending)?.maxBytes, undefined, 'a limit that is no positive whole number is left out');
  });
});

test('artifact has info only when the Shell grants it with it, and carries it as a call', async () => {
  await withFakeWindow(async ({ posted, answer, provider }) => {
    const pending = provider.get('artifact') as Promise<ArtifactCapability | null>;
    answer({ openArtifacts: 'cap_grant', cap: 'artifact', ok: true, gen: 0, config: { id: 'art_canvas0001', info: true } });
    const artifact = (await pending)!;
    const asked = artifact.info!(['open-artifacts://artifact/art_deck000001']);
    const call = posted.find((m) => m.openArtifacts === 'cap' && m.method === 'info')!;
    assert.deepEqual(call.args, [['open-artifacts://artifact/art_deck000001']]);
    answer({ openArtifacts: 'cap_r', id: call.id, result: { 'open-artifacts://artifact/art_deck000001': { title: 'Deck', type: 'slides' } } });
    assert.equal((await asked)['open-artifacts://artifact/art_deck000001']?.title, 'Deck');
  });
  await withFakeWindow(async ({ answer, provider }) => {
    const pending = provider.get('artifact') as Promise<ArtifactCapability | null>;
    answer({ openArtifacts: 'cap_grant', cap: 'artifact', ok: true, gen: 0, config: { id: 'art_canvas0001' } });
    assert.equal((await pending)?.info, undefined);
  });
});

test('validByteLimit takes positive whole numbers only', () => {
  assert.deepEqual([1, 200 * 1024 * 1024, 0, -5, 1.5, Number.NaN, '20', undefined].map(validByteLimit), [true, true, false, false, false, false, false, false]);
});
