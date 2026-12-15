import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { svgToBase64DataUrl, type Board, type BoardElement, type ImageElement } from '@openartifactsai/whiteboard-core';
import { buildViewContext } from '../src/collab/view-context.ts';
import { drawingTakesStyle } from '../src/export/drawn-svg.ts';
import {
  STYLE_MENU_BUDGET_CHARS,
  STYLE_MENU_ORDER,
  STYLE_MESSAGES,
  drawingsPastStyleBudget,
  sharedDrawingStyle,
  styleMenuDrawings,
  styleTilePlacement,
} from '../src/lib/style-menu.ts';
import { pinDrawingStyle, restyleDrawings } from '../src/services/actions.ts';
import { setBoardSnapshot, useBoard } from '../src/state/board.ts';
import { useStylePreview } from '../src/state/style-preview.ts';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60"><g id="hill"><path d="M0 60 Q50 20 100 60Z" fill="#16a34a"/></g></svg>';
const drawing = (id: string, extra: Partial<ImageElement> = {}): ImageElement => ({ id, type: 'image', x: 0, y: 0, w: 200, h: 120, src: svgToBase64DataUrl(SVG), style: 'draft', by: 'agent', ...extra });
const photo: ImageElement = { id: 'p1', type: 'image', x: 0, y: 0, w: 200, h: 120, src: 'data:image/png;base64,iVBORw0KGgo=' };

function load(...elements: BoardElement[]): void {
  const board: Board = { title: 'Board', content: { elements } };
  setBoardSnapshot(board, { status: 'ready', pending: 0 });
}

const styleOf = (id: string): string | undefined => {
  const element = useBoard.getState().byId.get(id);
  return element?.type === 'image' ? element.style : undefined;
};

describe('the Style menu', () => {
  it('lists seven styles, plain last', () => {
    assert.deepEqual([...STYLE_MENU_ORDER], ['draft', 'marker', 'watercolor', 'blueprint', 'comic', 'paper', 'plain']);
  });

  it('says what it does', () => {
    assert.equal(STYLE_MESSAGES.label('marker'), 'Style: Marker');
    assert.equal(STYLE_MESSAGES.label(undefined), 'Style: Mixed');
    assert.equal(STYLE_MESSAGES.pinLabel('comic'), 'Pin Comic for the agent’s next drawings');
    assert.equal(STYLE_MESSAGES.pinned('comic'), 'Comic pinned');
    assert.equal(STYLE_MESSAGES.pinned(undefined), 'Unpinned');
    assert.equal(STYLE_MESSAGES.refused('blueprint'), 'Blueprint doesn’t work on this drawing.');
  });

  it('offers the agent’s drawings, not photos or videos', () => {
    const elements = [drawing('d1'), drawing('d2', { style: 'marker' }), photo, drawing('v1', { video: '_blob/v' })];
    assert.deepEqual(
      styleMenuDrawings(elements, elements, () => false).map((element) => element.id),
      ['d1', 'd2'],
    );
    assert.equal(sharedDrawingStyle(styleMenuDrawings(elements, elements, () => false)), undefined);
    assert.equal(sharedDrawingStyle([drawing('a'), drawing('b')]), 'draft');
  });

  it('leaves out grey boxes and drawings past the budget', () => {
    const heavy = drawing('big', { src: 'x'.repeat(STYLE_MENU_BUDGET_CHARS) });
    const after = drawing('after');
    assert.deepEqual([...drawingsPastStyleBudget([heavy, after])], ['big', 'after']);
    assert.deepEqual(styleMenuDrawings([drawing('d1')], [drawing('d1')], () => true), []);
  });

  it('fits a tile’s preview into it', () => {
    const round = (place: Record<string, number>) => Object.fromEntries(Object.entries(place).map(([key, value]) => [key, Math.round(value * 100) / 100]));
    assert.deepEqual(round(styleTilePlacement(200, 100)), { width: 58, height: 29, marginLeft: -29, marginTop: -14.5 });
    assert.deepEqual(round(styleTilePlacement(100, 200)), { width: 20, height: 40, marginLeft: -10, marginTop: -20 });
  });

  it('knows a style a drawing can be shown in', () => {
    assert.equal(drawingTakesStyle(drawing('d1').src, 'plain'), true);
    assert.equal(drawingTakesStyle(drawing('d1').src, 'marker'), true);
    assert.equal(drawingTakesStyle(drawing('d1').src, 'draft'), true);
    assert.equal(drawingTakesStyle(svgToBase64DataUrl('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'), 'draft'), false);
  });
});

describe('restyling and pinning', () => {
  it('restyles the drawings that take the style', () => {
    load(drawing('d1'), drawing('d2', { style: 'marker' }), drawing('d3', { locked: true }));
    assert.equal(restyleDrawings(['d1', 'd2', 'd3'], 'comic', (image) => image.id !== 'd2'), true);
    assert.equal(styleOf('d1'), 'comic');
    assert.equal(styleOf('d2'), 'marker');
    assert.equal(styleOf('d3'), 'draft');
    assert.equal(restyleDrawings(['d1'], 'comic', () => true), false, 'already that style');
  });

  it('pins and unpins a style on the board', () => {
    load(drawing('d1'));
    pinDrawingStyle('watercolor');
    assert.equal(useBoard.getState().board.content.pinnedStyle, 'watercolor');
    pinDrawingStyle(undefined);
    assert.equal(useBoard.getState().board.content.pinnedStyle, false);
  });

  it('previews a style on some drawings for a moment', () => {
    useStylePreview.getState().show(['d1'], 'paper');
    assert.equal(useStylePreview.getState().ids.has('d1'), true);
    useStylePreview.getState().clear();
    assert.equal(useStylePreview.getState().style, undefined);
  });
});

describe('the view context', () => {
  const base = {
    viewer: { id: 'u1', name: 'Ann' },
    elements: [drawing('d1')],
    byId: new Map<string, BoardElement>([['d1', drawing('d1')]]),
    selected: ['d1'],
    editing: null,
    camera: { x: 0, y: 0, zoom: 1 },
    viewport: { w: 800, h: 600, top: 0, bottom: 0 },
    tool: 'select',
    commentMode: false,
    moving: [],
    claim: 'abcd1234',
    dirty: false,
  };

  it('names the pinned style', () => {
    assert.equal(buildViewContext({ ...base, pinnedStyle: 'marker' }).pinnedStyle, 'marker');
    assert.equal(buildViewContext({ ...base, pinnedStyle: false }).pinnedStyle, undefined);
  });

  it('names the picked layer', () => {
    const context = buildViewContext({ ...base, picked: { n: 2, id: 'green-hill' } });
    assert.equal(context.part, 2);
    assert.deepEqual(context.partId, { text: 'green-hill' });
  });
});
