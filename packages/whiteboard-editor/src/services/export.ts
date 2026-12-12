/**
 * Downloads of the whole board: a PNG picture, an animated GIF and an MP4
 * video (while the board has flowing arrows) and the board file (JSON).
 *
 * The Shell's Share panel lists these formats in its Export tab. The board
 * reports availability and progress, and saves the requested file through
 * the host's downloads capability or a browser download. While it works it
 * shows an `Exporting …` notice; a file the host saved (no download shows in
 * the browser) is named with the folder it went to.
 */

import { saveFile as saveKit } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { hasFlowingArrow, type ColorScheme } from '@openartifactsai/whiteboard-core';
import { boardPngFilename, EXPORT_MAX_PX, exportFrameFor } from '../export/frame.ts';
import { exportBoardFile } from '../export/board-file.ts';
import { exportBoardGif } from '../export/gif.ts';
import { FLOW_GIF_MAX_PX, FLOW_VIDEO_MAX_PX } from '../export/flow-frames.ts';
import { canEncodeBoardVideo, exportBoardMp4 } from '../export/mp4.ts';
import { exportBoardPng } from '../export/png.ts';
import { useBoard } from '../state/board.ts';
import { currentMeasures } from '../state/measures.ts';
import { usePresence } from '../state/presence.ts';
import { useTheme } from '../state/theme.ts';
import { paintLooksForExport } from './drawing-looks.ts';
import { boardExportFormats, exportingTitle, savedNotice, type VideoSupport } from './export-formats.ts';
import { maybeSession } from './session.ts';
import { onShellCommand, setShellReport } from './shell.ts';

/** Hosts cap a single download at 16 MB. */
const MAX_DOWNLOAD_BYTES = 16 * 1024 * 1024;
/** Smallest longest edge a picture shrinks to when it is over the download cap. */
const MIN_RETRY_PX = 512;
/** How long a plain download's object URL is kept, ms. */
const OBJECT_URL_LIFETIME_MS = 30_000;

/** The formats this board exports. */
type ExportFormat = 'png' | 'gif' | 'mp4' | 'json';
const EXPORT_FORMATS: readonly string[] = ['png', 'gif', 'mp4', 'json'] satisfies readonly ExportFormat[];
/** The formats that only a board with flowing arrows has. */
const FLOW_FORMATS: readonly string[] = ['gif', 'mp4'] satisfies readonly ExportFormat[];

/** Options of {@link renderBoardPng}. */
export interface RenderBoardPngOptions {
  /** Color scheme of the picture (default: the board's current one). */
  scheme?: ColorScheme;
  /** Draw note authors and face sticker colors and initials (default: yes). */
  showAuthors?: boolean;
  /** Longest edge, pixels (default 4096). */
  maxPx?: number;
  /** Largest file; bigger pictures are drawn again smaller (default 16 MB). */
  maxBytes?: number;
}

/** An export is running (one at a time). */
let busy = false;

/** True when the board has nothing to export. */
function boardIsEmpty(): boolean {
  return useBoard.getState().board.content.elements.length === 0;
}

/** True when the board has an arrow whose dashes flow: only then is there a GIF to make. */
function boardFlows(): boolean {
  return hasFlowingArrow(useBoard.getState().board.content.elements);
}

/**
 * Display names by person id, for face sticker initials: note authors,
 * people on the board now, and the viewer.
 */
export function faceNameResolver(): (personId: string) => string | undefined {
  const names = new Map<string, string>();
  for (const element of useBoard.getState().board.content.elements)
    if (element.type === 'note' && element.authorId !== undefined && element.author !== undefined) names.set(element.authorId, element.author);
  for (const peer of usePresence.getState().peers.values()) names.set(peer.id, peer.name);
  const session = maybeSession();
  if (session) {
    names.set(session.viewer.id, session.viewer.name);
    names.set(session.peerId, session.viewer.name);
  }
  return (personId) => names.get(personId);
}

/**
 * Renders the whole board as a PNG in the board's current color scheme;
 * `undefined` for an empty board. Drawings in textured looks are painted
 * first (`paintLooksForExport`; those that take too long draw as written). A
 * picture over `maxBytes` is drawn again at three quarters the size until
 * it fits (or gets small).
 */
export async function renderBoardPng(options: RenderBoardPngOptions = {}): Promise<Blob | undefined> {
  const { board } = useBoard.getState();
  if (board.content.elements.length === 0) return undefined;
  const maxBytes = options.maxBytes ?? MAX_DOWNLOAD_BYTES;
  const input = {
    elements: board.content.elements,
    title: board.title,
    measures: currentMeasures(),
    scheme: options.scheme ?? useTheme.getState().scheme,
    showAuthors: options.showAuthors ?? true,
    faceName: faceNameResolver(),
  };
  const frame = exportFrameFor(input.elements, input.measures, options.maxPx ?? EXPORT_MAX_PX);
  const painted = await paintLooksForExport(input.elements, input.scheme, frame?.scale ?? 1);
  try {
    let maxPx = options.maxPx;
    for (;;) {
      const { blob } = await exportBoardPng({ ...input, looks: painted.looks, ...(maxPx !== undefined ? { maxPx } : {}) });
      const next = Math.floor((maxPx ?? 4096) * 0.75);
      if (blob.size <= maxBytes || next < MIN_RETRY_PX) return blob;
      maxPx = next;
    }
  } finally {
    painted.release();
  }
}

/**
 * Renders the board's flowing arrows as an animated GIF in the board's
 * current color scheme (framed and painted like {@link renderBoardPng},
 * longest edge 2048 px); `undefined` for a board without flowing arrows.
 * A GIF over `maxBytes` is drawn again at three quarters the size until it
 * fits (or gets small, when the last try is kept whatever its size).
 */
export async function renderBoardGif(options: RenderBoardPngOptions = {}): Promise<Blob | undefined> {
  const { board } = useBoard.getState();
  if (!hasFlowingArrow(board.content.elements)) return undefined;
  const maxBytes = options.maxBytes ?? MAX_DOWNLOAD_BYTES;
  const input = {
    elements: board.content.elements,
    title: board.title,
    measures: currentMeasures(),
    scheme: options.scheme ?? useTheme.getState().scheme,
    showAuthors: options.showAuthors ?? true,
    faceName: faceNameResolver(),
  };
  let maxPx = options.maxPx ?? FLOW_GIF_MAX_PX;
  const frame = exportFrameFor(input.elements, input.measures, maxPx);
  const painted = await paintLooksForExport(input.elements, input.scheme, frame?.scale ?? 1);
  try {
    for (;;) {
      const next = Math.floor(maxPx * 0.75);
      const last = next < MIN_RETRY_PX;
      const { blob } = await exportBoardGif({ ...input, looks: painted.looks, maxPx, ...(last ? {} : { maxBytes }) });
      if (blob) return blob;
      maxPx = next;
    }
  } finally {
    painted.release();
  }
}

/**
 * Renders the board's flowing arrows as a silent MP4 video in the board's
 * current color scheme (framed and painted like {@link renderBoardPng},
 * longest edge 1920 px): 12 loops of the flow, 6 seconds; `undefined` for
 * a board without flowing arrows. A video over `maxBytes` is made once more
 * at three quarters the size, and that one is kept whatever its size.
 * Rejects with the encoder's message when the browser cannot make it.
 */
export async function renderBoardMp4(options: RenderBoardPngOptions = {}): Promise<Blob | undefined> {
  const { board } = useBoard.getState();
  if (!hasFlowingArrow(board.content.elements)) return undefined;
  const maxBytes = options.maxBytes ?? MAX_DOWNLOAD_BYTES;
  const input = {
    elements: board.content.elements,
    title: board.title,
    measures: currentMeasures(),
    scheme: options.scheme ?? useTheme.getState().scheme,
    showAuthors: options.showAuthors ?? true,
    faceName: faceNameResolver(),
  };
  const maxPx = options.maxPx ?? FLOW_VIDEO_MAX_PX;
  const frame = exportFrameFor(input.elements, input.measures, maxPx);
  const painted = await paintLooksForExport(input.elements, input.scheme, frame?.scale ?? 1);
  try {
    const { blob } = await exportBoardMp4({ ...input, looks: painted.looks, maxPx });
    if (blob.size <= maxBytes) return blob;
    return (await exportBoardMp4({ ...input, looks: painted.looks, maxPx: Math.floor(maxPx * 0.75) })).blob;
  } finally {
    painted.release();
  }
}

/** Builds a format's file: its name and bytes; `undefined` for an empty board. */
async function produce(format: ExportFormat): Promise<{ name: string; data: Blob } | undefined> {
  const { board } = useBoard.getState();
  if (board.content.elements.length === 0) return undefined;
  if (format === 'png') {
    const data = await renderBoardPng();
    return data ? { name: boardPngFilename(board.title), data } : undefined;
  }
  if (format === 'gif') {
    const data = await renderBoardGif();
    return data ? { name: boardPngFilename(board.title, 'gif'), data } : undefined;
  }
  if (format === 'mp4') {
    const data = await renderBoardMp4();
    return data ? { name: boardPngFilename(board.title, 'mp4'), data } : undefined;
  }
  const { name, data } = await exportBoardFile({ board, measures: currentMeasures() });
  return { name, data };
}

/** Runs a Shell `export_format` request, reporting each step back to the Shell. */
async function runShellExport(request: string, format: string, variant: string | undefined): Promise<void> {
  const shell = maybeSession()?.shell;
  if (!shell) return;
  if (!EXPORT_FORMATS.includes(format) || variant !== undefined || boardIsEmpty() || (FLOW_FORMATS.includes(format) && !boardFlows()) || (format === 'mp4' && videoSupport === 'no')) {
    // Unknown formats, variants, the formats disabled on an empty board, a GIF or video of a board that does not
    // move, and a video in a browser that cannot make one.
    shell.exportState(request, 'unsupported');
    return;
  }
  if (busy) {
    shell.exportState(request, 'busy');
    return;
  }
  busy = true;
  shell.exportState(request, 'started');
  // The Shell closes its panel on the click and says nothing more unless the export fails. A board with large
  // pictures takes seconds to draw, so the board says it is at work; and a file the host saved shows no download in
  // the browser, so the board says where it went.
  const progress = toast.add({ title: exportingTitle(format), timeout: 0 });
  try {
    const file = await produce(format as ExportFormat);
    if (!file) {
      shell.exportState(request, 'declined', FLOW_FORMATS.includes(format) ? 'The board has no flowing arrows.' : 'The board is empty.');
      return;
    }
    const saved = await saveKit(maybeSession()?.downloads, file.name, file.data, OBJECT_URL_LIFETIME_MS);
    shell.exportState(request, 'done');
    const notice = savedNotice(file.name, saved);
    if (notice) toast.add(notice);
  } catch (error) {
    shell.exportState(request, 'failed', error instanceof Error ? error.message : String(error));
  } finally {
    toast.close(progress);
    busy = false;
  }
}

/** Whether this browser encodes video, once asked; the asking starts when a board first flows. */
let videoSupport: VideoSupport = 'unknown';
let videoProbe: Promise<void> | undefined;

/** Asks the browser once whether it can make a video, then lists the formats again. */
function probeVideo(): void {
  videoProbe ??= canEncodeBoardVideo().then((yes) => {
    videoSupport = yes ? 'yes' : 'no';
    if (reporting) reportFormats();
  });
}

/** The formats are being reported to the Shell. */
let reporting = false;

/**
 * Reports the export formats to the Shell, disabled while the board is
 * empty; the GIF and the video only while it has flowing arrows, the video
 * disabled in a browser that cannot make one.
 */
function reportFormats(): void {
  const empty = boardIsEmpty();
  const flows = boardFlows();
  if (flows) probeVideo();
  setShellReport({ formats: boardExportFormats({ empty, flows, video: videoSupport }), exports: false, hasContent: !empty });
}

/**
 * Offers the board's exports to the Shell: reports the formats (again
 * whenever the board becomes empty or not, and gains or loses its last
 * flowing arrow) and answers `export_format` requests. Returns a stop
 * function.
 */
export function startExport(): () => void {
  reporting = true;
  reportFormats();
  const unsubscribe = useBoard.subscribe((state, previous) => {
    const elements = state.board.content.elements;
    const before = previous.board.content.elements;
    if (elements === before) return;
    if ((elements.length === 0) !== (before.length === 0) || hasFlowingArrow(elements) !== hasFlowingArrow(before)) reportFormats();
  });
  const stopCommands = onShellCommand((command) => {
    if (command.cmd === 'export_format') void runShellExport(command.request, command.format, command.variant);
  });
  return () => {
    reporting = false;
    unsubscribe();
    stopCommands();
    setShellReport({ formats: undefined, exports: undefined, hasContent: undefined });
  };
}
