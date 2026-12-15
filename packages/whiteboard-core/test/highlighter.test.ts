import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findHighlighterHost, findRiderHost, highlightedItem, moveStickersWithHosts, ridesHost } from '../src/attachments.ts';
import { chiselHalf } from '../src/brush-strokes.ts';
import { checkBoardDocuments } from '../src/check.ts';
import { reattachCopiedStickers } from '../src/edits.ts';
import { normalizeElement } from '../src/normalize.ts';
import { noteUnderlays, underlayFill } from '../src/note-underlays.ts';
import { pageAnchorId } from '../src/pages.ts';
import type { BoardContent, BoardElement, ImageElement, NoteElement, StrokeElement } from '../src/schema.ts';
import { applyResizeDrag, type TextResizeFitting } from '../src/selection.ts';
import { followStickerHosts, rebindStickersToHosts } from '../src/sticker-hosts.ts';
import { highlighterPalette } from '../src/theme.ts';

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

/** A level highlight from (x, y) to (x + run, y). */
const highlight = (id: string, x: number, y: number, extra: Partial<StrokeElement> = {}, run = 100): StrokeElement => ({
  type: 'stroke',
  id,
  x,
  y,
  points: [0, 0, run / 2, 0, run, 0],
  color: '#ffb3c4',
  width: 20,
  brush: 'highlighter',
  ...extra,
});

const fitting: TextResizeFitting = { fitTextToWidth: (element) => element, minResizeSizeForText: (_element, _frame, w, h) => ({ w, h }) };

describe('highlighter strokes on items', () => {
  it('keeps a highlighter its host, and no other stroke', () => {
    const on = ['n1', 0, 0, 20, 40];
    const kept = normalizeElement({ type: 'stroke', id: 'h', x: 20, y: 40, points: [0, 0, 50, 0], color: '#ffe45c', width: 20, brush: 'highlighter', on });
    assert.deepEqual(kept?.type === 'stroke' ? kept.on : undefined, on);
    const plain = normalizeElement({ type: 'stroke', id: 's', x: 20, y: 40, points: [0, 0, 50, 0], color: 'ink', width: 4, on });
    assert.equal(plain?.type === 'stroke' ? plain.on : 'none', undefined);
    const findings = checkBoardDocuments(
      new Map([
        ['board/meta', { v: 1, title: 'B', order: ['n1', 'h'] }],
        ['elements/n1', { type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'Hi' }],
        ['elements/h', { type: 'stroke', x: 20, y: 40, points: [0, 0, 50, 0], color: '#ffe45c', width: 20, brush: 'highlighter', on }],
      ]),
    ).filter((finding) => finding.path.startsWith('elements/h'));
    assert.deepEqual(findings, [], 'check reads it');
  });

  it('rides a host when it is a sticker or an unlocked highlighter', () => {
    assert.equal(ridesHost(highlight('h', 0, 0)), true);
    assert.equal(ridesHost(highlight('h', 0, 0, { locked: true })), false);
    assert.equal(ridesHost({ ...highlight('s', 0, 0), brush: 'marker' }), false);
  });

  it('finds the item most of the stroke lies on, below it', () => {
    const host = note('n1', 0, 0);
    const across = highlight('h', 20, 40);
    assert.equal(findHighlighterHost(across, [host, across])?.id, 'n1');
    assert.equal(findHighlighterHost(across, [across, host]), undefined, 'only items drawn before it');
    const off = highlight('h', 300, 40);
    assert.equal(findHighlighterHost(off, [host, off]), undefined);
    const half = highlight('h', 100, 40, {}, 200);
    assert.equal(findHighlighterHost(half, [host, half]), undefined, 'less than half of it on the note');
    const small = note('n2', 10, 20, { w: 140, h: 60 });
    assert.equal(findHighlighterHost(across, [host, small, across])?.id, 'n2', 'the smaller of two');
    assert.equal(findHighlighterHost(across, [host, small, across], undefined, 'n1')?.id, 'n1', 'the recorded one first');
    assert.equal(findRiderHost(highlight('h', 20, 40, { locked: true }), [host, across]), undefined, 'a locked one rides nothing');
  });

  it('records the host it was drawn on and follows the host when it moved elsewhere', () => {
    const host = note('n1', 0, 0);
    const drawn = highlight('h', 20, 40);
    const [, recorded] = rebindStickersToHosts([host], [host, drawn]);
    assert.deepEqual(recorded?.type === 'stroke' ? recorded.on : undefined, ['n1', 0, 0, 20, 40]);
    const followed = followStickerHosts([{ ...host, x: 100, y: 50 }, recorded!])[1];
    assert.deepEqual(followed?.type === 'stroke' ? [followed.x, followed.y, followed.on?.slice(0, 5)] : undefined, [120, 90, ['n1', 100, 50, 120, 90]]);
    const locked = { ...drawn, locked: true, on: ['n1', 0, 0, 20, 40] } as StrokeElement;
    const [, edited] = rebindStickersToHosts([host, locked], [host, { ...locked, color: '#a8d8ff' }]);
    assert.equal(edited?.type === 'stroke' ? edited.on : 'none', undefined, 'an edited locked one lets go of its host');
  });

  it('keeps to where the text is aligned when its note is resized, not stretched', () => {
    const host = note('n1', 0, 0);
    const drawn = highlight('h', 20, 40);
    const wider = { ...host, w: 320 };
    const [, left] = moveStickersWithHosts([host, drawn], [wider, drawn], undefined, { only: true, hosts: new Map([['h', 'n1']]) });
    assert.deepEqual(left?.type === 'stroke' ? [left.x, left.y] : undefined, [20, 40]);
    const centered = { ...host, textAlign: 'center' as const };
    const [, middle] = moveStickersWithHosts([centered, drawn], [{ ...centered, w: 320 }, drawn], undefined, { only: true, hosts: new Map([['h', 'n1']]) });
    assert.deepEqual(middle?.type === 'stroke' ? [middle.x, middle.y] : undefined, [100, 40]);
    const [, alone] = moveStickersWithHosts([host, drawn], [wider, drawn]);
    assert.equal(alone, drawn, 'only with the hosts given');
  });

  it('grows with a picture it is drawn on', () => {
    const picture: ImageElement = { type: 'image', id: 'i1', x: 0, y: 0, w: 200, h: 200, src: 'data:image/svg+xml;base64,PHN2Zy8+' };
    const drawn = highlight('h', 20, 90, { on: ['i1', 0, 0, 20, 90] });
    const content: BoardContent = { elements: [picture, drawn] };
    const box = { x: 0, y: 0, w: 200, h: 200 };
    const resized = applyResizeDrag(content.elements, { before: content, members: new Map([['i1', box]]), start: box, edge: { x: 'right', y: 'bottom' }, freeEnds: new Map() }, { x: 0, y: 0, w: 400, h: 400 }, fitting);
    const grown = resized.find((element) => element.id === 'h');
    assert.deepEqual(grown?.type === 'stroke' ? [grown.width, grown.points] : undefined, [40, [0, 0, 100, 0, 200, 0]]);
  });

  it('goes to the page of its host, and to the copy of its host', () => {
    const host = note('n1', 0, 0);
    const drawn = highlight('h', 20, 40, { on: ['n1', 0, 0, 20, 40] });
    assert.equal(pageAnchorId(drawn, new Map<string, BoardElement>([['n1', host], ['h', drawn]])), 'n1');
    const copies = reattachCopiedStickers(
      [{ ...host, id: 'n2', x: 500 }, { ...drawn, id: 'h2', x: 520 }],
      [host, drawn],
      new Map([['n1', 'n2'], ['h', 'h2']]),
    );
    const copy = copies.find((element) => element.id === 'h2');
    assert.deepEqual(copy?.type === 'stroke' ? copy.on : undefined, ['n2', 500, 0, 520, 40]);
  });

  it('names what it is drawn on: the recorded host, or what a locked one lies on', () => {
    const host = note('n1', 0, 0);
    const byId = (elements: BoardElement[]): Map<string, BoardElement> => new Map(elements.map((element) => [element.id, element]));
    const drawn = highlight('h', 20, 40, { on: ['n1', 0, 0, 20, 40] });
    assert.equal(highlightedItem(drawn, byId([host, drawn]))?.id, 'n1');
    assert.equal(highlightedItem(highlight('h', 20, 40), byId([host])), undefined);
    assert.equal(highlightedItem(highlight('h', 20, 40, { locked: true }), byId([host, highlight('h', 20, 40, { locked: true })]))?.id, 'n1');
  });

  it('turns its chisel tip with the stroke', () => {
    const level = chiselHalf(20, 0);
    assert.ok(level.y > 9 && level.y < 10 && level.x < 0, 'about half the width, leaning');
    const turned = chiselHalf(20, 90);
    assert.ok(Math.abs(Math.hypot(turned.x, turned.y) - 10) < 1e-9);
  });
});

describe('highlights under note words', () => {
  it('paints a white patch under another color, nothing under its own, and the highlight on a dark board', () => {
    const yellow = note('n1', 0, 0);
    assert.equal(underlayFill(yellow, '#ffb3c4', 'light'), '#fff');
    assert.equal(underlayFill(yellow, '#ffe45c', 'light'), undefined);
    assert.equal(underlayFill(yellow, '#ffe45c', 'dark'), '#fff');
    assert.equal(underlayFill(yellow, '#ffb3c4', 'dark'), '#ffb3c4');
    const blue = note('n2', 0, 0, { color: 'blue' });
    const blueTone = highlighterPalette().find((entry) => entry.tone === 'blue')?.ink;
    assert.equal(underlayFill(blue, blueTone ?? '', 'light'), undefined, 'the light tint of its tone counts as its color');
  });

  it('lists the highlights over each note, bottom first, placed on its paper', () => {
    const yellow = note('n1', 0, 0);
    const under = highlight('h0', 20, 40);
    const first = highlight('h1', 20, 40);
    const second = highlight('h2', 20, 80, { color: '#a8d8ff' });
    const map = noteUnderlays([under, yellow, first, second], 'light');
    const list = map.get('n1') ?? [];
    assert.equal(list.length, 2, 'not the one below the note');
    assert.deepEqual(list.map((each) => each.fill), ['#fff', '#fff']);
    assert.ok(list.every((each) => each.d.startsWith('M')));
    assert.deepEqual(list[0]?.at, [1, 0, 0, 1, 20, 40]);
    assert.equal(noteUnderlays([yellow, first, second], 'light', undefined, map).get('n1'), list, 'the same list when nothing changed');
    assert.equal(noteUnderlays([yellow, highlight('h', 400, 40)], 'light').size, 0);
  });
});
