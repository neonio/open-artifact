/**
 * Where the Shell's toasts go over a page that says where (`toastPlace` in its report): in the page's column of
 * notices, under them, as wide as the page's own toasts. Pure: no DOM, no store.
 */

import type { ChromeToastPlace } from '@openartifactsai/protocol';

/** A page's toasts are this wide at most, px. */
export const TOAST_COLUMN_MAX = 360;
/** A page's toasts are this wide at least, however narrow the page, px. */
export const TOAST_COLUMN_MIN = 160;
/** Space kept between the column and the frame's start side, and between the toasts and the frame's foot, px. */
export const TOAST_COLUMN_EDGE = 16;
/** The least height the toasts' text is given, px: a place lower than that leaves is moved up. */
export const TOAST_COLUMN_ROOM_MIN = 48;
/** The column moved beside a panel of the Shell's is this wide at least, px; with less room it goes back to the corner. */
export const TOAST_COLUMN_BESIDE_MIN = 240;
/** The column counts as this tall at least when telling whether a panel covers it, px. */
const TOAST_COLUMN_HEIGHT_MIN = 56;

/** A box on the Shell's page, from its rect: px from the window's top and left edges. */
export interface FrameBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The Shell's toasts' column: its top, its end side's distance from the window's end edge, its width, and how tall its toasts may grow (`room`), px. */
export interface ToastColumn {
  top: number;
  end: number;
  width: number;
  room: number;
}

/**
 * The column for `place`, given in the frame at `frame` on a page `view` wide and tall; `rtl`: the page reads right
 * to left, so the end edge is the left.
 */
export function toastColumn(place: ChromeToastPlace, frame: FrameBox, view: { width: number; height: number }, rtl: boolean): ToastColumn {
  const floor = Math.min(frame.bottom, view.height) - TOAST_COLUMN_EDGE;
  const top = Math.max(frame.top, Math.min(frame.top + place.top, floor - TOAST_COLUMN_ROOM_MIN));
  const free = frame.right - frame.left - place.end - TOAST_COLUMN_EDGE;
  return {
    top,
    end: (rtl ? frame.left : view.width - frame.right) + place.end,
    width: Math.min(TOAST_COLUMN_MAX, Math.max(TOAST_COLUMN_MIN, free)),
    room: Math.max(TOAST_COLUMN_ROOM_MIN, floor - top),
  };
}

/**
 * `column` clear of `panel`, a panel of the Shell's over the frame (its Share panel), the column holding toasts
 * `height` tall: as it is when the panel does not cover it; else moved beside the panel toward the start side, as wide
 * as the room there lets it (360px at most); `null` when that leaves less than {@link TOAST_COLUMN_BESIDE_MIN}.
 */
export function besidePanel(column: ToastColumn, height: number, panel: FrameBox, frame: FrameBox, view: { width: number }, rtl: boolean): ToastColumn | null {
  const fromEnd = (box: FrameBox): { near: number; far: number } =>
    rtl ? { near: box.left, far: box.right } : { near: view.width - box.right, far: view.width - box.left };
  const covered =
    panel.right > panel.left &&
    fromEnd(panel).near < column.end + column.width &&
    fromEnd(panel).far > column.end &&
    panel.top < column.top + Math.max(height, TOAST_COLUMN_HEIGHT_MIN) &&
    panel.bottom > column.top;
  if (!covered) return column;
  const end = fromEnd(panel).far + TOAST_COLUMN_EDGE;
  const room = fromEnd(frame).far - end - TOAST_COLUMN_EDGE;
  if (room < TOAST_COLUMN_BESIDE_MIN) return null;
  return { ...column, end, width: Math.min(TOAST_COLUMN_MAX, room) };
}
