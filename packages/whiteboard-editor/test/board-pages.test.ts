import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { normalizePages, pageOf, shareUnchangedContent, type Board, type BoardElement } from '@openartifactsai/whiteboard-core';
import { EMPTY_BOARD, changeBoard, onLocalChange, setBoardSink, setBoardSnapshot, setOpenPage, useBoard } from '../src/state/board.ts';

const shape = (id: string, x = 0): BoardElement => ({ id, type: 'shape', kind: 'rect', x, y: 0, w: 100, h: 60, color: 'blue' }) as BoardElement;

function twoPages(): Board {
  return {
    title: 'Plan',
    content: {
      elements: [shape('a'), shape('b'), shape('c')],
      paged: { b: 'p2' },
      pages: normalizePages([
        { id: 'p1', name: 'One', at: 1 },
        { id: 'p2', name: 'Two', at: 2 },
      ]),
    },
  };
}

const ids = (board: Board): string[] => board.content.elements.map((element) => element.id);

describe('the board store, one page at a time', () => {
  beforeEach(() => {
    useBoard.setState({ board: EMPTY_BOARD, whole: EMPTY_BOARD, page: 'p1', byId: new Map(), order: new Map() });
    setBoardSnapshot(twoPages());
  });
  afterEach(() => setBoardSink(null));

  it('shows the first page, and the other page once it is opened', () => {
    assert.deepEqual(ids(useBoard.getState().board), ['a', 'c']);
    assert.equal(useBoard.getState().byId.has('b'), false);
    setOpenPage('p2');
    assert.equal(useBoard.getState().page, 'p2');
    assert.deepEqual(ids(useBoard.getState().board), ['b']);
    assert.equal(useBoard.getState().byId.has('b'), true);
  });

  it('stays on the first page when asked for a page the board does not have', () => {
    setOpenPage('p7');
    assert.equal(useBoard.getState().page, 'p1');
  });

  it('goes back to the first page when the open page is deleted elsewhere', () => {
    setOpenPage('p2');
    const gone = twoPages();
    setBoardSnapshot({
      ...gone,
      content: { ...gone.content, elements: [shape('a'), shape('c')], paged: {}, pages: normalizePages([{ id: 'p1', name: 'One', at: 1 }, { id: 'p2', at: 2, gone: true }]) },
    });
    assert.equal(useBoard.getState().page, 'p1');
    assert.deepEqual(ids(useBoard.getState().board), ['a', 'c']);
  });

  it('saves the whole board when a page changes, and puts what was made on the open page', () => {
    const saved: Board[] = [];
    const told: Board[] = [];
    setBoardSink((next) => void saved.push(next));
    const stop = onLocalChange((next) => void told.push(next));
    setOpenPage('p2');
    changeBoard((board) => ({ ...board, content: { ...board.content, elements: [...board.content.elements, shape('d', 300)] } }));
    stop();
    assert.equal(saved.length, 1);
    assert.deepEqual(ids(saved[0]!), ['a', 'b', 'c', 'd']);
    assert.equal(pageOf(saved[0]!.content, 'd'), 'p2');
    assert.deepEqual(ids(told[0]!), ['b', 'd'], 'the open page is what the listeners see');
    assert.deepEqual(ids(useBoard.getState().board), ['b', 'd']);
    assert.deepEqual(ids(useBoard.getState().whole), ['a', 'b', 'c', 'd']);
  });

  it('keeps the page view when a change elsewhere leaves it as it was', () => {
    const view = useBoard.getState().board;
    const { whole } = useBoard.getState();
    // The live board keeps the objects of elements that did not change.
    const elements = whole.content.elements.map((element) => (element.id === 'b' ? shape('b', 50) : element));
    setBoardSnapshot({ ...whole, content: { ...whole.content, elements } });
    assert.equal(useBoard.getState().board, view);
  });
});

describe('the live board keeps the pages', () => {
  it('when nothing else changed', () => {
    const before = twoPages().content;
    const after = { ...before, pages: normalizePages([{ id: 'p1', name: 'One', at: 1 }, { id: 'p2', name: 'Renamed', at: 2 }]) };
    const shared = shareUnchangedContent(before, after);
    assert.notEqual(shared, before);
    assert.equal(shared.pages?.[1]?.name, 'Renamed');
    assert.equal(shared.elements, before.elements);
    assert.deepEqual(shared.paged, before.paged);
  });
});
