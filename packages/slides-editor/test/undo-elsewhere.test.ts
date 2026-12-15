import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { compileSlide, parseDeckIndex, type Slide } from '@openartifactsai/slides-core';
import { configureDeck, useDeck } from '../src/state/deck.ts';

/* Undo and redo leave alone the slides someone else edited since the step. */

const slideHtml = (id: string, title: string): string => `<section id="${id}"><h1>${title}</h1></section>`;
const indexText = (order: string[]): string => JSON.stringify({ v: 5, title: 'Deck', order });

function load(): void {
  const index = indexText(['a', 'b']);
  configureDeck(parseDeckIndex(index).index, null, ['a', 'b']);
  useDeck.getState().load({
    title: 'Deck',
    readOnly: false,
    index: { text: index, hash: 'h-index' },
    slides: { a: { text: slideHtml('a', 'A'), hash: 'h-a' }, b: { text: slideHtml('b', 'B'), hash: 'h-b' } },
  });
}

const retitled = (id: string, title: string): Slide => compileSlide(slideHtml(id, title), { id, lints: false }).slide;
const titleOf = (id: string): string => JSON.stringify(useDeck.getState().slides[id]?.slide).match(/"text":"([^"]*)"/)?.[1] ?? '';

describe('undo after edits elsewhere', () => {
  beforeEach(load);

  it('keeps the other edit, names the slide and forgets a step left with nothing to do', () => {
    useDeck.getState().apply('Edit', { slides: { a: retitled('a', 'Mine') } });
    // Another tab saves its own version of the slide; it replaces ours here.
    useDeck.setState((state) => ({ slides: { ...state.slides, a: { ...state.slides.a!, slide: retitled('a', 'Theirs') } } }));
    const outcome = useDeck.getState().undoStep();
    assert.equal(outcome.done, false);
    assert.deepEqual(outcome.spared, [1]);
    assert.equal(titleOf('a'), 'Theirs');
    assert.equal(useDeck.getState().undo.length, 0);
  });

  it('undoes the slides nobody else touched and reports the rest', () => {
    useDeck.getState().apply('Edit both', { slides: { a: retitled('a', 'A2'), b: retitled('b', 'B2') } });
    useDeck.setState((state) => ({ slides: { ...state.slides, b: { ...state.slides.b!, slide: retitled('b', 'Theirs') } } }));
    const outcome = useDeck.getState().undoStep();
    assert.equal(outcome.done, true);
    assert.deepEqual(outcome.spared, [2]);
    assert.equal(titleOf('a'), 'A');
    assert.equal(titleOf('b'), 'Theirs');
  });
});
