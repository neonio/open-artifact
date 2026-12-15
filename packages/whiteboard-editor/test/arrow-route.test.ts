/** Tests of the arrow shape control: elbow, straight or curved for the selected arrows. */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { CURVED_ARROW_BOW, type ArrowElement, type Board, type BoardElement, type ShapeElement } from '@openartifactsai/whiteboard-core';
import { arrowShapeLabel, setArrowRoute } from '../src/services/actions.ts';
import { EMPTY_BOARD, setBoardSink, setBoardSnapshot, useBoard, type ChangeOptions } from '../src/state/board.ts';
import { useSelection } from '../src/state/selection.ts';

const arrow = (id: string, fields: Partial<ArrowElement> = {}): ArrowElement => ({ type: 'arrow', id, from: [0, 0], to: [200, 100], head: 'end', dash: false, color: 'ink', ...fields });
const shape: ShapeElement = { id: 's', type: 'shape', kind: 'rect', x: 0, y: 0, w: 100, h: 60, color: 'blue', text: '' };

describe('arrow shape', () => {
  const changes: ChangeOptions[] = [];
  const load = (...elements: BoardElement[]): void => {
    const board: Board = { title: 'Board', content: { elements } };
    useBoard.setState({ board: EMPTY_BOARD, whole: EMPTY_BOARD, byId: new Map(), order: new Map() });
    setBoardSnapshot(board, { status: 'ready', pending: 0 });
  };
  const get = (id: string): BoardElement | undefined => useBoard.getState().byId.get(id);

  beforeEach(() => {
    changes.length = 0;
    setBoardSink((next, _previous, options) => {
      changes.push(options);
      setBoardSnapshot(next);
    });
  });
  afterEach(() => {
    setBoardSink(null);
    useSelection.getState().select([]);
  });

  it('names the shape, or Mixed when the arrows differ', () => {
    assert.equal(arrowShapeLabel('elbow'), 'Arrow shape: Elbow');
    assert.equal(arrowShapeLabel('curved'), 'Arrow shape: Curved');
    assert.equal(arrowShapeLabel(undefined), 'Arrow shape: Mixed');
  });

  it('curves, straightens and routes the unlocked arrows selected, dropping a hand-set route, in one step', () => {
    load(arrow('a', { bends: ['h', 40], jog: 12 }), arrow('b', { bow: 0 }), arrow('l', { locked: true }), shape);
    useSelection.getState().select(['a', 'b', 'l', 's']);
    assert.equal(setArrowRoute('curved'), true);
    const a = get('a');
    const b = get('b');
    const l = get('l');
    assert.ok(a?.type === 'arrow' && a.bow === CURVED_ARROW_BOW && a.bends === undefined && a.jog === undefined);
    assert.ok(b?.type === 'arrow' && b.bow === CURVED_ARROW_BOW);
    assert.ok(l?.type === 'arrow' && l.bow === undefined, 'a locked arrow stays');
    assert.deepEqual(changes.map((options) => options.label), ['Arrow shape']);

    assert.equal(setArrowRoute('straight'), true);
    const straight = get('a');
    assert.ok(straight?.type === 'arrow' && straight.bow === 0);
    assert.equal(setArrowRoute('elbow'), true);
    const elbow = get('a');
    assert.ok(elbow?.type === 'arrow' && !('bow' in elbow));
  });

  it('changes nothing when every arrow already runs that way', () => {
    load(arrow('a', { bow: 0 }));
    useSelection.getState().select(['a']);
    assert.equal(setArrowRoute('straight'), false);
    assert.equal(changes.length, 0);
  });
});
