import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type RefObject } from 'react';
import { playSeconds } from '@openartifactsai/motion-core';
import { announce } from '@openartifactsai/editor-kit';
import { Tooltip } from '@openartifactsai/ui';
import { pause, play, seekTo } from '../engine/actions.ts';
import { selectChapters, selectDuration, selectFps, selectParts, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { formatPlaybackTime, spokenPosition } from '../transport/time-format.ts';
import { KeyLane, useKeyTracks } from '../controls/KeyLane.tsx';
import { snapScrub, type KeyMark } from '../controls/key-time.ts';
import { TrackNotes } from '../comments/TrackNotes.tsx';
import { TimelineMarks } from '../comments/TimelineMarks.tsx';
import { LoopSpanBand } from '../review/LoopSpanBand.tsx';
import { useTimelineSeams, type LaneContext } from './lanes.ts';
import { SceneStrip } from './SceneStrip.tsx';
import { partSpans, scrubTime, spanAt, timeToX, type PartSpan } from './timeline-math.ts';
import { hoverPlace, hoverStillTime } from './scene-names.ts';
import { useStill } from './use-still.ts';
import { Ruler } from './Ruler.tsx';
import { CARD_NAME_PX, DRAG_SLOP, STRIP_MIN_PX, clampStripHeight, heightAfterClick, heightAfterKey, setStripHeight, stripDefault, stripMost, useLowStrip, useShownStripHeight, useWindowHeight } from './strip-height.ts';
import { OPEN_POPUP } from '../layers/press-away.ts';
import { useFilmStrip } from './strip-fit.ts';
import { useTimelineGestures, useTimelinePinches } from './gestures.ts';
import { Overview } from './Overview.tsx';
import { keepView, revealed, useTimelineView } from './view.ts';
import * as words from './words.ts';

const PREVIEW_WIDTH = 160;
/** The timeline's side padding (px-3, both sides): the strip is this much narrower than the timeline. */
const SIDE_PADDING = 24;

function useWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const measure = (): void => setWidth(Math.max(0, element.clientWidth - SIDE_PADDING));
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** The window follows the playhead while the film plays, a window's width at a time. */
function useFollowPlayhead(total: number): void {
  useEffect(
    () =>
      usePlayback.subscribe((state, previous) => {
        if (!state.playing || state.time === previous.time) return;
        const { zoom, offset, set } = useTimelineView.getState();
        if (zoom <= 1) return;
        const view = keepView({ zoom, offset }, total);
        const next = revealed(view, total, state.time, state.time);
        if (next !== view) set(keepView({ zoom, offset: state.time }, total));
      }),
    [total],
  );
}

/**
 * The timeline's top edge in film mode: drag it, click it to step the height, or use the arrow and page keys on it;
 * Home and End go to the least and most, Enter back to the default.
 */
/** How far sideways a press on the handle may travel and still be a click, in pixels. */
const CLICK_SLOP = 8;

function HeightHandle(): ReactElement {
  const height = useShownStripHeight();
  const low = useLowStrip();
  const most = stripMost(useWindowHeight());
  const drag = useRef<{ x: number; y: number; height: number; moved: boolean; closing: boolean } | null>(null);
  const clicked = useRef(false);
  const keys = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = heightAfterKey(height, event.key, most);
    if (next === null) return;
    event.preventDefault();
    setStripHeight(next === 'default' ? null : next);
  };
  const grab = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    clicked.current = false;
    // A press that closes an open menu or dialog is not a click on the handle.
    drag.current = { x: event.clientX, y: event.clientY, height, moved: false, closing: document.querySelector(OPEN_POPUP) !== null };
  };
  // A press only becomes a drag once the pointer has gone a few pixels, so a click on the edge changes nothing.
  const pull = (y: number): void => {
    const start = drag.current;
    if (start === null) return;
    const rise = start.y - y;
    if (start.moved || Math.abs(rise) >= DRAG_SLOP) {
      start.moved = true;
      setStripHeight(clampStripHeight(start.height + rise, most));
    }
  };
  const release = (x: number): void => {
    const start = drag.current;
    drag.current = null;
    clicked.current = start !== null && !start.moved && !start.closing && Math.abs(x - start.x) <= CLICK_SLOP;
  };
  const step = (): void => {
    if (!clicked.current || most <= STRIP_MIN_PX) return;
    clicked.current = false;
    const base = stripDefault(low);
    const next = heightAfterClick(height, base, most);
    setStripHeight(next === base ? null : next);
    announce(words.scenesHigh(next + CARD_NAME_PX));
  };
  return (
    <Tooltip label={words.HEIGHT_HANDLE_TIP} side="top">
    <div
      role="separator"
      tabIndex={0}
      aria-label={words.TIMELINE_HEIGHT}
      aria-orientation="horizontal"
      aria-valuemin={STRIP_MIN_PX}
      aria-valuemax={most}
      aria-valuenow={height}
      aria-valuetext={words.stripHeightText(height)}
      className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize touch-none outline-none focus-visible:bg-chrome-accent/40 hover:bg-chrome-line"
      data-timeline-height=""
      onKeyDown={keys}
      onPointerDown={(event) => {
        if (event.button === 0) grab(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) pull(event.clientY);
      }}
      onPointerUp={(event) => release(event.clientX)}
      onPointerCancel={() => (drag.current = null)}
      onClick={step}
    />
    </Tooltip>
  );
}

/**
 * Under the player: the scrub track with chapters and comment marks, the scene strip, and the rows under it, all in
 * one window that zooms and scrolls together (see {@link LaneContext}).
 */
export function Timeline(): ReactElement | null {
  const total = useFilm(selectDuration);
  const fps = useFilm(selectFps);
  const parts = useFilm(selectParts);
  const tracks = useKeyTracks();
  const lanes = useTimelineSeams((s) => s.lanes);
  const zoom = useTimelineView((s) => s.zoom);
  const offset = useTimelineView((s) => s.offset);
  const [ref, viewWidth] = useWidth();
  const windowRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const view = keepView({ zoom, offset }, total);
  const width = viewWidth * view.zoom;
  const spans = useMemo(() => partSpans(parts, total, width, true), [parts, total, width]);
  const context: LaneContext = useMemo(
    () => ({ total, width, spans, pxPerSecond: total > 0 ? width / total : 0, offset: view.offset, seen: total / view.zoom }),
    [total, width, spans, view.offset, view.zoom],
  );
  useFollowPlayhead(total);
  useTimelinePinches(ref, total, windowRef);
  // The rows only mount after the first width measurement.
  useTimelineGestures(windowRef, railRef, viewWidth > 0 ? total : 0);
  const strip = useFilmStrip();
  const shift = total > 0 ? (view.offset / total) * width : 0;
  return (
    <div ref={ref} role="group" aria-label={words.TIMELINE} className="relative flex shrink-0 flex-col px-3 pt-1 pb-3" data-video-timeline="">
      {strip ? <HeightHandle /> : null}
      {total > 0 && viewWidth > 0 ? <Overview total={total} /> : null}
      {total === 0 && strip && viewWidth > 0 ? <BlankColumns width={viewWidth} /> : null}
      {total > 0 && viewWidth > 0 ? (
        <div className="relative">
        <div ref={windowRef} className="overflow-clip" data-timeline-window="">
          <div className="relative flex flex-col gap-1.5" data-timeline-rows="" style={{ width: `${view.zoom * 100}%`, transform: `translateX(${-shift}px)` }}>
            {strip ? <Ruler total={total} width={width} /> : null}
            <ScrubTrack keys={tracks.rows} total={total} fps={fps} width={width} rail={railRef} marks={!strip} />
            <div data-comment-scenes="" className="relative">
              <SceneStrip context={context} />
            </div>
            {tracks.rows.length ? <KeyLane tracks={tracks} context={context} rail={railRef} /> : null}
            {lanes.map((lane) => (
              <div key={lane.id} className="relative" style={{ height: lane.height }} data-timeline-lane={lane.id}>
                {lane.render(context)}
              </div>
            ))}
            <TrackNotes total={total} />
          </div>
        </div>
        <HoverPreview total={total} width={width} seen={viewWidth} shift={shift} spans={spans} />
        </div>
      ) : null}
    </div>
  );
}

/** How far apart the empty timeline's time columns are, and what time each further one says. */
const BLANK_COLUMN_REM = 5.5;
const BLANK_COLUMN_SECONDS = 5;

/** A timeline with no film yet: empty columns marked every few seconds. */
function BlankColumns({ width }: { width: number }): ReactElement {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const count = Math.ceil(width / (BLANK_COLUMN_REM * rem)) + 2;
  return (
    <div aria-hidden="true" data-blank-tracks="" className="pointer-events-none relative h-12 overflow-hidden">
      <div className="absolute inset-y-0 left-0 flex whitespace-nowrap tabular-nums">
        {Array.from({ length: count }, (_, index) => (
          <span
            key={index}
            className="h-full shrink-0 border-l border-chrome-line pt-0.5 pl-1.5 text-[10px] text-chrome-muted"
            style={{ width: `${BLANK_COLUMN_REM}rem` }}
          >
            {formatPlaybackTime(index * BLANK_COLUMN_SECONDS)}
          </span>
        ))}
      </div>
    </div>
  );
}

function ScrubTrack({
  keys,
  total,
  fps,
  width,
  rail,
  marks,
}: {
  keys: KeyMark[][];
  total: number;
  fps: number;
  width: number;
  rail: RefObject<HTMLDivElement | null>;
  marks: boolean;
}): ReactElement {
  const time = usePlayback((s) => s.time);
  const chapters = useFilm(selectChapters);
  const parts = useFilm(selectParts);
  const scrubbing = useRef<{ resume: boolean } | null>(null);
  const track = rail;
  const timeAt = (event: ReactPointerEvent): number => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect) return 0;
    const time = scrubTime(event.clientX - rect.left, total, rect.width, fps);
    return event.ctrlKey ? time : snapScrub(keys, time, rect.width / total);
  };
  const down = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    scrubbing.current = { resume: usePlayback.getState().playing };
    useUi.setState({ hoverTime: null });
    pause();
    seekTo(timeAt(event));
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const t = timeAt(event);
    // While scrubbing the picture itself shows the moment: no preview over it.
    useUi.setState({ hoverTime: scrubbing.current === null ? playSeconds(t) : null });
    if (scrubbing.current !== null) seekTo(t);
  };
  const up = (): void => {
    const resume = scrubbing.current?.resume ?? false;
    scrubbing.current = null;
    if (resume) play();
  };
  const spans = partSpans(parts, total, width);
  const chapter = spanAt(spans, time)?.label ?? chapterAt(chapters, time);
  const paged = chapters.length > 0 ? 'chapter' : parts.length > 1 ? 'scene' : null;
  return (
    <div className="relative pt-1">
      {paged !== null ? (
        <span id="video-page-keys" hidden>
          {words.pageKeysHint(paged)}
        </span>
      ) : null}
      <div
        ref={track}
        role="slider"
        tabIndex={0}
        aria-label={words.PLAYHEAD}
        aria-valuemin={0}
        aria-valuemax={Math.floor(total)}
        aria-valuenow={Math.floor(time)}
        aria-valuetext={spokenPosition(time, total, chapter)}
        aria-describedby={paged !== null ? 'video-page-keys' : undefined}
        className="relative h-5 cursor-pointer touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-chrome-accent"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={() => useUi.setState({ hoverTime: null })}
        onFocus={(event) => useUi.setState({ playheadKeys: event.currentTarget.matches(':focus-visible') })}
        onBlur={() => useUi.setState({ playheadKeys: false })}
      >
        <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-[var(--vid-track)]">
          <div className="h-full rounded-full bg-[var(--vid-played)]" style={{ width: `${(Math.min(time, total) / total) * 100}%` }} />
        </div>
        {chapters.map((mark) => (
          <span
            key={`${mark.t}:${mark.label}`}
            title={mark.label}
            className="absolute top-1/2 h-2.5 w-px -translate-y-1/2 bg-chrome-muted"
            style={{ left: `${(mark.t / total) * 100}%` }}
          />
        ))}
        {marks ? <TimelineMarks total={total} /> : null}
        <LoopSpanBand total={total} />
        <span
          aria-hidden="true"
          className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--vid-played)] shadow"
          style={{ left: `${(Math.min(time, total) / total) * 100}%` }}
        />
      </div>
    </div>
  );
}

function chapterAt(chapters: readonly { t: number; label: string }[], time: number): string | null {
  let label: string | null = null;
  for (const mark of chapters) if (mark.t <= time + 1e-6) label = mark.label;
  return label;
}

/**
 * The still and the time under the pointer while it is over the scrub track or the scene strip, with the scene (or
 * chapter) it is in. Drawn above the timeline's window, which clips what it holds, within the part in view.
 */
function HoverPreview({ total, width, seen, shift, spans }: { total: number; width: number; seen: number; shift: number; spans: readonly PartSpan[] }): ReactElement | null {
  const t = useUi((s) => s.hoverTime);
  const chapters = useFilm(selectChapters);
  const filmWidth = useFilm((s) => s.meta?.width ?? 1920);
  const filmHeight = useFilm((s) => s.meta?.height ?? 1080);
  const url = useStill(t === null ? null : hoverStillTime(t), PREVIEW_WIDTH);
  if (t === null) return null;
  const height = Math.round((PREVIEW_WIDTH * filmHeight) / Math.max(1, filmWidth));
  const left = Math.min(Math.max(0, timeToX(t, total, width) - shift - PREVIEW_WIDTH / 2), Math.max(0, seen - PREVIEW_WIDTH));
  const place = hoverPlace(spans, chapters, t);
  return (
    <div aria-hidden="true" data-hover-preview="" className="pointer-events-none absolute bottom-full z-40 mb-1 flex flex-col overflow-hidden rounded-md border border-chrome-line bg-chrome shadow-chrome" style={{ left, width: PREVIEW_WIDTH }}>
      <div className="bg-[var(--vid-track)]" style={{ height }}>
        {url === null ? null : <img src={url} alt="" draggable={false} className="block h-full w-full object-cover" />}
      </div>
      <span className="truncate px-1.5 py-0.5 text-center text-[11px] tabular-nums">
        {place === null ? null : <span className="text-chrome-muted">{place} · </span>}
        {formatPlaybackTime(t)}
      </span>
    </div>
  );
}
