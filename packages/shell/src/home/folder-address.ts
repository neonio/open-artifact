/**
 * The library folder on screen, kept in the page's address: the daemon's own page names it in the hash
 * (`#folder/<id>`, library/page.ts), a site's home page in the path (`/f/<id>?list`). Both keep the page's store and the
 * address in step the same way ({@link syncFolderAddress}); only how an address names a folder differs
 * ({@link FolderAddress}). Nothing here touches the DOM when imported, so the tests run it in Node.
 */
import { FOLDER_ID, shellPath } from '@openartifactsai/protocol';

interface FolderState {
  folder: string | null;
  folders?: readonly { id: string; home?: string | null }[];
}

/** The part of the page's store {@link syncFolderAddress} keeps in step (`@openartifactsai/library-page`'s). */
export interface FolderStore {
  getState(): Required<FolderState> & { settings: string | null; openFolder(id: string | null): void };
  subscribe(listener: (state: FolderState, previous: FolderState) => void): () => void;
}

/** The page's address as far as the folder on screen goes. */
export interface FolderAddress {
  /** The folder the address names (null: the library's top level); undefined: an address that is not the library's, left alone. */
  read(): string | null | undefined;
  /** Adds a history entry at the folder (null: the top level). */
  push(folder: string | null): void;
  /** Changes this entry to the folder (null: the top level). */
  replace(folder: string | null): void;
  /** The folder gained a home page while the list was showing: keep this entry on the list. */
  keepList?(folder: string): void;
  /** Calls `changed` when the address moves without the page (Back, Forward, a typed or linked address); returns a stop. */
  listen(changed: () => void): () => void;
}

/**
 * Keeps the folder on screen and the address in step, both ways: an address that names a folder opens that folder's
 * page, and opening a folder (or going back to the top level) adds a history entry, so the browser's Back returns to
 * where the person was. A folder that is gone gives way to where the page went in the same entry. While the settings
 * are on screen, and on an address that is not the library's, nothing is done. Returns a stop.
 */
export function syncFolderAddress(store: FolderStore, address: FolderAddress): () => void {
  let applying = false;
  const toAddress = () => {
    if (applying) return;
    const { folder, settings, folders } = store.getState();
    if (settings !== null) return;
    const shown = address.read();
    if (shown === undefined) return;
    if (shown === folder) {
      if (folder && address.keepList && folders.some((f) => f.id === folder && f.home)) address.keepList(folder);
      return;
    }
    // The folder the address names is gone: this entry shows where the page went instead.
    if (shown !== null && !folders.some((f) => f.id === shown)) address.replace(folder);
    else address.push(folder);
  };
  const fromAddress = () => {
    const asked = address.read();
    if (asked === undefined || asked === store.getState().folder) return;
    applying = true;
    try {
      store.getState().openFolder(asked);
    } finally {
      applying = false;
    }
    toAddress();
  };
  const unsubscribe = store.subscribe((state, previous) => {
    if (state.folder !== previous.folder || (address.keepList && state.folders !== previous.folders)) toAddress();
  });
  const unlisten = address.listen(fromAddress);
  fromAddress();
  return () => {
    unsubscribe();
    unlisten();
  };
}

const FOLDER_PATH = /^\/f\/([^/?#]+)\/?$/;

/** The folder a site's path names (`/f/<id>`), null for the home page (`/`), undefined for any other path. */
export function folderOfPath(pathname: string): string | null | undefined {
  if (pathname === '/' || pathname === '') return null;
  const match = FOLDER_PATH.exec(pathname);
  if (!match) return undefined;
  try {
    return decodeURIComponent(match[1]!) || undefined;
  } catch {
    return undefined;
  }
}

/** A site's path for a folder's page (`/f/<id>`), or the home page (`/`) for the top level. */
export const pathOfFolder = (id: string | null): string => (id === null ? '/' : `/f/${encodeURIComponent(id)}`);

/** The list is explicit on a site: the folder's plain link may open its home page instead. */
export function folderListHref(folder: string | null, site: boolean): string {
  if (!folder) return '/';
  return site ? `${pathOfFolder(folder)}?list` : `/#folder/${encodeURIComponent(folder)}`;
}

/**
 * A site's address as {@link FolderAddress}: the path (`/` and `/f/<id>`), with entries in `history`. A new entry drops
 * the hash (a home page tab's, `#trash`) and keeps nothing else of the address before it.
 */
export function pathFolderAddress(win: Pick<Window, 'location' | 'history' | 'addEventListener' | 'removeEventListener'>): FolderAddress {
  return {
    read: () => folderOfPath(win.location.pathname),
    push: (folder) => win.history.pushState(null, '', folderListHref(folder, true)),
    replace: (folder) => win.history.replaceState(win.history.state, '', folderListHref(folder, true)),
    keepList(folder) {
      if (!new URLSearchParams(win.location.search).has('list')) win.history.replaceState(win.history.state, '', folderListHref(folder, true));
    },
    listen: (changed) => {
      win.addEventListener('popstate', changed);
      return () => win.removeEventListener('popstate', changed);
    },
  };
}

/** Only a reading view (including a folder's home) returns to a folder. A standalone artifact link never does. */
export function readingFolder(pathname: string, artifact: string): string | null {
  const match = /^\/f\/([^/]+)(?:\/([^/]+))?\/?$/.exec(pathname);
  if (!match || !FOLDER_ID.test(match[1]!)) return null;
  return !match[2] || match[2] === artifact ? match[1]! : null;
}

function rememberOpening(history: History, artifact: string, folder: string, url?: string): void {
  history.replaceState({ ...history.state, openArtifactsFrom: { artifact, folder } }, '', url);
}

/** Moving a page can invalidate its reading address. Keep the same artifact on reload and the same list on Close. */
export function keepReadingArtifact(win: Pick<Window, 'location' | 'history'>, artifact: string, stillInside: boolean): void {
  const { pathname, search, hash } = win.location;
  const folder = readingFolder(pathname, artifact);
  if (!folder || (stillInside && !folderOfPath(pathname))) return;
  // A home page moved deeper in the tree still has a reading address, but the plain folder link may show another page.
  const path = stillInside ? `${pathOfFolder(folder)}/${encodeURIComponent(artifact)}` : shellPath(artifact);
  rememberOpening(win.history, artifact, folder, path + search + hash);
}

// This computer's Shell has one address wherever it was opened. Hand the source to that navigation alone, then
// keep it on that history entry over reload and Back. No folder or return address goes into the artifact's link.
const OPENING = 'open-artifacts.opening';
type Opening = { artifact: string; folder: string; time: number };

export function noteOpening(win: Pick<Window, 'sessionStorage'>, artifact: string, folder?: string): void {
  try {
    if (folder && FOLDER_ID.test(folder)) win.sessionStorage.setItem(OPENING, JSON.stringify({ artifact, folder, time: Date.now() }));
    else win.sessionStorage.removeItem(OPENING);
  } catch {
    // The browser may not allow storage. Close still goes to the library.
  }
}

export function takeOpening(win: Pick<Window, 'sessionStorage' | 'history'>, artifact: string): void {
  try {
    const raw = win.sessionStorage.getItem(OPENING);
    if (!raw) return;
    win.sessionStorage.removeItem(OPENING);
    const item = JSON.parse(raw) as Opening;
    if (!Number.isFinite(item.time)) return;
    const age = Date.now() - item.time;
    if (item.artifact !== artifact || typeof item.folder !== 'string' || !FOLDER_ID.test(item.folder) || !(age >= 0 && age < 60_000)) return;
    rememberOpening(win.history, artifact, item.folder);
  } catch {
    // A bad entry, blocked storage, or a browser without history state.
  }
}

export function openingFolder(history: Pick<History, 'state'>, artifact: string): string | null {
  const item = history.state?.openArtifactsFrom;
  return item?.artifact === artifact && typeof item.folder === 'string' && FOLDER_ID.test(item.folder) ? item.folder : null;
}
