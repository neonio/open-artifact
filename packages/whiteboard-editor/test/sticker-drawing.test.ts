/**
 * Tests of stickers the agent draws: what it is asked, how its answers are
 * read while they come and once complete, the reasons a drawing fails, and
 * the marks a drawn sticker paints.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeElement, readLineDrawing, readPixelDrawing, type StickerDrawing, type StickerElement } from '@openartifactsai/whiteboard-core';
import { startStickerParty, stickerAnimation, useStickerParty } from '../src/lib/sticker-party.ts';
import { setBoardSnapshot } from '../src/state/board.ts';
import {
  ASKED_GRID_SIDE,
  STICKER_CHANGE_FAILURE_TEXT,
  STICKER_DRAW_FAILURE_TEXT,
  STICKER_REPLY_CHAR_LIMIT,
  drawingFromReply,
  readLinesReply,
  readPixelsReply,
  replyLooksLikeDrawing,
  replySaysNone,
  sampleFailureReason,
  sketchFromReply,
  stickerChangeTurns,
  stickerFailureText,
  stickerPrompt,
  wordCanBeDrawn,
} from '../src/lib/sticker-asks.ts';
import { PICTURE_BOX, drawnStickerMove, fillLoop, hatchLines, markPathData, paintPictureMarks, pixelMarks, seededRandom, stickerPicture, type PictureCanvas } from '../src/lib/sticker-picture.ts';
import { drawStickerWithAgent, stickerDrawAvailability, type StickerDrawRequest, type StickerSampler } from '../src/services/sticker-drawing.ts';

const LINES_REPLY = ['hue green', 'f M30 80 C30 50 70 50 70 80 Z', '- M50 52 L50 30', 'p m40 40 l10 0 l0 10 z'].join('\n');
const row = (cells: string) => cells.padEnd(ASKED_GRID_SIDE, '.');
const PIXEL_ROWS = Array.from({ length: ASKED_GRID_SIDE }, (_, i) => (i >= 4 && i < 8 ? row('....kkkkgggg') : row('')));
const PIXELS_REPLY = ['move hop', ...PIXEL_ROWS].join('\n');

describe('asking for a sticker', () => {
  it('offers words of two characters, or one that is not plain ASCII', () => {
    assert.equal(wordCanBeDrawn('a'), false);
    assert.equal(wordCanBeDrawn('ox'), true);
    assert.equal(wordCanBeDrawn('猫'), true);
  });

  it('asks for the word, in the form of the pack', () => {
    assert.match(stickerPrompt('owl', 'lines'), /"owl"/);
    assert.match(stickerPrompt('owl', 'lines'), /hue/);
    assert.match(stickerPrompt('owl', 'pixels'), /16 by 16/);
  });

  it('gives its own examples in a form that reads back as a drawing', () => {
    const example = (kind: 'lines' | 'pixels') => stickerPrompt('x', kind).split('for instance:\n')[1]!;
    assert.equal(drawingFromReply('mug', example('lines'), 'lines')?.kind, 'lines');
    assert.equal(drawingFromReply('leaf', example('pixels'), 'pixels')?.kind, 'pixels');
  });

  it('goes on from the last answer to make a change', () => {
    const turns = stickerChangeTurns('ask', 'answer', 'make it red');
    assert.deepEqual(
      turns.map((turn) => turn.role),
      ['user', 'assistant', 'user'],
    );
    assert.match(turns[2]!.content, /make it red/);
  });
});

describe('reading an answer', () => {
  it('reads a flat icon: hue and one shape a line', () => {
    const strokes = ['M30 80 C30 50 70 50 70 80 Z', 'M50 52 L50 30', 'm40 40 l10 0 l0 10 z'];
    assert.deepEqual(drawingFromReply('pot', LINES_REPLY, 'lines'), { kind: 'lines', ...readLineDrawing({ title: 'pot', strokes, fills: 'f-p', hue: 'green' })! });
  });

  it('reads pixels and a move', () => {
    const drawing = drawingFromReply('box', PIXELS_REPLY, 'pixels')!;
    assert.equal(drawing.kind, 'pixels');
    assert.deepEqual(drawing, { kind: 'pixels', ...readPixelDrawing({ title: 'box', grid: PIXEL_ROWS.join(''), move: 'hop' })! });
  });

  it('leaves out the line still being written', () => {
    const partial = 'hue blue\nf M10 10 L90 10 L50 90 Z\n- M20 20 L3';
    assert.equal(readLinesReply(partial, false).strokes.length, 1);
    assert.equal(readLinesReply(partial, true).strokes.length, 2);
    assert.equal(readPixelsReply(PIXEL_ROWS.slice(0, 5).join('\n') + '\n....kk', false).rows.length, 5);
  });

  it('shows a sketch while the answer comes', () => {
    assert.equal(sketchFromReply('pot', 'hue green\n', 'lines'), undefined);
    assert.equal(sketchFromReply('pot', 'hue green\nf M30 80 L70 80 L50 40 Z\n', 'lines')?.kind, 'lines');
    const sketch = sketchFromReply('box', `${PIXEL_ROWS.slice(0, 6).join('\n')}\n`, 'pixels') as Extract<StickerDrawing, { kind: 'pixels' }>;
    assert.equal(sketch.grid.length, ASKED_GRID_SIDE * ASKED_GRID_SIDE);
  });

  it('fits rows a little off in length, and skips lines that are not rows', () => {
    const rows = PIXEL_ROWS.map((line, i) => (i === 5 ? `${line}..` : line));
    const drawing = drawingFromReply('box', ['Here it is:', ...rows].join('\n'), 'pixels');
    assert.equal(drawing?.kind, 'pixels');
  });

  it('reads past nothing beyond the answer limit', () => {
    const long = `${LINES_REPLY}\n${'- M1 1 L2 2\n'.repeat(400)}`;
    assert.ok(long.length > STICKER_REPLY_CHAR_LIMIT);
    assert.ok(readLinesReply(long).strokes.length <= 32);
  });

  it('tells a refusal from a broken drawing', () => {
    assert.equal(replySaysNone('none'), true);
    assert.equal(replySaysNone('**None.**'), true);
    assert.equal(replySaysNone('I drew none of the details'), false);
    assert.equal(replyLooksLikeDrawing('f M10 10 L', 'lines'), true);
    assert.equal(replyLooksLikeDrawing('Sorry, I cannot.', 'lines'), false);
    assert.equal(drawingFromReply('pot', 'Sorry, I cannot.', 'lines'), undefined);
  });
});

describe('when a drawing does not come', () => {
  it('maps call failures to what the person is told', () => {
    assert.equal(sampleFailureReason('cancelled'), 'stopped');
    assert.equal(sampleFailureReason('rate_limited'), 'try_later');
    assert.equal(sampleFailureReason('refused'), 'cannot');
    assert.equal(sampleFailureReason('empty_completion'), 'cannot');
    for (const code of ['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed']) assert.equal(sampleFailureReason(code), 'away');
    assert.equal(sampleFailureReason('session_expired'), 'signed_out');
    assert.equal(sampleFailureReason('upstream_error'), 'failed');
    assert.equal(sampleFailureReason(undefined), 'failed');
  });

  it('says a change could not be made in its own words', () => {
    assert.equal(stickerFailureText('cannot', false), STICKER_DRAW_FAILURE_TEXT.cannot);
    assert.equal(stickerFailureText('cannot', true), STICKER_CHANGE_FAILURE_TEXT);
    assert.equal(stickerFailureText('garbled', true), STICKER_DRAW_FAILURE_TEXT.garbled);
    assert.ok(Object.values(STICKER_DRAW_FAILURE_TEXT).every((text) => text.startsWith('The agent') || !/agent/.test(text)));
  });
});

describe('drawn sticker pictures', () => {
  const pot = drawingFromReply('pot', LINES_REPLY, 'lines')!;

  it('paints a flat icon in written order: fill, then its ink line', () => {
    const { kind, marks } = stickerPicture(pot, 'pot');
    assert.equal(kind, 'pictogram');
    assert.deepEqual(
      marks.map((mark) => mark.kind),
      ['area', 'line', 'line', 'area', 'line'],
    );
  });

  it('wobbles the same way for the same seed, and stays in the box', () => {
    const a = JSON.stringify(stickerPicture(pot, 'seed-a').marks);
    assert.equal(JSON.stringify(stickerPicture({ ...pot }, 'seed-a').marks), a);
    assert.notEqual(JSON.stringify(stickerPicture(pot, 'seed-b').marks), a);
    for (const mark of stickerPicture(pot, 'seed-a').marks) {
      const points = mark.kind === 'line' ? mark.points : mark.kind === 'area' ? mark.rings.flat() : [];
      assert.ok(points.every((value) => value > -2 && value < PICTURE_BOX + 2));
    }
  });

  it('colours a doodle inside its largest closed loop', () => {
    const doodle: StickerDrawing = { kind: 'lines', title: 'ball', strokes: ['M10 50 A40 40 0 1 1 90 50 A40 40 0 1 1 10 50 Z', 'M45 45 L55 55'], hue: 'blue' };
    const marks = stickerPicture(doodle, 'ball').marks;
    assert.equal(marks[0]?.kind, 'area');
    assert.ok(marks.filter((mark) => mark.kind === 'line').length > 4);
    const plain = stickerPicture({ ...doodle, hue: undefined } as StickerDrawing, 'ball').marks;
    assert.ok(plain.every((mark) => mark.kind === 'line'));
  });

  it('finds no loop in open strokes, and hatches inside a square', () => {
    assert.equal(fillLoop([[0, 0, 50, 0]]), undefined);
    const square = [10, 10, 60, 10, 60, 60, 10, 60, 10, 10];
    assert.ok(fillLoop([square]));
    const lines = hatchLines(square, seededRandom('x'));
    assert.ok(lines.length > 10);
    assert.ok(lines.flat().every((value) => value > 8 && value < 62));
  });

  it('paints pixel runs of one colour as one rectangle', () => {
    const marks = pixelMarks(PIXEL_ROWS.join(''));
    assert.equal(marks.length, 2);
    assert.ok(marks.every((mark) => mark.rects.length === 4));
    assert.match(markPathData(marks[0]!), /^M[\d.]+ [\d.]+h/);
  });

  it('draws a pixel sticker’s pose as a second frame', () => {
    const grid = PIXEL_ROWS.join('');
    const pose = grid.replace('kkkk', 'rrrr');
    const picture = stickerPicture({ kind: 'pixels', title: 'box', grid, pose }, 'box');
    assert.ok(picture.pose && picture.pose.length > 0);
  });
});

type SampleCall = { input: Parameters<StickerSampler>[0]; options: NonNullable<Parameters<StickerSampler>[1]> };

/** A `sample` that answers with `reply` (streamed in pieces), or as `answer` says. */
function fakeSampler(answer: string[] | ((call: SampleCall) => Promise<string>), state: 'granted' | 'denied' | 'none' = 'granted') {
  const calls: SampleCall[] = [];
  const sampler: StickerSampler = Object.assign(
    async (input: SampleCall['input'], options: SampleCall['options'] = {}) => {
      const call = { input, options };
      calls.push(call);
      let text = '';
      if (typeof answer === 'function') text = await answer(call);
      else
        for (const piece of answer) {
          await Promise.resolve();
          text += piece;
          options.onText?.({ text, delta: piece });
        }
      return { text, truncated: false, modelTierApplied: 'default' as const };
    },
    { state: async () => state },
  );
  return { sampler, calls };
}

const ask = (word: string, extra: Partial<StickerDrawRequest> = {}): StickerDrawRequest => ({ word, kind: 'lines', again: false, signal: new AbortController().signal, onSketch: () => {}, ...extra });
const reject = (code: string) => async (): Promise<string> => Promise.reject({ code, message: code });

describe('the agent drawing a sticker', () => {
  it('asks at low effort, shows the sketch as it comes, and keeps the answer', async () => {
    const { sampler, calls } = fakeSampler(LINES_REPLY.split(/(?<=\n)/));
    const sketches: number[] = [];
    const outcome = await drawStickerWithAgent(ask('kettle', { onSketch: (sketch) => sketches.push(sketch?.kind === 'lines' ? sketch.strokes.length : 0) }), sampler);
    assert.equal(outcome.how, 'drawn');
    assert.equal(calls[0]!.options.effort, 'low');
    assert.equal(calls[0]!.options.cache, undefined, 'a first ask may come from the cache');
    assert.ok(sketches.length >= 2 && sketches.at(-1)! >= 2, `sketches: ${sketches}`);
    if (outcome.how === 'drawn') assert.equal(outcome.made.reply, LINES_REPLY);
  });

  it('asks afresh after a drawing of the same word, when asked again, and for a change', async () => {
    const { sampler, calls } = fakeSampler([LINES_REPLY]);
    const first = await drawStickerWithAgent(ask('kettle'), sampler);
    await drawStickerWithAgent(ask('lamp', { again: true }), sampler);
    assert.equal(first.how, 'drawn');
    if (first.how !== 'drawn') return;
    await drawStickerWithAgent(ask('kettle', { change: { made: first.made, note: 'taller' } }), sampler);
    assert.deepEqual(
      calls.map((call) => call.options.cache),
      [false, false, false],
    );
    assert.ok(Array.isArray(calls[2]!.input), 'a change goes on from the last answer');
  });

  it('stops an answer that runs past the limit and reads what came', async () => {
    const long = `${LINES_REPLY}\n${'- M1 1 L2 2\n'.repeat(400)}`;
    const { sampler } = fakeSampler(({ options }) =>
      new Promise((_, rejectCall) => {
        options.signal?.addEventListener('abort', () => rejectCall({ code: 'cancelled', message: 'cancelled', text: long }));
        options.onText?.({ text: long, delta: long });
      }),
    );
    const outcome = await drawStickerWithAgent(ask('ladder'), sampler);
    assert.equal(outcome.how, 'drawn');
  });

  it('tells a refusal, a broken drawing, a busy source and a stop apart', async () => {
    assert.deepEqual(await drawStickerWithAgent(ask('cloud'), fakeSampler(['none']).sampler), { how: 'failed', why: 'cannot' });
    assert.deepEqual(await drawStickerWithAgent(ask('cloud'), fakeSampler(['hue blue\nf M10 10 L']).sampler), { how: 'failed', why: 'garbled' });
    assert.deepEqual(await drawStickerWithAgent(ask('cloud'), fakeSampler(reject('rate_limited')).sampler), { how: 'failed', why: 'try_later' });
    const stop = new AbortController();
    const outcome = drawStickerWithAgent(ask('cloud', { signal: stop.signal }), fakeSampler(({ options }) => new Promise((_, rejectCall) => options.signal?.addEventListener('abort', () => rejectCall({ code: 'cancelled', message: 'cancelled' })))).sampler);
    stop.abort();
    assert.deepEqual(await outcome, { how: 'stopped' });
  });

  it('is off without sample, and away once the person turned it down', async () => {
    assert.equal(await stickerDrawAvailability(null), 'off');
    assert.equal(await stickerDrawAvailability(fakeSampler([LINES_REPLY], 'denied').sampler), 'away');
    assert.equal(await stickerDrawAvailability(fakeSampler([LINES_REPLY], 'none').sampler), 'yes');
    assert.deepEqual(await drawStickerWithAgent(ask('cloud'), fakeSampler(reject('not_granted')).sampler), { how: 'failed', why: 'away' });
    assert.equal(await stickerDrawAvailability(fakeSampler([LINES_REPLY], 'granted').sampler), 'away', 'stays away for the page');
  });
});

describe('painting a drawn sticker', () => {
  it('draws each mark once, scaled into its place', () => {
    const log: string[] = [];
    const points: number[][] = [];
    const ctx: PictureCanvas = {
      save: () => log.push('save'),
      restore: () => log.push('restore'),
      beginPath: () => {},
      moveTo: (x: number, y: number) => void points.push([x, y]),
      lineTo: (x: number, y: number) => void points.push([x, y]),
      closePath: () => {},
      rect: (x: number, y: number) => void points.push([x, y]),
      stroke: () => log.push('stroke'),
      fill: () => log.push('fill'),
      lineCap: 'butt',
      lineJoin: 'miter',
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 1,
    };
    const pot = drawingFromReply('pot', LINES_REPLY, 'lines')!;
    const { marks } = stickerPicture(pot, 'pot');
    paintPictureMarks(ctx, marks, 200, 300, 50);
    assert.equal(log.filter((entry) => entry === 'stroke').length, marks.filter((mark) => mark.kind === 'line').length);
    assert.equal(log.filter((entry) => entry === 'fill').length, marks.filter((mark) => mark.kind !== 'line').length);
    assert.ok(points.every(([x, y]) => x! >= 198 && x! <= 252 && y! >= 298 && y! <= 352), 'inside the 50 px box at (200, 300)');
    const pixels = stickerPicture({ kind: 'pixels', title: 'box', grid: PIXEL_ROWS.join('') }, 'box').marks;
    log.length = 0;
    paintPictureMarks(ctx, pixels, 0, 0, 100);
    assert.deepEqual(log, ['save', 'fill', 'fill', 'restore']);
  });
});

describe('drawn stickers moving', () => {
  it('hop unless the drawing names a move; pixels with a pose flip to it instead', () => {
    const grid = PIXEL_ROWS.join('');
    const pose = `x${grid.slice(1)}`;
    assert.equal(drawnStickerMove({ kind: 'lines', title: 'cup', strokes: ['M10 10 L90 90'] }), 'hop');
    assert.equal(drawnStickerMove({ kind: 'lines', title: 'cup', strokes: ['M10 10 L90 90'], move: 'sparkle' }), 'sparkle');
    assert.equal(drawnStickerMove({ kind: 'pixels', title: 'box', grid }), 'hop');
    assert.equal(drawnStickerMove({ kind: 'pixels', title: 'box', grid, move: 'still' }), 'hop');
    assert.equal(drawnStickerMove({ kind: 'pixels', title: 'box', grid, pose }), 'still');
    assert.equal(drawnStickerMove({ kind: 'pixels', title: 'box', grid, pose, move: 'bob' }), 'bob');
  });

  it('move when the shared timer runs out, without counting as animated emoji', () => {
    const drawn = normalizeElement({ type: 'sticker', id: 'd1', x: 0, y: 0, title: 'cup', strokes: ['M10 10 L90 90'] }) as StickerElement;
    assert.equal(stickerAnimation(drawn), undefined, 'its stand-in glyph does not play');
    setBoardSnapshot({ title: 'Board', content: { elements: [drawn] } }, { status: 'ready', pending: 0 });
    startStickerParty();
    assert.equal(useStickerParty.getState().playing.has('d1'), true);
  });
});

