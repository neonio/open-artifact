import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkBoardDocuments, columnWidth, decomposeBoard, followStickerHosts, layoutTableStickers, normalizeElement,
  persistedElementOf, reattachCopiedStickers, rebindStickersToHosts, removeTableColumn, removeTableRow, setColumnWidth,
  stickerCell, stickerCellAt, tableColumnIds, tableFromGrid, tableRowIds, type BoardElement, type StickerElement, type TableElement,
} from '../src/index.ts';

const raw: TableElement = { id: 'choices', type: 'table', x: 150, y: 80, head: true, color: 'white', ...tableFromGrid([['Name', 'Votes'], ['Blue', ''], ['Red', '']]) };
const [name, votes] = tableColumnIds(raw);
const [header, blue, red] = tableRowIds(raw);
const table = setColumnWidth(setColumnWidth(raw, name!, 124), votes!, 160);
const measured = new Map([[table.id, { h: 152, rows: { [header!]: 44, [blue!]: 60, [red!]: 48 } }]]);
const vote = (id: string, extra: Partial<StickerElement> = {}): StickerElement => ({
  type: 'sticker', id, glyph: '\ud83d\udc4b', w: 30, h: 30, x: 0, y: 0, cell: [table.id, blue!], ...extra,
});
const get = (items: readonly BoardElement[], id = 'a') => items.find((s) => s.id === id) as StickerElement;

describe('votes attached to cells', () => {
  it('allows pending locations and drops invalid or excessively large offsets', () => {
    const pending = normalizeElement({ id: 'vote', type: 'sticker', glyph: '\u2b50', cell: ['choices', 'answer'] }, new Set());
    assert.equal(pending?.type, 'sticker');
    assert.deepEqual(stickerCell(['choices', 'b', 'v', 1e9, -4]), ['choices', 'b', 'v']);
    assert.deepEqual(stickerCell(['choices', 'b', 'v', 4, -5]), ['choices', 'b', 'v', 4, -5]);
    assert.equal(stickerCell(['choices', '__proto__']), undefined);
    assert.equal(stickerCell(['../', 'b']), undefined);
  });

  it('packs votes into the last column, lifts them above the table, and avoids writing estimates as edits', () => {
    const a = vote('a');
    const b = vote('b');
    const input = [a, table, b];
    const placed = followStickerHosts(input, measured);
    assert.deepEqual(placed.map((e) => e.id), [table.id, 'a', 'b']);
    assert.equal(get(placed).x, table.x + columnWidth(table, name!) + 12);
    assert.equal(get(placed, 'b').x - get(placed).x, 21);
    assert.equal(get(placed).cell?.length, 5);
    assert.equal(get(placed).cell?.[2], votes);
    assert.equal(get(placed).y, table.y + 44 + get(placed).cell![4]!);
    assert.equal(persistedElementOf(get(placed)), a);
    assert.equal(layoutTableStickers(placed, measured), placed);
    const docs = decomposeBoard({ title: '', content: { elements: placed as BoardElement[] } });
    assert.deepEqual(docs.get('board/meta')?.order, ['a', table.id, 'b']);
    assert.deepEqual(docs.get('elements/a')?.cell, a.cell);
  });

  it('keeps a placed vote on its row through a sort, a wider column and a board move', () => {
    const base = layoutTableStickers([table, vote('a')], measured, false);
    const s = get(base);
    const sorted = { ...table, rows: { ...table.rows, [blue!]: { ...table.rows[blue!]!, at: 100_000 } } };
    const changed = rebindStickersToHosts(base, [sorted, s], measured);
    assert.equal(get(changed).y, s.y + 48);
    const wider = setColumnWidth(sorted, name!, 195);
    const resized = rebindStickersToHosts(changed, [wider, get(changed)], measured);
    assert.equal(get(resized).x, s.x + 71);
    const moved = { ...wider, x: 5, y: 5 };
    const next = followStickerHosts([moved, get(resized)], measured);
    assert.equal(get(next).x, get(resized).x - 145);
    assert.equal(get(next).y, get(resized).y - 75);
    assert.deepEqual(get(next).cell, s.cell);
    assert.deepEqual(get(next).on, [moved.id, 5, 5, get(next).x, get(next).y]);
  });

  it('counts newly placed and dragged stickers in the correct cell and detaches when pulled clear', () => {
    const loose = vote('a', { x: 286, y: 126, cell: undefined });
    const attached = rebindStickersToHosts([table], [table, loose], measured);
    assert.deepEqual(get(attached).cell, [table.id, blue, votes, 12, 2]);
    const dragged = { ...get(attached), y: 190, x: 229 };
    const next = rebindStickersToHosts(attached, [table, dragged], measured);
    assert.deepEqual(get(next).cell, [table.id, red, name, 79, 6]);
    assert.equal(stickerCellAt({ ...loose, x: 10 }, table, measured), undefined);
    const away = rebindStickersToHosts(next, [table, { ...get(next), x: 10 }], measured);
    assert.equal(get(away).cell, undefined);
    assert.equal(get(away).on, undefined);
  });

  it('keeps a vote on the table after removing its column, releases a deleted row, and remaps copies', () => {
    const before = layoutTableStickers([table, vote('a')], measured, false);
    const s = get(before);
    const slim = removeTableColumn(table, votes!);
    const narrowed = rebindStickersToHosts(before, [slim, s], measured);
    assert.ok(get(narrowed).x <= slim.x + 124);
    const removed = rebindStickersToHosts(before, [removeTableRow(table, blue!), s], measured);
    assert.equal(get(removed).cell, undefined);
    const copies = reattachCopiedStickers([{ ...table, id: 'copy' }, { ...s, id: 'b' }], before, new Map([[table.id, 'copy'], ['a', 'b']]), measured);
    assert.equal(get(copies, 'b').cell?.[0], 'copy');
    const single = reattachCopiedStickers([{ ...s, id: 'b' }], before, new Map([['a', 'b']]), measured);
    assert.equal(get(single, 'b').cell, undefined);
  });

  it('checks dangling row addresses and invalid column alignment without losing the table', () => {
    const docs = decomposeBoard({ title: 'Votes', content: { elements: [table, vote('a', { cell: [table.id, 'gone'] })] } });
    docs.set('elements/choices', { ...docs.get('elements/choices'), aligns: { [name!]: 'sideways', [votes!]: '' } });
    const warnings = checkBoardDocuments(docs).map((item) => item.message).join('\n');
    assert.match(warnings, /alignment/);
    assert.match(warnings, /table row/);
  });
});
