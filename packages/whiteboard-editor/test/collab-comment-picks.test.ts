/**
 * Tests of comments on picked words, a table cell and marks drawn in comment
 * mode: the label and detail of the draft, its anchor, and the pick in the
 * view context.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decodeCommentAnchor, createAnchorIdLookup, type BoardElement, type ContainerElement, type NoteElement, type TableElement } from '@openartifactsai/whiteboard-core';
import { areaCommentDraft, boxMatch, itemCommentDraft, marksCommentDraft, pointCommentDraft } from '../src/collab/comment-places.ts';
import { buildViewContext, type ViewContextInput } from '../src/collab/view-context.ts';

const note = (id: string, x: number, y: number, text = 'Ship it on Friday'): NoteElement => ({ type: 'note', id, x, y, w: 100, h: 100, color: 'yellow', text, tilt: 0 });

const table: TableElement = {
  type: 'table',
  id: 't1',
  x: 300,
  y: 0,
  head: true,
  color: 'yellow',
  cols: { a: { at: 0 }, b: { at: 1 } },
  rows: { r1: { at: 0, a: 'Name', b: 'Score' }, r2: { at: 1, a: 'Ada', b: '99' } },
};

function input(elements: BoardElement[], extra: Partial<ViewContextInput> = {}): ViewContextInput {
  return {
    viewer: { id: 'u1', name: 'Ada' },
    elements,
    byId: new Map(elements.map((element) => [element.id, element])),
    selected: [],
    editing: null,
    camera: { x: 0, y: 0, zoom: 1 },
    viewport: { w: 1000, h: 800, top: 0, bottom: 0 },
    tool: 'select',
    commentMode: false,
    moving: [],
    claim: 'abcdefgh',
    dirty: false,
    ...extra,
  };
}

describe('comments on picked words and cells', () => {
  it('labels a comment with the picked words and tells the agent where they are', () => {
    const elements = [note('a', 0, 0)];
    const draft = itemCommentDraft(elements[0]!, { x: 90, y: 10 }, elements, undefined, undefined, { id: 'a', words: 'on Friday', at: 8 });
    assert.equal(draft.label, '\u201con Friday\u201d');
    assert.equal(draft.detail, 'selected: elements/a note "Ship it on Friday"; words: "on Friday" at 8');
  });

  it('leaves a pick on another item out', () => {
    const elements = [note('a', 0, 0), note('b', 200, 0)];
    const draft = itemCommentDraft(elements[0]!, { x: 90, y: 10 }, elements, undefined, undefined, { id: 'b', words: 'on Friday', at: 8 });
    assert.equal(draft.label, 'Note "Ship it on Friday"');
    assert.doesNotMatch(draft.detail, /words:/);
  });

  it('names a comment on several selected items for how many there are, and tells the agent about each', () => {
    const elements = [note('a', 0, 0), note('b', 200, 0, 'Book the room')];
    const draft = itemCommentDraft(elements[0]!, { x: 90, y: 10 }, elements, undefined, undefined, undefined, new Set(['a', 'b']));
    assert.equal(draft.label, '2 items');
    assert.match(draft.detail, /elements\/a note/);
    assert.match(draft.detail, /elements\/b note/);
    assert.deepEqual(draft.location.ids, ['a', 'b']);
    assert.equal(itemCommentDraft(elements[0]!, { x: 90, y: 10 }, elements, undefined, undefined, undefined, new Set(['a'])).label, 'Note "Ship it on Friday"');
  });

  it('names a picked table cell', () => {
    const draft = pointCommentDraft({ x: 310, y: 50 }, [table], undefined, undefined, true, { id: 't1', cell: { row: 'r2', col: 'a' } });
    assert.equal(draft.label, 'Table, row 2, column 1');
    assert.match(draft.detail, /^selected: elements\/t1 table[^;]*; cell: r2\/a$/);
  });
});

describe('comments on marks', () => {
  const decoded = (anchor: string, elements: readonly BoardElement[]) => decodeCommentAnchor(anchor, createAnchorIdLookup(elements.map((element) => element.id)));
  const section = (id: string, x: number, y: number, w: number, h: number): ContainerElement => ({ type: 'container', id, x, y, w, h, text: 'Now' }) as ContainerElement;

  it('measures how two boxes match', () => {
    assert.equal(boxMatch({ x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 0, w: 10, h: 10 }), 1);
    assert.equal(boxMatch({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 }), 0);
    assert.equal(boxMatch({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 0, w: 10, h: 10 }), 50 / 150);
  });

  it('is on the item the marks are drawn round, pinned at their top right', () => {
    const elements = [note('a', 0, 0), note('b', 300, 0)];
    const draft = marksCommentDraft({ x: 290, y: -10, w: 120, h: 120 }, elements);
    const anchor = decoded(draft.anchor, elements);
    assert.equal(anchor?.kind, 'item');
    assert.equal(anchor?.kind === 'item' && anchor.id, 'b');
    assert.deepEqual(draft.at, { x: 400, y: 0 });
    assert.equal(draft.label, 'Note "Ship it on Friday"');
    assert.equal(draft.inked, true);
  });

  it('is on the smallest item that holds the marks', () => {
    const elements = [note('a', 0, 0), note('b', 300, 0)];
    const draft = marksCommentDraft({ x: 10, y: 10, w: 30, h: 20 }, elements);
    const anchor = decoded(draft.anchor, elements);
    assert.equal(anchor?.kind === 'item' && anchor.id, 'a');
    // What the item shows decides (a text's words), when given.
    const shown = marksCommentDraft({ x: 410, y: 10, w: 30, h: 20 }, elements, undefined, 1, (element) => (element.id === 'b' ? { x: 300, y: 0, w: 200, h: 100 } : undefined));
    assert.equal(decoded(shown.anchor, elements)?.kind, 'item');
  });

  it('is on the area round marks drawn across several items, or in the section they sit in', () => {
    const elements = [note('a', 0, 0), note('b', 120, 0)];
    const draft = marksCommentDraft({ x: -10, y: -10, w: 250, h: 130 }, elements);
    assert.equal(decoded(draft.anchor, elements)?.kind, 'area');
    assert.equal(draft.label, 'Area \u00b7 2 items');
    assert.equal(draft.inked, true);
    // With room round the marks (8 screen px), less at a closer zoom.
    assert.deepEqual(draft.at, { x: -18, y: -18, w: 266, h: 146 });
    assert.deepEqual(marksCommentDraft({ x: -10, y: -10, w: 250, h: 130 }, elements, undefined, 2).at, { x: -14, y: -14, w: 258, h: 138 });
    const framed = [section('s', -100, -100, 600, 400), ...elements];
    const inSection = marksCommentDraft({ x: -10, y: -10, w: 250, h: 130 }, framed);
    const anchor = decoded(inSection.anchor, framed);
    assert.equal(anchor?.kind, 'item-area');
    assert.equal(anchor?.kind === 'item-area' && anchor.id, 's');
  });

  it('keeps a plain dragged area framed while it is written', () => {
    const elements = [note('a', 0, 0), note('b', 120, 0)];
    const plain = areaCommentDraft({ x: -10, y: -10, w: 250, h: 130 }, { x: 240, y: 120 }, elements);
    assert.match(plain.detail, /elements\/a note.*elements\/b note/);
    assert.equal(plain.inked, undefined);
  });
});

describe('the pick in the view context', () => {
  it('carries the picked words and cell while no comment card is open', () => {
    const context = buildViewContext(input([table], { selected: ['t1'], words: { id: 't1', cell: { row: 'r2', col: 'b' }, words: '99', at: 0 } }));
    assert.equal(context.cell, 'r2/b');
    assert.deepEqual(context.words, { text: '99' });
    assert.equal(context.wordsAt, 0);
    const pinned = buildViewContext(input([table], { selected: ['t1'], words: { id: 't1', cell: { row: 'r2', col: 'b' } }, pin: { x: 5, y: 6 } }));
    assert.equal(pinned.cell, undefined);
    assert.equal(pinned.words, undefined);
  });
});
