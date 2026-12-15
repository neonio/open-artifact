import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeElement } from '../src/normalize.ts';
import {
  appendElement,
  arrowNeedsEndsMessage,
  duplicateSelection,
  isPastedTable,
  keepEmbedStatesFrom,
  linkCardFromPaste,
  moveElements,
  newArrowEnds,
  nextNoteBeside,
  normalizeBoardContent,
  arrowsLeftHanging,
  embedAccessKeys,
  pasteElements,
  pastePlacementOffset,
  patchElement,
  recolorElements,
  removeElements,
  reorderElements,
  restampPastedStickers,
  restoreGeometryFrom,
  setArrowEnds,
  setArrowHeads,
  stepElementOrder,
  tableFromPaste,
  tidyUpSelection,
  DEFAULT_ARROW_LENGTH,
} from '../src/edits.ts';
import {
  alignSelection,
  applyMoveDrag,
  applyResizeDrag,
  captureRotationStart,
  collectMoveIds,
  distributeOffsets,
  distributeSelection,
  elementsToCopy,
  findFreePasteOffset,
  idsTakenAlong,
  rotatableSelection,
  rotateElements,
  rotationKeyStep,
  selectionChromeFor,
  ELEMENT_KIND_AFFORDANCES,
  topLevelSelectedIds,
  type TextResizeFitting,
} from '../src/selection.ts';
import { elementLayoutBox } from '../src/geometry.ts';
import type { ArrowElement, ContainerElement, ShapeElement, StrokeElement, BoardContent, BoardElement, HtmlElement, NoteElement, StickerElement } from '../src/schema.ts';
import { FACE_STICKER_ART, MAX_BOARD_ELEMENTS } from '../src/schema.ts';

const note = (id: string, x: number, y: number, extra: Partial<NoteElement> = {}): NoteElement => ({
  type: 'note',
  id,
  x,
  y,
  w: 160,
  h: 160,
  color: 'yellow',
  text: '',
  tilt: 0,
  ...extra,
});

const arrow = (id: string, from: ArrowElement['from'], to: ArrowElement['to']): ArrowElement => ({ type: 'arrow', id, from, to, head: 'end', dash: false, color: 'ink' });

const ids = (content: BoardContent): string[] => content.elements.map((element) => element.id);

describe('basic edits', () => {
  it('normalizes the original author stamp on imported shapes', () => {
    const shape = normalizeElement({ type: 'shape', id: 's', kind: 'rect', x: 0, y: 0, w: 100, h: 100, by: 'agent', text: 'From an agent' });
    assert.ok(shape?.type === 'shape' && shape.by === 'agent');
  });

  it('keeps the same object when normalization changes nothing', () => {
    const content: BoardContent = { elements: [note('a', 0, 0)] };
    assert.equal(normalizeBoardContent(content), content);
  });

  it('appends within the element limit and keeps other content fields', () => {
    const timer = { durationMs: 60_000, endsAt: null };
    const content = { elements: [note('a', 0, 0)], timer } as BoardContent;
    const next = appendElement(content, note('b', 10, 10));
    assert.deepEqual(ids(next), ['a', 'b']);
    assert.equal(next.timer, timer);
    const full: BoardContent = { elements: Array.from({ length: MAX_BOARD_ELEMENTS }, (_, index) => note(`n${index}`, 0, 0)) };
    assert.equal(appendElement(full, note('x', 0, 0)), full);
  });

  it('removes attached arrows with their ends', () => {
    const content: BoardContent = { elements: [note('a', 0, 0), note('b', 300, 0), arrow('x', 'a', 'b'), arrow('y', [0, 0], [50, 50])] };
    assert.deepEqual(ids(removeElements(content, new Set(['a']))), ['b', 'y']);
  });

  it('patches, recolors and restores geometry', () => {
    const content: BoardContent = { elements: [note('a', 0, 0), note('b', 300, 0, { color: 'pink' })] };
    assert.equal(patchElement(content, 'missing', { x: 5 }), content);
    const moved = patchElement(content, 'a', { x: 40, type: 'shape' } as Partial<BoardElement>);
    assert.equal(moved.elements[0]!.type, 'note');
    assert.equal((moved.elements[0] as NoteElement).x, 40);
    assert.equal(recolorElements(content, ['a'], 'yellow'), null);
    const recolored = recolorElements(content, ['a', 'b'], 'green')!;
    assert.deepEqual(
      recolored.elements.map((element) => (element as NoteElement).color),
      ['green', 'green'],
    );
    const restored = restoreGeometryFrom(moved, content, ['a']);
    assert.equal((restored.elements[0] as NoteElement).x, 0);
  });

  it('keeps an embed’s saved state', () => {
    const embed = (state?: string): HtmlElement => ({ type: 'html', id: 'h', x: 0, y: 0, w: 100, h: 100, html: '<p>', ...(state ? { state } : {}) });
    const previous: BoardContent = { elements: [embed('{"n":2}')] };
    const content: BoardContent = { elements: [embed('{"n":1}')] };
    assert.equal((keepEmbedStatesFrom(content, previous).elements[0] as HtmlElement).state, '{"n":2}');
  });
});

describe('moving and arrows', () => {
  it('moves elements with the free ends of selected arrows', () => {
    const content: BoardContent = { elements: [note('a', 0, 0), arrow('x', 'a', [400, 0])] };
    const next = moveElements(content, new Set(['a', 'x']), 10, 5);
    assert.deepEqual([(next.elements[0] as NoteElement).x, (next.elements[0] as NoteElement).y], [10, 5]);
    assert.deepEqual((next.elements[1] as ArrowElement).to, [410, 5]);
    assert.equal(moveElements(content, new Set(['a']), 0, 0), content);
  });

  it('sets arrow ends and heads in stored field order', () => {
    const base = arrow('x', 'a', 'b');
    assert.equal(setArrowEnds(base, { to: { end: 'a' } }), undefined);
    const changed = setArrowEnds(base, { to: { end: 'c', side: 'left' } })!;
    assert.deepEqual(Object.keys(changed), ['type', 'id', 'from', 'to', 'toSide', 'head', 'dash', 'color']);
    const heads = setArrowHeads(base, ['arrow', 'none']);
    assert.equal(heads.head, 'both');
    assert.deepEqual(heads.heads, ['arrow', 'none']);
  });

  it('makes a default-length arrow from a tool click', () => {
    assert.deepEqual(newArrowEnds({ start: { x: 10, y: 20 }, from: { end: [10, 20] }, byTool: true }), {
      from: [10, 20],
      to: [10 + DEFAULT_ARROW_LENGTH, 20],
    });
    assert.equal(newArrowEnds({ start: { x: 0, y: 0 }, from: { end: 'a' }, drop: { end: 'a' } }), undefined);
  });

  it('tidies a selection into a grid and drops note tilt', () => {
    const content: BoardContent = { elements: [note('a', 0, 0, { tilt: 3 }), note('b', 500, 333), note('c', 41, 900)] };
    const result = tidyUpSelection(content, new Set(['a', 'b', 'c']))!;
    assert.ok(result.scope.has('a'));
    assert.equal((result.after.elements[0] as NoteElement).tilt, 0);
  });
});

describe('copies', () => {
  it('duplicates with arrows between copies and fresh groups', () => {
    const content: BoardContent = {
      elements: [note('a', 0, 0, { groups: ['g1'] }), note('b', 300, 0, { groups: ['g1'] }), arrow('x', 'a', 'b')],
    };
    const { content: next, newIds } = duplicateSelection(content, new Set(['a', 'b', 'x']));
    assert.equal(newIds.length, 3);
    const copies = next.elements.slice(3);
    const copiedArrow = copies.find((element): element is ArrowElement => element.type === 'arrow')!;
    assert.deepEqual([copiedArrow.from, copiedArrow.to], [newIds[0], newIds[1]]);
    assert.equal((copies[0] as NoteElement).x, 24);
    const group = copies[0]!.groups?.[0];
    assert.ok(group !== undefined && group !== 'g1');
    assert.equal(copies[1]!.groups?.[0], group);
  });

  it('pastes elements offset, skipping arrows whose ends were not pasted', () => {
    const content: BoardContent = { elements: [] };
    const { content: next, newIds } = pasteElements(content, [note('a', 0, 0), arrow('x', 'a', 'missing')], 5, 5);
    assert.equal(newIds.length, 1);
    assert.equal((next.elements[0] as NoteElement).x, 5);
  });

  it('joins the arrows a cut left hanging to the pasted copies, only when pasting the cut', () => {
    const board: BoardElement[] = [note('a', 0, 0), note('b', 300, 0), arrow('ab', 'a', 'b')];
    const hanging = arrowsLeftHanging(board, [board[1]!]);
    assert.deepEqual(hanging.map((element) => element.id), ['ab']);
    const left: BoardContent = { elements: [note('a', 0, 0)] };
    const moved = pasteElements(left, [note('b', 300, 0)], 10, 10, true, {}, { hanging });
    const [pasted] = moved.newIds;
    assert.equal(moved.rejoined.length, 1);
    const joined = moved.content.elements.find((element) => element.id === moved.rejoined[0]) as ArrowElement;
    assert.deepEqual([joined.from, joined.to], ['a', pasted]);
    assert.equal(pasteElements(left, [note('b', 300, 0)], 10, 10, false, {}, { hanging }).rejoined.length, 0);
  });

  it('keeps an embed\'s board access only where the board already grants it or when the cut is pasted back', () => {
    const embed: HtmlElement = { type: 'html', id: 'e', x: 0, y: 0, w: 200, h: 100, html: '<p>hi</p>', board: 'change' };
    const access = (result: { content: BoardContent; newIds: string[] }): unknown =>
      (result.content.elements.find((element) => element.id === result.newIds[0]) as HtmlElement).board;
    assert.equal(access(pasteElements({ elements: [] }, [embed], 0, 0)), undefined);
    assert.equal(access(pasteElements({ elements: [embed] }, [embed], 20, 20)), 'change');
    assert.equal(access(pasteElements({ elements: [] }, [embed], 0, 0, true, {}, { access: embedAccessKeys([embed]) })), 'change');
    assert.equal(access(pasteElements({ elements: [] }, [embed], 0, 0, false, {}, { access: embedAccessKeys([embed]) })), undefined);
  });

  it('checks an embedded page\u2019s saved input and the destination before retaining a grant', () => {
    const form: HtmlElement = { type: 'html', id: 'form', x: 10, y: 0, w: 120, h: 120, html: '<p>Menu</p>', state: '{"sort":true}', board: 'change' };
    const other = { ...form, state: '{"sort":false}' };
    const paste = (here: HtmlElement[], copy: HtmlElement) => pasteElements({ elements: here }, [copy], 0, 0).content.elements.at(-1) as HtmlElement;
    assert.equal(paste([form], form).board, 'change');
    assert.equal(paste([form], other).board, undefined);
    assert.equal(paste([form], other).state, other.state);
    const clipboard = { access: embedAccessKeys([form]) };
    const away = pasteElements({ elements: [] }, [form], 0, 0, true, { from: 'old', here: 'new' }, clipboard);
    assert.equal((away.content.elements[0] as HtmlElement).board, undefined);
  });

  it('pastes an inline preview as a card until that exact preview has been allowed here', () => {
    const card = { type: 'link' as const, id: 'ref', href: 'open-artifacts://artifact/123456789012345678901234567890ab',
      title: 'Report', x: 20, y: 50, preview: { w: 560, h: 360, editable: true } };
    const paste = (here: BoardElement[], copy = card) => pasteElements({ elements: here }, [copy], 20, 20).content.elements.at(-1);
    assert.equal(Object.hasOwn(paste([])!, 'preview'), false);
    const allowed = paste([card]);
    assert.deepEqual(allowed?.type === 'link' && allowed.preview, card.preview);
    const reader = { ...card, preview: { ...card.preview, editable: false } };
    const fresh = paste([reader]);
    assert.equal(fresh?.type === 'link' && fresh.preview, undefined);
    assert.equal(fresh?.type === 'link' && fresh.title, 'Report');
    assert.equal(Object.hasOwn(paste([card], { ...card, href: card.href + '#sheet-2' })!, 'preview'), false);
  });

  it('restamps pasted stickers and drops copied votes', () => {
    const host = note('n', 0, 0);
    const vote: StickerElement = { type: 'sticker', id: 'v', x: 10, y: 10, w: 48, h: 48, glyph: '🙂', art: FACE_STICKER_ART, authorId: 'u1' };
    const loose: StickerElement = { type: 'sticker', id: 's', x: 900, y: 900, w: 48, h: 48, glyph: '👍', authorId: 'u1' };
    const result = restampPastedStickers([host, vote, loose], 'me');
    assert.deepEqual(
      result.map((element) => element.id),
      ['n', 's'],
    );
    assert.equal((result[1] as StickerElement).authorId, 'me');
  });

  it('starts the next note beside the last one in the author’s color', () => {
    const next = nextNoteBeside(note('a', 0, 0, { text: 'hello', author: 'Old' }), { id: 'person', name: 'Pat' }, -2);
    assert.equal(next.x, 184);
    assert.equal(next.text, '');
    assert.equal(next.author, 'Pat');
    assert.equal(next.tilt, -2);
    assert.notEqual(next.id, 'a');
  });
});

describe('order and paste placement', () => {
  it('reorders and steps through layers', () => {
    const content: BoardContent = { elements: [note('a', 0, 0), note('b', 0, 0), note('c', 0, 0)] };
    assert.deepEqual(ids(reorderElements(content, new Set(['a']), 'front')), ['b', 'c', 'a']);
    assert.equal(reorderElements(content, new Set(['c']), 'front'), content);
    assert.deepEqual(ids(reorderElements(content, new Set(['c']), { under: 'b' })), ['a', 'c', 'b']);
    assert.deepEqual(ids(stepElementOrder(content, new Set(['a']), 'forward')), ['b', 'a', 'c']);
  });

  it('centers a paste and steps past existing elements', () => {
    const pasted = [note('a', 0, 0)];
    const offset = pastePlacementOffset(pasted, [], { x: 80, y: 80 }, 24);
    assert.deepEqual(offset, { dx: 0, dy: 0 });
    const stepped = pastePlacementOffset(pasted, [note('b', 0, 0)], { x: 80, y: 80 }, 24);
    assert.deepEqual(stepped, { dx: 24, dy: 24 });
  });

  it('turns pasted tab-separated rows into a table', () => {
    assert.equal(isPastedTable('a\tb'), false);
    const result = tableFromPaste('Name\tScore\n*Ann*\t3', [], { x: 0, y: 0 }, 24);
    assert.ok(typeof result === 'object');
    assert.equal(result.cut, false);
    assert.equal(result.el.type, 'table');
    assert.ok(JSON.stringify(result.el.rows).includes('\\\\*Ann\\\\*'));
    assert.equal(arrowNeedsEndsMessage('copy'), 'To copy an arrow, select what it is attached to as well.');
  });

  it('makes a link card only for Open Artifacts addresses', () => {
    const center = { x: 0, y: 0 };
    const href = 'open-artifacts://artifact/art_abc1234567';
    const card = linkCardFromPaste(`  ${href}\n`, [], center, 24);
    assert.equal(card?.type, 'link');
    assert.equal(card?.href, href);

  });
});

describe('selection', () => {
  const section = (id: string, x: number, y: number, w: number, h: number): ContainerElement => ({ type: 'container', id, x, y, w, h, color: 'white', text: '' });
  const shape = (id: string, x: number, y: number): ShapeElement => ({ type: 'shape', id, kind: 'rect', x, y, w: 200, h: 100, color: 'blue', text: '' });

  it('moves a section with its content and the arrows held inside', () => {
    const elements: BoardElement[] = [section('sec', 0, 0, 800, 600), note('a', 50, 50), note('b', 300, 50), arrow('x', 'a', 'b'), note('out', 1000, 0)];
    assert.deepEqual([...collectMoveIds(elements, new Set(['sec']))].sort(), ['a', 'b', 'sec', 'x']);
  });

  it('copies the arrows running between two copied items, not ones to items left out', () => {
    const elements: BoardElement[] = [note('a', 0, 0), note('b', 300, 0), note('c', 600, 0), arrow('ab', 'a', 'b'), arrow('bc', 'b', 'c'), arrow('aa', 'a', 'a')];
    assert.deepEqual(elementsToCopy(elements, new Set(['a', 'b'])).map((element) => element.id), ['a', 'b', 'ab']);
  });

  it('leaves locked items and the stickers on them out of a cut or delete', () => {
    const vote: StickerElement = { type: 'sticker', id: 'k', x: 70, y: 70, w: 48, h: 48, glyph: '👍', on: ['a', 0, 0, 20, 20] };
    const elements: BoardElement[] = [section('sec', 0, 0, 800, 600), note('a', 50, 50, { locked: true }), vote, note('b', 300, 50)];
    assert.deepEqual([...idsTakenAlong(elements, new Set(['sec']), undefined, true)].sort(), ['b', 'sec']);
    assert.deepEqual([...idsTakenAlong(elements, new Set(['sec']))].sort(), ['a', 'b', 'k', 'sec']);
  });

  it('drops a sticker riding on a selected host from the top level', () => {
    const vote: StickerElement = { type: 'sticker', id: 'k', x: 20, y: 20, w: 48, h: 48, glyph: '👍', on: ['a', 0, 0, 20, 20] };
    const elements: BoardElement[] = [note('a', 0, 0), vote];
    assert.deepEqual([...topLevelSelectedIds(elements, new Set(['a', 'k']))], ['a']);
  });

  it('aligns units to the left edge and straightens a tilted note', () => {
    const content: BoardContent = { elements: [note('a', 0, 0), note('b', 300, 200, { tilt: 2 })] };
    const result = alignSelection(content, new Set(['a', 'b']), 'left')!;
    const moved = result.after.elements[1] as NoteElement;
    assert.equal(moved.x, 0);
    assert.equal(moved.tilt, 0);
    assert.equal(alignSelection(content, new Set(['a']), 'left'), undefined);
  });

  it('spreads boxes at equal gaps between the outermost two', () => {
    const boxes = [
      { x: 0, y: 0, w: 100, h: 50 },
      { x: 500, y: 0, w: 100, h: 50 },
      { x: 120, y: 0, w: 60, h: 50 },
      { x: 150, y: 0, w: 40, h: 50 },
    ];
    // Free length 600 - 300 = 300 over three gaps: 100 each, laid out by center.
    assert.deepEqual(distributeOffsets('x', boxes), [[0, 0], [0, 0], [80, 0], [210, 0]]);
    assert.deepEqual(distributeOffsets('y', boxes.slice(0, 2)), [[0, 0], [0, 0]]);
  });

  it('distributes units vertically, only along that axis, and says nothing moved when already even', () => {
    const content: BoardContent = { elements: [note('a', 0, 0), note('b', 40, 100), note('c', 80, 600)] };
    const result = distributeSelection(content, new Set(['a', 'b', 'c']), 'y')!;
    const middle = result.after.elements[1] as NoteElement;
    assert.equal(middle.x, 40);
    assert.equal(middle.y, 300);
    assert.deepEqual([...result.scope], ['b']);
    assert.equal(distributeSelection(result.after, new Set(['a', 'b', 'c']), 'y'), undefined);
    assert.equal(distributeSelection(content, new Set(['a']), 'y'), undefined);
  });

  it('steps a pasted section clear of an existing one', () => {
    const existing = [section('old', 0, 0, 400, 300)];
    const offset = findFreePasteOffset([section('new', 100, 100, 400, 300)], existing, { dx: 0, dy: 0 }, 24);
    assert.ok(offset.dx > 0 || offset.dy > 0);
    assert.deepEqual(findFreePasteOffset([note('n', 0, 0)], existing, { dx: 5, dy: 5 }, 24), { dx: 5, dy: 5 });
  });

  it('rotates around the pivot and keeps upright types upright', () => {
    const elements: BoardElement[] = [shape('s1', 0, 0), shape('s2', 400, 0), section('sec', 0, 400, 300, 200)];
    const picked = rotatableSelection(elements, new Set(['s1', 's2', 'sec']));
    assert.deepEqual(picked.upright, ['container']);
    const start = captureRotationStart(picked.items, elements);
    assert.deepEqual(start.pivot, { x: 300, y: 50 });
    const turned = rotateElements(elements, start, 180);
    const first = turned[0] as ShapeElement;
    assert.deepEqual([first.x, first.y, first.turn], [400, 0, 180]);
    assert.equal(turned[2], elements[2]);
    assert.equal(rotationKeyStep({ key: 'ArrowLeft', altKey: true, metaKey: false, ctrlKey: false, shiftKey: false }), -15);
    assert.equal(rotationKeyStep({ key: 'ArrowLeft', altKey: false, metaKey: false, ctrlKey: false, shiftKey: false }), undefined);
  });

  it('applies move and resize drags', () => {
    const content: BoardContent = { elements: [shape('s', 0, 0), arrow('x', 's', [400, 0])] };
    const moved = applyMoveDrag(content, { dx: 10, dy: 20, origins: new Map([['s', { x: 0, y: 0 }]]), freeEnds: new Map([['x', { to: [400, 0] }]]) });
    assert.deepEqual([(moved.elements[0] as ShapeElement).x, (moved.elements[1] as ArrowElement).to], [10, [410, 20]]);
    const fitting: TextResizeFitting = { fitTextToWidth: (element) => element, minResizeSizeForText: (_element, _frame, w, h) => ({ w, h }) };
    const box = { x: 0, y: 0, w: 200, h: 100 };
    const resized = applyResizeDrag(content.elements, { before: content, members: new Map([['s', box]]), start: box, edge: { x: 'right', y: 'bottom' }, freeEnds: new Map() }, { x: 0, y: 0, w: 400, h: 50 }, fitting);
    assert.deepEqual([(resized[0] as ShapeElement).w, (resized[0] as ShapeElement).h], [400, 50]);
  });

  it('keeps a resized pen stroke on the box the handles drag', () => {
    // 2026-11-27: the stroke took its box's corner as its own position, so every resize nudged it by half its line width.
    const stroke: StrokeElement = { id: 'p', type: 'stroke', x: 100, y: 100, points: [0, 0, 80, 40, 160, 0], width: 8, color: 'ink' };
    const content: BoardContent = { elements: [stroke] };
    const fitting: TextResizeFitting = { fitTextToWidth: (element) => element, minResizeSizeForText: (_element, _frame, w, h) => ({ w, h }) };
    const box = elementLayoutBox(stroke)!;
    assert.deepEqual(box, { x: 96, y: 96, w: 168, h: 48 });
    const drawn = (edge: { x: 'left' | 'right'; y: 'top' | 'bottom' }, to: typeof box) =>
      elementLayoutBox(applyResizeDrag(content.elements, { before: content, members: new Map([['p', box]]), start: box, edge, freeEnds: new Map() }, to, fitting)[0]!);
    assert.deepEqual(drawn({ x: 'right', y: 'bottom' }, box), box, 'a press with no movement leaves it where it is');
    assert.deepEqual(drawn({ x: 'right', y: 'bottom' }, { x: 96, y: 96, w: 336, h: 96 }), { x: 96, y: 96, w: 336, h: 96 });
    assert.deepEqual(drawn({ x: 'left', y: 'top' }, { x: 12, y: 72, w: 252, h: 72 }), { x: 12, y: 72, w: 252, h: 72 }, 'from the top-left corner too');
  });

  it('picks selection chrome by state and tool', () => {
    assert.deepEqual(selectionChromeFor('note', 'selected', { tool: 'select' }), { outline: 'full', dots: 'adds, connects', bar: true });
    assert.deepEqual(selectionChromeFor('arrow', 'selected', { tool: 'arrow' }), { outline: 'none', dots: 'none', bar: true });
    assert.equal(selectionChromeFor('image', 'typing', { tool: 'select' }).bar, false);
    assert.equal(selectionChromeFor('text', 'typing', { tool: 'select', empty: true }).dots, 'none');
  });

  it('gives side dots to notes and shapes only', () => {
    const withDots = (Object.keys(ELEMENT_KIND_AFFORDANCES) as (keyof typeof ELEMENT_KIND_AFFORDANCES)[]).filter((kind) => ELEMENT_KIND_AFFORDANCES[kind].dots !== 'none');
    assert.deepEqual(withDots.sort(), ['note', 'shape']);
    assert.equal(selectionChromeFor('text', 'typing', { tool: 'arrow' }).dots, 'none');
    assert.equal(selectionChromeFor('table', 'selected', { tool: 'select' }).dots, 'none');
  });
});
