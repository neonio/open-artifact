/**
 * Asking the agent to draw a sticker: the words it is asked with, how its
 * answer is read (while it is still being written, too), and what to tell
 * the person when it does not work out.
 *
 * Two kinds, after the picker's pack: `lines` (Icons) is a flat icon of
 * strokes, each solid, pale or outline only, in one hue; `pixels` (Emoji)
 * is a 16 × 16 grid in the sticker letters.
 *
 * The answer, one item a line:
 *
 *     lines                          pixels
 *     hue green                      move hop
 *     f M30 80 C30 50 70 50 70 80Z   ....kkkkkkkk....
 *     - M50 52 L50 30                ...kgggggggk....   (16 rows)
 *
 * or `none` when it cannot be drawn.
 */

import { uiText } from '../i18n/locale.ts';
import {
  LINE_STICKER_LIMITS,
  PIXEL_GRIDS,
  PIXEL_STICKER_MOVES,
  STICKER_HUES,
  readLineDrawing,
  readPixelDrawing,
  type StickerDrawing,
  type StickerHue,
} from '@openartifactsai/whiteboard-core';

/** What the agent draws: a flat icon of lines, or pixels. */
export type StickerDrawKind = 'lines' | 'pixels';

/** Longest answer read, in characters: past it the call stops and what came so far counts. */
export const STICKER_REPLY_CHAR_LIMIT = 3000;
/** Longest change request, in characters. */
export const STICKER_CHANGE_CHARS = 120;
/** Side of the grid the agent fills. */
export const ASKED_GRID_SIDE = 16;

/** Why a drawing did not come. */
export type StickerDrawFailure = 'cannot' | 'garbled' | 'try_later' | 'away' | 'signed_out' | 'failed';

/** What the person reads (and hears) when a drawing did not come. */
export const STICKER_DRAW_FAILURE_TEXT: Readonly<Record<StickerDrawFailure, string>> = {
  cannot: uiText('The agent couldn\u2019t draw that one. Try another word.'),
  garbled: uiText('The agent couldn\u2019t finish that drawing. Try again.'),
  try_later: uiText('The agent is temporarily unavailable. Try again later.'),
  away: uiText('The agent isn\u2019t available here.'),
  signed_out: uiText('Session expired. Sign in again to continue.'),
  failed: uiText('Request couldn\u2019t be processed. Try again.'),
};
/** A change that could not be drawn. */
export const STICKER_CHANGE_FAILURE_TEXT = uiText('The agent couldn\u2019t make that change. Try other words.');
/** Said wherever a request starts. */
export const USAGE_DRAWDOWN_TEXT = uiText('Each request draws down your usage.');
/** The agent cannot be asked from this page. */
export const AGENT_AWAY_TEXT = STICKER_DRAW_FAILURE_TEXT.away;

/** One turn of an ask that goes on from an earlier answer. */
export interface StickerTurn {
  role: 'user' | 'assistant';
  content: string;
}

/** The failure text, for a first drawing or a change. */
export function stickerFailureText(why: StickerDrawFailure, change: boolean): string {
  return why === 'cannot' && change ? STICKER_CHANGE_FAILURE_TEXT : STICKER_DRAW_FAILURE_TEXT[why];
}

/** A failed call's code as the reason the person is given; `stopped` when it was called off. */
export function sampleFailureReason(code: string | undefined): StickerDrawFailure | 'stopped' {
  switch (code) {
    case 'cancelled':
      return 'stopped';
    case 'rate_limited':
      return 'try_later';
    case 'refused':
    case 'empty_completion':
      return 'cannot';
    case 'not_granted':
    case 'sampling_disabled':
    case 'not_declared':
    case 'capability_disabled':
    case 'capability_removed':
      return 'away';
    case 'session_expired':
      return 'signed_out';
    default:
      return 'failed';
  }
}

/** Whether a typed word is worth offering to draw: two characters, or one that is not plain ASCII. */
export function wordCanBeDrawn(word: string): boolean {
  return [...word].length >= 2 || /[^\u0000-\u007f]/.test(word);
}

const PIXEL_LETTERS = PIXEL_GRIDS[16];

/** The words a first drawing is asked with. */
export function stickerPrompt(word: string, kind: StickerDrawKind): string {
  const subject = `Draw a sticker of "${word}" for a whiteboard. It is seen small, so keep it to one simple, recognisable thing with no words.`;
  if (kind === 'lines') {
    return [
      subject,
      '',
      'Draw it as a flat icon in a 100 by 100 box (0,0 is the top left), filling most of the box.',
      `Answer with lines only, nothing else. First "hue" and one colour: ${STICKER_HUES.filter((hue) => hue !== 'vermilion').join(', ')}.`,
      'Then one shape a line: a mark, a space and an SVG path (M L H V C S Q T A Z, absolute or relative, numbers only).',
      'The mark says how the shape is painted: "f" filled with the colour, "p" filled with a pale tint of it, "-" only its outline.',
      'Every shape gets a dark outline. Later shapes cover earlier ones, so put the big body first and details after.',
      `Use at most ${LINE_STICKER_LIMITS.strokes} shapes and ${LINE_STICKER_LIMITS.chars} characters of paths in all.`,
      'If you cannot draw it, answer "none".',
      '',
      'A mug of tea, for instance:',
      'hue ochre',
      'p M24 34 L70 34 L66 84 Q65 90 58 90 L36 90 Q29 90 28 84 Z',
      'f M27 46 L68 46 L66 70 L29 70 Z',
      '- M70 44 C88 44 88 70 67 70',
      '- M40 24 Q44 18 40 12 M54 24 Q58 18 54 12',
    ].join('\n');
  }
  return [
    subject,
    '',
    `Draw it as pixel art on a ${ASKED_GRID_SIDE} by ${ASKED_GRID_SIDE} grid: answer with exactly ${ASKED_GRID_SIDE} rows of ${ASKED_GRID_SIDE} letters, nothing else.`,
    'Letters: "." empty, "k" dark outline, r red, o orange-yellow, g green, b blue, m purple, p pink, n brown, y grey, W cream white;',
    '2 to 9 are pale tints of r, p, o, g, b, m, n and y, in that order.',
    'Outline the shape in "k", fill it with colours, and leave a row or column of "." around it.',
    `Before the rows you may add one line "move" and one of: ${PIXEL_STICKER_MOVES.join(', ')}, for how it moves when it lands.`,
    'If you cannot draw it, answer "none".',
    '',
    'A small green leaf, for instance:',
    'move bob',
    '................',
    '................',
    '.........kkk....',
    '.......kkgggk...',
    '......kgggggk...',
    '.....kggg5ggk...',
    '....kggg5gggk...',
    '....kgg5gggk....',
    '...kgg5gggk.....',
    '...kg5gggk......',
    '...k5ggkk.......',
    '..k5kkk.........',
    '..kk............',
    '.k..............',
    '................',
    '................',
  ].join('\n');
}

/** The turns that ask for a change to the last drawing: the first ask, that answer, and the change. */
export function stickerChangeTurns(prompt: string, reply: string, change: string): StickerTurn[] {
  return [
    { role: 'user', content: prompt },
    { role: 'assistant', content: reply },
    { role: 'user', content: `Change the drawing: ${change}\nAnswer with the whole drawing again, in the same form, nothing else.` },
  ];
}

/** The reply's whole lines, trimmed: a line still being written (or past the limit) is left out. */
function replyLines(reply: string, complete: boolean): string[] {
  const kept = reply.slice(0, STICKER_REPLY_CHAR_LIMIT);
  const lines = kept.split('\n');
  if (!complete || reply.length > STICKER_REPLY_CHAR_LIMIT) lines.pop();
  return lines.map((line) => line.trim().replace(/^`+|`+$/g, ''));
}

/** The first word of a short line, lower case, without marks around it. */
function lineWord(line: string): string | undefined {
  if (line.length > 24) return undefined;
  const words = line.toLowerCase().match(/[a-z]+/g);
  return words?.[0];
}

/** The answer says it cannot draw it. */
export function replySaysNone(reply: string, complete = true): boolean {
  return replyLines(reply, complete).some((line) => line.length <= 24 && /^[^a-z]*none[^a-z]*$/i.test(line));
}

const STROKE_LINE = /^([fp-])\s+([MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+)$/;

/** What a lines answer holds so far. */
export interface LinesSketch {
  strokes: string[];
  fills: string;
  hue?: StickerHue;
}

/** Reads a lines answer, complete or still coming. */
export function readLinesReply(reply: string, complete = true): LinesSketch {
  const strokes: string[] = [];
  let fills = '';
  let hue: StickerHue | undefined;
  for (const line of replyLines(reply, complete)) {
    if (/^hue\b/i.test(line)) {
      const named = STICKER_HUES.find((name) => name === lineWord(line.replace(/^hue/i, '')));
      if (named !== undefined) hue = named;
      continue;
    }
    const stroke = STROKE_LINE.exec(line);
    if (stroke === null || strokes.length >= LINE_STICKER_LIMITS.strokes) continue;
    strokes.push(stroke[2]!.trim());
    fills += stroke[1];
  }
  return { strokes, fills, ...(hue !== undefined ? { hue } : {}) };
}

/** What a pixels answer holds so far. */
export interface PixelsSketch {
  rows: string[];
  move?: (typeof PIXEL_STICKER_MOVES)[number];
}

/** A row the agent wrote, if it is one: only grid letters, about the right length, made the right length. */
function gridRow(line: string): string | undefined {
  const cells = line.replace(/\s+/g, '');
  if (cells.length < ASKED_GRID_SIDE - 4 || cells.length > ASKED_GRID_SIDE + 4) return undefined;
  if (![...cells].every((cell) => PIXEL_LETTERS.includes(cell))) return undefined;
  return cells.slice(0, ASKED_GRID_SIDE).padEnd(ASKED_GRID_SIDE, '.');
}

/** Reads a pixels answer, complete or still coming. */
export function readPixelsReply(reply: string, complete = true): PixelsSketch {
  const rows: string[] = [];
  let move: PixelsSketch['move'];
  for (const line of replyLines(reply, complete)) {
    if (/^move\b/i.test(line)) {
      move = PIXEL_STICKER_MOVES.find((name) => name === lineWord(line.replace(/^move/i, ''))) ?? move;
      continue;
    }
    const row = gridRow(line);
    if (row !== undefined && rows.length < ASKED_GRID_SIDE) rows.push(row);
  }
  return { rows, ...(move !== undefined ? { move } : {}) };
}

/** The grid of rows so far, empty rows below. */
export function sketchGrid(rows: readonly string[]): string {
  return rows.join('').padEnd(ASKED_GRID_SIDE * ASKED_GRID_SIDE, '.');
}

/** The sticker an answer makes, or `undefined` when it makes none. */
export function drawingFromReply(word: string, reply: string, kind: StickerDrawKind, complete = true): StickerDrawing | undefined {
  if (kind === 'pixels') {
    const { rows, move } = readPixelsReply(reply, complete);
    if (rows.length < ASKED_GRID_SIDE / 2) return undefined;
    const pixels = readPixelDrawing({ title: word, grid: sketchGrid(rows), move });
    return pixels === undefined ? undefined : { kind: 'pixels', ...pixels };
  }
  const { strokes, fills, hue } = readLinesReply(reply, complete);
  const lines = readLineDrawing({ title: word, strokes, fills, hue: hue ?? 'grey' });
  return lines === undefined ? undefined : { kind: 'lines', ...lines };
}

/** Whether an answer was trying to be a drawing (and so a broken one, not a refusal). */
export function replyLooksLikeDrawing(reply: string, kind: StickerDrawKind): boolean {
  return kind === 'pixels' ? readPixelsReply(reply).rows.length > 0 : readLinesReply(reply).strokes.length > 0;
}

/** What a partial answer shows while it is written, as a drawing that may not pass the checks yet. */
export function sketchFromReply(word: string, reply: string, kind: StickerDrawKind): StickerDrawing | undefined {
  if (kind === 'pixels') {
    const { rows } = readPixelsReply(reply, false);
    return rows.length === 0 ? undefined : { kind: 'pixels', title: word, grid: sketchGrid(rows) };
  }
  const { strokes, fills, hue } = readLinesReply(reply, false);
  return strokes.length === 0 ? undefined : { kind: 'lines', title: word, strokes, fills, hue: hue ?? 'grey' };
}
