import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createCommandHistory, normalizePages, type Board, type BoardElement } from '@openartifactsai/whiteboard-core';
import { PAGE_MESSAGES, addPage, deletePage, installPageNotices, setPageHistory, switchPage } from '../src/services/pages.ts';
import { onAnnouncement } from '../src/services/announce.ts';
import { EMPTY_BOARD, changeBoard, setBoardSink, setBoardSnapshot, setOpenPage, useBoard } from '../src/state/board.ts';
import { useCamera } from '../src/state/camera.ts';

const shape = (id: string): BoardElement => ({ id, type: 'shape', kind: 'rect', x: 0, y: 0, w: 100, h: 60, color: 'blue' }) as BoardElement;

function start(): Board {
  return {
    title: 'Plan',
    content: {
      elements: [shape('a'), shape('b')],
      paged: { b: 'p2' },
      pages: normalizePages([
        { id: 'p1', name: 'One', at: 1 },
        { id: 'p2', name: 'Two', at: 2 },
      ]),
    },
  };
}

/** The whole board without page `page` and its items, as another person's delete arrives. */
function withoutPage(whole: Board, page: string): Board {
  const paged = { ...whole.content.paged };
  const gone = new Set(Object.entries(paged).filter(([, on]) => on === page).map(([id]) => id));
  for (const id of gone) delete paged[id];
  return {
    ...whole,
    content: {
      ...whole.content,
      elements: whole.content.elements.filter((each) => !gone.has(each.id)),
      paged,
      pages: normalizePages((whole.content.pages ?? []).filter((each) => each.id !== page)),
    },
  };
}

describe('page notices', () => {
  let told: string[] = [];
  let said: string[] = [];
  let stops: (() => void)[] = [];
  let history = createCommandHistory();

  beforeEach(() => {
    told = [];
    said = [];
    history = createCommandHistory();
    useCamera.getState().setViewport(1000, 800);
    useBoard.setState({ board: EMPTY_BOARD, whole: EMPTY_BOARD, page: 'p1', byId: new Map(), order: new Map() });
    setBoardSnapshot(start(), { status: 'ready' });
    setBoardSink((next) => setBoardSnapshot(next));
    setPageHistory({ seed: (step) => history.seed(step), stepSays: () => {} });
    stops = [installPageNotices((message) => void told.push(message)), onAnnouncement((message) => void said.push(message))];
  });
  afterEach(() => {
    for (const stop of stops) stop();
    useCamera.setState(useCamera.getInitialState());
    setBoardSink(null);
    setPageHistory(null);
  });

  it('fits the replacement page when another viewer deletes the page opened on reload', () => {
    // A reload starts on the remembered page without first visiting any other page.
    setOpenPage('p2');
    useCamera.getState().setCamera({ x: 20_000, y: 10_000, zoom: 2 });
    setBoardSnapshot(withoutPage(useBoard.getState().whole, 'p2'));
    const { x, y, zoom } = useCamera.getState().camera;
    assert.equal(useBoard.getState().page, 'p1');
    assert.ok(x <= 0 && (100 - x) * zoom <= 1000 && y <= 0 && (60 - y) * zoom <= 800, 'the item on page one is visible');
  });

  it('returns to the first page’s own camera after a remote deletion or undoing a new page', () => {
    const first = { x: -40, y: -60, zoom: 0.75 };
    const far = { x: 20_000, y: 10_000, zoom: 2 };
    useCamera.getState().setCamera(first);
    switchPage('p2');
    useCamera.getState().setCamera(far);
    setBoardSnapshot(withoutPage(useBoard.getState().whole, 'p2'));
    assert.deepEqual(useCamera.getState().camera, first);
    addPage();
    useCamera.getState().setCamera(far);
    history.undo();
    assert.equal(useBoard.getState().page, 'p1');
    assert.deepEqual(useCamera.getState().camera, first);
  });

  it('says when someone else deletes the open page, and which page shows now', () => {
    useBoard.setState({ page: 'p2' });
    setBoardSnapshot(withoutPage(useBoard.getState().whole, 'p2'));
    assert.equal(useBoard.getState().page, 'p1');
    assert.deepEqual(told, [PAGE_MESSAGES.deletedByOther('Two')]);
    assert.ok(said.includes(PAGE_MESSAGES.shown('One')));
  });

  it('says nothing when another page goes, or when the page is deleted or undone here', () => {
    setBoardSnapshot(withoutPage(useBoard.getState().whole, 'p2'));
    setBoardSnapshot(start());
    useBoard.setState({ page: 'p2' });
    deletePage('p2');
    assert.equal(useBoard.getState().page, 'p1');
    addPage();
    history.undo();
    assert.deepEqual(told, []);
  });

  it('suggests a new page each time the open page passes another 800 items from changes here', () => {
    const grow = (count: number, from: number): void => {
      changeBoard((board) => ({
        ...board,
        content: { ...board.content, elements: [...board.content.elements, ...Array.from({ length: count }, (_, i) => shape(`n${from + i}`))] },
      }));
    };
    grow(798, 0);
    assert.deepEqual(told, [], 'up to 800 items says nothing');
    grow(5, 798);
    assert.deepEqual(told, [PAGE_MESSAGES.big]);
    grow(5, 803);
    assert.deepEqual(told, [PAGE_MESSAGES.big], 'once per 800');
    grow(800, 808);
    assert.deepEqual(told, [PAGE_MESSAGES.big, PAGE_MESSAGES.big]);
  });
});
