/**
 * The Ask pane's inner edge, which resizes it (`ask-width.ts`): drag it, or with it focused press the arrow keys
 * (Shift for bigger steps), Home, End or Enter; a double click puts the pane back to its first width. While a drag is
 * under way only the pane's own style changes; the width is kept when the drag ends, and a cancelled one leaves it as
 * it was.
 */

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { dragCover, type DragCover } from '@openartifactsai/ui/drag-cover';
import { t } from '../../lib/i18n.ts';
import { ASK_DRAG_SLOP, ASK_WIDTH_KEY, ASK_WIDTH_MIN, askEdgeDistance, askWidthMax, clampAskWidth, keyedAskWidth, readAskWidth, writeAskWidth } from '../ask-width.ts';

const isRtl = (element: Element): boolean => getComputedStyle(element).direction === 'rtl';

/** Two presses on the edge without a move, this close together (ms), put the pane back to its first width. */
const DOUBLE_PRESS_MS = 500;

/** The pane's width as this browser keeps it, never wider than the window lets it be, and the widest it may get. */
export function useAskWidth(): { width: number; max: number; commit(width: number): void } {
  const [kept, setKept] = useState(() => readAskWidth() ?? ASK_WIDTH_MIN);
  const [max, setMax] = useState(() => askWidthMax(window.innerWidth));
  useEffect(() => {
    const resized = (): void => setMax(askWidthMax(window.innerWidth));
    // Set on another artifact's page open in this browser: this one follows.
    const stored = (event: StorageEvent): void => {
      if (event.key === ASK_WIDTH_KEY || event.key === null) setKept(readAskWidth() ?? ASK_WIDTH_MIN);
    };
    window.addEventListener('resize', resized);
    window.addEventListener('storage', stored);
    return () => {
      window.removeEventListener('resize', resized);
      window.removeEventListener('storage', stored);
    };
  }, []);
  const commit = useCallback((value: number) => {
    const next = clampAskWidth(value, askWidthMax(window.innerWidth));
    setKept(next);
    writeAskWidth(next);
  }, []);
  return { width: clampAskWidth(kept, max), max, commit };
}

interface Drag {
  pointer: number;
  /** Where the press started, px from the window's left. */
  x: number;
  /** The pointer's distance from the pane's edge at the start. */
  grip: number;
  rtl: boolean;
  /** Moved past the slop: a drag, not a click. */
  moved: boolean;
  /** The width the drag shows now. */
  width: number;
}

export function AskEdge({ pane, width, max, onCommit }: { pane: RefObject<HTMLElement | null>; width: number; max: number; onCommit(width: number): void }) {
  const drag = useRef<Drag | null>(null);
  const cover = useRef<DragCover | null>(null);
  const show = (value: number): void => {
    if (pane.current) pane.current.style.width = `${value}px`;
  };
  /** When the last press that did not move ended: a second one soon after is a double click. */
  const lastPress = useRef(-Infinity);
  const end = (keep: boolean, at = 0): void => {
    const was = drag.current;
    if (!was) return;
    drag.current = null;
    cover.current?.hide();
    if (keep && was.moved) return onCommit(was.width);
    // Told by the presses themselves: the cover, up from each press, leaves the browser's own double click unreliable.
    if (keep && at - lastPress.current < DOUBLE_PRESS_MS) {
      lastPress.current = -Infinity;
      show(ASK_WIDTH_MIN);
      return onCommit(ASK_WIDTH_MIN);
    }
    if (keep) lastPress.current = at;
    show(width);
  };
  // Gone in the middle of a drag (the pane closed): what was dragged is kept.
  const latest = useRef(onCommit);
  latest.current = onCommit;
  useEffect(
    () => () => {
      const was = drag.current;
      drag.current = null;
      cover.current?.hide();
      if (was?.moved) latest.current(was.width);
    },
    [],
  );

  const down = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || drag.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const rtl = isRtl(event.currentTarget);
    drag.current = { pointer: event.pointerId, x: event.clientX, grip: askEdgeDistance(event.clientX, window.innerWidth, rtl) - width, rtl, moved: false, width };
    // Up from the press: the page's frame starts a few pixels away, and a quick first move over it would take the rest
    // of the drag. Over the cover the cursor stays a resize cursor and nothing below is selected or clicked.
    (cover.current ??= dragCover(event.currentTarget.ownerDocument, 'col-resize')).show();
  };
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    const at = drag.current;
    if (!at || event.pointerId !== at.pointer) return;
    if (!at.moved) {
      if (Math.abs(event.clientX - at.x) <= ASK_DRAG_SLOP) return;
      at.moved = true;
    }
    at.width = clampAskWidth(askEdgeDistance(event.clientX, window.innerWidth, at.rtl) - at.grip, askWidthMax(window.innerWidth));
    show(at.width);
  };
  const key = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (drag.current || event.metaKey || event.ctrlKey || event.altKey) return;
    const next = keyedAskWidth(event.key, event.shiftKey, width, max, isRtl(event.currentTarget));
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    onCommit(next);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t('resizeAsk')}
      aria-valuemin={ASK_WIDTH_MIN}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      data-ask-edge=""
      className="group/edge absolute inset-y-0 -start-1.5 z-20 w-3 cursor-col-resize touch-none outline-none"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={(event) => event.pointerId === drag.current?.pointer && end(true, event.timeStamp)}
      onPointerCancel={(event) => event.pointerId === drag.current?.pointer && end(false)}
      onLostPointerCapture={(event) => event.pointerId === drag.current?.pointer && end(true, event.timeStamp)}
      onKeyDown={key}
    >
      {/* A grip that shows while the edge is pointed at, held or focused. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute start-[5px] top-1/2 h-12 w-[3px] -translate-y-1/2 rounded-[3px] bg-fg-subtle opacity-0 transition-opacity delay-200 duration-200 group-hover/edge:opacity-100 group-active/edge:opacity-100 group-focus-visible/edge:bg-accent group-focus-visible/edge:opacity-100 group-focus-visible/edge:delay-0 motion-reduce:transition-none"
      />
    </div>
  );
}
