import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { boardPages, createCommandHistory, isPageId, normalizePages, pageOf, type Board, type BoardElement } from '@openartifactsai/whiteboard-core';
import { PAGE_MESSAGES, addPage, copiedPageName, deletePage, duplicatePage, movePage, movePageTo, openPage, pageMoves, pageStays, renamePage, sendSelectionToPage, setPageHistory } from '../src/services/pages.ts';
import { useSelection } from '../src/state/selection.ts';
import { onAnnouncement } from '../src/services/announce.ts';
import { EMPTY_BOARD, changeBoard, setBoardSink, setBoardSnapshot, useBoard } from '../src/state/board.ts';

const shape = (id: string, extra: Partial<BoardElement> = {}): BoardElement => ({ id, type: 'shape', kind: 'rect', x: 0, y: 0, w: 100, h: 60, color: 'blue', ...extra }) as BoardElement;

function start(): Board {
  return {
    title: 'Plan',
    content: {
      elements: [shape('a'), shape('b'), shape('c')],
      paged: { b: 'p2', c: 'p2' },
      pages: normalizePages([
        { id: 'p1', name: 'One', at: 1 },
        { id: 'p2', name: 'Two', at: 2 },
      ]),
    },
  };
}

const names = (): string[] => boardPages(useBoard.getState().whole.content).map((page) => page.name);

describe('page actions', () => {
  let history = createCommandHistory();
  let said: string[] = [];
  let stop = (): void => {};

  beforeEach(() => {
    history = createCommandHistory();
    said = [];
    stop = onAnnouncement((message) => void said.push(message));
    useBoard.setState({ board: EMPTY_BOARD, whole: EMPTY_BOARD, page: 'p1', byId: new Map(), order: new Map() });
    setBoardSnapshot(start());
    // The store stands in for the document: what the sink receives is what the board then holds.
    setBoardSink((next) => setBoardSnapshot(next));
    setPageHistory({ seed: (step) => history.seed(step), stepSays: () => {} });
  });
  afterEach(() => {
    stop();
    setBoardSink(null);
    setPageHistory(null);
  });

  it('adds a page named after the count, opens it, and takes it back on undo', () => {
    const id = addPage();
    assert.ok(id !== undefined && isPageId(id) && id.startsWith('p') && id.length === 10);
    assert.deepEqual(names(), ['One', 'Two', 'Page 3']);
    assert.equal(useBoard.getState().page, id);
    assert.ok(said.includes(PAGE_MESSAGES.shown('Page 3')));
    history.undo();
    assert.deepEqual(names(), ['One', 'Two']);
    assert.equal(useBoard.getState().page, 'p1', 'the open page goes away with it');
    history.redo();
    assert.deepEqual(names(), ['One', 'Two', 'Page 3']);
  });

  it('keeps a new page that has something on it when its adding is undone', () => {
    const id = addPage()!;
    changeBoard((board) => ({ ...board, content: { ...board.content, elements: [...board.content.elements, shape('n')] } }), { history: false });
    assert.equal(pageOf(useBoard.getState().whole.content, 'n'), id);
    const toasts: string[] = [];
    const listen = onAnnouncement((message) => void toasts.push(message));
    history.undo();
    listen();
    assert.deepEqual(names(), ['One', 'Two', 'Page 3']);
    assert.ok(toasts.includes(PAGE_MESSAGES.filled));
  });

  it('renames a page, ignoring an empty or unchanged name, and undoes the rename', () => {
    assert.equal(renamePage('p2', '   '), false);
    assert.equal(renamePage('p2', 'Two'), false);
    assert.equal(renamePage('p2', '  Plans\n'), true);
    assert.deepEqual(names(), ['One', 'Plans']);
    history.undo();
    assert.deepEqual(names(), ['One', 'Two']);
  });

  it('moves a page among its siblings, says so, and undoes the move', () => {
    addPage();
    assert.equal(movePage('p1', 'up'), false, 'the first page has nowhere up to go');
    assert.equal(movePage('p1', 'down'), true);
    assert.deepEqual(names(), ['Two', 'One', 'Page 3']);
    assert.ok(said.includes(PAGE_MESSAGES.movedDown));
    history.undo();
    assert.deepEqual(names(), ['One', 'Two', 'Page 3']);
  });

  it('deletes a page with what is on it, opens a neighbour, and brings both back on undo', () => {
    openPage('p2');
    assert.equal(deletePage('p2'), true);
    assert.deepEqual(names(), ['One']);
    assert.equal(useBoard.getState().page, 'p1');
    assert.deepEqual(useBoard.getState().whole.content.elements.map((element) => element.id), ['a']);
    assert.ok(said.includes(PAGE_MESSAGES.deleted('Two')));
    history.undo();
    assert.deepEqual(names(), ['One', 'Two']);
    assert.equal(useBoard.getState().page, 'p2');
    assert.deepEqual(useBoard.getState().board.content.elements.map((element) => element.id), ['b', 'c']);
  });

  it('keeps the last page and a page with locked items', () => {
    assert.equal(pageStays('p2'), undefined);
    changeBoard((board) => board, {});
    setBoardSnapshot({ ...start(), content: { ...start().content, elements: [shape('a'), shape('b', { locked: true }), shape('c')] } });
    assert.equal(pageStays('p2'), 'locked');
    assert.equal(deletePage('p2'), false);
    assert.ok(said.includes(PAGE_MESSAGES.locked));
    setBoardSnapshot({ title: 'Plan', content: { elements: [shape('a')] } });
    assert.equal(pageStays('p1'), 'last');
    assert.equal(deletePage('p1'), false);
    assert.ok(said.includes(PAGE_MESSAGES.last));
  });

  it('adds a subpage last under a page, opens it, and undoes it', () => {
    const id = addPage('p1');
    assert.ok(id !== undefined);
    const listed = boardPages(useBoard.getState().whole.content);
    assert.deepEqual(
      listed.map((page) => [page.name, page.under ?? null, page.depth]),
      [
        ['One', null, 0],
        ['Page 3', 'p1', 1],
        ['Two', null, 0],
      ],
    );
    assert.equal(useBoard.getState().page, id);
    history.undo();
    assert.deepEqual(names(), ['One', 'Two']);
  });

  it('offers up, down, into the page above and out one level, and moves a page there as one step', () => {
    const sub = addPage('p2')!;
    assert.deepEqual(Object.keys(pageMoves('p1')).sort(), ['down']);
    assert.deepEqual(Object.keys(pageMoves('p2')).sort(), ['into', 'up']);
    assert.deepEqual(Object.keys(pageMoves(sub)).sort(), ['out']);
    assert.equal(movePageTo('p2', pageMoves('p2').into!), true);
    let listed = boardPages(useBoard.getState().whole.content);
    assert.equal(listed.find((page) => page.id === 'p2')?.under, 'p1');
    assert.equal(listed.find((page) => page.id === sub)?.depth, 2, 'its subpage goes with it');
    assert.ok(said.includes(PAGE_MESSAGES.movedTo('Two', 'One')));
    assert.equal(movePageTo('p2', pageMoves('p2').out!), true);
    assert.ok(said.includes(PAGE_MESSAGES.movedTo('Two', undefined)));
    history.undo();
    listed = boardPages(useBoard.getState().whole.content);
    assert.equal(listed.find((page) => page.id === 'p2')?.under, 'p1');
    history.undo();
    assert.deepEqual(names(), ['One', 'Two', 'Page 3']);
    assert.equal(movePageTo('p2', { under: sub }), false, 'not under its own subpage');
  });

  it('lifts the subpages of a deleted page a level and says where they went', () => {
    const sub = addPage('p2')!;
    assert.equal(deletePage('p2'), true);
    const listed = boardPages(useBoard.getState().whole.content);
    assert.equal(listed.find((page) => page.id === sub)?.under, undefined);
    assert.ok(said.includes(PAGE_MESSAGES.deletedAbove('Two', 1, undefined)));
  });

  it('moves the selection to another page beside what is there, opens it, and undoes the move', () => {
    useSelection.getState().select(['a']);
    assert.equal(sendSelectionToPage('p2'), true);
    let whole = useBoard.getState().whole.content;
    assert.equal(pageOf(whole, 'a'), 'p2');
    const moved = whole.elements.find((element) => element.id === 'a');
    assert.equal(moved?.type === 'shape' ? moved.x : undefined, 260, 'to the right of the items it would cover, 160 away');
    assert.equal(useBoard.getState().page, 'p2');
    assert.deepEqual(useSelection.getState().ids, ['a']);
    assert.ok(said.includes(PAGE_MESSAGES.sent(1, 'Two')));
    history.undo();
    whole = useBoard.getState().whole.content;
    assert.equal(pageOf(whole, 'a'), 'p1');
    const back = whole.elements.find((element) => element.id === 'a');
    assert.equal(back?.type === 'shape' ? back.x : undefined, 0);
    assert.equal(useBoard.getState().page, 'p1');
  });

  it('moves the selection to a new page, with the arrows that start on it, and drops the page on undo', () => {
    setBoardSnapshot({
      title: 'Plan',
      content: { elements: [shape('a'), shape('d', { x: 300 }), { id: 'r', type: 'arrow', from: 'a', to: 'd' } as BoardElement], pages: normalizePages([{ id: 'p1', name: 'One', at: 1 }]) },
    });
    useSelection.getState().select(['a']);
    assert.equal(sendSelectionToPage(), true);
    const whole = useBoard.getState().whole.content;
    const page = useBoard.getState().page;
    assert.notEqual(page, 'p1');
    assert.equal(pageOf(whole, 'a'), page);
    assert.equal(pageOf(whole, 'r'), page, 'the arrow goes with its first end');
    assert.deepEqual(names(), ['One', 'Page 2']);
    assert.ok(said.includes(PAGE_MESSAGES.sentHiding(1, 'Page 2')));
    history.undo();
    assert.deepEqual(names(), ['One']);
    assert.equal(useBoard.getState().page, 'p1');
  });

  it('duplicates a page right after it, unlocked and regrouped, opens the copy, and takes it back on undo', () => {
    addPage();
    setBoardSnapshot({
      ...useBoard.getState().whole,
      content: {
        ...useBoard.getState().whole.content,
        elements: [
          shape('a'),
          shape('b', { text: '', locked: true, groups: ['g'] }),
          shape('c', { text: '', groups: ['g'] }),
          { id: 'bc', type: 'arrow', from: 'b', to: 'c', head: 'end', dash: false, color: 'ink' },
        ],
        paged: { b: 'p2', c: 'p2', bc: 'p2' },
      },
    });
    openPage('p1');
    assert.equal(duplicatePage('p2'), true);
    assert.deepEqual(names(), ['One', 'Two', 'Two copy', 'Page 3']);
    const copy = boardPages(useBoard.getState().whole.content).find((page) => page.name === 'Two copy')!;
    assert.equal(useBoard.getState().page, copy.id);
    assert.ok(said.includes(PAGE_MESSAGES.duplicated('Two')));
    const copies = useBoard.getState().board.content.elements;
    assert.equal(copies.length, 3);
    assert.ok(copies.every((element) => !['b', 'c', 'bc'].includes(element.id) && element.locked === undefined));
    const [b, c, arrow] = copies;
    assert.ok(b?.groups?.length === 1 && b.groups[0] !== 'g' && c?.groups?.[0] === b.groups[0], 'the copies share a new group');
    assert.ok(arrow?.type === 'arrow' && arrow.from === b.id && arrow.to === c.id, 'the copied arrow joins the copies');
    history.undo();
    assert.deepEqual(names(), ['One', 'Two', 'Page 3']);
    assert.equal(useBoard.getState().whole.content.elements.length, 4);
    history.redo();
    assert.deepEqual(names(), ['One', 'Two', 'Two copy', 'Page 3']);
    assert.equal(useBoard.getState().whole.content.elements.length, 7);
  });

  it('keeps a duplicated page that someone added to when its duplicating is undone', () => {
    setBoardSnapshot({ ...useBoard.getState().whole, content: { ...useBoard.getState().whole.content, elements: [shape('a', { text: '' }), shape('b'), shape('c')] } });
    assert.equal(duplicatePage('p1'), true);
    changeBoard((board) => ({ ...board, content: { ...board.content, elements: [...board.content.elements, shape('n')] } }), { history: false });
    history.undo();
    assert.deepEqual(names(), ['One', 'One copy', 'Two']);
    assert.ok(said.includes(PAGE_MESSAGES.filled));
  });

  it('names a copy after the page without its copy ending, numbered when taken', () => {
    assert.equal(copiedPageName('Plan', []), 'Plan copy');
    assert.equal(copiedPageName('Plan copy', ['Plan copy']), 'Plan copy 2');
    assert.equal(copiedPageName('Plan copy 2', ['Plan copy', 'Plan copy 2', 'Plan copy 3']), 'Plan copy 4');
    assert.equal(copiedPageName('x'.repeat(120), []), `${'x'.repeat(110)} copy`);
    assert.equal(copiedPageName('A copywriter', []), 'A copywriter copy');
    assert.equal(copiedPageName('Plan copy 2b', []), 'Plan copy 2b copy');
  });

  it('names the button with the open page and the count', () => {
    assert.equal(PAGE_MESSAGES.button('One', 1), 'One, pages');
    assert.equal(PAGE_MESSAGES.button('One', 3), 'One, 3 pages');
  });
});
