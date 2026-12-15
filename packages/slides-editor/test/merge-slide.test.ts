import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { configureDeck, isDirty, saveBatch, useDeck } from '../src/state/deck.ts';
import { parseDeckIndex, setCellRuns, type TableNode } from '@openartifactsai/slides-core';

const raw = '<section id="a"><!-- Keep --><table class="matrix"><tr><td>One</td><td>Two</td></tr></table></section>';
const doc = () => useDeck.getState();
const file = 'project/slides/a.html';
const read = () => doc().slides.a!.slide;

describe('two editors working in the same table', () => {
  beforeEach(() => {
    const text = JSON.stringify({ v: 5, format: { v: 1, shared: ['project/deck.css'] }, order: ['a'] });
    configureDeck(parseDeckIndex(text).index, '.matrix { width: 600px }', ['a']);
    doc().load({ title: 'Deck', readOnly: false, index: { text, hash: 'old' }, slides: { a: { text: raw, hash: 'one' } } });
    const slide = read();
    const table = slide.children[0] as TableNode;
    assert.equal(table.kind, 'table');
    doc().apply('Edit a cell', { slides: { a: { ...slide, children: [setCellRuns(table, 0, 0, [{ text: 'Local' }])] } } });
  });

  it('keeps edits to separate cells, class names, comments and the new base on undo', () => {
    const other = raw.replace('Two', 'External');
    assert.equal(doc().remoteSlide('a', other, 'two'), 'merged');
    const { batch } = saveBatch(doc());
    assert.equal(batch[file]?.ifMatch, 'two');
    assert.equal(batch[file]?.content, other.replace('One', 'Local'));
    assert.equal(doc().undoStep().done, true);
    assert.equal(isDirty(doc()), false);
    assert.equal(doc().redoStep().done, true);
    assert.equal(saveBatch(doc()).batch[file]?.content, other.replace('One', 'Local'));
  });

  it('asks instead of overwriting when the two edits disagree about the same cell', () => {
    const other = raw.replace('One', 'External');
    assert.equal(doc().remoteSlide('a', other, 'two'), 'conflict');
    assert.deepEqual(saveBatch(doc()).batch, {});
    assert.equal(doc().slides.a!.conflict!.theirsText, other);
  });
});
