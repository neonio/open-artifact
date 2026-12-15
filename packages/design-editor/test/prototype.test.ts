import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BoardEntry, Canvas } from '@openartifactsai/design-core';
import {
  anchorOnScreen,
  prototypeScreens,
  readingOrder,
  screenCamera,
  screenOnPage,
  screenView,
  shownOnCanvas,
  startScreen,
} from '../src/lib/prototype-screens.ts';

const board = (x: number, y: number, extra: Partial<BoardEntry> = {}): BoardEntry => ({ x, y, w: 400, h: 300, ...extra }) as BoardEntry;

function canvasOf(boards: Record<string, BoardEntry>, pages: { id: string; name: string }[] = []): Canvas {
  return { v: 3, pages, boards, order: Object.keys(boards), notes: { n1: { x: 0, y: 0, text: 'hi' } }, designSystems: [] } as unknown as Canvas;
}

describe('Prototype view screens', () => {
  it('reads artboards in rows, top to bottom, each row left to right', () => {
    const canvas = canvasOf({ c: board(900, 10), a: board(0, 0), b: board(450, 100), d: board(0, 400) });
    // b starts above the middle of a (y 150), so it shares a's row.
    assert.deepEqual(readingOrder(canvas, ['d', 'c', 'b', 'a']), ['a', 'b', 'c', 'd']);
  });

  it('includes still screens next to prototypes and on other pages, skipping frameless boards', () => {
    const canvas = canvasOf(
      {
        home: board(0, 0, { is_interactive: true, page: 'p1' }),
        still: board(500, 0, { page: 'p1' }),
        bare: board(0, 500, { is_interactive: true, frameless: true, page: 'p1' }),
        cart: board(0, 0, { is_interactive: true, page: 'p2' }),
        empty: board(0, 0, { page: 'p3' }),
      },
      [{ id: 'p1', name: 'One' }, { id: 'p2', name: 'Two' }, { id: 'p3', name: 'Three' }],
    );
    assert.deepEqual(prototypeScreens(canvas), [
      { page: 'p1', name: 'One', screens: ['home', 'still'] },
      { page: 'p2', name: 'Two', screens: ['cart'] },
      { page: 'p3', name: 'Three', screens: ['empty'] },
    ]);
  });

  it('takes every framed artboard when none is interactive', () => {
    const canvas = canvasOf({ a: board(0, 0), b: board(500, 0), c: board(0, 500, { frameless: true }) });
    assert.deepEqual(prototypeScreens(canvas), [{ page: null, name: 'Page 1', screens: ['a', 'b'] }]);
  });

  it('chooses the running or selected board before a recent or interactive screen on this page', () => {
    const groups = [
      { page: 'p1', name: 'One', screens: ['a', 'b'] },
      { page: 'p2', name: 'Two', screens: ['c'] },
    ];
    assert.equal(startScreen(groups, ['x', 'b'], 'c', 'p1'), 'b');
    assert.equal(startScreen(groups, [], 'c', 'p1'), 'a');
    assert.equal(startScreen(groups, [], 'gone', 'p2'), 'c');
    assert.equal(startScreen(groups, [], null, 'p9'), 'a');
    assert.equal(startScreen([], [], null, null), undefined);
    const boards = { a: board(0, 0), b: board(500, 0, { is_interactive: true }), c: board(0, 0) };
    assert.equal(startScreen(groups, [], 'c', 'p1', boards), 'b');
    assert.equal(startScreen(groups, ['a'], 'c', 'p1', boards), 'a');
    assert.equal(startScreen(groups, [], 'a', 'p1', boards), 'a');
    assert.equal(startScreen(groups, [], 'a', 'p1', boards, 'b'), 'b');
  });

  it('keeps the screen on its page, else moves to the page’s first', () => {
    const canvas = canvasOf({ a: board(0, 0, { page: 'p1' }), b: board(0, 0, { page: 'p2' }) }, [{ id: 'p1', name: 'One' }, { id: 'p2', name: 'Two' }]);
    const groups = prototypeScreens(canvas);
    assert.equal(screenOnPage(canvas, groups, 'a', 'p1'), 'a');
    assert.equal(screenOnPage(canvas, groups, 'a', 'p2'), 'b');
    assert.equal(screenOnPage(canvas, groups, 'gone', 'p1'), 'a');
    assert.equal(screenOnPage(canvas, groups, 'a', 'p3'), undefined);
  });

  it('opens in Fit unless the artboard asks to fill, and the same screen keeps its choice', () => {
    const canvas = canvasOf({ a: board(0, 0), b: board(0, 0, { expand: 'fill' }) });
    assert.deepEqual(screenView(canvas, 'a', null), { file: 'a', fit: true });
    assert.deepEqual(screenView(canvas, 'b', null), { file: 'b', fit: false });
    assert.deepEqual(screenView(canvas, 'a', { file: 'a', fit: false }), { file: 'a', fit: false });
    assert.deepEqual(screenView(canvas, 'a', { file: 'b', fit: false }), { file: 'a', fit: true });
  });

  it('shows the screen alone, or the whole page without one', () => {
    const canvas = canvasOf({ a: board(0, 0), b: board(500, 0) });
    assert.deepEqual(shownOnCanvas(canvas, null, 'b'), { boards: ['b'], notes: [] });
    assert.deepEqual(shownOnCanvas(canvas, null, 'gone'), { boards: [], notes: [] });
    assert.deepEqual(shownOnCanvas(canvas, null, null), { boards: ['a', 'b'], notes: ['n1'] });
  });

  it('fits a screen between the bars, never above 100%', () => {
    const big = screenCamera({ x: 100, y: 0, w: 1000, h: 1000 }, { width: 1048, height: 644 }, 0.02);
    assert.equal(big.zoom, 0.5);
    assert.deepEqual({ x: big.x, y: big.y }, { x: 1048 / 2 - 600 * 0.5, y: 644 / 2 - 500 * 0.5 });
    assert.equal(screenCamera({ x: 0, y: 0, w: 100, h: 100 }, { width: 1000, height: 800 }, 0.02).zoom, 1);
  });

  it('keeps the comments on the screen and on bare canvas', () => {
    assert.equal(anchorOnScreen({ kind: 'board', page: null, board: 'a' }, 'a'), true);
    assert.equal(anchorOnScreen({ kind: 'element', page: null, board: 'b', tid: 1, path: [0] } as never, 'a'), false);
    assert.equal(anchorOnScreen({ kind: 'note', page: null, note: 'n1' }, 'a'), false);
    assert.equal(anchorOnScreen({ kind: 'point', page: null, x: 0, y: 0 }, 'a'), true);
    const area = { kind: 'area' as const, page: null, x: 0, y: 0, w: 10, h: 10 };
    assert.equal(anchorOnScreen({ ...area, frame: { kind: 'boards', boards: ['a', 'b'], box: area } }, 'a'), true);
    assert.equal(anchorOnScreen({ ...area, frame: { kind: 'note', note: 'n1', box: area } }, 'a'), false);
  });
});

describe('Prototype view state', async () => {
  const { useView, NO_SELECTION } = await import('../src/state/view.ts');
  const reset = (): void => {
    useView.getState().setScreen(null);
    useView.setState({ panelOpen: true, panel: 'properties', tool: 'select', selection: NO_SELECTION, playing: null, mode: 'canvas', focused: null, screenBehind: null });
  };

  it('plays the screen while the panel is closed, and remembers the canvas’s panel', () => {
    reset();
    useView.getState().setScreen({ file: 'a', fit: true });
    let view = useView.getState();
    assert.equal(view.playing, 'a');
    assert.equal(view.panelOpen, false);
    view.togglePanel();
    assert.equal(useView.getState().playing, null, 'the open panel edits the screen');
    useView.getState().togglePanel();
    assert.equal(useView.getState().playing, 'a');
    useView.getState().setScreen(null);
    view = useView.getState();
    assert.equal(view.playing, null);
    assert.equal(view.panelOpen, true, 'the canvas gets its panel back');
    assert.equal(view.lastScreen, 'a');
  });

  it('opens the panel when a tool is picked or something selected while the screen plays', () => {
    reset();
    useView.getState().setScreen({ file: 'a', fit: true });
    useView.getState().setTool('rect');
    assert.equal(useView.getState().panelOpen, true);
    assert.equal(useView.getState().playing, null);
    reset();
    useView.getState().setScreen({ file: 'a', fit: true });
    useView.getState().select({ kind: 'objects', boards: ['a'], notes: [] });
    assert.equal(useView.getState().panelOpen, true);
    assert.equal(useView.getState().playing, null);
  });

  it('keeps the screen behind the focused view', () => {
    reset();
    useView.getState().setScreen({ file: 'a', fit: true });
    useView.getState().focus('b');
    const view = useView.getState();
    assert.equal(view.screen, null);
    assert.equal(view.screenBehind, 'a');
    assert.equal(view.mode, 'focused');
    reset();
  });
});
