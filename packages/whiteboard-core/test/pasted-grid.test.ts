import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pastedFormattedText } from '../src/pasted-text.ts';
import { pastedGrid } from '../src/pasted-grid.ts';
import { tableFromPaste } from '../src/edits.ts';
import { tableCellGrid } from '../src/table.ts';

const table = (body: string): string => `<meta charset="utf-8"><table><tbody>${body}</tbody></table>`;

describe('a table pasted from another app', () => {
  it('reads an HTML table with its header, formatting and fills', () => {
    const html = table(
      '<tr><th>Name</th><th>Link</th></tr>' +
        '<tr><td style="background-color:#ffeeaa"><b>Ann</b></td><td><a href="https://x.dev/a">site</a></td></tr>' +
        '<tr><td bgcolor="#ffffff">Bo</td><td style="background:#f8f8f8">none</td></tr>',
    );
    const grid = pastedGrid('Name\nLink\nAnn\nsite\nBo\nnone', html, false);
    assert.deepEqual(grid?.rows, [
      ['Name', 'Link'],
      ['Ann', 'site'],
      ['Bo', 'none'],
    ]);
    assert.equal(grid?.header, true);
    assert.deepEqual(grid?.looks, {
      '1.0': { marks: [{ bold: true, start: 0, end: 3 }], fill: '#ffeeaa' },
      '1.1': { marks: [{ href: 'https://x.dev/a', start: 0, end: 4 }] },
    });
  });

  it('keeps no bold in the header row and keeps a grey fill only from this app', () => {
    const html = table('<tr><th><b>H</b></th><th>I</th></tr><tr><td style="background-color:#f8f8f8">a</td><td>b</td></tr>');
    assert.deepEqual(pastedGrid('H I a b', html, false)?.looks, undefined);
    assert.deepEqual(pastedGrid('H I a b', html, true)?.looks, { '1.0': { fill: '#f8f8f8' } });
  });

  it('takes the words of tab-separated text, and the HTML formatting only where the words agree', () => {
    const html = table('<tr><td><b>a</b></td><td><i>b</i></td></tr><tr><td><u>c</u></td><td><b>d</b></td></tr>');
    const grid = pastedGrid('a\tb\nc\td e', html, false);
    assert.deepEqual(grid?.rows, [
      ['a', 'b'],
      ['c', 'd e'],
    ]);
    assert.equal(grid?.header, true);
    assert.deepEqual(grid?.looks, { '0.1': { marks: [{ italic: true, start: 0, end: 1 }] }, '1.0': { marks: [{ underline: true, start: 0, end: 1 }] } });
  });

  it('cuts the empty rows and columns around tab-separated text', () => {
    assert.deepEqual(pastedGrid('\t\t\na\tb\t\nc\td\t', '', false)?.rows, [
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('does not take a list copied as text for a table', () => {
    assert.equal(pastedGrid('•\tone\n•\ttwo', '', false), undefined);
    assert.equal(pastedGrid('1.\tone\n2.\ttwo', '', false), undefined);
    assert.deepEqual(pastedGrid('x\tone\ny\ttwo', '', false)?.rows, [
      ['x', 'one'],
      ['y', 'two'],
    ]);
  });

  it('gives up on an HTML table with words around it, words the text does not have, or a row span of zero', () => {
    assert.equal(pastedGrid('Intro a b c d', `<p>Intro</p>${table('<tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr>')}`, false), undefined);
    assert.equal(pastedGrid('a b c', table('<tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr>'), false), undefined);
    assert.equal(pastedGrid('a b c d', table('<tr><td rowspan="0">a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr>'), false), undefined);
    assert.equal(pastedGrid('a b c d', `${table('<tr><td>a</td><td>b</td></tr>')}${table('<tr><td>c</td><td>d</td></tr>')}`, false), undefined);
  });

  it('spreads spanning cells over the columns and rows they take', () => {
    const grid = pastedGrid('Top x y z w', table('<tr><td colspan="2">Top</td></tr><tr><td rowspan="2">x</td><td>y</td></tr><tr><td>z</td></tr><tr><td>w</td><td></td></tr>'), false);
    assert.deepEqual(grid?.rows, [
      ['Top', ''],
      ['x', 'y'],
      ['', 'z'],
      ['w', ''],
    ]);
  });

  it('writes lists, line breaks and preformatted lines in a cell (spaces still not doubled)', () => {
    const html = table(
      '<tr><td><ul><li>one</li><li><p>two</p></li></ul></td><td><ol start="3"><li>three</li><li>four</li></ol></td></tr>' +
        '<tr><td><pre>a  b\nc</pre></td><td>x<br>y</td></tr>',
    );
    const grid = pastedGrid('one two 3. three 4. four a  b c x y', html, false);
    assert.deepEqual(grid?.rows, [
      ['• one\n• two', '3. three\n4. four'],
      ['a b\nc', 'x\ny'],
    ]);
    const unnumbered = pastedGrid('one two three four a b c x y', html, false);
    assert.equal(unnumbered?.rows[0]?.[1], '1. three\n2. four');
  });

  it('reads a picture by its description when the text has it, and leaves it out when not', () => {
    const html = table('<tr><td><img alt="logo"> Acme</td><td>b</td></tr><tr><td>c</td><td>d</td></tr>');
    assert.equal(pastedGrid('logo Acme b c d', html, false)?.rows[0]?.[0], 'logo Acme');
    assert.equal(pastedGrid('Acme b c d', html, false)?.rows[0]?.[0], 'Acme');
  });

  it('reads a Markdown table with its formatting, escaped pipes and pipes in code', () => {
    const grid = pastedGrid('| a | **b** |\n|:-:|--:|\n| [x](https://x.dev/) | c \\| d |\n| `p|q` | e<br>f |', '', false);
    assert.deepEqual(grid?.rows, [
      ['a', 'b'],
      ['x', 'c | d'],
      ['p|q', 'e\nf'],
    ]);
    assert.equal(grid?.header, true);
    assert.deepEqual(grid?.looks, { '1.0': { marks: [{ href: 'https://x.dev/', start: 0, end: 1 }] } });
    assert.equal(pastedGrid('| a | b |\n|---|---|', '', false), undefined);
    assert.equal(pastedGrid('| a | b |\n| c | d |', '', false), undefined);
  });

  it('from this app, reads the HTML table first and takes off the formula guard', () => {
    const grid = pastedGrid("'=1+1\tb\nc\td", table("<tr><td>'=1+1</td><td>b</td></tr><tr><td>c</td><td>d</td></tr>"), true);
    assert.deepEqual(grid?.rows, [
      ['=1+1', 'b'],
      ['c', 'd'],
    ]);
  });

  it('keeps no formatting in a cell with too many runs', () => {
    const many = Array.from({ length: 101 }, (_, n) => (n % 2 === 0 ? `<b>${n}</b>` : `<i>${n}</i>`)).join('');
    const words = Array.from({ length: 101 }, (_, n) => String(n)).join('');
    const grid = pastedGrid(`${words} b c d`, table(`<tr><td>${many}</td><td>b</td></tr><tr><td>c</td><td>d</td></tr>`), false);
    assert.equal(grid?.rows[0]?.[0], words);
    assert.equal(grid?.looks, undefined);
  });
});

describe('tables as spreadsheet apps copy them', () => {
  it('keeps the formatting and fills of a sheet copied with a style block before the table', () => {
    const cell = (style: string, words: string): string => `<td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;${style}">${words}</td>`;
    const html =
      '<meta charset="utf-8"><google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #cccccc;}br {mso-data-placement:same-cell;}--></style>' +
      '<table xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" dir="ltr" border="1" style="table-layout:fixed;font-size:10pt;font-family:Arial;width:0px;border-collapse:collapse;border:none" data-sheets-root="1">' +
      '<colgroup><col width="100"/><col width="100"/></colgroup><tbody>' +
      `<tr style="height:21px;">${cell('font-weight:bold;', 'Item')}${cell('font-weight:bold;', 'Cost')}</tr>` +
      `<tr style="height:21px;">${cell('background-color:#ffff00;', 'Tea')}${cell('font-style:italic;', '3')}</tr>` +
      '</tbody></table></google-sheets-html-origin>';
    const grid = pastedGrid('Item\tCost\nTea\t3', html, false);
    assert.deepEqual(grid?.rows, [
      ['Item', 'Cost'],
      ['Tea', '3'],
    ]);
    assert.deepEqual(grid?.looks, { '1.0': { fill: '#ffff00' }, '1.1': { marks: [{ italic: true, start: 0, end: 1 }] } });
  });

  it('keeps the formatting of a workbook copied as a whole page with styles and fragment marks', () => {
    const html =
      '<html xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">\r\n<head>\r\n<meta name=ProgId content=Excel.Sheet>\r\n<style>\r\n<!--table\r\n\t{mso-displayed-decimal-separator:"\\.";}\r\n.xl65\r\n\t{font-weight:700;}\r\n-->\r\n</style>\r\n</head>\r\n\r\n<body link="#467886" vlink="#96607D">\r\n\r\n' +
      '<table border=0 cellpadding=0 cellspacing=0 width=174 style=\'border-collapse:collapse;width:130pt\'>\r\n<!--StartFragment-->\r\n <col width=87 span=2 style=\'width:65pt\'>\r\n' +
      ' <tr height=20 style=\'height:15.0pt\'>\r\n  <td height=20 width=87 style=\'height:15.0pt;width:65pt;background:#FFC7CE\'><b>Name</b></td>\r\n  <td width=87 style=\'width:65pt\'>Score</td>\r\n </tr>\r\n' +
      ' <tr height=20 style=\'height:15.0pt\'>\r\n  <td height=20 style=\'height:15.0pt;background:#C6EFCE\'><b>Ann</b></td>\r\n  <td align=right>9</td>\r\n </tr>\r\n<!--EndFragment-->\r\n</table>\r\n\r\n</body>\r\n\r\n</html>\r\n';
    const grid = pastedGrid('Name\tScore\r\nAnn\t9\r\n', html, false);
    assert.deepEqual(grid?.rows, [
      ['Name', 'Score'],
      ['Ann', '9'],
    ]);
    // The first row is the header: its bold and fill are the header's own.
    assert.deepEqual(grid?.looks, { '1.0': { marks: [{ bold: true, start: 0, end: 3 }], fill: '#c6efce' } });
  });
});

describe('a pasted grid as a table item', () => {
  it('writes the formatting into the cells, the fills by row and column, and the header the grid has', () => {
    const grid = pastedGrid('| a | b |\n|---|---|\n| **c** | d |', '', false);
    const made = tableFromPaste('', [], { x: 0, y: 0 }, 24, undefined, grid);
    assert.ok(typeof made === 'object' && made !== undefined);
    assert.deepEqual(tableCellGrid(made.el), [
      ['a', 'b'],
      ['**c**', 'd'],
    ]);
    assert.equal(made.el.head, true);
    const filled = tableFromPaste('', [], { x: 0, y: 0 }, 24, undefined, { rows: [['a', 'b'], ['c', 'd']], header: false, looks: { '1.1': { fill: '#ffeeaa' } } });
    assert.ok(typeof filled === 'object' && filled !== undefined);
    assert.equal(filled.el.head, false);
    assert.deepEqual(Object.values(filled.el.fills ?? {}).map((row) => Object.values(row)), [['#ffeeaa']]);
  });

  it('still reads tab-separated text with no grid', () => {
    const made = tableFromPaste('a\tb\nc\td', [], { x: 0, y: 0 }, 24);
    assert.ok(typeof made === 'object' && made !== undefined);
    assert.deepEqual(tableCellGrid(made.el), [
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });
});

describe('Markdown with a table, pasted into a text', () => {
  it('pastes as typed when it holds a table, and reads rows of pipes that are not one', () => {
    assert.equal(pastedFormattedText('**a**\n\n| x | y |\n|---|---|\n| 1 | 2 |', ''), undefined);
    assert.equal(pastedFormattedText('**a**\n| x | y |\n| 1 | 2 |', ''), '**a**\n| x | y |\n| 1 | 2 |');
  });
});
