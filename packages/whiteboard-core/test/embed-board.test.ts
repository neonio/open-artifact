import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyEmbedEdits, embedBoardCopy, embedBoardReaders, EMBED_BOARD_LIMITS, type EmbedBoardCopy } from '../src/embed-board.ts';
import { LINKED_FIELD_GROUPS } from '../src/history/board-diff.ts';
import { parseBoardContent } from '../src/normalize.ts';
import {
  embedBoardAccess,
  type ArrowElement,
  type BoardContent,
  type BoardElement,
  type ContainerElement,
  type HtmlElement,
  type NoteElement,
  type ShapeElement,
  type StickerElement,
  type TextElement,
} from '../src/schema.ts';

const shape = (id: string, x: number, y: number, fields: Partial<ShapeElement> = {}): ShapeElement => ({ type: 'shape', id, kind: 'rect', color: 'white', text: '', x, y, w: 100, h: 60, ...fields });
const note = (id: string, x: number, y: number, fields: Partial<NoteElement> = {}): NoteElement => ({ type: 'note', id, color: 'yellow', text: 'Idea', x, y, w: 160, h: 160, ...fields }) as NoteElement;
const section = (id: string, x: number, y: number, w: number, h: number): ContainerElement => ({ type: 'container', id, color: 'white', text: 'Section', x, y, w, h });
const arrow = (id: string, from: ArrowElement['from'], to: ArrowElement['to'], fields: Partial<ArrowElement> = {}): ArrowElement => ({ type: 'arrow', id, from, to, head: 'end', dash: false, color: 'ink', ...fields });
const embed = (id: string, fields: Partial<HtmlElement> = {}): HtmlElement => ({ type: 'html', id, x: 600, y: 0, w: 300, h: 200, html: '<title>Sorter</title><p>hi</p>', board: 'change', ...fields });
const page = (...elements: BoardElement[]): BoardContent => parseBoardContent({ elements });
const read = (content: BoardContent, title = 'Retro'): EmbedBoardCopy => JSON.parse(embedBoardCopy(content, title)) as EmbedBoardCopy;
const edits = (list: unknown): string => JSON.stringify(list);
const byId = (elements: readonly BoardElement[], id: string): BoardElement | undefined => elements.find((element) => element.id === id);

describe('embed board access in files', () => {
  it('keeps "read" and "change", and drops anything else', () => {
    const content = page(embed('e1', { board: 'read' }), embed('e2'), embed('e3', { board: 'write' as HtmlElement['board'] }));
    assert.deepEqual(content.elements.map(embedBoardAccess), ['read', 'change', undefined]);
    assert.equal(embedBoardAccess(note('n', 0, 0)), undefined);
  });

  it('writes the access with the html it goes with', () => {
    assert.ok(LINKED_FIELD_GROUPS.some((group) => group.includes('html') && group.includes('board')));
  });

  it('hands the copy to the first 16 embeds with board access', () => {
    const embeds = Array.from({ length: 18 }, (_, n) => embed(`e${n}`, n === 1 ? { board: undefined } : {}));
    const readers = embedBoardReaders(embeds);
    assert.equal(readers.length, EMBED_BOARD_LIMITS.readers);
    assert.ok(!readers.includes('e1'));
    assert.equal(readers.at(-1), 'e16');
  });
});

describe('the copy an embed reads', () => {
  it('lists the items back to front, where they are drawn, with their words and look', () => {
    const content = page(
      section('s', 0, 0, 500, 400),
      note('n1', 20, 40, { text: 'See [the plan](https://example.com/plan)', size: 'large', locked: true }),
      shape('b', 300, 60, { kind: 'ellipse', stroke: 'blue', hollow: true, text: 'Box' }),
      arrow('a', 'n1', [700.123, 50], { label: 'next', heads: ['none', 'arrow'] }),
      embed('e'),
    );
    const copy = read(content);
    assert.equal(copy.v, 1);
    assert.equal(copy.title, 'Retro');
    assert.deepEqual(
      copy.items.map((item) => item.id),
      ['s', 'n1', 'b', 'a', 'e'],
    );
    const [, noteItem, shapeItem, arrowItem, embedItem] = copy.items;
    assert.deepEqual(noteItem, { id: 'n1', type: 'note', x: 20, y: 40, w: 160, h: 160, in: 's', locked: true, color: 'yellow', size: 'large', text: 'See the plan' });
    assert.equal(shapeItem?.kind, 'ellipse');
    assert.equal(shapeItem?.hollow, true);
    assert.equal(shapeItem?.stroke, 'blue');
    assert.equal(shapeItem?.in, 's');
    assert.deepEqual(arrowItem, { id: 'a', type: 'arrow', from: 'n1', to: [700.12, 50], heads: ['none', 'arrow'], dash: false, color: 'ink', label: 'next' });
    assert.equal(embedItem?.title, 'Sorter');
    assert.equal('html' in (embedItem ?? {}), false);
    assert.equal('board' in (embedItem ?? {}), false);
  });

  it('leaves out who wrote things and what a link points at', () => {
    const content = page(
      note('n', 0, 0, { author: 'Sam' }),
      { type: 'link', id: 'l', x: 0, y: 300, w: 320, h: 56, href: 'https://example.com/secret', kind: 'web', title: 'Secret plan' } as BoardElement,
    );
    const text = embedBoardCopy(content, 'Board');
    assert.ok(!text.includes('Sam'));
    assert.ok(!text.includes('example.com'));
  });

  it('gives a vote no place, only what it is on', () => {
    const vote: StickerElement = { type: 'sticker', id: 'v', art: 'face', glyph: '', x: 30, y: 30, w: 40, h: 40 } as StickerElement;
    const copy = read(page(note('n', 0, 0), vote));
    const item = copy.items.find((one) => one.id === 'v');
    assert.equal(item?.face, true);
    assert.equal(item?.on, 'n');
    assert.equal('x' in (item ?? {}), false);
  });

  it('shortens words when the copy would be too long, and marks them cut', () => {
    const long = 'word '.repeat(4000);
    const notes = Array.from({ length: 90 }, (_, n) => note(`n${n}`, n * 200, 0, { text: long }));
    const copy = read(page(...notes), 'T'.repeat(300));
    assert.equal(copy.title.length, EMBED_BOARD_LIMITS.titleChars);
    const first = copy.items[0];
    assert.equal(first?.cut, true);
    assert.equal(typeof first?.text === 'string' && [...first.text].length, 240);
    assert.ok(JSON.stringify(copy).length <= EMBED_BOARD_LIMITS.copyChars);
  });
});

describe('edits an embed sends', () => {
  const start = (): BoardContent =>
    page(note('n1', 0, 0), note('n2', 200, 0), shape('locked', 400, 0, { locked: true }), arrow('a', 'n1', 'n2'), embed('e'));

  it('moves, rewrites and recolors in one list, counting its edits', () => {
    const outcome = applyEmbedEdits(edits([{ id: 'n1', x: 50, y: 300 }, { id: 'n2', text: 'Done', color: 'green' }]), start());
    assert.ok(outcome);
    assert.equal(outcome.count, 2);
    const moved = byId(outcome.elements, 'n1');
    assert.equal(moved?.type === 'note' && [moved.x, moved.y].join(','), '50,300');
    const rewritten = byId(outcome.elements, 'n2');
    assert.equal(rewritten?.type === 'note' && `${rewritten.text}/${rewritten.color}`, 'Done/green');
    assert.ok(outcome.touched.has('n1') && outcome.touched.has('n2'));
  });

  it('moves an item by the difference from where it is drawn', () => {
    const text: TextElement = { type: 'text', id: 't', x: 100, y: 100, text: 'Hello', color: 'ink' } as TextElement;
    const content = page(text);
    const drawnY = read(content).items[0]?.y as number;
    const outcome = applyEmbedEdits(edits([{ id: 't', y: drawnY + 40, w: 220 }]), content);
    const after = outcome && byId(outcome.elements, 't');
    assert.equal(after?.type === 'text' && after.y, 140);
    assert.equal(after?.type === 'text' && after.wrap, 220);
  });

  it('adds shapes, text, sections and arrows, joining an arrow to an item added in the same list', () => {
    const outcome = applyEmbedEdits(
      edits([
        { id: 'tmp1', type: 'shape', x: 0, y: 400, w: 120, h: 80, text: 'New' },
        { id: 'tmp2', type: 'arrow', from: 'n1', to: 'tmp1' },
      ]),
      start(),
    );
    assert.ok(outcome);
    const added = outcome.elements.slice(-2);
    assert.equal(added[0]?.type, 'shape');
    assert.notEqual(added[0]?.id, 'tmp1');
    assert.equal(added[1]?.type === 'arrow' && added[1].to, added[0]?.id);
  });

  it('removes an item with the arrows to it and the stickers on it', () => {
    const sticker = { type: 'sticker', id: 'st', art: 'star', glyph: '⭐', x: 20, y: 20, w: 40, h: 40 } as StickerElement;
    const content = page(note('n1', 0, 0), note('n2', 200, 0), arrow('a', 'n1', 'n2'), sticker);
    const outcome = applyEmbedEdits(edits([{ id: 'n1', remove: true }]), content);
    assert.deepEqual(outcome?.elements.map((element) => element.id), ['n2']);
  });

  it('carries a sticker along with the item it is on', () => {
    const sticker = { type: 'sticker', id: 'st', art: 'star', glyph: '⭐', x: 20, y: 20, w: 40, h: 40 } as StickerElement;
    const outcome = applyEmbedEdits(edits([{ id: 'n1', x: 100 }]), page(note('n1', 0, 0), sticker));
    const carried = outcome && byId(outcome.elements, 'st');
    assert.equal(carried?.type === 'sticker' && carried.x, 120);
    assert.ok(outcome?.touched.has('st'));
  });

  it('gives an arrow with new ends a new route', () => {
    const routed = arrow('a', 'n1', 'n2', { fromSide: 'bottom', toSide: 'top', jog: 30 } as Partial<ArrowElement>);
    const outcome = applyEmbedEdits(edits([{ id: 'a', to: [500, 500] }]), page(note('n1', 0, 0), note('n2', 200, 0), routed));
    const after = outcome && byId(outcome.elements, 'a');
    assert.equal(after?.type === 'arrow' && [after.fromSide, after.toSide, after.jog].every((field) => field === undefined), true);
  });

  it('writes no links and clears a note’s author when its words change', () => {
    const outcome = applyEmbedEdits(edits([{ id: 'n1', text: 'Go to [site](https://example.com)' }]), page(note('n1', 0, 0, { author: 'Sam' })));
    const after = outcome && byId(outcome.elements, 'n1');
    assert.equal(after?.type === 'note' && after.text.includes('https://example.com'), false);
    assert.equal(after?.type === 'note' && after.author, undefined);
  });

  it('clears what null clears, and nothing else', () => {
    const styled = shape('b', 0, 0, { stroke: 'blue', size: 'large' });
    const cleared = applyEmbedEdits(edits([{ id: 'b', stroke: null, size: null }]), page(styled));
    const after = cleared && byId(cleared.elements, 'b');
    assert.equal(after?.type === 'shape' && [after.stroke, after.size].every((field) => field === undefined), true);
    assert.equal(applyEmbedEdits(edits([{ id: 'b', color: null }]), page(styled)), undefined);
  });

  const refused: [string, unknown][] = [
    ['not a list', { id: 'n1', x: 1 }],
    ['an empty list', []],
    ['more than 200 edits', Array.from({ length: 201 }, () => ({ id: 'n1', x: 1 }))],
    ['an id twice', [{ id: 'n1', x: 1 }, { id: 'n1', y: 1 }]],
    ['an id that is not one', [{ id: 'n 1', x: 1 }]],
    ['an item that is not there', [{ id: 'gone', x: 1 }]],
    ['an edit that names nothing to change', [{ id: 'n1' }]],
    ['a field not listed for the type: board', [{ id: 'e', board: 'read' }]],
    ['a field not listed for the type: html', [{ id: 'e', html: '<p>x</p>' }]],
    ['a field not listed for the type: state', [{ id: 'e', state: '{}' }]],
    ['a field not listed for the type: locked', [{ id: 'n1', locked: true }]],
    ['a field not listed for the type: page', [{ id: 'n1', page: 'p2' }]],
    ['a note’s kind', [{ id: 'n1', kind: 'ellipse' }]],
    ['a bad value', [{ id: 'n1', x: '10' }]],
    ['removing an embed', [{ id: 'e', remove: true }]],
    ['remove with more fields', [{ id: 'n1', remove: true, x: 1 }]],
    ['adding a note', [{ id: 'new', type: 'note', x: 0, y: 0 }]],
    ['adding with null', [{ id: 'new', type: 'shape', stroke: null }]],
    ['a new id already on the board', [{ id: 'n2', type: 'shape', x: 0, y: 0 }]],
    ['one locked item among the edits', [{ id: 'n1', x: 9 }, { id: 'locked', x: 9 }]],
    ['changing and removing the same item through an arrow', [{ id: 'n1', remove: true }, { id: 'a', color: 'red' }]],
  ];
  for (const [what, list] of refused) {
    it(`refuses the whole list for ${what}`, () => {
      assert.equal(applyEmbedEdits(edits(list), start()), undefined);
    });
  }

  it('refuses removing an item whose locked arrow would go with it', () => {
    const content = page(note('n1', 0, 0), note('n2', 200, 0), arrow('a', 'n1', 'n2', { locked: true }));
    assert.equal(applyEmbedEdits(edits([{ id: 'n1', remove: true }]), content), undefined);
  });

  it('refuses moving an item that would drag a locked sticker along', () => {
    const sticker = { type: 'sticker', id: 'st', art: 'star', glyph: '⭐', x: 20, y: 20, w: 40, h: 40, locked: true } as StickerElement;
    assert.equal(applyEmbedEdits(edits([{ id: 'n1', x: 100 }]), page(note('n1', 0, 0), sticker)), undefined);
  });

  it('refuses text that is not JSON', () => {
    assert.equal(applyEmbedEdits('[{', start()), undefined);
  });
});
