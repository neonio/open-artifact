import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react';
import { cn, Menu, MenuItem, MenuLabel, MenuSeparator } from '@openartifactsai/ui';
import { cornerFacePlace, defaultFacePlace, filmFrame, fitFacePlace, moduleDocumentPath, isModuleDocument, SCENES_MODULE, type FaceCorner, type FacePlace } from '@openartifactsai/motion-core';
import type { StageOverlayContext } from '../player/overlays.ts';
import { usePlayback } from '../stores/playback.ts';
import { useFilm } from '../stores/film.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { useComments } from '../comments/comments.ts';
import { useFilmDocuments } from '../clips/scene-clip.ts';
import { partIndexAt } from '../layers/stretch.ts';
import { faceScenes, recordingFace, setFace } from './scene.ts';
import { dragWidth, faceRect, growSide, resizeToward, HANDLE_INSET, SIDE_KEPT_MS, type FaceSide } from './face-size.ts';
import { snapHandle, snapRect, type Guide, type Rect } from '../snap/geometry.ts';
import { hideGuides, pictureGuides, showGuides, snapOff } from '../snap/guides.ts';
import * as words from './words.ts';

/** How far a press moves before it is a drag, in px. */
const DRAG_SLOP = 4;
const NUDGE = 0.01;
const NUDGE_FAR = 0.05;
const SIZE_STEP = 1.25;
/** Below this width on screen the resize handle shows only while it is in use. */
const HANDLE_ROOM_PX = 48;

/** The side the last resize grew the face to, kept a while for the same place. */
let lastSide: { side: FaceSide; at: number; place: FacePlace } | null = null;
const samePlace = (a: FacePlace, b: FacePlace): boolean => a.x === b.x && a.y === b.y && a.w === b.w;

const CORNERS: ReadonlyArray<[FaceCorner, string]> = [
  ['top-left', words.TOP_LEFT],
  ['top-right', words.TOP_RIGHT],
  ['bottom-left', words.BOTTOM_LEFT],
  ['bottom-right', words.BOTTOM_RIGHT],
];

interface Press {
  pointer: number;
  x: number;
  y: number;
  from: FacePlace;
  moved: boolean;
  /** Resizing from the handle, growing toward this side; else moving. */
  grow: FaceSide | null;
}

/**
 * Over a paused recorded scene with a face: the face circle, to drag somewhere else or to press for its menu (corners,
 * size, hide). A hidden face shows as a dashed ring in its corner, whose menu shows it again.
 */
export function FaceOverlay({ box }: StageOverlayContext): ReactElement | null {
  const time = usePlayback((s) => s.time);
  const playing = usePlayback((s) => s.playing);
  const parts = useFilm((s) => s.clock?.parts ?? null);
  const documents = useFilmDocuments();
  const writable = useWorking(editingShown);
  const commenting = useComments((s) => s.on);
  const [dragged, setDragged] = useState<FacePlace | null>(null);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const press = useRef<Press | null>(null);
  const [heldSide, setHeldSide] = useState<FaceSide | null>(null);
  useEffect(() => hideGuides, []);
  if (playing || !writable || commenting || parts === null) return null;
  const sceneId = parts[partIndexAt(parts, time)]?.key ?? null;
  const face = sceneId === null ? null : recordingFace(sceneId, documents);
  if (sceneId === null || face === null) return null;
  const scenes = documents.get(moduleDocumentPath(SCENES_MODULE));
  const frame = filmFrame(isModuleDocument(scenes) ? scenes.text : null);
  const hidden = face.place === null;
  const place = dragged ?? face.place ?? fitFacePlace(defaultFacePlace(frame), frame);
  const across = place.w * box.width;
  const pieces = faceScenes(sceneId, documents);
  const move = (next: FacePlace): void => void setFace(sceneId, fitFacePlace(next, frame));
  const openMenu = (x: number, y: number): void => setMenuAt({ x, y });
  const side = heldSide ?? growSide(place);
  const holdSide = (): void => {
    if (heldSide !== null) return;
    const kept = lastSide !== null && Date.now() - lastSide.at <= SIDE_KEPT_MS && samePlace(lastSide.place, place) ? lastSide.side : growSide(place);
    setHeldSide(kept);
  };
  const keepSide = (at: FacePlace, grew: FaceSide): void => void (lastSide = { side: grew, at: Date.now(), place: at });
  const inPixels = (at: FacePlace): Rect => {
    const rect = faceRect(at, frame);
    return { x: rect.x * box.width, y: rect.y * box.height, w: rect.w * box.width, h: rect.h * box.height };
  };
  /** Where a drag from `from` by `dx`, `dy` (pixels) puts the face, caught by the picture's lines unless Cmd or Ctrl is held. */
  const dragTo = (now: Press, dx: number, dy: number, event: { metaKey: boolean; ctrlKey: boolean }): FacePlace => {
    const { from, grow } = now;
    const next = grow === null ? fitFacePlace({ ...from, x: from.x + dx / box.width, y: from.y + dy / box.height }, frame) : resizeToward(from, dragWidth(from.w, dx, dy, grow, box.width), grow, frame);
    if (snapOff(event)) {
      hideGuides();
      return next;
    }
    const guides = pictureGuides({}, box.width, box.height, frame.width);
    let to = next;
    let hits: Guide[];
    if (grow === null) {
      const caught = snapRect(inPixels(next), guides);
      hits = caught.hits;
      if (hits.length > 0) to = fitFacePlace({ ...next, x: next.x + caught.dx / box.width, y: next.y + caught.dy / box.height }, frame);
    } else {
      const [a, b] = [inPixels(from), inPixels(next)];
      const corner = (rect: Rect): { x: number; y: number } => ({ x: grow.x > 0 ? rect.x + rect.w : rect.x, y: grow.y > 0 ? rect.y + rect.h : rect.y });
      const caught = snapHandle(a, grow, corner(b).x - corner(a).x, corner(b).y - corner(a).y, guides, undefined, true);
      hits = caught.hits;
      if (hits.length > 0) to = resizeToward(from, from.w + (grow.x * caught.dx) / box.width, grow, frame);
    }
    showGuides(hits, inPixels(to), box.width, box.height);
    return to;
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, resize = false): void => {
    if (event.button !== 0 || hidden) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    if (resize) holdSide();
    press.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, from: place, moved: false, grow: resize ? side : null };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const now = press.current;
    if (now === null || now.pointer !== event.pointerId) return;
    const dx = event.clientX - now.x;
    const dy = event.clientY - now.y;
    if (!now.moved && now.grow === null && Math.hypot(dx, dy) < DRAG_SLOP) return;
    now.moved = true;
    setDragged(dragTo(now, dx, dy, event));
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const now = press.current;
    press.current = null;
    if (now === null || now.pointer !== event.pointerId) return;
    hideGuides();
    if (now.moved && dragged !== null) move(dragged);
    setDragged(null);
    if (now.grow !== null) {
      keepSide(dragged ?? now.from, now.grow);
      if (document.activeElement !== event.currentTarget) setHeldSide(null);
    } else if (!now.moved) openMenu(event.clientX, event.clientY);
  };
  const cancelPress = (): void => {
    press.current = null;
    hideGuides();
    setDragged(null);
  };
  const onSizeKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    const step = event.shiftKey ? NUDGE_FAR : NUDGE;
    const by: Partial<Record<string, number>> = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step };
    const grow = by[event.key];
    if (grow === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    const next = resizeToward(place, place.w + grow, side, frame);
    keepSide(next, side);
    move(next);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    const step = event.shiftKey ? NUDGE_FAR : NUDGE;
    const by: Partial<Record<string, [number, number]>> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const delta = by[event.key];
    if (delta !== undefined && !hidden) {
      event.preventDefault();
      move({ ...place, x: place.x + delta[0], y: place.y + delta[1] });
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      openMenu(rect.left + rect.width / 2, rect.top + rect.height / 2);
    }
  };

  return (
    <div className="absolute inset-0" style={{ pointerEvents: 'none' }} data-face-overlay="">
      <div
        data-recording-face=""
        data-live={dragged !== null ? '' : undefined}
        className="absolute"
        style={{ left: place.x * box.width - across / 2, top: place.y * box.height - across / 2, width: across, height: across }}
      >
        <button
          type="button"
          aria-label={hidden ? words.SHOW_FACE : words.MOVE_THE_FACE}
          title={hidden ? undefined : words.MOVE_THE_FACE}
          data-recording-face-place={hidden ? 'hidden' : 'shown'}
          className={
            hidden
              ? 'absolute inset-0 rounded-full border-2 border-dashed border-white/70 outline-none focus-visible:ring-2 focus-visible:ring-chrome-accent'
              : 'absolute inset-0 cursor-grab touch-none rounded-full outline-1 outline-transparent hover:outline-chrome-accent hover:outline-dashed focus-visible:outline-2 focus-visible:outline-chrome-accent active:cursor-grabbing'
          }
          style={{ pointerEvents: 'auto' }}
          onPointerDown={(event) => onPointerDown(event)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={cancelPress}
          onClick={(event) => {
            if (hidden) openMenu(event.clientX, event.clientY);
          }}
          onKeyDown={onKeyDown}
        />
        {!hidden && (across >= HANDLE_ROOM_PX || heldSide !== null) ? (
          <button
            type="button"
            aria-label={words.RESIZE_THE_FACE}
            title={words.RESIZE_THE_FACE}
            data-face-size=""
            data-side={`${side.y > 0 ? 's' : 'n'}${side.x > 0 ? 'e' : 'w'}`}
            className={cn(
              'absolute size-6 touch-none rounded-full outline-none focus-visible:shadow-[0_0_0_1.5px_white,0_0_0_3px_var(--color-chrome-accent),0_0_0_4.5px_white]',
              'after:absolute after:inset-1.5 after:rounded-full after:border after:border-black/75 after:bg-white',
              side.x === side.y ? 'cursor-nwse-resize' : 'cursor-nesw-resize',
            )}
            style={{
              pointerEvents: 'auto',
              ...(side.x > 0 ? { right: `${HANDLE_INSET * 100}%` } : { left: `${HANDLE_INSET * 100}%` }),
              ...(side.y > 0 ? { bottom: `${HANDLE_INSET * 100}%` } : { top: `${HANDLE_INSET * 100}%` }),
              translate: `${side.x > 0 ? '50%' : '-50%'} ${side.y > 0 ? '50%' : '-50%'}`,
            }}
            onFocus={holdSide}
            onBlur={() => {
              if (press.current === null) setHeldSide(null);
            }}
            onPointerDown={(event) => onPointerDown(event, true)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={cancelPress}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={onSizeKeyDown}
          />
        ) : null}
      </div>
      <Menu open={menuAt !== null} onOpenChange={(open) => !open && setMenuAt(null)} at={menuAt ?? undefined} trigger={<span aria-hidden className="pointer-events-none absolute size-0" />}>
        <MenuLabel>{words.FACE}</MenuLabel>
        {hidden ? (
          <MenuItem onSelect={() => setFace(pieces, 'corner')}>{words.SHOW_FACE}</MenuItem>
        ) : (
          <>
            {CORNERS.map(([corner, label]) => (
              <MenuItem key={corner} onSelect={() => move(cornerFacePlace(place, corner, frame))}>
                {label}
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem onSelect={() => move({ ...place, w: place.w * SIZE_STEP })}>{words.LARGER}</MenuItem>
            <MenuItem onSelect={() => move({ ...place, w: place.w / SIZE_STEP })}>{words.SMALLER}</MenuItem>
            <MenuSeparator />
            {pieces.length > 1 ? (
              <>
                <MenuItem onSelect={() => setFace(sceneId, null)}>{words.HIDE_IN_THIS_SCENE}</MenuItem>
                <MenuItem onSelect={() => setFace(pieces, null)}>{words.HIDE_IN_ALL_SCENES}</MenuItem>
              </>
            ) : (
              <MenuItem onSelect={() => setFace(sceneId, null)}>{words.HIDE_FACE}</MenuItem>
            )}
          </>
        )}
      </Menu>
    </div>
  );
}
