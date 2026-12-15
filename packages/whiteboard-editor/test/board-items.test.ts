/**
 * Tests of the board file items: what each kind of element becomes when a
 * board is exported as a file.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildBoardFile,
  exportSectionColor,
  linkKindLabel,
  noteFillColor,
  parseBoardContent,
  parseBoardFile,
  serializeBoardFile,
  shapeFillColor,
  tableCellPaints,
  tableFromGrid,
  textBackdrops,
  type BoardElement,
  type BoardFileItem,
  type ContainerElement,
  type ElementMeasures,
  type ImageElement,
  type NoteElement,
  type ShapeElement,
  type TableElement,
  type TextElement,
} from '@openartifactsai/whiteboard-core';
import { SKETCH_WORD_ITEMS_LIMIT, boardFileItems, fileBox, fileCellText, fileText, portableHref, sketchesKeepingWords, type BoardItemsContext } from '../src/export/board-items.ts';
import { paperTextColor, tableHeadColors, textInkColor } from '../src/export/look.ts';

const context = (fields: Partial<BoardItemsContext> = {}): BoardItemsContext => ({
  rowHeights: (table) => Object.keys(table.rows).map(() => 40),
  picture: () => undefined,
  now: 0,
  ...fields,
});

const itemsOf = (elements: readonly BoardElement[], fields: Partial<BoardItemsContext> = {}): BoardFileItem[] => boardFileItems(elements, context(fields));

function only<T extends BoardFileItem['type']>(items: readonly BoardFileItem[], id: string, type: T): Extract<BoardFileItem, { type: T }> {
  const found = items.find((item): item is Extract<BoardFileItem, { type: T }> => item.id === id && item.type === type);
  assert.ok(found, `no ${type} item ${id}`);
  return found;
}

const note: NoteElement = { id: 'n1', type: 'note', x: 10.123, y: 20, w: 180, h: 120, color: 'yellow', tilt: 3, turn: 15, text: '- **Ship** it\n- see [the plan](https://example.org/plan?ref=x#top)' };

describe('board file text', () => {
  it('keeps list markers, drops inline marks and lists the styled runs', () => {
    const text = fileText(note.text, undefined);
    assert.equal(text.text, '- Ship it\n- see the plan');
    assert.equal(text.bold, undefined);
    assert.deepEqual(text.rich, [
      { text: '- ' },
      { text: 'Ship', bold: true },
      { text: ' it' },
      { text: '\n- ' },
      { text: 'see ' },
      { text: 'the plan', link: 'https://example.org/plan' },
    ]);
  });

  it('says bold once for all-bold text and leaves plain text without runs', () => {
    assert.deepEqual(fileText('**All of it**', undefined), { text: 'All of it', bold: true });
    assert.deepEqual(fileText('Nothing special', undefined), { text: 'Nothing special' });
    assert.deepEqual(fileText('*a* and **b**', undefined).rich, [{ text: 'a', italic: true }, { text: ' and ' }, { text: 'b', bold: true }]);
  });

  it('keeps a link written as its own address whole, and strips others to a bare absolute address', () => {
    assert.deepEqual(fileText('[https://example.org/a?b=1](https://example.org/a?b=1)', undefined).rich, [{ text: 'https://example.org/a?b=1', link: 'https://example.org/a?b=1' }]);
    assert.equal(portableHref('https://ann:secret@example.org/a?b=1#c'), 'https://example.org/a');
    assert.equal(portableHref('#element=n1'), '');
  });

  it('writes a cell link as its label and address', () => {
    assert.equal(fileCellText('Read [the doc](https://example.org/doc?sk=1) now'), 'Read the doc (https://example.org/doc) now');
    assert.equal(fileCellText('https://example.org/x'), 'https://example.org/x');
    assert.equal(fileCellText('- one\n- two'), '- one\n- two');
  });

  it('rounds boxes to hundredths and keeps them within what an element may be', () => {
    assert.deepEqual(fileBox({ x: 1.23456, y: -2e7, w: 3, h: 9000 }), { x: 1.23, y: -1e6, w: 8, h: 8000 });
  });
});

describe('board file items', () => {
  it('gives a note its measured box, its turn (not its tilt), paper, text and colors', () => {
    const measures: ElementMeasures = new Map([['n1', { h: 150 }]]);
    const item = only(itemsOf([note], { measures }), 'n1', 'note');
    assert.deepEqual([item.x, item.y, item.w, item.h, item.turn], [10.12, 20, 180, 150, 15]);
    assert.equal(item.color, noteFillColor('yellow'));
    assert.equal(item.text, '- Ship it\n- see the plan');
    assert.equal(item.size, 15);
    assert.equal(item.ink, paperTextColor(note, 'light'));
    assert.equal(item.align, 'left');
    assert.equal('tilt' in item, false);
  });

  it('gives a shape its fill unless hollow, its outline color, and centered text', () => {
    const filled: ShapeElement = { id: 's1', type: 'shape', kind: 'diamond', x: 0, y: 0, w: 100, h: 80, color: 'blue', size: 'large', text: 'Go' };
    const hollow: ShapeElement = { ...filled, id: 's2', hollow: true, stroke: 'terracotta' };
    const items = itemsOf([filled, hollow]);
    const first = only(items, 's1', 'shape');
    assert.deepEqual([first.kind, first.color, first.stroke, first.size, first.align], ['diamond', shapeFillColor(filled), undefined, 28, 'center']);
    assert.equal('turn' in first, false);
    const second = only(items, 's2', 'shape');
    assert.equal('color' in second, false);
    assert.equal(second.stroke, '#CC6B49');
  });

  it('colors free text for what it sits on', () => {
    const under: NoteElement = { ...note, id: 'under', turn: undefined, x: 0, y: 0, w: 300, h: 300, color: 'green', text: '' };
    const words: TextElement = { id: 't1', type: 'text', x: 40, y: 40, size: 'title', color: 'ink', text: 'Over' };
    const elements = [under, words];
    const item = only(itemsOf(elements), 't1', 'text');
    assert.equal(item.size, 48);
    assert.equal(item.ink, textInkColor(words, textBackdrops(elements, undefined, 'light').get('t1'), 'light'));
  });

  it('puts sections first, largest first, then the rest in drawing order', () => {
    const small: ContainerElement = { id: 'c1', type: 'container', x: 0, y: 0, w: 100, h: 100, color: 'white', text: 'Small\nsection' };
    const large: ContainerElement = { ...small, id: 'c2', w: 400, h: 400, color: 'blue', text: '1. Big' };
    const items = itemsOf([note, small, large, { id: 's1', type: 'shape', kind: 'rect', x: 0, y: 0, w: 10, h: 10, color: 'white', text: '' }]);
    assert.deepEqual(items.map((item) => item.id), ['c2', 'c1', 'n1', 's1']);
    const section = only(items, 'c1', 'section');
    assert.deepEqual([section.text, section.color], ['Small section', exportSectionColor('white')]);
    assert.equal(only(items, 'c2', 'section').text, '1. Big');
  });

  it('embeds pictures it is given and stands in a labeled box for the others', () => {
    const photo: ImageElement = { id: 'p1', type: 'image', x: 0, y: 0, w: 130, h: 120, src: '/_blob/abc', href: 'https://example.org/page?x=1', turn: 90 };
    const items = itemsOf([photo, { ...photo, id: 'p2' }], { picture: (image) => (image.id === 'p1' ? 'data:image/jpeg;base64,AAAA' : undefined) });
    assert.deepEqual(only(items, 'p1', 'image'), { id: 'p1', type: 'image', x: 0, y: 0, w: 130, h: 120, turn: 90, src: 'data:image/jpeg;base64,AAAA', link: 'https://example.org/page' });
    assert.deepEqual(only(items, 'p2', 'shape'), {
      id: 'p2',
      type: 'shape',
      x: 0,
      y: 0,
      w: 130,
      h: 120,
      turn: 90,
      kind: 'rect',
      color: '#FFFFFF',
      stroke: '#D1D1D1',
      size: 15,
      ink: '#191919',
      align: 'center',
      text: 'Picture not included',
      link: 'https://example.org/page',
    });
  });

  it('turns stroke points with the stroke about the middle of its box', () => {
    const item = only(itemsOf([{ id: 'k1', type: 'stroke', x: 100, y: 100, points: [0, 0, 20, 0], color: 'blue', width: 3, turn: 90 }]), 'k1', 'stroke');
    assert.deepEqual(item.points.map(([x, y]) => [Math.round(x), Math.round(y)]), [[110, 90], [110, 110]]);
    assert.deepEqual([item.color, item.width], ['#2F7CC4', 3]);
  });

  it('draws arrows along their route, naming only the boxes at their ends', () => {
    const a: ShapeElement = { id: 'a', type: 'shape', kind: 'rect', x: 0, y: 0, w: 100, h: 60, color: 'white', text: '' };
    const b: ShapeElement = { ...a, id: 'b', x: 400 };
    const sticker = { id: 'st', type: 'sticker' as const, x: 400, y: 300, w: 40, h: 40, glyph: '*' };
    const elements: BoardElement[] = [
      a,
      b,
      sticker,
      { id: 'e1', type: 'arrow', from: 'a', to: 'b', head: 'end', dash: false, color: 'ink', label: '  next   step ' },
      { id: 'e2', type: 'arrow', from: 'a', to: 'st', head: 'both', dash: true, color: 'blue', bow: 0 },
      { id: 'e3', type: 'arrow', from: [0, 300], to: [200, 300], head: 'none', dash: false, color: 'ink', bow: 0.3 },
    ];
    const items = itemsOf(elements);
    assert.equal(items.some((item) => item.id === 'st'), false, 'stickers are left out');
    const elbow = only(items, 'e1', 'arrow');
    assert.deepEqual([elbow.from, elbow.to, elbow.route, elbow.heads, elbow.label, elbow.color], ['a', 'b', undefined, ['none', 'arrow'], 'next step', '#0B0B0B']);
    assert.ok(elbow.points.length >= 2);
    const straight = only(items, 'e2', 'arrow');
    assert.deepEqual([straight.from, straight.to, straight.route, straight.dash, straight.points.length], ['a', undefined, 'straight', true, 2]);
    const curved = only(items, 'e3', 'arrow');
    assert.equal(curved.route, 'curved');
    assert.ok(curved.points.length > 2, 'a curve lists points along it');
    assert.equal('from' in curved, false);
  });

  it('lists a table by rows with its header color, column alignments, sizes and tints', () => {
    const table: TableElement = {
      id: 't1',
      type: 'table',
      x: 0,
      y: 0,
      head: true,
      color: 'blue',
      ...tableFromGrid([['Name', 'Link'], ['Ann', '[site](https://example.org/a?b=c)']]),
    };
    const columns = Object.keys(table.cols);
    const rows = Object.keys(table.rows);
    const plain = only(itemsOf([table], { rowHeights: () => [40.123, 52] }), 't1', 'table');
    assert.equal(plain.color, tableHeadColors(table, 'light').fill);
    assert.deepEqual(plain.rows, [['Name', 'Link'], ['Ann', 'site (https://example.org/a)']]);
    assert.deepEqual(plain.heights, [40.12, 52]);
    assert.equal(plain.h, 92.12);
    assert.equal(plain.w, plain.widths.reduce((sum, width) => sum + width, 0));
    assert.deepEqual([plain.head, plain.size, plain.align], [true, 16, 'left']);
    assert.equal('aligns' in plain, false);
    assert.equal('fills' in plain, false);

    const styled: TableElement = { ...table, textAlign: 'center', aligns: { [columns[1]!]: 'right' }, fills: { [rows[1]!]: { [columns[0]!]: 'yellow' } } };
    const item = only(itemsOf([styled]), 't1', 'table');
    assert.deepEqual(item.aligns, ['center', 'right']);
    const paint = tableCellPaints(styled, 'light')[rows[1]!]?.[columns[0]!];
    assert.deepEqual(item.fills, [[null, null], [paint?.fill ?? null, null]]);
    assert.deepEqual(item.cellInks, [[null, null], [paint?.ink ?? null, null]]);
  });

  it('stands in labeled boxes for timers, embeds and link cards', () => {
    const elements: BoardElement[] = [
      { id: 'tm', type: 'timer', x: 0, y: 0, durationMs: 300_000, endsAt: null, remainingMs: 125_900 },
      { id: 'h1', type: 'html', x: 0, y: 200, w: 200, h: 100, html: '<title>Chart</title><p>x</p>' },
      { id: 'h2', type: 'html', x: 0, y: 400, w: 200, h: 100, html: '<p>x</p>' },
      { id: 'l1', type: 'link', x: 0, y: 600, href: 'https://example.org/doc?sk=abc#top', title: 'The doc', kind: 'web' },
      { id: 'l2', type: 'link', x: 0, y: 700, href: 'open-artifacts://artifact/art_0123456789', kind: 'slides' },
    ];
    const items = itemsOf(elements);
    const timer = only(items, 'tm', 'shape');
    assert.deepEqual([timer.kind, timer.text], ['rounded', 'Timer: 02:05 left']);
    assert.equal(only(items, 'h1', 'shape').text, 'Chart');
    assert.deepEqual([only(items, 'h2', 'shape').text, only(items, 'h2', 'shape').kind], ['Embed (not included)', 'rect']);
    const card = only(items, 'l1', 'shape');
    assert.deepEqual([card.kind, card.text, card.link], ['rounded', 'The doc', 'https://example.org/doc']);
    assert.equal(only(items, 'l2', 'shape').text, linkKindLabel({ kind: 'slides' }));
  });

  it('names the outermost group of a grouped element', () => {
    const items = itemsOf([
      { ...note, id: 'g1', groups: ['inner', 'outer'] },
      { ...note, id: 'g2', groups: ['inner', 'outer'] },
      { ...note, id: 'g3', groups: ['outer'] },
      { ...note, id: 'g4' },
    ]);
    assert.deepEqual(items.map((item) => item.group), ['outer', 'outer', 'outer', undefined]);
  });

  it('writes a sketch\'s words as text items after its picture', () => {
    const [sketch] = parseBoardContent({
      elements: [{ id: 'sk', type: 'image', x: 100, y: 50, w: 360, sketch: '<main><h1>Welcome back</h1><button>Sign in</button></main>', groups: ['g'] }],
    }).elements;
    assert.equal(sketch?.type, 'image');
    const items = itemsOf([sketch!, { ...note, id: 'other', groups: ['g'] }]);
    const words = items.filter((item) => item.id.startsWith('sk~'));
    assert.ok(words.length >= 2);
    assert.equal(items[0]?.id, 'sk');
    assert.deepEqual(items.slice(1, 1 + words.length), words);
    const first = only(items, 'sk~0', 'text');
    assert.deepEqual([first.ink, first.group], ['#0B0B0B', 'g']);
    assert.ok(first.x >= 100 && first.y >= 50, 'words sit on the sketch');
    assert.match(words.map((item) => ('text' in item ? item.text : '')).join(' '), /Welcome back/);
  });

  it('keeps the words of the busiest sketches in their pictures past the word limit', () => {
    const wordy = (id: string, count: number): ImageElement => ({
      id,
      type: 'image',
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      src: 'data:image/svg+xml;base64,AAAA',
      sketchWords: Array.from({ length: count }, (_, index) => ({ x: 0, y: index, text: 'w', size: 'body' as const })),
    });
    assert.deepEqual([...sketchesKeepingWords([wordy('a', 10), wordy('b', 20)])], []);
    const elements = [wordy('a', 300), wordy('b', 500), wordy('c', 100)];
    assert.deepEqual([...sketchesKeepingWords(elements)], ['b'], `${3 + 900} is past ${SKETCH_WORD_ITEMS_LIMIT}`);
    assert.equal(itemsOf(elements).filter((item) => item.id.startsWith('b~')).length, 0);
    assert.equal(itemsOf(elements).filter((item) => item.id.startsWith('a~')).length, 300);
  });

  it('reads back every kind of item it writes, as items', () => {
    const [sketch] = parseBoardContent({ elements: [{ id: 'sk', type: 'image', x: 900, y: 0, w: 360, sketch: '<main><h1>Hello</h1><button>Go</button></main>' }] }).elements;
    assert.equal(sketch?.type, 'image');
    const tinted: TableElement = {
      id: 't1',
      type: 'table',
      x: 0,
      y: 600,
      head: true,
      color: 'blue',
      textAlign: 'center',
      ...tableFromGrid([['A', 'B'], ['[x](https://example.org/x)', '2']]),
    };
    const columns = Object.keys(tinted.cols);
    const rows = Object.keys(tinted.rows);
    const elements: BoardElement[] = [
      { id: 'c1', type: 'container', x: -50, y: -50, w: 1400, h: 1000, color: 'blue', text: 'All' },
      { ...note, groups: ['g1'] },
      { id: 's1', type: 'shape', kind: 'ellipse', x: 300, y: 0, w: 100, h: 80, color: 'white', hollow: true, stroke: 'blue', text: '*Hi*', groups: ['g1'] },
      { id: 's2', type: 'shape', kind: 'rect', x: 500, y: 0, w: 100, h: 80, color: 'green', text: '' },
      { id: 'tx', type: 'text', x: 0, y: 300, size: 'body', color: 'ink', text: '**Bold**' },
      { id: 'p1', type: 'image', x: 300, y: 300, w: 120, h: 90, src: '/_blob/a', href: 'https://example.org/p' },
      { id: 'p2', type: 'image', x: 500, y: 300, w: 120, h: 90, src: '/_blob/b' },
      { id: 'k1', type: 'stroke', x: 700, y: 300, points: [0, 0, 10, 5, 20, 0], color: 'ink', width: 2 },
      { id: 'e1', type: 'arrow', from: 's1', to: 's2', head: 'end', dash: false, color: 'ink' },
      { id: 'e2', type: 'arrow', from: 's1', to: 'tx', head: 'both', dash: true, color: 'blue', bow: 0, label: 'go' },
      { id: 'e3', type: 'arrow', from: [0, 900], to: [300, 900], head: 'none', dash: false, color: 'ink', bow: 0.4 },
      { ...tinted, aligns: { [columns[1]!]: 'right' }, fills: { [rows[1]!]: { [columns[0]!]: 'yellow' } } },
      { id: 'tm', type: 'timer', x: 600, y: 600, durationMs: 60_000, endsAt: null, remainingMs: 30_000 },
      { id: 'h1', type: 'html', x: 600, y: 700, w: 200, h: 100, html: '<p>x</p>' },
      { id: 'l1', type: 'link', x: 600, y: 850, href: 'https://example.org/', kind: 'web' },
      { id: 'st', type: 'sticker', x: 0, y: 0, w: 40, h: 40, glyph: '*' },
      sketch!,
    ];
    const items = itemsOf(elements, { picture: (image) => (image.id === 'p1' || image.id === 'sk' ? 'data:image/png;base64,AAAA' : undefined) });
    const kinds = new Set(items.map((item) => item.type));
    for (const kind of ['section', 'note', 'shape', 'text', 'image', 'stroke', 'arrow', 'table'] as const) assert.ok(kinds.has(kind), `writes a ${kind}`);
    const parsed = parseBoardFile(serializeBoardFile(buildBoardFile({ title: 'All', content: { elements } }, items)));
    assert.equal(parsed?.holds, 'items');
    if (parsed?.holds === 'items') assert.deepEqual(parsed.items, JSON.parse(JSON.stringify(items)));
  });

  it('gives the file an outline read off the items', () => {
    const table: TableElement = { id: 't1', type: 'table', x: 0, y: 300, head: false, color: 'white', ...tableFromGrid([['See [x](https://example.org/x?y=1)', 'B']]) };
    const elements: BoardElement[] = [
      { ...note, turn: undefined },
      table,
      { id: 'tm', type: 'timer', x: 0, y: 500, durationMs: 60_000, endsAt: null, remainingMs: 60_000 },
      { id: 'l1', type: 'link', x: 0, y: 600, href: 'https://example.org/', kind: 'web' },
    ];
    const file = buildBoardFile({ title: 'Plan', content: { elements } }, itemsOf(elements));
    assert.equal(file.outline, ['- Ship it - see the plan', 'See x (https://example.org/x) B', 'Timer: 01:00 left', linkKindLabel({ kind: 'web' })].join('\n'));
  });
});
