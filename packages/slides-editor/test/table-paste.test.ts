import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileSlide, serializeRuns, type Run } from '@openartifactsai/slides-core';
import { runsToHtml } from '../src/lib/richtext.ts';
import { pastedTable, copyText, tableMarkup } from '../src/lib/table-paste.ts';

describe('table clipboard', () => {
  it('keeps one address across changes of type in a phrase', () => {
    const href = 'https://example.org/?a=x&b=y';
    const runs: Run[] = [
      { text: 'Visit ' },
      { text: 'North', marks: { href, b: true } },
      { text: ' shore', marks: { href, i: true } },
      { text: ' and ' },
      { text: 'North', marks: { href } },
    ];
    const expected = 'Visit <a href="https://example.org/?a=x&amp;b=y"><b>North</b><i> shore</i></a> and <a href="https://example.org/?a=x&amp;b=y">North</a>';
    assert.equal(serializeRuns(runs), expected);
    assert.equal(runsToHtml(runs), expected);
    const result = compileSlide(`<section id="s"><p>${expected}</p></section>`, { id: 's' });
    const node = result.slide.children[0];
    assert.ok(node?.kind === 'text');
    assert.deepEqual(node.runs, runs);
  });

  it('keeps formatted cells next to a spanning label in the right column on paste', () => {
    const html = '<table><tr><th colspan="2">Region</th><th><i>Q1</i></th></tr>' +
      '<tr><td rowspan="2">West</td><td>Jan</td><td>20</td></tr>' +
      '<tr><td>Feb</td><td style="background:#ffcc00"><b>30</b></td></tr></table>';
    const tsv = 'Region\t\tQ1\nWest\tJan\t20\n\tFeb\t30';
    for (const text of [tsv, 'Region Q1 West Jan 20 Feb 30']) {
      const table = pastedTable(text, html);
      assert.ok(table && table !== 'over');
      assert.equal(copyText(table), tsv);
      assert.match(tableMarkup(table, false), /<i>Q1<\/i>/);
      assert.match(tableMarkup(table, false), /<b>30<\/b>/);
      assert.equal(table.rows[2]?.cells[2]?.style.background?.toLowerCase(), '#ffcc00');
    }
    assert.equal(pastedTable('', html.replace('colspan="2"', 'colspan="10000000"')), 'over');
  });

  it('reads table text and keeps marks only where the pasted strings agree', () => {
    const html = '<table><tr><th>Name</th><th>N</th></tr><tr><td><b>Orange</b></td><td><i>13</i></td></tr></table>';
    const table = pastedTable('Name\tN\nOrange\t12', html);
    assert.ok(table && table !== 'over');
    assert.equal(copyText(table), 'Name\tN\nOrange\t12');
    assert.match(tableMarkup(table, true), /<table dir="rtl".*?>/);
    assert.match(tableMarkup(table, false), /<b>Orange<\/b>/);
    assert.doesNotMatch(tableMarkup(table, false), /<i>/);
    assert.equal(pastedTable('Try this', 'Try this' + html), undefined);
  });

  it('reads quoted rows and pipe tables, and leaves bullet lists and single lines alone', () => {
    const data = 'name\tprice\n"Gold\nheavy"\t-4\n"Blue\tink"\t+5\nGreen\t=SUM(A1:A3)';
    const table = pastedTable(data, '');
    assert.ok(table && table !== 'over');
    assert.equal(copyText(table), data.replace('=SUM', "'=SUM"));
    const pipe = pastedTable('Name | N\n---|---:\nTeal | 3', '');
    assert.ok(pipe && pipe !== 'over');
    assert.equal(copyText(pipe), 'Name\tN\nTeal\t3');
    for (const text of ['word\tword', '1.\tFirst\n2.\tSecond', 'word | word', 'word\t10\nend']) {
      assert.equal(pastedTable(text, ''), undefined);
    }
    assert.equal(pastedTable('y\tz\n'.repeat(101), ''), 'over');
  });
});
