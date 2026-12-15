import { curveForDraggedHandle } from '../src/arrows/bend-drag.ts';
import { liftArrow } from '../src/arrows/lift.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { arrowEndNeighbor, arrowLineMiddle, bowControl, curvePoint } from '../src/arrows/bow.ts';
import { measureLabelWords, placeArrowLabel } from '../src/arrows/labels.ts';
import { arrowGeometry, indexElementsById, planBoardArrows, type ElementLayoutBoxResolver } from '../src/arrows/layout.ts';
import { arrowHeadPathData, arrowStrokeLook, fittedArrowDash, PLAIN_ARROW_LOOK, weightedArrowLine } from '../src/arrows/weight.ts';
import { setArrowBends, setArrowBow } from '../src/edits.ts';
import { parseBoardContent } from '../src/normalize.ts';
import { arrowLineBounds, arrowPolyline } from '../src/geometry.ts';
import { LINKED_FIELD_GROUPS } from '../src/history/board-diff.ts';
import { arrowBow, arrowRoute, arrowRouteBow, CURVED_ARROW_BOW, MAX_ARROW_BOW, MAX_ARROW_WEIGHT, type ArrowElement, type BoardElement, type ShapeElement } from '../src/schema.ts';

const layoutBox: ElementLayoutBoxResolver = (element) => ('w' in element && 'h' in element && 'x' in element && 'y' in element ? { x: element.x, y: element.y, w: element.w, h: element.h } : undefined);
const shape = (id: string, x: number, y: number): ShapeElement => ({ type: 'shape', id, kind: 'rect', color: 'white', text: '', x, y, w: 100, h: 60 });
const arrow = (fields: Partial<ArrowElement> = {}): ArrowElement => ({ type: 'arrow', id: 'a', from: 'l', to: 'r', head: 'end', dash: false, color: 'ink', ...fields });
const board = (...elements: BoardElement[]) => indexElementsById(elements);

describe('arrow bow and weight in files', () => {
  it('keeps a bow within ±1.5 and a weight within 1–6', () => {
    const parsed = parseBoardContent({
      elements: [
        shape('l', 0, 0),
        shape('r', 300, 0),
        { ...arrow({ id: 'a1' }), bow: 4, weight: 9 },
        { ...arrow({ id: 'a2' }), bow: -0.25, weight: 0.2 },
        { ...arrow({ id: 'a3' }), bow: 'curved', weight: Number.NaN } as unknown as ArrowElement,
      ],
    });
    const byId = new Map(parsed.elements.map((element) => [element.id, element]));
    assert.deepEqual([byId.get('a1')].map((a) => a?.type === 'arrow' && [a.bow, a.weight]), [[MAX_ARROW_BOW, MAX_ARROW_WEIGHT]]);
    assert.deepEqual([byId.get('a2')].map((a) => a?.type === 'arrow' && [a.bow, a.weight]), [[-0.25, 1]]);
    const third = byId.get('a3');
    assert.ok(third?.type === 'arrow' && !('bow' in third) && !('weight' in third));
  });

  it('draws by the bow only without bends', () => {
    assert.equal(arrowBow({ bow: 0.3 }), 0.3);
    assert.equal(arrowBow({ bow: 0.3, bends: ['h', 40] }), undefined);
  });

  it('reads an arrow as elbow, straight or curved, and goes back by the same bow', () => {
    assert.equal(arrowRoute({}), 'elbow');
    assert.equal(arrowRoute({ bow: 0 }), 'straight');
    assert.equal(arrowRoute({ bow: 0.3 }), 'curved');
    assert.equal(arrowRoute({ bow: 0, bends: ['h', 40] }), 'elbow', 'bends win over a bow');
    assert.equal(arrowRouteBow('elbow'), undefined);
    assert.equal(arrowRouteBow('straight'), 0);
    assert.equal(arrowRouteBow('curved'), CURVED_ARROW_BOW);
    for (const route of ['elbow', 'straight', 'curved'] as const) assert.equal(arrowRoute(setArrowBow(arrow({ bends: ['h', 40], jog: 10 }), arrowRouteBow(route))), route);
  });

  it('drops the bow when bends are set, keeps it when they are cleared, and replaces the route when a bow is set', () => {
    const bowed = arrow({ bow: 0.4 });
    assert.deepEqual(setArrowBends(bowed, ['h', 150]).bends, ['h', 150]);
    assert.equal(setArrowBends(bowed, ['h', 150]).bow, undefined);
    assert.equal(setArrowBends(bowed, undefined).bow, 0.4);
    const routed = arrow({ jog: 12, bends: ['h', 150] });
    const straight = setArrowBow(routed, 0);
    assert.equal(straight.bow, 0);
    assert.equal(straight.jog, undefined);
    assert.equal(straight.bends, undefined);
  });

  it('writes a route as one: jog, bends and bow together', () => {
    assert.ok(LINKED_FIELD_GROUPS.some((group) => ['jog', 'bends', 'bow'].every((field) => group.includes(field))));
  });
});

describe('bowed arrow geometry', () => {
  const ends = [shape('l', 0, 0), shape('r', 300, 100)] as const;

  it('runs straight between the outlines, a little clear of them, at bow 0', () => {
    const line = arrowGeometry(arrow({ bow: 0 }), board(...ends, arrow({ bow: 0 })), layoutBox);
    assert.ok(line);
    assert.equal(line.elbow, undefined);
    assert.equal(line.curve, undefined);
    // The line aims at the middles (50, 30) and (350, 130).
    const slope = (line.y2 - line.y1) / (line.x2 - line.x1);
    assert.ok(Math.abs(slope - 100 / 300) < 1e-6);
    assert.ok(line.x1 > 100 && line.x1 < 108);
    assert.ok(line.x2 < 300 && line.x2 > 292);
  });

  it('curves to the left of its way by the bow, and turns the other way with a negative bow', () => {
    const left = arrow({ bow: 0.3 });
    const line = arrowGeometry(left, board(...ends, left), layoutBox);
    assert.ok(line?.curve);
    const chordMiddle = { x: (line.x1 + line.x2) / 2, y: (line.y1 + line.y2) / 2 };
    const way = { x: line.x2 - line.x1, y: line.y2 - line.y1 };
    const side = (point: { x: number; y: number }) => way.x * (point.y - chordMiddle.y) - way.y * (point.x - chordMiddle.x);
    assert.ok(side(line.curve.c) > 0);
    const right = arrow({ bow: -0.3 });
    const other = arrowGeometry(right, board(...ends, right), layoutBox);
    assert.ok(other?.curve && side(other.curve.c) < 0);
    assert.equal(line.curve.points.length % 2, 1);
    assert.ok(line.curve.points.length >= 17 && line.curve.points.length <= 65);
    assert.deepEqual(line.curve.points[0], [line.x1, line.y1]);
  });

  it('starts a stated side at its middle, else where the line to the middle crosses the outline', () => {
    const below = shape('r', 150, 300);
    const stated = arrow({ bow: 0, fromSide: 'bottom' });
    const line = arrowGeometry(stated, board(ends[0], below, stated), layoutBox);
    assert.ok(line);
    assert.equal(line.x1, 50);
    assert.ok(line.y1 > 60 && line.y1 <= 66);
    const free = arrow({ bow: 0 });
    const aimed = arrowGeometry(free, board(ends[0], below, free), layoutBox);
    assert.ok(aimed && aimed.x1 > 60);
  });

  it('frees a stated side the line would only graze its own box from', () => {
    const grazing = arrow({ bow: 0, fromSide: 'bottom' });
    const line = arrowGeometry(grazing, board(...ends, grazing), layoutBox);
    assert.ok(line && line.x1 > 100);
  });

  it('frees a stated side the line would run back through', () => {
    const stated = arrow({ bow: 0, fromSide: 'left' });
    const line = arrowGeometry(stated, board(...ends, stated), layoutBox);
    assert.ok(line);
    assert.ok(line.x1 > 100);
  });

  it('takes no share of a side, so other arrows plan as if it were not there', () => {
    const routed = arrow({ id: 'b' });
    const alone = planBoardArrows(board(...ends, routed), layoutBox).get('b');
    const beside = planBoardArrows(board(...ends, routed, arrow({ id: 'c', bow: 0.2 })), layoutBox).get('b');
    assert.deepEqual(beside, alone);
    assert.equal(planBoardArrows(board(...ends, routed, arrow({ id: 'c', bow: 0.2 })), layoutBox).get('c'), undefined);
  });

  it('bounds, polyline and middle follow the curve', () => {
    const bowed = arrow({ bow: 0.5 });
    const line = arrowGeometry(bowed, board(...ends, bowed), layoutBox);
    assert.ok(line?.curve);
    const middle = arrowLineMiddle(line);
    assert.deepEqual(middle, curvePoint({ x: line.x1, y: line.y1 }, line.curve.c, { x: line.x2, y: line.y2 }, 0.5));
    const bounds = arrowLineBounds(line);
    assert.ok(middle.x >= bounds.x0 && middle.x <= bounds.x1 && middle.y >= bounds.y0 && middle.y <= bounds.y1);
    assert.equal(arrowPolyline(line, ['none', 'arrow']).length, line.curve.points.length * 2);
  });

  it('aims heads along the curve', () => {
    const line = { x1: 0, y1: 0, x2: 100, y2: 0, curve: { c: bowControl({ x: 0, y: 0 }, { x: 100, y: 0 }, 0.5), points: [] } };
    const neighbor = arrowEndNeighbor(line, 'to');
    assert.ok(neighbor.y > 0 && neighbor.x < 100);
  });

  it('centers a label that fits on the middle of the curve', () => {
    const line = { x1: 0, y1: 0, x2: 400, y2: 0, curve: { c: bowControl({ x: 0, y: 0 }, { x: 400, y: 0 }, 0.3), points: [] } };
    const placed = placeArrowLabel(line, ['none', 'arrow'], measureLabelWords('yes'));
    assert.equal(placed.onLine, true);
    const middle = arrowLineMiddle(line);
    assert.ok(Math.abs(placed.x + placed.w / 2 - middle.x) < 1e-9);
    assert.ok(Math.abs(placed.y + placed.h / 2 - middle.y) < 1e-9);
  });
});

describe('arrow weight', () => {
  it('scales dashes, heads and circles with the weight', () => {
    assert.equal(arrowStrokeLook(undefined), PLAIN_ARROW_LOOK);
    assert.deepEqual(PLAIN_ARROW_LOOK, { width: 3, dash: [8, 8], head: 10, wing: 0.6, ring: 5, stem: false });
    const look = arrowStrokeLook(4);
    assert.equal(look.width, 4);
    assert.deepEqual(look.dash, [11, 10]);
    assert.equal(look.head, 12);
    assert.equal(look.ring, 5 + 2.5 * 0.75);
    assert.equal(look.stem, true);
  });

  it('pulls a thick line’s ends in under its heads', () => {
    const line = { x1: 0, y1: 0, x2: 200, y2: 0 };
    const { line: pulled, ends } = weightedArrowLine(line, ['none', 'arrow'], arrowStrokeLook(5.5));
    assert.equal(pulled.x1, 2);
    assert.equal(pulled.x2, 198);
    assert.equal(ends[1].head, arrowStrokeLook(5.5).head);
    assert.equal(weightedArrowLine(line, ['none', 'arrow'], PLAIN_ARROW_LOOK).line, line);
  });

  it('fits a thick line’s dashes: a whole dash at each end', () => {
    const line = { x1: 0, y1: 0, x2: 200, y2: 0 };
    const look = arrowStrokeLook(4);
    const pattern = fittedArrowDash(line, ['none', 'none'], look);
    assert.equal(pattern.length % 2, 0);
    // The pattern runs one dash past the end, so the end of the line is always inside a dash.
    const drawn = pattern.slice(0, -1).reduce((sum, length) => sum + length, 0) - look.dash[0]!;
    assert.ok(Math.abs(drawn - 200) < 1e-9);
    assert.ok(Math.abs(pattern[0]! - look.dash[0]!) < 1e-9);
    assert.ok(Math.abs(pattern[0]! / look.dash[0]! - pattern[1]! / look.dash[1]!) < 1e-9);
    assert.deepEqual(fittedArrowDash(line, ['none', 'none'], PLAIN_ARROW_LOOK), PLAIN_ARROW_LOOK.dash);
  });

  it('gives a dashed thick line’s heads a stem', () => {
    const tip = { x: 100, y: 0 };
    const from = { x: 0, y: 0 };
    assert.equal(arrowHeadPathData(tip, from, arrowStrokeLook(4), true).split('M').length, 3);
    assert.equal(arrowHeadPathData(tip, from, arrowStrokeLook(4), false).split('M').length, 2);
    assert.equal(arrowHeadPathData(tip, from, PLAIN_ARROW_LOOK, true).split('M').length, 2);
  });
});

describe('offset curve handle', () => {
  const link = arrow({ from: [0, 0], to: [400, 0], bow: 0.4, bowAt: 0.25 });
  it('keeps both coordinates when lifting and clears them on a route change', () => {
    const line = arrowGeometry(link, board(link), layoutBox)!;
    assert.deepEqual(arrowLineMiddle(line), { x: 100, y: 80 });
    assert.equal(liftArrow(link, board(link), layoutBox)?.bowAt, 0.25);
    assert.equal(setArrowBow(link, 0).bowAt, undefined);
    assert.equal(setArrowBends(link, ['v', 60]).bowAt, undefined);
    assert.ok(LINKED_FIELD_GROUPS.some((group) => group.includes('bowAt') && group.includes('bow')));
  });
  it('slides along the chord, snaps to the center and flattens on the chord', () => {
    const slide = (x: number, y: number) => curveForDraggedHandle(link, x, y, 5, board(link), layoutBox);
    assert.deepEqual(slide(100, 0), { bow: 0.4 });
    assert.deepEqual(slide(20, 20), { bow: 0.5, bowAt: 0.3 });
    assert.deepEqual(slide(200, -82), { bow: 0 });
    assert.equal(slide(-2000, 0)?.bowAt, -0.25);
    assert.equal(slide(2000, 0)?.bowAt, 1.25);
  });
  it('bounds stored values and keeps a shifted handle clear of attached shapes', () => {
    const source = parseBoardContent({ elements: [{ ...link, bowAt: 3 }] }).elements[0] as ArrowElement;
    assert.equal(source.bowAt, 1.25);
    const attached = arrow({ bow: -0.32, bowAt: 0.27 });
    const line = arrowGeometry(attached, board(shape('l', 20, 40), shape('r', 500, 40), attached), layoutBox)!;
    assert.ok(arrowLineMiddle(line).x < (line.x1 + line.x2) / 2);
    assert.ok(line.curve?.points.every(([x, y]) => y < 40 || y > 100 || (x > 120 && x < 500)));
  });
});
