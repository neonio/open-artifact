import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BoardContent, BoardElement, ElementId } from '@openartifactsai/whiteboard-core';
import { growingNoteRise, inOrder, notesThatRise, riseStep, withGrowingNoteRisen, withNotesRisen } from '../src/lib/rising-notes.ts';

const note = (id: string, x: number, y: number): BoardElement => ({ type: 'note', id, x, y, w: 100, h: 100, color: 'yellow', text: '' }) as BoardElement;
const shape = (id: string, x: number, y: number, w = 100, h = 100): BoardElement => ({ type: 'shape', id, kind: 'rect', x, y, w, h, text: '' }) as BoardElement;
const ring = (id: string, x: number, y: number): BoardElement => ({ type: 'shape', id, kind: 'ellipse', x, y, w: 60, h: 60, text: '', hollow: true }) as BoardElement;
const content = (elements: BoardElement[]): BoardContent => ({ elements }) as unknown as BoardContent;
const ids = (...list: string[]): ReadonlySet<ElementId> => new Set(list);
const order = (board: BoardContent): string[] => board.elements.map((element) => element.id);

describe('notes rising as they are dragged', () => {
  it('takes the picked note, and an outline whose middle rests on it, but not an item beside it', () => {
    const elements = [note('n', 0, 0), ring('t', 60, 40), shape('s', 300, 0)];
    const rising = notesThatRise(elements, ids('n'), ids('n'));
    assert.deepEqual([...rising.keys()].sort(), ['n', 't']);
    assert.ok(rising.get('n') !== undefined);
    assert.equal(rising.get('t'), undefined);
  });

  it('takes nothing when no note is picked', () => {
    assert.equal(notesThatRise([shape('a', 0, 0), shape('b', 300, 0)], ids('a'), ids('a')).size, 0);
  });

  it('lifts the note over a shape above it once the note covers it', () => {
    const start = [note('n', 0, 0), shape('s', 300, 0)];
    const rising = notesThatRise(start, ids('n'), ids('n'));
    const before = content(start);
    assert.equal(riseStep(before, rising, ids('n')), undefined);
    const dragged = content([note('n', 250, 0), shape('s', 300, 0)]);
    assert.deepEqual(riseStep(dragged, rising, ids('n')), { ids: new Set(['n']), over: 's' });
    assert.deepEqual(order(withNotesRisen(dragged, rising, ids('n'))), ['s', 'n']);
  });

  it('leaves an item that already sat wholly on the note where it is', () => {
    const start = [note('n', 0, 0), shape('small', 20, 20, 30, 30)];
    const rising = notesThatRise(start, ids('n'), ids('n'));
    assert.ok(rising.has('small'), 'a solid item lying on the note rests on it');
    const nudged = content([note('n', 5, 0), shape('small', 20, 20, 30, 30)]);
    assert.equal(withNotesRisen(nudged, rising, ids('n')), nudged);
  });

  it('puts the order back as it was', () => {
    const start = content([note('n', 0, 0), shape('s', 300, 0)]);
    const swapped = content([shape('s', 300, 0), note('n', 0, 0)]);
    assert.deepEqual(order(inOrder(swapped, order(start))), ['n', 's']);
    assert.equal(inOrder(start, order(start)), start);
  });
});

describe('a note rising as it grows while typed into', () => {
  const start = note('n', 0, 0) as Extract<BoardElement, { type: 'note' }>;
  const startBox = { x: 0, y: 0, w: 100, h: 100 };

  it('goes over a shape above it that its new height covers, taking what lay on it along', () => {
    const grown = { ...start, h: 220 } as BoardElement;
    const board = content([grown, shape('on', 20, 20, 30, 30), shape('below', 0, 180)]);
    assert.deepEqual(order(withGrowingNoteRisen(board, start, startBox)), ['below', 'n', 'on']);
  });

  it('lists the note and what lay on it as rising while it covers something new', () => {
    const grown = { ...start, h: 220 } as BoardElement;
    const rise = growingNoteRise(content([grown, shape('on', 20, 20, 30, 30), shape('below', 0, 180)]), start, startBox);
    assert.deepEqual(rise?.all.sort(), ['n', 'on']);
    assert.equal(rise?.step.over, 'below');
  });

  it('goes over a shape it has grown to cover whole', () => {
    const grown = { ...start, h: 400 } as BoardElement;
    assert.deepEqual(order(withGrowingNoteRisen(content([grown, shape('below', 0, 200)]), start, startBox)), ['below', 'n']);
  });

  it('stays where it is while it covers nothing new', () => {
    const board = content([start, shape('beside', 300, 0)]);
    assert.equal(withGrowingNoteRisen(board, start, startBox), board);
  });
});
