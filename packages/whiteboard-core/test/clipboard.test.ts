import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ARTIFACT_CLIPBOARD_ATTRIBUTE,
  BOARD_CLIPBOARD_KIND,
  artifactClipboardHtml,
  plainTextClipboardHtml,
  boardClipboardCopy,
  breakHiddenLinkSyntax,
  copiedCell,
  copiedItemsText,
  boardClipboardPayload,
  clipboardFileBaseName,
  clipboardTextIsFileNames,
  decodeClipboardUtf8,
  encodeClipboardUtf8,
  escapeClipboardHtml,
  escapeSpreadsheetFormula,
  parseArtifactClipboardHtml,
  readBoardClipboardElements,
  sanitizeClipboardTableCell,
  sanitizeClipboardText,
  selectionAsPlainText,
} from '../src/clipboard.ts';
import type { ArrowElement, BoardElement, LinkElement, NoteElement, TableElement } from '../src/schema.ts';
import { tableFromGrid } from '../src/table.ts';
import { orderCopyForReading } from '../src/reading-order.ts';

const note = (id: string, text: string, extra: Partial<NoteElement> = {}): NoteElement => ({
  type: 'note',
  id,
  x: 0,
  y: 0,
  w: 180,
  h: 180,
  color: 'yellow',
  text,
  tilt: 0,
  ...extra,
});

const table = (id: string, grid: string[][]): TableElement => ({ type: 'table', id, x: 0, y: 0, head: true, color: 'white', ...tableFromGrid(grid) });

describe('clipboard payload', () => {
  it('round-trips UTF-8 through base64', () => {
    const text = 'héllo 👋 世界';
    assert.equal(decodeClipboardUtf8(encodeClipboardUtf8(text)), text);
    assert.equal(decodeClipboardUtf8('***'), undefined);
  });

  it('encodes large payloads', () => {
    const text = 'x'.repeat(200_000);
    assert.equal(decodeClipboardUtf8(encodeClipboardUtf8(text)), text);
  });

  it('carries the payload inside clipboard HTML', () => {
    const html = artifactClipboardHtml({ kind: BOARD_CLIPBOARD_KIND, data: [{ a: 1 }] }, '<b> & "q"');
    assert.ok(html.startsWith(`<span ${ARTIFACT_CLIPBOARD_ATTRIBUTE}="`));
    assert.ok(html.endsWith('>&lt;b&gt; &amp; &quot;q&quot;</span>'));
    assert.deepEqual(parseArtifactClipboardHtml(`<meta charset="utf-8">${html}`), { kind: BOARD_CLIPBOARD_KIND, data: [{ a: 1 }] });
  });

  it('keeps the line breaks of copied text in its HTML, spaced as typed when it holds a tab', () => {
    assert.equal(plainTextClipboardHtml('a\nb\r\nc'), 'a<br>b<br>c');
    assert.equal(plainTextClipboardHtml('a\tb'), '<span style="white-space:pre-wrap">a\tb</span>');
  });

  it('reads existing Open Artifacts copies alongside the interoperable envelope', () => {
    const data = [note('n1', 'Shared note')];
    const old = encodeClipboardUtf8(JSON.stringify({ openArtifacts: 1, kind: BOARD_CLIPBOARD_KIND, data }));
    assert.deepEqual(parseArtifactClipboardHtml(`<span data-open-artifacts-object="${old}">Shared note</span>`), { kind: BOARD_CLIPBOARD_KIND, data });
    const html = artifactClipboardHtml({ kind: BOARD_CLIPBOARD_KIND, data }, 'Shared note');
    const encoded = /data-appifact-object="([^"]+)"/.exec(html)?.[1];
    assert.ok(encoded);
    const stored = JSON.parse(decodeClipboardUtf8(encoded)!);
    assert.equal(stored.appifact, 1);
    assert.equal(stored.openArtifacts, 1);
    assert.equal(/data-open-artifacts-object="([^"]+)"/.exec(html)?.[1], encoded);
  });

  it('reads a copy made before the rename (data-open-artifact-object, openArtifact: 1)', () => {
    const data = [note('n1', 'Older note')];
    const older = encodeClipboardUtf8(JSON.stringify({ openArtifact: 1, kind: BOARD_CLIPBOARD_KIND, data }));
    assert.deepEqual(parseArtifactClipboardHtml(`<span data-open-artifact-object="${older}">Older note</span>`), { kind: BOARD_CLIPBOARD_KIND, data });
    const wrong = encodeClipboardUtf8(JSON.stringify({ openArtifact: 2, kind: BOARD_CLIPBOARD_KIND, data }));
    assert.equal(parseArtifactClipboardHtml(`<span data-open-artifact-object="${wrong}"></span>`), undefined);
  });

  it('ignores HTML without a valid payload', () => {
    assert.equal(parseArtifactClipboardHtml(''), undefined);
    assert.equal(parseArtifactClipboardHtml('<p>hello</p>'), undefined);
    const wrongVersion = `<span ${ARTIFACT_CLIPBOARD_ATTRIBUTE}="${encodeClipboardUtf8(JSON.stringify({ openArtifacts: 2, kind: 'k', data: 1 }))}"></span>`;
    assert.equal(parseArtifactClipboardHtml(wrongVersion), undefined);
    const noData = `<span ${ARTIFACT_CLIPBOARD_ATTRIBUTE}="${encodeClipboardUtf8(JSON.stringify({ openArtifacts: 1, kind: 'k' }))}"></span>`;
    assert.equal(parseArtifactClipboardHtml(noData), undefined);
  });

  it('escapes HTML', () => {
    assert.equal(escapeClipboardHtml('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  });

  it('recognizes pasted file names and paths', () => {
    const files = [{ name: 'photo.png' }, { name: 'notes.txt' }];
    assert.equal(clipboardTextIsFileNames(files, 'photo.png\nnotes.txt'), true);
    assert.equal(clipboardTextIsFileNames(files, '/Users/me/photo.png'), true);
    assert.equal(clipboardTextIsFileNames(files, 'https://example.com/a.png'), true);
    assert.equal(clipboardTextIsFileNames(files, 'a real sentence'), false);
    assert.equal(clipboardFileBaseName('file:///C:/My%20Files/photo.png'), 'photo.png');
    assert.equal(clipboardFileBaseName('"C:\\Temp\\notes.txt"'), 'notes.txt');
    assert.equal(clipboardFileBaseName('  plain  '), 'plain');
  });
});

describe('clipboard text', () => {
  it('neutralizes spreadsheet formulas', () => {
    assert.equal(escapeSpreadsheetFormula('=SUM(A1)'), "'=SUM(A1)");
    assert.equal(escapeSpreadsheetFormula(' "+1'), `' "+1`);
    assert.equal(escapeSpreadsheetFormula('plain'), 'plain');
  });

  it('drops control and invisible characters', () => {
    assert.equal(sanitizeClipboardText('a\u0000b\u200bc\u202ed'), 'abcd');
    assert.equal(sanitizeClipboardText('\u200d =x'), ' =x');
    assert.equal(sanitizeClipboardTableCell('line one\nline two'), 'line one line two');
    assert.equal(sanitizeClipboardTableCell('\u2028=1+1'), "' =1+1");
  });

  it('turns a selection into plain text', () => {
    const arrow: ArrowElement = { type: 'arrow', id: 'a1', from: 'n1', to: 'n2', head: 'end', dash: false, color: 'ink', label: 'leads to' };
    const link: LinkElement = { type: 'link', id: 'l1', x: 0, y: 0, href: 'https://example.com' };
    const text = selectionAsPlainText([note('n1', 'See [docs](https://x.dev) *now*'), arrow, link, note('n2', '   ')]);
    assert.equal(text, 'See docs (https://x.dev) now\nleads to\nhttps://example.com');
  });

  it('makes every line spreadsheet-safe when a table is copied', () => {
    const text = selectionAsPlainText([note('n1', '=cmd'), table('t1', [['h1', 'h2'], ['=1+1', 'a\tb']])]);
    assert.equal(text, "'=cmd\nh1\th2\n'=1+1\ta b");
  });

  it('writes list items with a bullet or their number, two spaces a level', () => {
    assert.equal(selectionAsPlainText([note('n1', '- one\n  - two\n\n1. first\n2. second')]), '\u2022 one\n  \u2022 two\n\n1. first\n2. second');
  });

  it('leaves a link whose words are its address as it is, and breaks Markdown link syntax', () => {
    assert.equal(selectionAsPlainText([note('n1', '[https://a.dev](https://a.dev) and **bold**')]), 'https://a.dev and bold');
    assert.equal(selectionAsPlainText([note('n1', 'a \\[b\\](c)')]), 'a [b] (c)');
  });

  it('writes a copy\'s sections in reading order, each followed by what lies in it', () => {
    const section: BoardElement = { type: 'container', id: 's1', x: 0, y: 0, w: 400, h: 300, color: 'white', text: 'Plan' };
    const inside = note('a', 'inside', { x: 40, y: 60, w: 100, h: 100 });
    const above = note('b', 'above', { x: 0, y: -300, w: 100, h: 100 });
    const below = note('c', 'below', { x: 0, y: 500, w: 100, h: 100 });
    const copied = [below, inside, section, above];
    assert.equal(boardClipboardCopy(copied, copied).text, 'above\nPlan\ninside\nbelow');
    assert.deepEqual(boardClipboardCopy(copied, copied).data.map((element) => element.id), ['c', 'a', 's1', 'b']);
  });
});

describe('copied table cells', () => {
  it('carries a cell\'s link addresses when the table is copied with other words, and only its words when alone', () => {
    const grid = table('t', [['Name', 'Link'], ['Docs', '[docs](https://x.dev)']]);
    assert.equal(selectionAsPlainText([grid]), 'Name\tLink\nDocs\tdocs');
    assert.equal(selectionAsPlainText([note('n', 'Intro'), grid]), 'Intro\nName\tLink\nDocs\tdocs (https://x.dev)');
  });

  it('copies a cell as typed, link sources and all, when it holds more styled stretches than a cell carries', () => {
    const many = Array.from({ length: 101 }, () => '[a](https://a.dev)').join(' ');
    assert.deepEqual(copiedCell(many), [{ text: many }]);
    assert.equal(copiedCell('[a](https://a.dev)').length, 1);
    assert.equal(copiedCell('[a](https://a.dev)')[0]?.href, 'https://a.dev');
  });

  it('spaces a link syntax hidden by invisible characters, leaving backticks alone', () => {
    assert.equal(breakHiddenLinkSyntax('[a]\u200b(b)'), '[a]\u200b (b)');
    assert.equal(breakHiddenLinkSyntax('[a]`(b)'), '[a]`(b)');
  });
});

describe('copy reading order', () => {
  const section = (id: string, x: number, y: number, w: number, h: number): BoardElement => ({ type: 'container', id, x, y, w, h, color: 'white', text: id });
  const ids = (elements: readonly BoardElement[]): string[] => elements.map((element) => element.id);

  it('reads an arrow with the item it leaves, else the one it reaches, else where it starts', () => {
    const s = section('s', 0, 0, 400, 300);
    const a = note('a', 'a', { x: 40, y: 60, w: 100, h: 100 });
    const b = note('b', 'b', { x: 0, y: 500, w: 100, h: 100 });
    const arrow = (id: string, from: ArrowElement['from'], to: ArrowElement['to']): ArrowElement => ({ type: 'arrow', id, from, to, head: 'end', dash: false, color: 'ink' });
    const copied = [b, arrow('ba', 'b', 'a'), arrow('pp', [10, 10], [600, 600]), arrow('ab', 'a', 'b'), s, a, arrow('pa', [900, 50], 'a')];
    assert.deepEqual(ids(orderCopyForReading(copied)), ['s', 'pp', 'ab', 'a', 'pa', 'b', 'ba']);
  });

  it('puts what lies in a section ahead of the sections inside it, each item in the smallest section holding it', () => {
    const copied = [note('x', 'x', { x: 150, y: 150, w: 50, h: 50 }), section('inner', 100, 100, 300, 300), note('y', 'y', { x: 600, y: 100, w: 100, h: 100 }), section('outer', 0, 0, 1000, 800), note('z', 'z', { x: 0, y: -300, w: 100, h: 100 })];
    assert.deepEqual(ids(orderCopyForReading(copied)), ['z', 'outer', 'y', 'inner', 'x']);
  });

  it('reads an item beside a section on its left before it, and one on its right after it', () => {
    const copied = [note('r', 'r', { x: 1000, y: 100, w: 100, h: 100 }), section('s', 500, 0, 400, 300), note('l', 'l', { x: 0, y: 100, w: 100, h: 100 })];
    assert.deepEqual(ids(orderCopyForReading(copied)), ['l', 's', 'r']);
  });
});

describe('board copies', () => {
  it('keeps only groups copied whole', () => {
    const elements: BoardElement[] = [note('n1', 'a', { groups: ['g1', 'g2'] }), note('n2', 'b', { groups: ['g1'] }), note('n3', 'c', { groups: ['g2'] })];
    const copy = boardClipboardCopy(elements.slice(0, 2), elements);
    assert.deepEqual(
      copy.data.map((element) => element.groups),
      [['g1'], ['g1']],
    );
    assert.equal(copy.text, 'a\nb');
    assert.deepEqual(boardClipboardPayload(copy), { kind: BOARD_CLIPBOARD_KIND, data: copy.data });
  });

  it('does not let loose arrows keep a group from being whole', () => {
    const arrow: ArrowElement = { type: 'arrow', id: 'a1', from: 'n1', to: 'n9', head: 'end', dash: false, color: 'ink', groups: ['g1'] };
    const elements: BoardElement[] = [note('n1', 'a', { groups: ['g1'] }), arrow];
    const copy = boardClipboardCopy([elements[0]!], elements);
    assert.deepEqual(copy.data[0]?.groups, ['g1']);
  });

  it('reads pasted elements through normalization', () => {
    const elements = readBoardClipboardElements([note('n1', 'a'), { type: 'nonsense' }, 'junk']);
    assert.deepEqual(
      elements.map((element) => element.id),
      ['n1'],
    );
    assert.deepEqual(readBoardClipboardElements('not a list'), []);
  });
});

describe('items copied from a board, pasted into a text', () => {
  const copied = (data: unknown[]): string => artifactClipboardHtml({ kind: BOARD_CLIPBOARD_KIND, data }, 'words');
  it('gives their stored texts, one after another, blank ones left out', () => {
    const note = { type: 'note', x: 0, y: 0, w: 200, h: 120, color: 'yellow', text: '**a**' };
    assert.equal(copiedItemsText(copied([note, { ...note, text: ' ' }, { ...note, type: 'text', text: '- b' }])), '**a**\n- b');
  });
  it('gives nothing when an item has no formatted text, or the HTML is not a board copy', () => {
    assert.equal(copiedItemsText(copied([{ type: 'note', text: 'a' }, { type: 'image', src: 'x' }])), undefined);
    assert.equal(copiedItemsText(copied([{ type: 'constructor', text: 'a' }])), undefined);
    assert.equal(copiedItemsText(copied([])), undefined);
    assert.equal(copiedItemsText('<p>a</p>'), undefined);
  });
});
