/**
 * One artboard rendered in an iframe by the board runtime.
 *
 * The frame is created once per artboard; later source changes go through
 * `window.__dc.setSource` inside the frame, so state of interactive boards
 * survives template edits and nothing flashes.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BoardBoot, BoardEvent, BoardMode } from '@openartifactsai/dc';
import { frameDocument, needsFrameReboot } from '../lib/frame.ts';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { boardApi, registerFrame } from '../services/frames.ts';
import { textEditEvent } from '../services/text-edit.ts';
import { artifactPath, session } from '../services/session.ts';
import { handleFrameKey } from '../keyboard.ts';
import { liveAll } from '../services/live.ts';
import { watchSwipes } from '../services/swipe.ts';
import type { SwipeStep } from '../lib/swipe.ts';

export interface BoardFrameProps {
  path: string;
  mode: BoardMode;
  width: number;
  height: number;
  /** Let the pointer reach the frame (Play, text editing). */
  interactive: boolean;
  /** Called when a link to another artboard is followed in Play. */
  onNavigate?: (path: string) => void;
  /** Keep the frame transparent until its board boots (a snapshot is drawn under it). */
  hideUntilBooted?: boolean;
  /** Keep the frame running but out of sight (a resting artboard, drawn from its snapshot). */
  hidden?: boolean;
  /**
   * Called for a one-finger sideways swipe inside the frame that the page
   * doesn't use itself (lib/swipe.ts). Listening starts when the frame boots.
   */
  onSwipe?: (step: Exclude<SwipeStep, 0>) => void;
  /** Whether a swipe would page right now (checked before `onSwipe`). */
  canSwipe?: () => boolean;
}

/** Absolute URLs the frame document needs. */
const urls = () => ({ runtime: new URL('support.js', location.href).toString(), project: new URL('project/', location.href).toString() });

export function BoardFrame({ path, mode, width, height, interactive, onNavigate, hideUntilBooted = false, hidden = false, onSwipe, canSwipe }: BoardFrameProps) {
  const ref = useRef<HTMLIFrameElement>(null);
  const sent = useRef<string | null>(null);
  const [bootGeneration, setBootGeneration] = useState(0);
  const liveMode = useRef(mode);
  liveMode.current = mode;
  const navigate = useRef(onNavigate);
  navigate.current = onNavigate;
  const swipe = useRef({ onSwipe, canSwipe });
  swipe.current = { onSwipe, canSwipe };
  const swipes = Boolean(onSwipe);
  const source = useDocument((s) => s.boards[path]?.source ?? null);
  const frameless = useDocument((s) => s.canvas.boards[path]?.frameless === true);
  const overrides = useView((s) => s.overrides[path]);
  const hasSource = source !== null;
  const booted = useView((s) => s.frames[path]?.booted ?? false);

  // Boot once the source is known; never reboot for later changes.
  useLayoutEffect(() => {
    const iframe = ref.current;
    const initial = useDocument.getState().boards[path]?.source;
    if (!iframe || initial == null) return;
    const view = useView.getState();
    let stopSwipes: (() => void) | null = null;
    const report = (event: BoardEvent): void => {
      const v = useView.getState();
      if (textEditEvent(path, event)) return;
      switch (event.type) {
        case 'booted': {
          boardApi(path)?.setMode(liveMode.current);
          iframe.contentDocument?.documentElement.toggleAttribute('data-dc-canvas', liveMode.current === 'edit');
          v.frame(path, { booted: true, size: event.size, errors: boardApi(path)?.errors() ?? [] });
          const doc = iframe.contentDocument;
          if (swipes && doc && !stopSwipes) {
            // Swipes inside the frame arrive in its own (possibly scaled) pixels.
            const scale = (): number => iframe.getBoundingClientRect().width / (iframe.offsetWidth || 1);
            stopSwipes = watchSwipes(doc, {
              scale,
              screenX: (x) => iframe.getBoundingClientRect().left + x * scale(),
              enabled: () => swipe.current.canSwipe?.() ?? Boolean(swipe.current.onSwipe),
              onSwipe: (step) => swipe.current.onSwipe?.(step),
            });
          }
          // Catch up with edits made while the frame was loading.
          const latest = useDocument.getState().boards[path]?.source;
          if (latest && latest !== sent.current) {
            if (sent.current !== null && needsFrameReboot(sent.current, latest)) {
              setBootGeneration((n) => n + 1);
              break;
            }
            sent.current = latest;
            boardApi(path)?.setSource(latest);
          }
          requestAnimationFrame(() => useView.getState().tick());
          break;
        }
        case 'resized':
          v.frame(path, { size: event.size });
          break;
        case 'errors':
          v.frame(path, { errors: event.errors });
          break;
        case 'navigate':
          navigate.current?.(event.path);
          break;
        case 'key':
          handleFrameKey(event);
          break;
      }
    };
    const boot: BoardBoot = {
      path,
      source: initial,
      mode,
      props: view.overrides[path] ?? {},
      load: async (target) => {
        const known = useDocument.getState().boards[target]?.source;
        return known ?? session().artifact.readText(artifactPath(target));
      },
      report,
    };
    sent.current = initial;
    iframe.__dcBoot = boot;
    iframe.srcdoc = frameDocument(path, initial, urls(), { canvas: mode === 'edit' });
    const unregister = registerFrame(path, iframe);
    return () => {
      stopSwipes?.();
      unregister();
      // An artboard that stays on the canvas keeps its errors while it has no frame (services/live.ts).
      if (!liveAll && useDocument.getState().canvas.boards[path]) useView.getState().parkFrame(path);
      else useView.getState().dropFrame(path);
    };
    // `mode` and props are applied by the effects below; booting again would lose state.
    // `bootGeneration` only bumps when `needsFrameReboot` detects edits outside `<x-dc>`.
  }, [path, hasSource, bootGeneration]);

  // Push source changes into the running board.
  useEffect(() => {
    if (source === null || source === sent.current) return;
    if (sent.current !== null && needsFrameReboot(sent.current, source)) {
      setBootGeneration((n) => n + 1);
      return;
    }
    const api = boardApi(path);
    if (!api) return; // the 'booted' handler catches up
    sent.current = source;
    api.setSource(source);
    // Element boxes move once the board re-renders; React commits within a frame or two.
    requestAnimationFrame(() => useView.getState().tick());
    const late = setTimeout(() => useView.getState().tick(), 120);
    return () => clearTimeout(late);
  }, [path, source]);

  // Playing starts the prototype over: a board played again, or reached by a
  // link, begins from its first state rather than where the last run left it.
  const lastMode = useRef(mode);
  useEffect(() => {
    const api = boardApi(path);
    api?.setMode(mode);
    if (mode === 'play' && lastMode.current !== 'play') api?.restart();
    lastMode.current = mode;
    // Canvas frames clip instead of scrolling (see frameDocument).
    ref.current?.contentDocument?.documentElement.toggleAttribute('data-dc-canvas', mode === 'edit');
  }, [path, mode]);

  useEffect(() => {
    boardApi(path)?.setProps(overrides ?? {});
  }, [path, overrides]);

  if (!hasSource) {
    return (
      <div className="flex size-full items-center justify-center bg-surface text-xs text-fg-subtle" style={{ width, height }}>
        Waiting for the artboard…
      </div>
    );
  }
  return (
    <iframe
      ref={ref}
      title={path}
      data-board={path}
      sandbox="allow-scripts allow-same-origin allow-popups"
      className={frameless ? 'block border-0 bg-transparent' : 'block border-0 bg-white'}
      style={{ width, height, pointerEvents: interactive ? 'auto' : 'none', ...(hideUntilBooted && !booted ? { opacity: 0 } : {}), ...(hidden ? { visibility: 'hidden' } : {}) }}
    />
  );
}
