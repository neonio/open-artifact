import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BOARD_FILE_DEFAULT_TITLE,
  BOARD_FILE_FORMAT,
  BOARD_FILE_VERSION,
  LEGACY_BOARD_FILE_FORMAT,
  boardFileHoldsElements,
  boardFileJsonReplacer,
  boardFileName,
  boardFileOutline,
  buildBoardFile,
  htmlDocumentTitle,
  htmlTitleTagFor,
  parseBoardFile,
  readBoardFileItem,
  serializeBoardFile,
  type BoardFileItem,
  type BoardFileTable,
} from '../src/board-file.ts';
import { checkBoardDocuments } from '../src/check.ts';
import type { Board, BoardElement, HtmlElement, NoteElement, TableElement } from '../src/schema.ts';
import { suggestedColumnWidth, tableFromGrid } from '../src/table.ts';

const note = (id: string, text: string, x = 0, extra: Partial<NoteElement> = {}): NoteElement => ({
  type: 'note',
  id,
  x,
  y: 0,
  w: 180,
  h: 180,
  color: 'yellow',
  text,
  tilt: 0,
  ...extra,
});

const embed: HtmlElement = { type: 'html', id: 'h1', x: 0, y: 300, w: 200, h: 100, html: '<title> My  chart </title><script>alert(1)</script>' };
const table: TableElement = { type: 'table', id: 't1', x: 0, y: 600, head: true, color: 'white', ...tableFromGrid([['Name', 'Score'], ['Ann', '3']]) };

const sample: Board = {
  title: 'Retro',
  content: { elements: [note('n1', 'Went **well**', 0, { by: 'agent' }), note('n2', 'Line one\nline two', 200), embed, table] },
};

const box = { x: 0, y: 0, w: 180, h: 180 };
const words = { size: 16, ink: '#191919', align: 'left' as const };

const sampleTable: BoardFileTable = {
  id: 't1',
  type: 'table',
  x: 0,
  y: 600,
  w: 240,
  h: 80,
  head: true,
  color: '#f3f3f3',
  size: 16,
  ink: '#191919',
  align: 'left',
  widths: [120, 120],
  heights: [40, 40],
  rows: [['Name', 'Score'], ['Ann', '3']],
};

/** Items as the editor would make them for {@link sample}. */
const sampleItems: BoardFileItem[] = [
  { id: 'n1', type: 'note', ...box, color: '#FFE7A3', text: 'Went well', rich: [{ text: 'Went ' }, { text: 'well', bold: true }], ...words },
  { id: 'n2', type: 'note', ...box, x: 200, color: '#FFE7A3', text: 'Line one\nline two', ...words },
  { id: 'h1', type: 'shape', ...box, y: 300, kind: 'rect', color: '#FFFFFF', stroke: '#D1D1D1', text: 'My chart', ...words, align: 'center' },
  sampleTable,
];

describe('board file', () => {
  it('builds a file around its items, with the outline read off them', () => {
    const file = buildBoardFile(sample, sampleItems, { url: 'https://example.com/board' });
    assert.equal(file.format, BOARD_FILE_FORMAT);
    assert.equal(file.version, BOARD_FILE_VERSION);
    assert.equal(file.title, 'Retro');
    assert.equal(file.url, 'https://example.com/board');
    assert.equal(file.preview, undefined);
    assert.equal(file.page, undefined);
    assert.equal(file.outline, 'Went well\nLine one line two\nMy chart\nName Score\nAnn 3');
    assert.deepEqual(file.items, sampleItems);
    assert.equal(buildBoardFile(sample, sampleItems, { page: 'p2' }).page, 'p2');
    assert.equal(buildBoardFile(sample, sampleItems, { page: 'p1' }).page, undefined, 'the first page is not named');
  });

  it('follows the reading order it is given', () => {
    const file = buildBoardFile(sample, sampleItems, { readingOrder: (elements) => [...elements].reverse() });
    assert.equal(file.outline.split('\n')[0], 'Name Score');
  });

  it('removes sharing keys from exported links and titles, preserving unrelated URL escapes', () => {
    const url = 'https://example.org/artifact/diagram';
    const key = 'abcDEF0123456789';
    assert.equal(boardFileJsonReplacer('href', url + '?sk=' + key + '&page=1'), url + '?page=1');
    assert.equal(boardFileJsonReplacer('text', url + '%253Fsk%253D' + key), url);
    assert.equal(boardFileJsonReplacer('href', url + '?sk=' + key + '&sk=' + key + '&page=1'), url + '?page=1');
    assert.equal(boardFileJsonReplacer('text', 'See: ' + url + '?q=a%20b'), 'See: ' + url + '?q=a%20b');
    assert.equal(boardFileName('Review sk=' + key), 'Review.json');
  });

  it('removes sharing keys from the words, runs, cells and links of items', () => {
    const shared = 'https://example.org/artifact/diagram?sk=abcDEF0123456789';
    const items: BoardFileItem[] = [
      { id: 'n1', type: 'note', ...box, color: '#FFE7A3', text: 'See ' + shared, rich: [{ text: 'See ' }, { text: 'it', link: shared }], ...words },
      { ...sampleTable, rows: [['Link (' + shared + ')', 'x']] },
      { id: 'c1', type: 'shape', ...box, kind: 'rounded', color: '#FFFFFF', text: 'Board', link: shared, ...words },
    ];
    const text = serializeBoardFile(buildBoardFile(sample, items));
    assert.doesNotMatch(text, /sk=/);
    assert.match(text, /https:\/\/example\.org\/artifact\/diagram/);
  });

  it('round-trips through JSON', () => {
    const file = buildBoardFile(sample, sampleItems, { page: 'p2', preview: 'data:image/png;base64,AAAA' });
    const parsed = parseBoardFile(serializeBoardFile(file));
    assert.ok(parsed);
    assert.equal(parsed.holds, 'items');
    assert.equal(parsed.title, 'Retro');
    assert.equal(parsed.page, 'p2');
    assert.equal(parsed.preview, 'data:image/png;base64,AAAA');
    assert.equal(parsed.outline, file.outline);
    if (parsed.holds === 'items') assert.deepEqual(parsed.items, sampleItems);
  });

  it('reads a file written before items took their drawn shape: its stored elements', () => {
    const stored = { format: BOARD_FILE_FORMAT, version: 1, title: 'Retro', outline: 'Went well', items: sample.content.elements };
    const parsed = parseBoardFile(JSON.stringify(stored));
    assert.equal(parsed?.holds, 'elements');
    assert.equal(parsed?.outline, 'Went well');
    if (parsed?.holds === 'elements') assert.deepEqual(parsed.elements.map((element: BoardElement) => element.id), ['n1', 'n2', 'h1', 't1']);
  });

  it('imports a board file from before the rename (open-artifact-whiteboard)', () => {
    const file = { format: LEGACY_BOARD_FILE_FORMAT, version: 1, title: 'Retro', items: sample.content.elements };
    assert.equal(LEGACY_BOARD_FILE_FORMAT, 'open-artifact-whiteboard');
    const parsed = parseBoardFile(file);
    assert.equal(parsed?.holds, 'elements');
    if (parsed?.holds === 'elements') assert.deepEqual(parsed.elements.map((element: BoardElement) => element.id), ['n1', 'n2', 'h1', 't1']);
    assert.equal(buildBoardFile(sample, []).format, BOARD_FILE_FORMAT, 'written the new way');
  });

  it('tells stored elements from drawn items by the whole list', () => {
    const picture = { id: 'p1', type: 'image', x: 0, y: 0, w: 10, h: 10, src: 'data:image/png;base64,AAAA' };
    assert.equal(boardFileHoldsElements([]), false, 'an empty list reads as items');
    assert.equal(boardFileHoldsElements([picture]), false, 'bare pictures read as items');
    assert.equal(boardFileHoldsElements(sampleItems), false);
    assert.equal(boardFileHoldsElements([picture, { ...picture, id: 'p2', crop: { zoom: 2, x: 0.5, y: 0.5 } }]), true, 'a crop is stored');
    assert.equal(boardFileHoldsElements([...sampleItems, note('n9', 'x')]), true, 'a note with a tilt is stored');
    assert.equal(boardFileHoldsElements([{ id: 's', type: 'container', x: 0, y: 0, w: 9, h: 9, color: 'white', text: '' }]), true);
    assert.equal(boardFileHoldsElements([{ id: 'a', type: 'arrow', from: 'x', to: 'y', head: 'end', dash: false, color: 'ink' }]), true);
    assert.equal(boardFileHoldsElements([{ id: 'k', type: 'stroke', x: 0, y: 0, points: [0, 0, 4, 4], color: 'ink', width: 2 }]), true);
    assert.equal(boardFileHoldsElements([{ id: 'k', type: 'stroke', points: [[0, 0], [4, 4]], color: '#0B0B0B', width: 2 }]), false);
    assert.equal(boardFileHoldsElements([{ id: 't', type: 'text', x: 0, y: 0, text: 'a', size: 'body', color: 'ink' }]), true);
    assert.equal(boardFileHoldsElements([{ id: 's', type: 'shape', kind: 'rect', x: 0, y: 0, w: 9, h: 9, color: 'white', text: 'a' }]), true, 'a shape without a pixel size is stored');
    assert.equal(boardFileHoldsElements([{ id: 'r', type: 'table', x: 0, y: 0, head: true, color: 'white', rows: {} }]), true, 'rows by id are stored');
    assert.equal(boardFileHoldsElements([{ id: 'a', type: 'arrow', from: 'x', to: 'y' }]), true, 'an arrow without heads is stored');
  });

  it('reads items of every kind and drops the ones that are not', () => {
    const arrow = { id: 'a1', type: 'arrow', from: 'n1', points: [[0, 0], [10, 0]], route: 'curved', heads: ['none', 'arrow'], dash: false, color: '#0B0B0B', label: 'next', group: 'g1' };
    assert.deepEqual(readBoardFileItem(arrow), arrow);
    const stroke = { id: 's1', type: 'stroke', points: [[1, 2], [3, 4]], color: '#0B0B0B', width: 2 };
    assert.deepEqual(readBoardFileItem(stroke), stroke);
    const section = { id: 'c1', type: 'section', x: 0, y: 0, w: 400, h: 300, color: '#F1F1F1', text: 'Ideas' };
    assert.deepEqual(readBoardFileItem(section), section);
    const tinted: BoardFileTable = { ...sampleTable, aligns: ['left', 'right'], fills: [[null, null], ['#FFE7A3', null]], cellInks: [[null, null], ['#191919', null]] };
    assert.deepEqual(readBoardFileItem(tinted), tinted);
    assert.equal(readBoardFileItem({ ...arrow, heads: ['none'] }), undefined);
    assert.equal(readBoardFileItem({ ...stroke, points: [[1, 'x']] }), undefined);
    assert.equal(readBoardFileItem({ id: 'n', type: 'note', ...box, color: '#fff', text: 'a', size: 16, ink: '#000', align: 'middle' }), undefined);
    assert.equal(readBoardFileItem({ id: 'z', type: 'shape', ...box, kind: 'blob', text: '', ...words }), undefined);
  });

  it('rejects other formats and versions', () => {
    assert.equal(parseBoardFile('{'), undefined);
    assert.equal(parseBoardFile({ format: 'something-else', version: 1, items: [] }), undefined);
    assert.equal(parseBoardFile({ format: BOARD_FILE_FORMAT, version: 99, items: [] }), undefined);
    assert.deepEqual(parseBoardFile({ format: BOARD_FILE_FORMAT, version: 1, items: [{ type: 'bogus' }] }), { title: BOARD_FILE_DEFAULT_TITLE, outline: '', holds: 'items', items: [] });
  });

  it('replaces unpaired surrogates but keeps image data URLs', () => {
    assert.equal(boardFileJsonReplacer('', 'a\uD800b'), 'a\uFFFDb');
    assert.equal(boardFileJsonReplacer('', 'ok \u{1F600}'), 'ok \u{1F600}');
    assert.equal(boardFileJsonReplacer('', 'data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
    assert.equal(boardFileJsonReplacer('', 3), 3);
  });

  it('names files after the title', () => {
    assert.equal(boardFileName('  Retro  '), 'Retro.json');
    assert.equal(boardFileName(''), `${BOARD_FILE_DEFAULT_TITLE}.json`);
    assert.equal(boardFileName('x'.repeat(150)), `${'x'.repeat(100)}.json`);
    assert.equal(buildBoardFile({ title: ' ', content: { elements: [] } }, []).title, BOARD_FILE_DEFAULT_TITLE);
  });

  it('reads HTML titles', () => {
    assert.equal(htmlDocumentTitle('<html><title>A &amp; B</title></html>'), 'A &amp; B');
    assert.equal(htmlDocumentTitle('<p>none</p>'), undefined);
    assert.equal(htmlTitleTagFor('<title>a<b</title>'), '<title>a&lt;b</title>');
    assert.equal(htmlTitleTagFor(''), '');
  });

  it('skips elements without words or items in the outline', () => {
    const items: BoardFileItem[] = [
      { id: 'n1', type: 'note', ...box, color: '#FFE7A3', text: '', ...words },
      { id: 'n2', type: 'note', ...box, color: '#FFE7A3', text: 'x', ...words },
    ];
    assert.equal(boardFileOutline([note('n1', ''), note('n2', 'x'), note('n3', 'no item')], items), 'x');
  });
});

describe('board check', () => {
  const docs = (entries: Record<string, Record<string, unknown>>) => new Map(Object.entries(entries));
  const stored = (element: BoardElement): Record<string, unknown> => {
    const { id: _id, ...rest } = element;
    return rest;
  };

  it('passes a well-formed board', () => {
    const findings = checkBoardDocuments(
      docs({
        'board/meta': { v: 1, title: 'Board', order: ['n1', 'n2', 'a1'] },
        'board/inks': { colors: { ff8800: 1 } },
        'elements/n1': stored(note('n1', 'a')),
        'elements/n2': stored(note('n2', 'b')),
        'elements/a1': { type: 'arrow', from: 'n1', to: 'n2', head: 'end', dash: false, color: 'ink' },
      }),
    );
    assert.deepEqual(findings, []);
  });

  it('reports what the board drops, refuses or repairs', () => {
    const findings = checkBoardDocuments(
      docs({
        'board/meta': { v: 1, title: 7, order: ['n1', 'n1', 'gone', 'bad id!'] },
        'board/inks': { colors: { FF8800: 1 } },
        'board/claim-c1234567': {},
        'elements/n1': stored(note('n1', 'a')),
        'elements/n3': stored(note('n3', 'unlisted')),
        'elements/x1': { type: 'mystery' },
        'elements/a1': { type: 'arrow', from: 'n1', to: 'missing', head: 'end', dash: false, color: 'ink' },
        'elements/big': stored(note('big', 'x'.repeat(210_000))),
        'other/doc': { a: 1 },
      }),
      { describe: (path) => `db/${path}.json` },
    );
    const has = (path: string, level: string, pattern: RegExp): boolean =>
      findings.some((finding) => finding.path === path && finding.level === level && pattern.test(finding.message));
    assert.ok(has('board/meta', 'warning', /"title"/));
    assert.ok(has('board/meta', 'warning', /lists n1 more than once/));
    assert.ok(has('board/meta', 'warning', /not an element id/));
    assert.ok(has('board/meta', 'warning', /lists gone, but db\/elements\/gone\.json does not exist/));
    assert.ok(has('board/inks', 'warning', /"FF8800"/));
    assert.ok(!findings.some((finding) => finding.path === 'board/claim-c1234567'), 'a claim set to {} is over and says nothing');
    assert.ok(has('elements/n3', 'warning', /Not listed in db\/board\/meta\.json/));
    assert.ok(has('elements/x1', 'error', /Not a valid "mystery" element/));
    assert.ok(has('elements/a1', 'error', /points to missing/));
    assert.ok(has('elements/big', 'error', /too large to sync/));
    assert.ok(has('other/doc', 'info', /does not read/));
  });

  it('reads snap to grid from board/grid, and warns when it is not true or false', () => {
    const on = checkBoardDocuments(docs({ 'board/meta': { v: 1, title: 'Board', order: [] }, 'board/grid': { snap: true } }));
    assert.deepEqual(on, []);
    const odd = checkBoardDocuments(docs({ 'board/meta': { v: 1, title: 'Board', order: [] }, 'board/grid': { snap: 'yes' } }));
    assert.deepEqual(odd.map(({ path, level }) => [path, level]), [['board/grid', 'warning']]);
  });

  it('only notes an older board\'s saved idea, which the board no longer reads', () => {
    const findings = checkBoardDocuments(
      docs({
        'board/meta': { v: 1, title: 'Board', order: [] },
        'data/users/u1/idea': { says: 'Try a timeline', options: [{ label: 'A', edits: [] }] },
      }),
    );
    assert.deepEqual(
      findings.map(({ path, level, message }) => [path, level, message]),
      [['data/users/u1/idea', 'info', 'The board does not read this document.']],
    );
  });

  it('requires the meta document', () => {
    const findings = checkBoardDocuments(docs({ 'elements/n1': stored(note('n1', 'a')) }));
    assert.ok(findings.some((finding) => finding.path === 'board/meta' && finding.level === 'error'));
  });

  it('checks table column widths', () => {
    const cols = { c1: { at: 1, w: 160 }, c2: { at: 2, w: 'wide' }, c3: { at: 3, w: 20 }, c4: { at: 4 } };
    const findings = checkBoardDocuments(
      docs({
        'board/meta': { v: 1, title: 'Board', order: ['t1'] },
        'elements/t1': { type: 'table', x: 0, y: 0, cols, rows: { r1: { at: 1, c1: 'Name', c2: 'Score', c3: '', c4: '' } } },
      }),
    );
    assert.deepEqual(
      findings.map(({ level, message }) => [level, /Column (c\d)/.exec(message)?.[1]]),
      [
        ['warning', 'c2'],
        ['info', 'c3'],
      ],
    );
    assert.match(findings[0]!.message, /a number from 48 to 800/);
    assert.match(findings[1]!.message, /draws it 48 wide/);
  });

  it('checks column widths against the longest word', () => {
    const cols = { c1: { at: 1, w: 90 }, c2: { at: 2, w: 120 } };
    const findings = checkBoardDocuments(
      docs({
        'board/meta': { v: 1, title: 'Board', order: ['t1'] },
        'elements/t1': { type: 'table', x: 0, y: 0, cols, rows: { r1: { at: 1, c1: 'Enterprise plan', c2: 'Price' } } },
      }),
    );
    // "Enterprise" has 10 letters: 10 × 10 + 26 = 126; "Price" wants 76.
    assert.deepEqual(
      findings.map(({ level, message }) => [level, message]),
      [['info', 'Column c1 is 90 wide, narrower than its longest word wants: give it a "w" of at least 126 (10 for each letter of that word, plus 26).']],
    );
    assert.equal(suggestedColumnWidth({ cols: { c1: { at: 1 } }, rows: { r1: { at: 1, c1: '**Bold** x' } } }, 'c1'), 66);
    assert.equal(suggestedColumnWidth({ size: 'large', cols: { c1: { at: 1 } }, rows: { r1: { at: 1, c1: 'Ab' } } }, 'c1'), 81);
  });
});
