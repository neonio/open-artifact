import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  EMPTY_SVG_DATA_URL,
  SCREEN_SKETCH_LIMITS,
  SCREEN_SKETCH_REASONS,
  applyBoardDiff,
  buildBoardFile,
  checkBoardDocuments,
  composeBoard,
  diffBoardContents,
  drawScreenSketch,
  keepSketchMarkup,
  normalizeElement,
  parseBoardContent,
  screenSketchTrouble,
  withoutElementId,
  type BoardElement,
  type DocumentValue,
  type ImageElement,
} from '../src/index.ts';

const SIGN_IN =
  '<main title="Sign in"><h1>Welcome back</h1><p>Sign in to continue to your workspace.</p>' +
  '<input placeholder="Email"><input type="password" placeholder="Password">' +
  '<label><input type="checkbox" checked> Remember me</label><button class="bg-blue-500 text-white">Sign in</button></main>';

function sketch(fields: Record<string, unknown> = {}): ImageElement {
  const [element] = parseBoardContent({ elements: [{ id: 's1', type: 'image', x: 0, y: 0, w: 360, sketch: SIGN_IN, ...fields }] }).elements;
  assert.equal(element?.type, 'image');
  return element as ImageElement;
}

describe('screen sketch drawing', () => {
  it('draws markup into a clean drawing with the words kept apart', () => {
    const drawing = drawScreenSketch(SIGN_IN, 360);
    assert.ok(typeof drawing !== 'string', String(drawing));
    assert.match(drawing.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" data-look="clean" viewBox="0 0 360 \d+(\.\d+)?">/);
    assert.doesNotMatch(drawing.svg, /<text|NaN|Infinity/);
    assert.equal(drawing.w, 360);
    // The title is written first, in the corner above the frame.
    assert.equal(drawing.words[0]?.text, 'Sign in');
    assert.deepEqual([drawing.words[0]?.x, drawing.words[0]?.y], [1, 0]);
    for (const text of ['Welcome back', 'Email', 'Remember me']) assert.ok(drawing.words.some((word) => word.text.includes(text)), text);
  });

  it('draws text it cannot set as smooth waves', () => {
    const drawing = drawScreenSketch('<main><div class="flex gap-4"><div class="w-40"><p>A long paragraph of placeholder text that runs on</p></div></div></main>', 200);
    assert.ok(typeof drawing !== 'string');
    for (const wave of drawing.svg.match(/<path d="M[^"]*q[^"]*"/g) ?? []) assert.match(wave, /q[\d.]+ -?\d+(\.\d+)? [\d.]+ 0(t[\d.]+ 0)*"$/);
  });

  it('says why it could not draw', () => {
    assert.equal(drawScreenSketch('', 360), SCREEN_SKETCH_REASONS.noMarkup);
    assert.equal(drawScreenSketch(SIGN_IN, Number.NaN), SCREEN_SKETCH_REASONS.noWidth);
    assert.match(String(drawScreenSketch('x'.repeat(SCREEN_SKETCH_LIMITS.chars + 1), 360)), /16,000 characters/);
    const deep = `${'<div>'.repeat(20)}deep${'</div>'.repeat(20)}`;
    assert.match(String(drawScreenSketch(deep, 360)), /16 levels of nesting/);
  });

  it('sorts the reasons into what the board tells people', () => {
    assert.equal(screenSketchTrouble(SCREEN_SKETCH_REASONS.boardFull), 'budget');
    assert.equal(screenSketchTrouble(SCREEN_SKETCH_REASONS.noWidth), 'fault');
    assert.equal(screenSketchTrouble(SCREEN_SKETCH_REASONS.failed), 'fault');
    assert.equal(screenSketchTrouble(String(drawScreenSketch('x'.repeat(SCREEN_SKETCH_LIMITS.chars + 1), 360))), 'over');
  });
});

describe('screen sketch elements', () => {
  it('derive their picture, height and words from the markup', () => {
    const element = sketch();
    assert.match(element.src, /^data:image\/svg\+xml;base64,/);
    assert.ok(element.sketchAt !== undefined && element.sketchAt.w === 360 && element.sketchAt.h === element.h);
    assert.ok((element.sketchWords ?? []).length > 3);
    assert.equal(element.sketchWhy, undefined);
  });

  it('stay a grey box without a width, and keep that across reads', () => {
    const element = sketch({ w: undefined });
    assert.equal(element.sketchWhy, SCREEN_SKETCH_REASONS.noWidth);
    assert.equal(element.h, 240);
    assert.equal(element.sketchAt, undefined);
    assert.equal(element.sketchWords, undefined);
    const again = parseBoardContent({ elements: [element] }).elements[0] as ImageElement;
    assert.equal(again.sketchWhy, SCREEN_SKETCH_REASONS.noWidth);
  });

  it('keep only drawing styles a sketch takes', () => {
    assert.equal(sketch({ style: 'marker' }).style, 'marker');
    assert.equal(sketch({ style: 'watercolor' }).style, undefined);
  });

  it('are stored as markup and width only', () => {
    const stored = withoutElementId(sketch({ alt: 'Sign-in screen' }));
    assert.deepEqual(Object.keys(stored).sort(), ['alt', 'sketch', 'type', 'w', 'x', 'y']);
    const grey = withoutElementId(sketch({ w: undefined }));
    assert.equal('w' in grey, false);
  });

  it('keep the fields every element shares', () => {
    const element = sketch({ locked: true, groups: ['g1'], by: 'agent' });
    assert.equal(element.locked, true);
    assert.deepEqual(element.groups, ['g1']);
    assert.equal(element.by, 'agent');
    const stored = withoutElementId(element);
    assert.deepEqual(Object.keys(stored).sort(), ['by', 'groups', 'locked', 'sketch', 'type', 'w', 'x', 'y']);
  });

  it('become a picture when a real picture is written over them', () => {
    const picture = 'data:image/png;base64,iVBORw0KGgo=';
    const composed = composeBoard(
      new Map<string, DocumentValue>([
        ['board/meta', { v: 1, title: 'B', order: ['s1'] }],
        ['elements/s1', { type: 'image', x: 0, y: 0, w: 360, h: 200, src: picture, sketch: SIGN_IN }],
      ]),
    );
    const [element] = parseBoardContent(composed.content).elements as ImageElement[];
    assert.equal(element?.sketch, undefined);
    assert.equal(element?.src, picture);
    assert.equal(element?.sketchWhy, SCREEN_SKETCH_REASONS.picture);
  });

  it('greys the sketches past the board budget, and keeps them grey until the board is read again', () => {
    const elements = Array.from({ length: 400 }, (_, n) => ({ id: `s${n}`, type: 'image', x: n * 400, y: 0, w: 360, sketch: SIGN_IN.replace('Sign in', `Screen ${n}`) }));
    const parsed = parseBoardContent({ elements }).elements as ImageElement[];
    const first = parsed.findIndex((element) => element.sketchAt === undefined);
    assert.ok(first > 0, 'some are drawn');
    assert.ok(parsed.slice(first).every((element) => element.sketchWhy === SCREEN_SKETCH_REASONS.boardFull));
    const nudged = normalizeElement({ ...parsed[first]!, x: -500 }) as ImageElement;
    assert.equal(nudged.sketchWhy, SCREEN_SKETCH_REASONS.boardFull, 'between reads it stays grey');
    assert.equal(nudged.src, EMPTY_SVG_DATA_URL);
    const reread = parseBoardContent({ elements: [{ ...parsed[first]!, x: -500 }] }).elements[0] as ImageElement;
    assert.ok(reread.sketchAt !== undefined, 'a board read decides again');
  });
});

describe('screen sketch check', () => {
  const documents = (fields: Record<string, unknown>): Map<string, DocumentValue> =>
    new Map<string, DocumentValue>([
      ['board/meta', { v: 1, title: 'B', order: ['s1'] }],
      ['elements/s1', { type: 'image', x: 0, y: 0, ...fields } as DocumentValue],
    ]);

  it('passes a sketch with markup and a width', () => {
    assert.deepEqual(checkBoardDocuments(documents({ w: 360, sketch: SIGN_IN })), []);
  });

  it('asks for markup of a size it draws and for a numeric width', () => {
    const long = checkBoardDocuments(documents({ w: 360, sketch: 'x'.repeat(16001) }));
    assert.ok(long.some((finding) => finding.level === 'error' && finding.message.includes('1 to 16000 characters')));
    const empty = checkBoardDocuments(documents({ w: 360, sketch: '' }));
    assert.ok(empty.some((finding) => finding.level === 'error' && finding.message.includes('1 to 16000 characters')));
    const unsized = checkBoardDocuments(documents({ sketch: SIGN_IN }));
    assert.ok(unsized.some((finding) => finding.level === 'error' && finding.message.includes('numeric width "w"')));
  });
});

describe('screen sketch history and files', () => {
  it('never puts back older markup: undo keeps what the sketch shows now', () => {
    const before = sketch();
    const moved = { ...before, x: 200 };
    const diff = diffBoardContents({ elements: [before] }, { elements: [moved] });
    assert.ok(diff !== null);
    const rewritten = sketch({ x: 200, sketch: SIGN_IN.replace('Welcome back', 'Hello again') });
    const undone = applyBoardDiff({ elements: [rewritten] }, diff, 'back').elements[0] as ImageElement;
    assert.equal(undone.x, 0);
    assert.equal(undone.sketch, rewritten.sketch);
    assert.equal(undone.src, rewritten.src);
    assert.deepEqual(undone.sketchAt, rewritten.sketchAt);
  });

  it('keepSketchMarkup leaves other elements alone', () => {
    const note = { id: 'n', type: 'note', x: 0, y: 0, text: 'hi' } as BoardElement;
    assert.equal(keepSketchMarkup(note, note), note);
  });

  it('puts the words in the board file outline, whatever its picture item holds', () => {
    const element = sketch();
    const picture = { id: element.id, type: 'image' as const, x: 0, y: 0, w: 360, h: 200, src: 'data:image/png;base64,AAAA' };
    for (const items of [[], [picture]]) {
      const file = buildBoardFile({ title: 'B', content: { elements: [element] } }, items);
      assert.match(file.outline, /Welcome back/);
      assert.doesNotMatch(file.outline, /<main/);
    }
  });
});
