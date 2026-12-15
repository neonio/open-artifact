/**
 * Pages in OpenCode Desktop, the server part: the daemon's `host.open` (the agent's `Artifact {action: "open"}`, and the
 * daemon's own opening after the first write) becomes the RPC event `open`, which the GUI part (`gui.ts`) receives in
 * every Desktop window. The window that has the session's tab shows the page in that session's side browser and answers
 * `opened`; the others leave it. With no answer in {@link OPEN_WAIT_MS}, the answer is not opened and the daemon falls
 * back to the computer's browser, as its profile says (`open: "browser"`).
 *
 * A window says hello (`state`) when it starts and every minute. While no window has said one for a while (the
 * command line or the terminal UI only, or Desktop closed), nothing is sent and the answer is not opened at once, so
 * the browser opens without a wait.
 *
 * OpenCode registers an RPC per location (folder): each instance of the plugin registers its own, and the waits are
 * the process's (the hub's), so an answer through any location counts.
 */
import { randomUUID } from 'node:crypto';
import { readDaemon } from '@openartifactsai/harness-kit';
import { OPEN_RPC, type OpenedInput, type OpenedOutput, type OpenEvent, type OpenState, type OpenStateInput } from './gui-rpc.ts';
import type { OpenCodeContext, OpenCodeRpcRegistration } from './opencode.ts';

/** How long a window has to show a page (as DeepSeek Harness's browser half has). */
export const OPEN_WAIT_MS = 8_000;
/** How long a window's hello counts: windows say one every minute (`gui.ts`). */
export const WINDOW_SEEN_MS = 3 * 60_000;
/** Sets {@link OPEN_WAIT_MS} (milliseconds), for tests. */
export const OPEN_WAIT_ENV = 'OPENCODE_OPEN_ARTIFACTS_OPEN_WAIT_MS';

/** The wait {@link OPEN_WAIT_ENV} sets, or `undefined`. */
export function openWaitFromEnv(env: NodeJS.ProcessEnv = process.env): number | undefined {
  const ms = Number(env[OPEN_WAIT_ENV]);
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

/** A page to show for a session. */
export interface PageRequest {
  session: string;
  url: string;
  title: string;
}

/** The `open` requests waiting for a window's answer, and when a window last said hello. */
export class PageOpens {
  private readonly waits = new Map<string, (opened: boolean) => void>();
  private seenAt = Number.NEGATIVE_INFINITY;
  private closed = false;
  /** How long a window has to answer. */
  readonly waitMs: number;
  /** How long a window's hello counts. */
  readonly seenMs: number;
  private readonly now: () => number;

  constructor(waitMs: number = OPEN_WAIT_MS, seenMs: number = WINDOW_SEEN_MS, now: () => number = Date.now) {
    this.waitMs = waitMs;
    this.seenMs = seenMs;
    this.now = now;
  }

  /** A window said hello. */
  seen(): void {
    this.seenAt = this.now();
  }

  /** Whether a window said hello lately. */
  get windows(): boolean {
    return this.now() - this.seenAt < this.seenMs;
  }

  /** How many requests wait for an answer. */
  get size(): number {
    return this.waits.size;
  }

  /**
   * Sends the request to the windows (`emit`) and waits for one to answer: true once one showed it, false when one
   * could not, or none answered in time; false at once while no window is there.
   */
  open(request: PageRequest, emit: (event: OpenEvent) => Promise<unknown> | unknown): Promise<boolean> {
    if (this.closed || !this.windows) return Promise.resolve(false);
    const id = randomUUID();
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => done(false), this.waitMs);
      (timer as { unref?: () => void }).unref?.();
      const done = (opened: boolean) => {
        if (this.waits.get(id) !== done) return;
        clearTimeout(timer);
        this.waits.delete(id);
        resolve(opened);
      };
      this.waits.set(id, done);
      try {
        void Promise.resolve(emit({ id, ...request })).catch(() => done(false));
      } catch {
        done(false);
      }
    });
  }

  /** A window's answer to the request `id`; false when nothing waits for it (answered already, or too late). */
  answer(id: string, opened = true): boolean {
    const done = this.waits.get(id);
    if (!done) return false;
    done(opened);
    return true;
  }

  /** Answers every request not opened, and sends nothing more. */
  close(): void {
    this.closed = true;
    for (const done of [...this.waits.values()]) done(false);
  }
}

/** The daemon's origin and library page, `''` while no daemon runs. */
export async function daemonPages(home?: string): Promise<OpenState> {
  const state = await readDaemon(home).catch(() => null);
  if (!state?.url) return { origin: '', libraryUrl: '' };
  try {
    const origin = new URL(state.url).origin;
    return { origin, libraryUrl: `${origin}/` };
  } catch {
    return { origin: '', libraryUrl: '' };
  }
}

/** What a location's RPC does: the hub answers both methods. */
export interface OpenRpcHandlers {
  state(input: OpenStateInput): Promise<OpenState>;
  opened(input: OpenedInput): OpenedOutput;
}

/** One location's registration of the RPC. */
export interface OpenRpc {
  /** Sends the `open` event (to every window: OpenCode's clients get every location's events). */
  emit(event: OpenEvent): Promise<void>;
  dispose(): Promise<void>;
}

/** Where `Rpc.define` comes from: OpenCode gives its plugins `@opencode/plugin/*`. Not a dependency of this package. */
const RPC_MODULE = '@opencode/plugin/rpc';

/** `Rpc.define` of OpenCode, which checks a definition; the definition as it is where the module is not there. */
async function definition(): Promise<typeof OPEN_RPC> {
  try {
    const module = (await import(RPC_MODULE)) as { Rpc?: { define?: (d: typeof OPEN_RPC) => typeof OPEN_RPC } };
    if (typeof module?.Rpc?.define === 'function') return module.Rpc.define(OPEN_RPC);
  } catch {
    // not in OpenCode (a test), or an OpenCode without it: the definition is plain data
  }
  return OPEN_RPC;
}

/**
 * Registers the RPC for one location; `null` when this OpenCode has no plugin RPC (`ctx.rpc`) or the registration
 * failed: its windows then get no `open`, and pages open in the computer's browser.
 */
export async function registerOpenRpc(ctx: OpenCodeContext, handlers: OpenRpcHandlers, log: (line: string) => void): Promise<OpenRpc | null> {
  if (typeof ctx.rpc?.register !== 'function') return null;
  let registration: OpenCodeRpcRegistration;
  try {
    registration = await ctx.rpc.register(await definition(), {
      state: async (input: unknown) => handlers.state({ start: objectOf(input).start === true }),
      opened: async (input: unknown) => {
        const { id, opened } = objectOf(input);
        return typeof id === 'string' && id ? handlers.opened({ id, ...(opened === false ? { opened: false } : {}) }) : { ok: false };
      },
    });
  } catch (error) {
    log(`open-artifacts rpc: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
  return {
    emit: (event) => registration.events.emit('open', { ...event }),
    dispose: () => registration.dispose(),
  };
}

const objectOf = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {});
