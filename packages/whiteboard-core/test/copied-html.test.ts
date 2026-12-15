/**
 * The HTML other apps see when items are copied (`copied-html.ts` and the
 * table part of `clipboard.ts`): paragraphs, section titles, nested and
 * numbered lists, styled words, and tables with their fills.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { artifactClipboardHtml, boardClipboardCopy, boardClipboardPayload, copiedItemsHtml, tableClipboardHtml } from '../src/clipboard.ts';
import { copiedLinesHtml, copiedRunsHtml } from '../src/copied-html.ts';
import type { CopiedLine } from '../src/copied-lines.ts';
import type { ContainerElement, LinkElement, NoteElement, TableElement } from '../src/schema.ts';
import { tableColumnIds, tableFromGrid, tableRowIds } from '../src/table.ts';

const note = (id: string, text: string): NoteElement => ({ type: 'note', id, x: 0, y: 0, w: 180, h: 180, color: 'yellow', text, tilt: 0 });
const table = (grid: string[][], extra: Partial<TableElement> = {}): TableElement => ({ type: 'table', id: 't1', x: 0, y: 0, head: true, color: 'white', ...tableFromGrid(grid), ...extra });
const line = (text: string, extra: Partial<CopiedLine> = {}): CopiedLine => ({ runs: [{ text }], level: 0, ...extra });

describe('copied words as HTML', () => {
  it('nests styles bold, italic, underline, strikethrough, and shares one link among its runs', () => {
    assert.equal(copiedRunsHtml([{ text: 'all', bold: true, italic: true, underline: true, strike: true }]), '<b><i><u><s>all</s></u></i></b>');
    assert.equal(copiedRunsHtml([{ text: 'a ', href: 'https://x.dev/{a}' }, { text: 'b', href: 'https://x.dev/{a}', bold: true }, { text: ' & c' }]), '<a href="https://x.dev/%7Ba%7D">a <b>b</b></a> &amp; c');
    assert.equal(copiedRunsHtml([{ text: '', bold: true }, { text: '<x>' }]), '&lt;x&gt;');
  });

  it('writes paragraphs and section titles, and blank lines only between words', () => {
    assert.equal(copiedLinesHtml([line(''), line('Plan', { heading: true }), line(''), line('ship'), line('')]), '<h2>Plan</h2><p><br></p><p>ship</p>');
    assert.equal(copiedLinesHtml([line('  ')]), '');
  });

  it('puts deeper items in a list inside the item before them, and closes lists going back out', () => {
    const lines = [line('a', { list: 'bullet' }), line('b', { list: 'bullet', level: 1 }), line('c', { list: 'bullet' }), line('after')];
    assert.equal(copiedLinesHtml(lines), '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul><p>after</p>');
  });

  it('starts a numbered list past 1 with start, gives an item off the count a value, and switches list kinds', () => {
    const lines = [line('three', { list: 'number', n: 3 }), line('four', { list: 'number', n: 4 }), line('nine', { list: 'number', n: 9 }), line('dot', { list: 'bullet' })];
    assert.equal(copiedLinesHtml(lines), '<ol start="3"><li>three</li><li>four</li><li value="9">nine</li></ol><ul><li>dot</li></ul>');
  });

  it('keeps a shallower item beside the deeper ones it follows', () => {
    const lines = [line('a', { list: 'bullet' }), line('b', { list: 'bullet', level: 2 }), line('c', { list: 'bullet', level: 1 })];
    assert.equal(copiedLinesHtml(lines), '<ul><li>a<ul><li>b</li><li>c</li></ul></li></ul>');
  });
});

describe('copied items as HTML', () => {
  it('writes the lines of notes, sections and link cards', () => {
    const section: ContainerElement = { type: 'container', id: 's1', x: 0, y: 0, w: 400, h: 400, color: 'yellow', text: 'Plan' };
    const card: LinkElement = { type: 'link', id: 'l1', x: 0, y: 0, href: 'https://example.com/a' };
    assert.equal(copiedItemsHtml([section, note('n1', '**ship** it\n- one\n- two'), card]), '<h2>Plan</h2><p><b>ship</b> it</p><ul><li>one</li><li>two</li></ul><p><a href="https://example.com/a">https://example.com/a</a></p>');
    assert.equal(copiedItemsHtml([note('n1', '  ')]), undefined);
  });

  it('writes a table as a table, header in th, cells joined by tabs', () => {
    assert.equal(
      tableClipboardHtml(table([['Name', 'Qty'], ['**pen**', '-5']])),
      '<table border="1" cellpadding="4" style="border-collapse:collapse"><tbody><tr><th>Name</th>\t<th>Qty</th></tr>\n<tr><td><b>pen</b></td>\t<td>-5</td></tr></tbody></table>',
    );
    assert.equal(tableClipboardHtml(table([['', ''], ['', '']])), undefined);
  });

  it('keeps the formula guard unless the cell is a signed number, and keeps it everywhere when a cell starts with a quote', () => {
    const cells = (grid: string[][]) => tableClipboardHtml(table(grid, { head: false })) ?? '';
    assert.match(cells([['=SUM(A1)', '+12.5%']]), /<td>'=SUM\(A1\)<\/td>\t<td>\+12\.5%<\/td>/);
    assert.match(cells([['"quoted', '+12']]), /<td>'\+12<\/td>/);
  });

  it('fills cells with their color and a readable ink, marks light fills, and aligns as the table does', () => {
    const base = table([['a', 'b']], { head: false, textAlign: 'center' });
    const [row] = tableRowIds(base);
    const [first, second] = tableColumnIds(base);
    const filled: TableElement = { ...base, fills: { [row ?? '']: { [first ?? '']: '#ffffff', [second ?? '']: '#000000' } } };
    const html = tableClipboardHtml(filled) ?? '';
    assert.match(html, /<td data-bg="#ffffff" style="background-color:#ffffff;color:#000000;text-align:center">a<\/td>/);
    assert.match(html, /<td style="background-color:#000000;color:#ffffff;text-align:center">b<\/td>/);
  });

  it('writes the other items beside a table as spreadsheet-safe paragraphs, links spelled out', () => {
    const html = copiedItemsHtml([note('n1', '=1+1\n\n**bold** [docs](https://example.com/d)'), table([['x']])]) ?? '';
    assert.ok(html.startsWith("<p>'=1+1</p><p>bold docs (https://example.com/d)</p><table"), html);
  });

  it('keeps a stored fill as stored and writes a palette color as a light table draws it', () => {
    const base = table([['a', 'b', 'c', 'd']], { head: false });
    const [row] = tableRowIds(base);
    const [first, second, third, fourth] = tableColumnIds(base);
    const filled: TableElement = { ...base, fills: { [row ?? '']: { [first ?? '']: '#f4e187', [second ?? '']: 'blue', [third ?? '']: '#f49090', [fourth ?? '']: 'white' } } };
    const html = tableClipboardHtml(filled) ?? '';
    assert.match(html, /background-color:#f4e187;/, 'an old stored hex stays as stored');
    assert.match(html, /background-color:#cce3fd;/);
    assert.match(html, /background-color:#f9bebe;/, 'the palette red is a palette color');
    assert.match(html, /background-color:#e0e0e0;/, 'white is the palette gray');
  });

  it('shows the copy HTML inside the clipboard span, and the text when there is none', () => {
    const copy = boardClipboardCopy([note('n1', '- a\n- b')], [note('n1', '- a\n- b')]);
    assert.equal(copy.html, '<ul><li>a</li><li>b</li></ul>');
    assert.match(artifactClipboardHtml(boardClipboardPayload(copy), copy.text, copy.html), /"><ul><li>a<\/li><li>b<\/li><\/ul><\/span>$/);
    assert.match(artifactClipboardHtml(boardClipboardPayload(copy), 'a\nb'), /">a<br>b<\/span>$/);
  });
});
