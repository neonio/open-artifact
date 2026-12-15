import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { normalizePages, type BoardElement } from '@openartifactsai/whiteboard-core';
import { linkAction } from '../src/ui/selection-links.ts';
import { EMPTY_BOARD, setBoardSnapshot, useBoard } from '../src/state/board.ts';

const note = (id: string): BoardElement => ({ id, type: 'note', x: 0, y: 0, w: 200, h: 200, color: 'yellow', text: 'Plan' }) as BoardElement;

describe('link actions', () => {
  beforeEach(() => {
    useBoard.setState({ board: EMPTY_BOARD, whole: EMPTY_BOARD, page: 'p1', byId: new Map(), order: new Map() });
    setBoardSnapshot({
      title: 'Plan',
      content: {
        elements: [note('n1')],
        pages: normalizePages([
          { id: 'p1', name: 'One', at: 1 },
          { id: 'p2', name: 'Risks', at: 2 },
        ]),
      },
    });
  });

  it('names the page a page link opens', () => {
    assert.deepEqual(linkAction('#page-p2'), { label: 'Open link', description: 'Risks', inBoard: false });
  });

  it('falls back to the address for a page that is gone', () => {
    const action = linkAction('#page-p9');
    assert.equal(action.label, 'Open link');
    assert.match(action.description, /page-p9/);
  });

  it('still goes to an item of the board', () => {
    assert.deepEqual(linkAction('#element=n1'), { label: 'Go to', description: 'Plan', inBoard: true });
  });
});
