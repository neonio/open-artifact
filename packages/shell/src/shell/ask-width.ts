/**
 * How wide the Ask pane is: the person drags its inner edge, or moves it with the keys while it has the focus. The
 * width is this browser's, for every artifact (`ASK_WIDTH_KEY`): one set on one artifact's page is the width on the
 * next. Pure, but for the two storage calls.
 */

/** The pane's first width, and the narrowest it gets, px. */
export const ASK_WIDTH_MIN = 360;
/** The widest it gets, px, when the window leaves room for it. */
export const ASK_WIDTH_CAP = 720;
/** At most this share of the window, so the page beside it keeps a quarter. */
const ASK_WIDTH_SHARE = 0.75;
/** The width kept in this browser, px. */
export const ASK_WIDTH_KEY = 'open-artifacts-ask-width';
/** A key's step, px; with Shift, the bigger one. */
const STEP = 8;
const BIG_STEP = 32;
/** A drag starts once the pointer moved this far, px: a click on the edge leaves the width as it was. */
export const ASK_DRAG_SLOP = 3;

/** The widest the pane gets in a window `viewport` px wide: never below {@link ASK_WIDTH_MIN}. */
export function askWidthMax(viewport: number): number {
  return Math.max(ASK_WIDTH_MIN, Math.min(ASK_WIDTH_CAP, Math.floor(viewport * ASK_WIDTH_SHARE)));
}

/** `value` as a width the pane takes, at most `max`: whole pixels, and the first width for one that is not a number. */
export function clampAskWidth(value: number, max: number): number {
  return Number.isFinite(value) ? Math.min(Math.max(Math.round(value), ASK_WIDTH_MIN), max) : ASK_WIDTH_MIN;
}

/**
 * The pointer's distance from the window's edge the pane sits on, px, `pointerX` px from the window's left. `rtl`:
 * the pane is on the left. A drag keeps this distance minus the pane's width as it was when the drag started, so the
 * edge follows the pointer without a jump.
 */
export function askEdgeDistance(pointerX: number, viewport: number, rtl: boolean): number {
  return rtl ? pointerX : viewport - pointerX;
}

/**
 * The width a key gives with the edge focused, or `undefined` for a key the edge leaves alone. The arrow toward the
 * page widens the pane (left, or right when it reads right to left), the other narrows it; Home and End go to the
 * narrowest and the widest, and Enter swaps between the two.
 */
export function keyedAskWidth(key: string, shift: boolean, width: number, max: number, rtl: boolean): number | undefined {
  const step = shift ? BIG_STEP : STEP;
  const wider = rtl ? 'ArrowRight' : 'ArrowLeft';
  const narrower = rtl ? 'ArrowLeft' : 'ArrowRight';
  const next =
    key === wider ? width + step : key === narrower ? width - step : key === 'Home' ? ASK_WIDTH_MIN : key === 'End' ? max : key === 'Enter' ? (width >= max ? ASK_WIDTH_MIN : max) : undefined;
  return next === undefined ? undefined : clampAskWidth(next, max);
}

/** The width kept in this browser, or `undefined` when none is (or storage is off). */
export function readAskWidth(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): number | undefined {
  try {
    const kept = storage?.getItem(ASK_WIDTH_KEY);
    if (kept === null || kept === undefined) return undefined;
    const value = Number(kept);
    return Number.isFinite(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps `width` in this browser. */
export function writeAskWidth(width: number, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(ASK_WIDTH_KEY, String(width));
  } catch {
    // No storage: the width lasts this page.
  }
}
