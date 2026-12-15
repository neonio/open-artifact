import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeElement, tableCellGrid, tableFromGrid, type BoardElement } from '@openartifactsai/whiteboard-core';
import { createFindController } from '../src/find/find-controller.ts';
import { findOffsets, isReplaceShortcut } from '../src/find/find-text.ts';
import { elementWords } from '../src/find/page-words.ts';
import { mergeReplacement, planReplacement } from '../src/find/replace.ts';

const note = (text: string) => normalizeElement({ type: 'note', id: 'n', x: 1, y: 2, text })!;
const change = (snapshot: BoardElement, query: string, text: string, count = 1, indices = [0], matchCase = false) =>
  planReplacement({ snapshot, count }, new Set(indices), query, text, matchCase);

describe('replace words in a board', () => {
  it('matches a whole line across styles, remembers lists and keeps link destinations private', () => {
    const original = note('- **Best**   pick\n- [Best pick](https://site.test/pick)');
    const edit = change(original, 'Best pick', 'Sun', 2, [0, 1]);
    assert.equal(edit?.count, 2);
    assert.equal(edit?.after.type === 'note' && edit.after.text, '- **Sun**\n- [Sun](https://site.test/pick)');
    assert.equal(change(edit!.after, 'pick', 'lost'), undefined);
  });
  it('inserts punctuation literally and only changes the requested match', () => {
    const edit = change(note('x X x'), 'x', '*star*', 3, [1]);
    assert.deepEqual(elementWords(edit!.after), ['x *star* x']);
    assert.deepEqual(findOffsets('Co co c\u00f4', 'co', true), [3]);
    assert.deepEqual(elementWords(change(note('x X x'), 'x', 'moon', 2, [1], true)!.after), ['x X moon']);
  });
  it('rejects changed counts, locked items, a blank free text block and character overflow', () => {
    assert.equal(change(note('cat cat'), 'cat', 'x'), undefined);
    assert.equal(change({ ...note('cat'), locked: true }, 'cat', 'x'), undefined);
    assert.equal(change(normalizeElement({ type: 'text', id: 't', x: 0, y: 0, text: 'cat' })!, 'cat', ''), undefined);
    assert.equal(change(note('cat' + 'a'.repeat(3997)), 'cat', 'otter'), undefined);
  });
  it('preserves newer geometry and refuses to undo through a later text edit', () => {
    const edit = change(note('day'), 'day', 'night')!;
    const moved = { ...edit.after, x: 76 };
    assert.deepEqual(mergeReplacement(moved, edit, true), { ...edit.before, x: 76 });
    const newer = note('evening');
    assert.equal(mergeReplacement(newer, edit, true), newer);
  });
  it('removes empty arrow labels and edits only the description of an image', () => {
    const arrow = { type: 'arrow', label: 'down  here' } as BoardElement;
    assert.deepEqual(elementWords(arrow), ['down  here']);
    assert.deepEqual(change(arrow, 'down here', '')?.after, { type: 'arrow' });
    const image: BoardElement = { type: 'image', id: 'i', src: '', x: 0, y: 0, w: 64, h: 32, alt: 'Sun low', sketchWords: [{ x: 4, y: 6, text: 'Sun', size: 'body' }] };
    assert.equal(change(image, 'Sun', 'Moon', 2), undefined);
    assert.deepEqual(change(image, 'Sun', 'Moon', 2, [1])?.after, { ...image, alt: 'Moon low' });
  });
  it('keeps cell formatting, skips oversized cells and undoes pinned widths', () => {
    const table: BoardElement = { type: 'table', id: 't', x: 0, y: 0, color: 'white', head: false, ...tableFromGrid([['map' + '.'.repeat(3997)], ['**map**']]) };
    const edit = change(table, 'map', 'region', 2, [0, 1])!;
    assert.equal(edit.count, 1);
    assert.equal(edit.after.type === 'table' && tableCellGrid(edit.after)[1]![0], '**region**');
    assert.deepEqual(mergeReplacement(edit.after, edit, true), table);
  });
  it('routes the right shortcuts on each platform', () => {
    const key = { key: 'h', code: 'KeyH', metaKey: false, ctrlKey: true, altKey: false, shiftKey: false };
    assert.equal(isReplaceShortcut(key, false), true);
    assert.equal(isReplaceShortcut({ ...key, metaKey: true, ctrlKey: false }, true), false);
    assert.equal(isReplaceShortcut({ ...key, metaKey: true, ctrlKey: false, shiftKey: true }, true), true);
  });
  it('passes filters and never replaces a truncated result set', async () => {
    let calls = 0;
    const find = createFindController({
      search: (_text, _signal, filters) => Array.from({ length: filters?.currentPage && filters.matchCase ? 1 : 1001 }, (_, nth) => ({ key: String(nth), id: 'n', nth })),
      async reveal() {}, paint() {}, clear() {},
      replace: (hits) => { calls++; return { changed: hits.length, skipped: 0 }; },
    }, { debounceMs: 0 });
    find.setQuery('x');
    await Promise.resolve();
    assert.equal(find.replace('', true), undefined);
    find.configure({ matchCase: true, currentPage: true });
    await Promise.resolve();
    assert.equal(find.replace('y', true)?.changed, 1);
    assert.equal(calls, 1);
    find.dispose();
  });
});
