import type { FrameDatabase } from './page-db.ts';
import type { FrameServices } from './page-services.ts';
import type { FrameComments } from './page-comments.ts';
import type { SampleFunction } from '@openartifactsai/protocol/sample';

/** Namespaces the page host can supply. Each viewer's grants determine availability. */
export interface PageCapabilities extends FrameServices {
  db: FrameDatabase;
  comments: FrameComments;
  /** Asks a model, the person's choice of source (the `sample` declaration): a function, with `json` and `limits`. */
  sample: SampleFunction;
  /** What the page keeps across a reload after its files change, and how it takes a change in place. */
  hot: PageHot;
}

/** How the state a view handed over came through: `ok`, or why there is none. */
export type PageHotHandoff = 'ok' | 'empty' | 'snapshot_error' | 'snapshot_timeout' | 'unclonable' | 'oversize' | 'unavailable';

/** The view this one replaced, after a reload for a change of the artifact's files. */
export interface PageHotOrigin {
  /** The version the replaced view showed. */
  readonly ver: string;
  readonly handoff: PageHotHandoff;
  /** A short reason the replaced view gave for the reload (`hot.restart({ note })`). */
  readonly note?: string;
}

export interface PageHotRestart {
  /** Lowercase letters, digits and `._:-`, at most 64. */
  note?: string;
  /** `hard-reload`: start fresh, with nothing handed over. */
  required?: 'hard-reload';
}

/** A change of the artifact's files, offered to a page that registered `hot.accept`. */
export interface PageHotUpdate {
  readonly from: { readonly ver: string };
  readonly to: { readonly ver: string };
  /** The files that changed, relative to the artifact's root, or null when not known. */
  readonly changed: readonly string[] | null;
  /** The page took the change itself: it stays, and its relative URLs now load the new version's files. */
  adopt(): void;
  /** Keep this view as it is for now; call `hot.restart()` when it is a good time to reload. */
  defer(): void;
  /** Reload now (the default when the handler decides nothing). */
  restart(options?: PageHotRestart): void;
}

export interface PageHot {
  /** The plain JSON the replaced view's `snapshot` returned, or `{}` on a fresh load. */
  readonly data: unknown;
  /** The view this one replaced, or null on a fresh load. */
  readonly from: PageHotOrigin | null;
  /** How many reloads in this tab handed state over (0 on a fresh load). */
  readonly gen: number;
  /** Aborted when this view is about to be replaced. */
  readonly signal: AbortSignal;
  /** Registers what to hand over: plain JSON, at most 256 KB, returned or resolved within `timeoutMs`. */
  snapshot(take: (options: { readonly timeoutMs: number }) => unknown): void;
  /** Runs `start` once with `data`; an async `start` holds the view back until it settles. */
  ready(start: (data: unknown) => unknown): void;
  /** Lets the page decide what a change of its files does, through the update's `adopt`, `defer` or `restart`. */
  accept(handle: (update: PageHotUpdate) => unknown): void;
  /** Reloads the page, handing its snapshot over unless `required` is `hard-reload`. */
  restart(options?: PageHotRestart): void;
}

/** Unknown names have no statically known operations. */
export type PageNamespace<Name extends string> =
  Name extends keyof PageCapabilities ? Namespaced<PageCapabilities[Name]> : Readonly<Record<string, unknown>>;

/** A namespace object is read-only; a callable one (`sample`) stays callable. */
type Namespaced<T> = T extends (...args: never[]) => unknown ? T : Readonly<T>;

type WaitingMember<Member> =
  Member extends (...args: infer Args) => infer Result
    ? Result extends (() => void) ? (...args: [...Args, onError?: (reason: unknown) => void]) => Result
      : Result extends Promise<unknown> ? Member : (...args: Args) => Promise<Awaited<Result>>
    : unknown;

type WaitingNamespace<Name extends string> = {
  readonly [Key in keyof PageNamespace<Name>]: WaitingMember<PageNamespace<Name>[Key]>;
};

/** A granted reference has synchronous builders. Before the grant, ordinary calls queue
 * and listeners return a cancellation function immediately. The same reference is updated in place. */
export type PageReference<Name extends string> =
  | (PageNamespace<Name> & { readonly available: true })
  | (WaitingNamespace<Name> & { readonly available: false });

export interface PageImportOptions { contract?: string }

/** The injected page API exposes initial grants directly and resolves missing grants to null. */
export type FramePageRuntime = Readonly<Partial<PageCapabilities>> & {
  readonly contract: string;
  readonly hot: Readonly<PageCapabilities['hot']>;
  use<Name extends string>(name: Name): Promise<PageNamespace<Name> | null>;
};

export type * from './page-db.ts';
export type * from './page-comments.ts';
export type * from './page-services.ts';
