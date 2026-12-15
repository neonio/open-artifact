/**
 * The shapes the library page reads: what a host's routes answer with once they have asked the daemon's Library API
 * (shape.ts makes them). No Node or DOM code here, so both a host's server and the page can import it.
 */
import type { ArtifactRole, FolderLimits, FolderMovePreview, FolderMovePreviewSite, FolderView, OwnerStatus } from '@openartifactsai/protocol';

/** Whether version `a` is later than version `b` (`x.y.z`, a prerelease coming before its release). */
export function isNewer(a: string, b: string): boolean {
  const parts = (version: string) => {
    const [core = '', pre] = version.split('+')[0]!.split(/-(.*)/s);
    return { numbers: core.split('.').map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const left = parts(a);
  const right = parts(b);
  for (let i = 0; i < 3; i++) {
    const difference = (left.numbers[i] ?? 0) - (right.numbers[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  if (left.pre === undefined || right.pre === undefined) return left.pre === undefined && right.pre !== undefined;
  return left.pre.localeCompare(right.pre, 'en', { numeric: true }) > 0;
}

/** The latest version among a host's update offers; '' when there is none. */
export const latestOf = (updates: readonly { latest: string }[]): string =>
  updates.reduce((best, u) => (best === '' || isNewer(u.latest, best) ? u.latest : best), '');

/** One site an artifact is shared on, as a list shows it (the daemon's `ShareTargetSummary`). */
export interface PageShare {
  /** Effective access beyond the owner. Null means unconfirmed, absent on older daemons. */
  shared?: boolean | null;
  /** The site's id: `local` (this computer's network), `official` (the built-in site), or the name the person gave it. */
  site: string;
  /** `snapshot` (people see the revision last sent) or `live`. */
  sync: 'snapshot' | 'live';
  /** The link to give people; null when there is none (this network with its links off). */
  url: string | null;
}

/** One artifact as the list route answers with it. */
export interface PageArtifact {
  /** The artifact's id in the library (`open-artifacts://artifact/<id>`): what the routes take. */
  id: string;
  /** The artifact folder. */
  root: string;
  /**
   * The folder of the project it was made for (the daemon's `project`), wherever its own folder is. Empty or left out:
   * none (made on the home page, or by a host that keeps no projects).
   */
  project?: string;
  /** Its type's id (`design`, …). */
  type: string;
  /** Its type's title, for a type the page has no words of its own for. */
  typeTitle: string;
  /** The host's session that owns it; empty when it belongs to another harness, or to none. */
  sessionId: string;
  /** The owner session's agent, as its adapter reports it; null without an owner. */
  ownerStatus: OwnerStatus | null;
  title: string;
  /** When it was last opened, or made when it never was. */
  openedAt: string;
  /** When it was made. */
  createdAt: string;
  /** When a file of the artifact last changed (the daemon's `contentAt`). */
  updatedAt: string;
  pinned: boolean;
  /** Open to the local network. */
  shared: boolean;
  /**
   * Every site it is shared on now ({@link PageShare}), this computer's network among them, in the sites' fixed order;
   * empty when it is shared nowhere. Left out by a host that cannot say (an older daemon, a cloud host): then
   * {@link shared} and {@link webShare} are all there is.
   */
  shares?: PageShare[];
  /**
   * Shared to the web through the share service: its link, and the service's site where every share is managed. Left
   * out or null: not shared there (or a host that cannot).
   */
  webShare?: { url: string; manage: string } | null;
  /** The `updatedAt` its saved thumbnail was taken at; null when it has none. */
  thumbnail: string | null;
  /** Its thumbnail is one the person chose: the host does not take a picture of its page. */
  picked?: boolean;
  /** Its page names a picture for the dark scheme too: `thumbnailUrl(…, 'dark')` gives it. */
  darkThumbnail?: boolean;
  /** What its page says it is (a page's `<meta name="description">`): the search matches it too. */
  description?: string;
  /** Its type is installed: the page can start. */
  openable: boolean;
  /** The Shell's address (`<daemon>/a/<id>`): the link to copy. */
  viewUrl: string;
  /**
   * The library folder it is filed in ({@link PageFolder}); null or left out at the top level, and where the host
   * keeps no folders. One naming a folder the list does not have is at the top level.
   */
  folderId?: string | null;
  /**
   * A site's library only: the person's role on it (`viewer`, `commenter`, `editor`, `owner`). Left out: the person
   * owns it, as on this computer's own library. Renaming takes `editor` or more; deleting and moving take `owner`.
   */
  role?: ArtifactRole;
}

/** One library folder as the folders route answers with it: the daemon's `FolderView` as it is. */
export type PageFolder = FolderView;

/** What the folders route answers: every folder, and the library's limits. */
export interface FolderList {
  folders: PageFolder[];
  limits: FolderLimits;
}

/**
 * A copy made from a link (`PageApi.importLink`): the new artifact, and what the copy leaves out, in the daemon's
 * sentences (its `artifacts.import` answer's `notes`: an upload claude.ai no longer has, a page's capabilities that did
 * not come over). Left out when the copy left nothing out.
 */
export interface ImportedArtifact extends PageArtifact {
  notes?: readonly string[];
}

/** A type a new session can make one of: every installed, runnable type. */
export interface TypeTile {
  id: string;
  title: string;
  description: string;
}

/** What the list route answers. */
export interface ArtifactList {
  artifacts: PageArtifact[];
  types: TypeTile[];
}

/** What the open route answers. */
export interface OpenAnswer {
  /** The Shell's address. */
  url: string;
  sessionId: string;
  title: string;
}

/** What the delete route answers. */
export interface DeleteAnswer {
  /** What the restore route takes to put it back. */
  trash: string;
  /** The folder, which stays where it is. */
  path: string;
}

/**
 * A route's failure with the daemon's error code (`not_found`, `copy_not_allowed`, …) beside its words: what a host
 * throws so the page can say what went wrong in its own words. The page reads `code` off any error ({@link errorCode}),
 * so a host's own error with a string `code` does as well.
 */
export class RouteError extends Error {
  readonly code: string | undefined;
  /**
   * What a `folders.move` refusal carries (`move_preview_required`, `move_preview_stale`): who would gain or lose access
   * by the move (a site's library), or the sites it publishes to or takes off (this computer's). A host passes the error body's `preview` on as it is ({@link errorPreview} reads it).
   */
  readonly preview: FolderMovePreview | undefined;
  /** The host's HTTP status, when the request went over HTTP. */
  readonly status: number | undefined;
  constructor(message: string, code?: string, details?: { preview?: unknown; status?: number }) {
    super(message);
    this.name = 'RouteError';
    this.code = code || undefined;
    this.status = details?.status;
    this.preview = movePreview(details?.preview);
  }
}

/** The error code a failure carries (a string `code` on it); '' when it has none. */
export function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : '';
}

const count = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
const side = (value: unknown): { people: number; link: boolean } => {
  const v = (value ?? {}) as { people?: unknown; link?: unknown };
  return { people: count(v.people), link: v.link === true };
};
const nameOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** The sites of a preview of this computer's library ({@link FolderMovePreview.sites}), those that are not one left out. */
function previewSites(value: unknown): FolderMovePreviewSite[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const sites: FolderMovePreviewSite[] = [];
  for (const one of value as Array<Record<string, unknown> | null>) {
    if (!one || typeof one !== 'object' || typeof one.site !== 'string' || !one.site) continue;
    sites.push({
      site: one.site,
      name: typeof one.name === 'string' && one.name ? one.name : one.site,
      url: typeof one.url === 'string' ? one.url : '',
      ...(one.leaves === true ? { leaves: true as const } : {}),
    });
  }
  return sites;
}

/** A move preview as the page reads one ({@link FolderMovePreview}), or undefined when `value` is not one (no `digest`). */
export function movePreview(value: unknown): FolderMovePreview | undefined {
  const v = value as Partial<Record<keyof FolderMovePreview, unknown>> | null | undefined;
  if (!v || typeof v !== 'object' || typeof v.digest !== 'string' || !v.digest) return undefined;
  const sites = previewSites(v.sites);
  return { gains: side(v.gains), loses: side(v.loses), from: nameOrNull(v.from), to: nameOrNull(v.to), digest: v.digest, ...(sites ? { sites } : {}) };
}

/** The move preview a failure carries (a `preview` on it, {@link RouteError.preview}); undefined when it has none. */
export function errorPreview(error: unknown): FolderMovePreview | undefined {
  return movePreview((error as { preview?: unknown } | null)?.preview);
}
