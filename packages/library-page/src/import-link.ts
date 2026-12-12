/**
 * Importing an artifact from its link: which pasted or dropped text is such a link (the link of an artifact shared to
 * the web, from its page's Make a copy or the page's own address, or the link of an artifact shared on claude.ai: a
 * design canvas, a slide deck, a design system or a page is copied), and what the page says when a copy fails, by the
 * daemon's error code. No DOM or React here, so the tests run it in Node.
 */
import { importLinkKind } from '@openartifactsai/protocol';
import type { Key, Translate } from './i18n.ts';
import { errorCode } from './library/routes.ts';

/** The longest text read as a link: a paste of a page of text is not one. */
const MAX_LINK = 2048;

/**
 * The link in pasted or dropped text, trimmed, when the daemon copies from such a link (`importLinkKind`): an artifact's
 * shared to the web, or a claude.ai artifact's (a design canvas, a slide deck, a design system or a page is copied; the
 * daemon refuses another kind, `unsupported`). Null otherwise.
 */
export function sharedLinkIn(text: string | null | undefined): string | null {
  const link = typeof text === 'string' ? text.trim() : '';
  // A URL parser drops tabs and line breaks inside an address; text with any space in it is not one link.
  if (!link || link.length > MAX_LINK || /\s/.test(link)) return null;
  return importLinkKind(link) !== null ? link : null;
}

/**
 * The drag type of a card or a folder the person drags within the page to move it (its value is a token of that drag).
 * Such a drag carries the artifact's link too, for another app to take, so the page must not read it as a link to import.
 */
export const PAGE_MOVE_TYPE = 'application/x-open-artifacts-move';

/**
 * Whether a drag may carry such a link: it offers text (`text/uri-list` or `text/plain`), no files (they stay the
 * host's), and is not the page's own move of a card ({@link PAGE_MOVE_TYPE}).
 */
export function dragOffersLink(types: readonly string[]): boolean {
  return !types.includes('Files') && !types.includes(PAGE_MOVE_TYPE) && (types.includes('text/uri-list') || types.includes('text/plain'));
}

/** The link a drop carries: the first address of its `text/uri-list` (past `#` comment lines), else its `text/plain`. */
export function droppedLink(getData: (type: string) => string): string | null {
  const first = (getData('text/uri-list') || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== '' && !line.startsWith('#'));
  return sharedLinkIn(first) ?? sharedLinkIn(getData('text/plain'));
}

/** Whether an event's target takes text itself (a field, a select, an editable element): a paste there is its own. */
export function isEditableTarget(target: unknown): boolean {
  if (target === null || typeof target !== 'object') return false;
  const element = target as { isContentEditable?: unknown; closest?: (selector: string) => unknown };
  if (element.isContentEditable === true) return true;
  return typeof element.closest === 'function' && element.closest(EDITABLE) != null;
}

/** What takes a paste itself. */
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** The page's words for each error code the daemon answers a copy with. */
const FAILURES: Record<string, Key> = {
  invalid_argument: 'importLink.invalid',
  not_found: 'importLink.notFound',
  removed: 'importLink.removed',
  copy_not_allowed: 'importLink.notAllowed',
  checksum_mismatch: 'importLink.checksum',
  too_large: 'importLink.tooLarge',
  type_missing: 'importLink.typeMissing',
};

/**
 * The words for a code that means something else for a claude.ai link: its sharing, and the kinds a copy takes. The
 * daemon's refusal of another kind says which it is only in its message, which the page's hosts pass on unlocalized,
 * so `importLink.unsupported` says how to bring over each kind that stays on claude.ai.
 */
const CLAUDE_FAILURES: Record<string, Key> = {
  not_found: 'importLink.claudeNotFound',
  unsupported: 'importLink.unsupported',
};

/**
 * What the page says when a copy from `link` fails: the words for the daemon's code (a claude.ai link's own for the
 * codes it means something else by), else the failure's own words.
 */
export function importFailure(error: unknown, t: Translate, link?: string): string {
  const code = errorCode(error);
  if (link !== undefined && Object.hasOwn(CLAUDE_FAILURES, code) && importLinkKind(link) === 'claude') return t(CLAUDE_FAILURES[code]!);
  if (Object.hasOwn(FAILURES, code)) return t(FAILURES[code]!);
  const message = error instanceof Error ? error.message : String(error);
  return t('importLink.failed', { message });
}
