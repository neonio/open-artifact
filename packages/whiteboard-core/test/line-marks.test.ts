import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { selectionAsPlainText, copiedCell } from '../src/clipboard.ts';
import { copiedLines } from '../src/copied-lines.ts';
import type { NoteElement } from '../src/schema.ts';
import { tokenizeInlineMarkdown, type InlineToken } from '../src/text/inline-markdown.ts';
import { dropLineMarkJoiners, keepLineMarksAsTyped, readLineMarks } from '../src/text/line-marks.ts';
import { plainLineAsMarkup, plainTextOfMarkup, TEXT_PROFILES, textLinesWithSpans, textWithListPrefixes } from '../src/text/markup.ts';
import { trimPastedTableCells } from '../src/edits.ts';

const read = (line: string): InlineToken[] => tokenizeInlineMarkdown(line, { escapes: true, literalUnsafeLinks: true, lineMarks: true });
const note = (text: string): NoteElement => ({ type: 'note', id: 'n', x: 0, y: 0, w: 180, h: 180, color: 'yellow', text, tilt: 0 });

describe('line marks', () => {
  it('reads struck and underlined stretches, together or apart', () => {
    assert.deepEqual(read('a ~~b~~ c'), [
      { kind: 'text', text: 'a ' },
      { kind: 'text', text: 'b', struck: true },
      { kind: 'text', text: ' c' },
    ]);
    assert.deepEqual(read('<u>x</u> and ~~<u>y</u>~~'), [
      { kind: 'text', text: 'x', under: true },
      { kind: 'text', text: ' and ' },
      { kind: 'text', text: 'y', struck: true, under: true },
    ]);
  });

  it('leaves marks without a partner, with a space on the inside or with nothing between them as typed', () => {
    for (const line of ['~~ a~~', '~~a ~~', 'x <u>y', 'x </u> y', '<u></u>', '~~~x~~~', 'a ~~ b ~~ c']) assert.deepEqual(read(line), [{ kind: 'text', text: line }], line);
  });

  it('lets a later ~~ take over from one that cannot close', () => {
    assert.deepEqual(read('~~a ~~b~~'), [
      { kind: 'text', text: '~~a ' },
      { kind: 'text', text: 'b', struck: true },
    ]);
  });

  it('marks emphasis, code and links between the marks but finds no marks inside code or links', () => {
    assert.deepEqual(read('~~**a**~~'), [{ kind: 'bold', text: 'a', struck: true }]);
    assert.deepEqual(read('**~~a~~**'), [{ kind: 'bold', text: 'a', struck: true }]);
    assert.deepEqual(read('~~a`c`~~'), [
      { kind: 'text', text: 'a', struck: true },
      { kind: 'code', text: 'c', struck: true },
    ]);
    assert.deepEqual(read('<u>[l](https://a.dev)</u>'), [{ kind: 'link', text: 'l', href: 'https://a.dev', under: true }]);
    assert.deepEqual(read('`~~`~~b~~'), [
      { kind: 'code', text: '~~' },
      { kind: 'text', text: 'b', struck: true },
    ]);
  });

  it('reads nothing where marks are off', () => {
    assert.deepEqual(tokenizeInlineMarkdown('~~a~~'), [{ kind: 'text', text: '~~a~~' }]);
    assert.deepEqual(textLinesWithSpans('~~a~~ <u>b</u>', TEXT_PROFILES.label)[0]?.spans, [{ kind: 'text', text: '~~a~~ <u>b</u>' }]);
    assert.deepEqual(textLinesWithSpans('~~a~~', TEXT_PROFILES.note)[0]?.spans, [{ kind: 'text', text: 'a', struck: true }]);
  });

  it('keeps typed tildes and tags as typed with joiners, which are dropped when shown', () => {
    const typed = keepLineMarksAsTyped('~~a~~ <u>b</u> c~');
    assert.equal(typed, 'J~J~a~J~ <Ju>b<J/u> c~J'.replaceAll('J', '\u200c'));
    assert.deepEqual(read(typed), [{ kind: 'text', text: '~~a~~ <u>b</u> c~' }]);
    assert.equal(dropLineMarkJoiners(typed), '~~a~~ <u>b</u> c~');
    assert.equal(dropLineMarkJoiners('a\u200cb'), 'a\u200cb');
  });

  it('stores pasted plain lines with typed ~~ and </u> kept as typed', () => {
    assert.equal(plainLineAsMarkup('a ~~b~~ *c*'), 'a ~J~b~J~ \\*c\\*'.replaceAll('J', '\u200c'));
    assert.equal(plainLineAsMarkup('just <u>open'), 'just <u>open');
    assert.deepEqual(trimPastedTableCells([['~~x~~']]).lists, [['J~J~x~J~J'.replaceAll('J', '\u200c')]]);
  });

  it('works over any tokens, leaving tokens without marks alone', () => {
    const tokens: InlineToken[] = [{ kind: 'text', text: 'plain' }];
    assert.deepEqual(readLineMarks(tokens), tokens);
  });

  it('copies struck and underlined words without their marks, as plain text and as runs', () => {
    assert.equal(selectionAsPlainText([note('~~old~~ <u>new</u>')]), 'old new');
    assert.deepEqual(copiedLines([note('~~old~~ <u>[x](https://x.dev)</u>')])[0]?.runs, [
      { text: 'old', strike: true },
      { text: ' ' },
      { text: 'x', href: 'https://x.dev' },
    ]);
  });

  it('copies a table cell with struck words as typed, and counts underlines among its styles', () => {
    assert.deepEqual(copiedCell('~~gone~~ kept'), [{ text: '~~gone~~ kept' }]);
    assert.deepEqual(copiedCell('<u>a</u> b'), [{ text: 'a', underline: true }, { text: ' b' }]);
  });

  it('shows the words of struck and underlined text without marks, and their typed form with marks', () => {
    assert.equal(textWithListPrefixes('- ~~done~~'), '- done');
    assert.equal(plainTextOfMarkup(keepLineMarksAsTyped('~~a~~')), '~~a~~');
    assert.equal(plainTextOfMarkup('~~a~~'), '~~a~~');
  });
});
