import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findDestinations, passages, type Destination } from '../src/lib/search.ts';

function item(label: string, section: Destination['section'] = 'overview'): Destination {
  return { section, label, detail: section, anchor: label, focus: { kind: 'section', name: label } };
}

describe('brand book search', () => {
  it('indexes visible inline words, tables, nested lists and code without mistaking code for a heading', () => {
    const groups = passages([
      'Intro', '', '## Quick *reference*', '', '- one', '  - two', '', '| Name | Use |', '| --- | --- |',
      '| **Grape** | [links](https://example.org) |', '', '~~~', '#literal', '~~~', '## Quick reference', 'Other',
    ].join('\n'), 'README', true);
    assert.deepEqual(groups.map((group) => group.label), ['README', 'Quick reference', 'Quick reference']);
    assert.deepEqual(groups[1]?.lines, ['Quick reference', 'one', 'two', 'Name', 'Use', 'Grape', 'links', '#literal']);
    assert.equal(groups[2]?.heading, 1);
  });

  it('matches all terms in the title and a single passage, with context around the matched word', () => {
    const entry = { ...item('Badges'), lines: ['Badges', 'For a mailing label, print on natural paper.', 'A purple envelope.'] };
    const [hit] = findDestinations([entry], '  BADGES  natural ').rows;
    assert.equal(hit?.location?.line, entry.lines[1]);
    assert.match(hit?.excerpt ?? '', /^\u2026.*natural paper\.$/);
    assert.equal(findDestinations([entry], 'purple paper').rows.length, 0);
    assert.equal(findDestinations([{ ...item('Spacing'), terms: ['0.5rem'] }], '0,5').rows.length, 1);
  });

  it('keeps the best match even after a hundred other results, and budgets file results separately', () => {
    const matches = Array.from({ length: 102 }, (_, i) => item('Red label ' + i));
    const files = Array.from({ length: 30 }, (_, i) => item('red' + i, 'files'));
    const result = findDestinations([...matches, item('Red', 'colors'), ...files], 'red');
    assert.equal(result.rows.length, 120);
    assert.equal(result.omitted, 13);
    assert.equal(result.rows[result.preferred]?.item.label, 'Red');
    assert.equal(result.rows.at(-1)?.item.label, 'red19');
  });
});
