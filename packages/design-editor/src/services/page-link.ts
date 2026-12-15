/**
 * Pages in the address bar for the Design editor: the store-free mechanics
 * are @openartifactsai/editor-kit's page-link.ts (`syncPageHistory`, `pageLink`); this wires them to
 * the view and document stores. Readable links (`#artboard-<name>` and the
 * like, lib/place-link.ts) are opened here and then shown as `#page=`.
 */

import { uiText } from '../i18n/locale.ts';
import { pageOf } from '@openartifactsai/design-core';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { hashForPage, pageFromHash, syncPageHistory, writeClipboardText } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { artboardFragment, namesMissingArtboard, placeFromHash } from '../lib/place-link.ts';
import { pendingFit, zoomToBoards } from './viewport.ts';
import { openScreen } from './prototype.ts';
import { maybeSession } from './session.ts';
import { elementGroupsOf, selectedBoardsOf, selectedNotesOf } from '../lib/selection.ts';

const exists = (page: string): boolean => useDocument.getState().canvas.pages.some((p) => p.id === page);

/** The page named in the address when it exists on the canvas. */
export function pageInAddress(): string | null {
  const page = pageFromHash(location.hash);
  return page && exists(page) ? page : null;
}

/**
 * Opens the readable place link in the address, if there is one: its page,
 * and the artboard selected (or playing) and in view. Returns whether it did.
 * A link to an artboard that is not on the canvas says so.
 */
export function openPlaceInAddress(): boolean {
  const { canvas } = useDocument.getState();
  const place = placeFromHash(location.hash, canvas);
  if (!place) {
    if (namesMissingArtboard(location.hash, canvas)) toast.add({ title: uiText('Couldn\u2019t find that artboard. It may have been deleted.') });
    return false;
  }
  const view = useView.getState();
  const page = place.kind === 'page' ? place.page : pageOf(canvas, canvas.boards[place.path]!);
  try {
    history.replaceState(history.state, '', `${location.pathname}${location.search}${hashForPage('', page)}`);
  } catch {
    // Sandboxed frames may refuse history changes.
  }
  if (place.kind === 'play') {
    const entry = canvas.boards[place.path]!;
    // An interactive artboard plays as a screen of Prototype view.
    if (entry.is_interactive === true && !entry.frameless) {
      openScreen(place.path);
      return true;
    }
  }
  if (view.mode === 'focused') view.focus(null);
  view.setPage(page);
  if (place.kind === 'page') return true;
  if (place.kind === 'play') view.play(place.path);
  else view.select({ kind: 'objects', boards: [place.path], notes: [] });
  if (pendingFit.current) pendingFit.boards = [place.path];
  else zoomToBoards([place.path]);
  return true;
}

let started = false;

/** Keeps the address in step with the page shown. Call after the launch page is set. */
export function startPageHistory(): void {
  if (started) return;
  started = true;
  syncPageHistory({
    current: () => useView.getState().page,
    show: (page) => useView.getState().setPage(page),
    exists,
    fallback: () => useDocument.getState().canvas.pages[0]?.id ?? null,
    subscribe: (listener) => useView.subscribe((state, prev) => state.page !== prev.page && listener(state.page)),
  });
  window.addEventListener('hashchange', () => {
    openPlaceInAddress();
  });
}

/** The page a link can point at: the one in view, when the canvas has pages. */
export function linkablePage(): string | null {
  const page = useView.getState().page;
  return page && exists(page) ? page : null;
}

export const PAGE_LINK_COPIED = uiText('Link copied.');
export const PAGE_LINK_FAILED = uiText('The link couldn\u2019t be copied. Try again.');
export const ARTBOARD_LINK_ONE = uiText('Select just one artboard to copy a link to it.');

/**
 * Copies a link to a place on the canvas (`#page-…`, `#artboard-…`, `#play-…`): in the Shell, the Shell copies the
 * link it gives out for this canvas (and says so); elsewhere, this page's address with the place.
 */
async function copyPlaceLink(hash: string): Promise<void> {
  const shell = maybeSession()?.shell ?? null;
  if (shell?.artifactId) {
    shell.copyDesignPlaceLink(hash);
    return;
  }
  try {
    await writeClipboardText(`${location.origin}${location.pathname}${location.search}${hash}`, shell);
    toast.add({ title: PAGE_LINK_COPIED });
  } catch {
    toast.add({ title: PAGE_LINK_FAILED });
  }
}

/** Copies a link to a page (the one in view unless named). */
export async function copyPageLink(named?: string): Promise<void> {
  const page = named !== undefined && exists(named) ? named : linkablePage();
  if (page) await copyPlaceLink(`#page-${encodeURIComponent(page)}`);
}

/** Copies a link to an artboard: opening it shows the artboard selected, or playing when `play`. */
export async function copyArtboardLink(path: string, play = false): Promise<void> {
  const { canvas } = useDocument.getState();
  if (canvas.boards[path]) await copyPlaceLink(artboardFragment(path, canvas, play ? 'play' : 'artboard'));
}

/**
 * The artboard a link copied now points at: the focused one, else the one artboard the selection is in (selected
 * itself or by its elements, with no notes). `null` when none.
 */
export function currentArtboard(): { path: string; play: boolean } | null {
  const view = useView.getState();
  if (view.mode === 'focused' && view.focused) return { path: view.focused, play: view.playing === view.focused };
  const { selection } = view;
  if (selectedNotesOf(selection).length) return null;
  const files = new Set([...selectedBoardsOf(selection), ...elementGroupsOf(selection).map((group) => group.board)]);
  return files.size === 1 ? { path: [...files][0]!, play: false } : null;
}

/** ⌥⌘L: copies a link to where you are, the artboard you are on (see {@link currentArtboard}) or else the page. */
export async function copyCurrentPlaceLink(): Promise<void> {
  const board = currentArtboard();
  if (board && useDocument.getState().canvas.boards[board.path]) await copyArtboardLink(board.path, board.play);
  else await copyPageLink();
}
