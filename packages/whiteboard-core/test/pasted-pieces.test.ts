import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PASTED_STACK_GAP, stackedPastePieces } from '../src/edits.ts';
import { elementLayoutBox } from '../src/geometry.ts';
import { htmlWithTablesAsLines, pastedPieces, type PastedPiece } from '../src/pasted-pieces.ts';
import { tableCellGrid } from '../src/table.ts';

const kinds = (pieces: readonly PastedPiece[] | undefined): string[] | undefined => pieces?.map((piece) => ('grid' in piece ? `table ${piece.grid.rows.length}x${piece.grid.rows[0]?.length}` : piece.words));

describe('a paste of words with tables among them', () => {
  it('cuts Markdown into its words and its tables', () => {
    const text = '# Plan\n\n| Step | Owner |\n|---|---|\n| Ship | Ann |\n\nThen **review**.\n';
    assert.deepEqual(kinds(pastedPieces(text, '', true)), ['**Plan**', 'table 2x2', 'Then **review**.']);
  });

  it('does not cut Markdown that is only a table, has no table, or has more than ten', () => {
    assert.equal(pastedPieces('| a | b |\n|---|---|\n| 1 | 2 |', '', true), undefined);
    assert.equal(pastedPieces('one | two\n| not | a table |', '', true), undefined);
    const table = '| a | b |\n|---|---|\n| 1 | 2 |';
    assert.equal(pastedPieces(Array.from({ length: 11 }, () => table).join('\n\nwords\n\n'), '', true), undefined);
    assert.equal(kinds(pastedPieces(Array.from({ length: 10 }, () => table).join('\n\nwords\n\n'), '', true))?.length, 19);
  });

  it("reads another app's HTML: the words around each table, with their formatting, and the tables", () => {
    const html = '<p>Intro</p><table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table><p>Outro <b>bold</b></p>';
    const pieces = pastedPieces('Intro\na\tb\nc\td\nOutro bold', html, true);
    assert.deepEqual(kinds(pieces), ['Intro', 'table 2x2', 'Outro **bold**']);
    assert.equal(pastedPieces('Intro\na\tb\nc\td\nOutro bold', html, false), undefined);
  });

  it('reads two HTML tables with words between them and none around', () => {
    const one = '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>';
    const two = '<table><tr><td>e</td><td>f</td></tr><tr><td>g</td><td>h</td></tr></table>';
    assert.deepEqual(kinds(pastedPieces('a b c d\nBetween\ne f g h', `${one}<p>Between</p>${two}`, true)), ['table 2x2', 'Between', 'table 2x2']);
  });

  it('gives up on HTML whose words the plain text does not have, with stray table rows, or with more than ten tables', () => {
    const table = '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>';
    assert.equal(pastedPieces('a b c d', `<p>Intro</p>${table}`, true), undefined);
    assert.equal(pastedPieces('Intro a b c d x', `<p>Intro</p>${table}<tr><td>x</td></tr>`, true), undefined);
    const many = Array.from({ length: 11 }, () => `<p>w</p>${table}`).join('');
    assert.equal(pastedPieces(Array.from({ length: 11 }, () => 'w a b c d').join('\n'), many, true), undefined);
  });

  it('finds the tables after letters that change length in capitals, and keeps a lone heading bold', () => {
    const table = '<TABLE><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></TABLE>';
    assert.deepEqual(kinds(pastedPieces('\u0130stanbul\na\tb\nc\td', `<p>\u0130stanbul</p>${table}`, true)), ['\u0130stanbul', 'table 2x2']);
    assert.deepEqual(kinds(pastedPieces('Title\na\tb\nc\td', `<h2>Title</h2>${table}`, true)), ['**Title**', 'table 2x2']);
  });

  it('writes the tables of HTML pasted into a text as lines of tab-separated cells, keeping the words', () => {
    const html = '<p>Intro</p><table><tr><td>a &amp; b</td><td>c<br>d</td></tr><tr><td>e</td><td>f</td></tr></table>';
    assert.equal(htmlWithTablesAsLines('Intro\na & b\tc d\ne\tf', html), '<p>Intro</p><p style="white-space:pre">a &amp; b\tc d</p><p style="white-space:pre">e\tf</p>');
    const alone = '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>';
    assert.equal(htmlWithTablesAsLines('a\tb\nc\td', alone), alone);
  });
});

describe('pasted pieces on the board', () => {
  const grid = { rows: [['Name', 'Owner'], ['Ship', 'Ann']], header: true };

  it('stacks the words and tables top to bottom, one gap apart, at one left edge', () => {
    const made = stackedPastePieces([{ words: 'Before' }, { grid, source: '|Name|Owner|\n|Ship|Ann|' }, { words: 'After' }], [], { x: 0, y: 0 }, 24);
    assert.ok(typeof made === 'object');
    const [before, table, after] = made.els;
    assert.equal(before?.type, 'text');
    assert.equal(table?.type, 'table');
    assert.equal(after?.type, 'text');
    assert.ok(before && table && after);
    assert.equal(new Set([before.x, table.x, after.x]).size, 1);
    assert.equal(table.y - before.y, Math.ceil(elementLayoutBox(before)!.h) + PASTED_STACK_GAP);
    assert.equal(after.y - table.y, Math.ceil(elementLayoutBox(table)!.h) + PASTED_STACK_GAP);
    assert.deepEqual(table.type === 'table' && tableCellGrid(table), [['Name', 'Owner'], ['Ship', 'Ann']]);
    assert.equal(made.cut, false);
  });

  it('wraps long words at the stack width, at least 320', () => {
    const made = stackedPastePieces([{ words: 'word '.repeat(200).trim() }, { grid, source: '' }], [], { x: 0, y: 0 }, 24);
    assert.ok(typeof made === 'object');
    const words = made.els[0];
    assert.equal(words?.type === 'text' && words.wrap, 320);
  });

  it('refuses a stack whose table is too big', () => {
    const rows = Array.from({ length: 200 }, (_, r) => Array.from({ length: 200 }, (_, c) => `${r}.${c}`));
    assert.equal(stackedPastePieces([{ words: 'x' }, { grid: { rows, header: true }, source: '' }], [], { x: 0, y: 0 }, 24), 'cells');
  });
});
