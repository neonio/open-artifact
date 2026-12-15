import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { arrowEndClearances, arrowLegHandles, bendsForDraggedSegment, bowForDraggedHandle } from '../src/arrows/bend-drag.ts';
import { arrowGeometry, indexElementsById, type ElementLayoutBoxResolver } from '../src/arrows/layout.ts';
import type { RouteBox } from '../src/arrows/routing.ts';
import { setArrowBends } from '../src/edits.ts';
import type { ArrowElement, BoardElement, ShapeElement } from '../src/schema.ts';

function shape(id: string, box: RouteBox): ShapeElement {
  return { type: 'shape', id, kind: 'rect', color: 'white', text: '', ...box };
}

const layoutBox: ElementLayoutBoxResolver = (element) => ('w' in element && 'h' in element && 'x' in element && 'y' in element ? { x: element.x, y: element.y, w: element.w, h: element.h } : undefined);

/** Two boxes joined right-to-left with the lower one offset, so the route is a Z. */
function zBoard() {
  const arrow: ArrowElement = { type: 'arrow', id: 'a', from: 'l', to: 'r', fromSide: 'right', toSide: 'left', head: 'end', dash: false, color: 'ink' };
  const elements: BoardElement[] = [shape('l', { x: 0, y: 0, w: 100, h: 60 }), shape('r', { x: 400, y: 200, w: 100, h: 60 }), arrow];
  const board = indexElementsById(elements);
  const line = arrowGeometry(arrow, board, layoutBox)!;
  return { arrow, board, line, route: line.elbow! };
}

describe('dragging an arrow leg', () => {
  it('bends a Z route when its middle leg is dragged sideways', () => {
    const { arrow, board, route } = zBoard();
    assert.equal(route.length, 4, 'a Z has three legs');
    const middle = 1;
    const bends = bendsForDraggedSegment(arrow, route, middle, 320, 100, 4, board, layoutBox);
    assert.ok(bends !== null && bends !== undefined && bends !== 'same', 'the drag gives manual bends');
    const bent = setArrowBends(arrow, bends);
    const bentBoard = indexElementsById([...board.values()].map((element) => (element.id === 'a' ? bent : element)));
    const line = arrowGeometry(bent, bentBoard, layoutBox);
    assert.ok(line?.bent);
    const vertical = line.elbow!.find((point, index) => index > 0 && point[0] === line.elbow![index - 1]![0]);
    assert.ok(vertical, 'the route keeps an upright leg');
    assert.ok(Math.abs(vertical[0] - 320) < 1, 'the upright leg moved to where it was dragged');
  });

  it('clears the bends when the leg is dragged back onto the automatic route', () => {
    const { arrow, board, route } = zBoard();
    const x = route[1]![0];
    assert.equal(bendsForDraggedSegment(arrow, route, 1, x + 1, 100, 4, board, layoutBox), null);
  });

  it('gives no change when the leg cannot move there', () => {
    const { arrow, board, route } = zBoard();
    assert.equal(bendsForDraggedSegment(arrow, route, 1, route[1]![0], 100, 4, board, layoutBox), 'same');
  });

  it('keeps head room at an end with a head', () => {
    const { arrow, board, route } = zBoard();
    const [start, end] = arrowEndClearances(arrow, route, board, layoutBox);
    assert.ok(end > start, 'the head end needs more room than the plain end');
  });

  it('puts a handle on each leg that can move', () => {
    const { arrow, board, line } = zBoard();
    const handles = arrowLegHandles(arrow, line, board, layoutBox, undefined, 1, false);
    assert.ok(handles.some((handle) => handle.leg === 1 && !handle.level), 'the upright middle leg has a handle');
    for (const handle of handles) {
      const a = line.elbow![handle.leg]!;
      const b = line.elbow![handle.leg + 1]!;
      const onLeg = handle.level ? Math.abs(handle.y - a[1]) < 1e-6 : Math.abs(handle.x - a[0]) < 1e-6;
      assert.ok(onLeg, 'each handle sits on its leg');
      assert.equal(handle.level, Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]));
    }
  });
});

describe('dragging the middle of a bowed arrow', () => {
  const bowed = (bow: number, to: [number, number] = [400, 0]): { arrow: ArrowElement; board: ReturnType<typeof indexElementsById> } => {
    const arrow: ArrowElement = { type: 'arrow', id: 'b', from: [0, 0], to, head: 'end', dash: false, color: 'ink', bow };
    return { arrow, board: indexElementsById([arrow]) };
  };

  it('puts one handle on the middle of a straight or curved line', () => {
    for (const bow of [0, 0.3]) {
      const { arrow, board } = bowed(bow);
      const line = arrowGeometry(arrow, board, layoutBox)!;
      const handles = arrowLegHandles(arrow, line, board, layoutBox, undefined, 1, false);
      assert.equal(handles.length, 1);
      assert.ok(Math.abs(handles[0]!.x - 200) < 1e-6);
      assert.ok(Math.abs(handles[0]!.y - bow * 200) < 1e-6);
      assert.equal(handles[0]!.level, true);
    }
  });

  it('slides the handle off a label on the line, and drops it near an end', () => {
    const { arrow, board } = bowed(0);
    const line = arrowGeometry(arrow, board, layoutBox)!;
    const [handle] = arrowLegHandles(arrow, line, board, layoutBox, { x: 180, y: -8, w: 40, h: 16, onLine: true }, 1, false);
    assert.ok(Math.abs(handle!.x - (200 - (20 + 18))) < 1e-6);
    const short = bowed(0, [40, 0]);
    assert.deepEqual(arrowLegHandles(short.arrow, arrowGeometry(short.arrow, short.board, layoutBox)!, short.board, layoutBox, undefined, 1, false), []);
    const elbow: ArrowElement = { ...arrow, bow: undefined };
    assert.equal(bowForDraggedHandle(elbow, 0, 50, 8, board, layoutBox), undefined);
  });

  it('bows the line so its middle follows the handle across', () => {
    const { arrow, board } = bowed(0);
    assert.equal(bowForDraggedHandle(arrow, 0, 60, 8, board, layoutBox), 0.3);
    assert.equal(bowForDraggedHandle(arrow, 0, -60, 8, board, layoutBox), -0.3);
    assert.equal(bowForDraggedHandle({ ...arrow, bow: 0.3 }, 0, -20, 8, board, layoutBox), 0.2);
  });

  it('snaps straight near the line, and keeps the bow for a drag along it', () => {
    const { arrow, board } = bowed(0.3);
    assert.equal(bowForDraggedHandle(arrow, 0, -55, 8, board, layoutBox), 0);
    assert.equal(bowForDraggedHandle(arrow, 0, -59.6, 0.5, board, layoutBox), 0);
    assert.equal(bowForDraggedHandle(arrow, 80, 0.5, 8, board, layoutBox), 0.3);
    assert.equal(bowForDraggedHandle(bowed(1.4).arrow, 0, 500, 8, board, layoutBox), 1.5);
  });
});
