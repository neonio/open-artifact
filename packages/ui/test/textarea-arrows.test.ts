/** Where Safari's arrows go astray in textareas with right-to-left text. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { caretLevels, finalRow, linePieces } from '../src/caret-lines.ts';
import { arrowGoesAstray, lastWordWraps, numberEndBeforeCaret, tabbedLastLine } from '../src/textarea-arrows.ts';

describe('arrowGoesAstray', () => {
  it('flags a line of only punctuation or spaces', () => {
    assert.equal(arrowGoesAstray('...\nשלום', 2), true);
    assert.equal(arrowGoesAstray('שלום עולם', 3), false);
  });

  it('flags a last word that is one letter with its marks, once the caret reaches it', () => {
    const text = 'שלום בָּ';
    assert.equal(arrowGoesAstray(text, text.length), true);
    assert.equal(arrowGoesAstray(text, 2), false);
    assert.equal(arrowGoesAstray('ב', 0), true);
  });

  it('flags a lone Arabic digit or a direction control beside the caret', () => {
    assert.equal(arrowGoesAstray('مرحبا ٣ عالم', 7), true);
    assert.equal(arrowGoesAstray('مرحبا ٣٤ عالم', 7), false);
    assert.equal(arrowGoesAstray('abc\u202bdef', 4), true);
  });
});

describe('tabbedLastLine', () => {
  it('finds a last line that starts with a tab while the caret is on it', () => {
    const text = 'שלום\n\tcode';
    assert.equal(tabbedLastLine(text, text.length), '\tcode');
    assert.equal(tabbedLastLine(text, 2), undefined);
    assert.equal(tabbedLastLine('\tonly', 3), undefined);
    assert.equal(tabbedLastLine('a\n\t٣', 4), undefined);
  });
});

describe('lastWordWraps', () => {
  it('lays words out greedily and says whether the last starts a row', () => {
    assert.equal(lastWordWraps([40, 40], 10, 100), false);
    assert.equal(lastWordWraps([40, 40, 30], 10, 100), true);
    assert.equal(lastWordWraps([120], 10, 100), true);
  });
});

describe('numberEndBeforeCaret', () => {
  const never = (): boolean => false;
  const always = (): boolean => true;

  it('finds a line that is only an Arabic-digit number, in text with right-to-left letters', () => {
    const value = 'مرحبا\n١٢٣';
    assert.equal(numberEndBeforeCaret({ value, caret: value.length, wraps: never }, false), value.length);
    assert.equal(numberEndBeforeCaret({ value: 'abc\n١٢٣', caret: 7, wraps: never }, false), undefined);
  });

  it('needs the number’s last word to wrap when the line holds more', () => {
    const value = 'مرحبا ١٢٣';
    assert.equal(numberEndBeforeCaret({ value, caret: value.length, wraps: never }, false), undefined);
    assert.equal(numberEndBeforeCaret({ value, caret: value.length, wraps: always }, false), value.length);
  });

  it('only at a line end, and steps back over punctuation by word', () => {
    const value = 'مرحبا\n١٢٣.';
    assert.equal(numberEndBeforeCaret({ value, caret: value.length, wraps: never }, false), undefined);
    assert.equal(numberEndBeforeCaret({ value, caret: value.length, wraps: never }, true), undefined);
    const mid = 'مرحبا\n١٢٣\nx';
    assert.equal(numberEndBeforeCaret({ value: mid, caret: 9, wraps: never }, false), 9);
    assert.equal(numberEndBeforeCaret({ value: mid, caret: 8, wraps: never }, false), undefined);
  });
});

describe('mixed directions on the last visible row', () => {
  it('handles units, European and Persian numbers, and a change of strong direction', () => {
    assert.deepEqual(caretLevels('a1,2 $3', false), [0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(caretLevels('\u05d1 $4.5', false), [1, 1, 2, 2, 2, 2]);
    assert.deepEqual(caretLevels('\u05d1 X', true), [1, 1, 2]);
    assert.deepEqual(caretLevels('\u0627\u06f1\u06f7', false), [1, 2, 2]);
    assert.deepEqual(caretLevels('\ud834\udd1e\ud802\ude60\u0663\u2044\u0662', false), [0, 1, 2, 2, 2]);
  });

  it('uses the next tab stop and only breaks at eligible hyphens', () => {
    assert.deepEqual(linePieces('abc-4-\u0661\u0660-c'), ['abc-', '4-\u0661\u0660-', 'c']);
    assert.deepEqual(linePieces('-2--x'), ['-2-', '-', 'x']);
    const metrics = { width: 6, tab: 4, measure: (token: string) => token.length };
    assert.equal(finalRow('a\t22', metrics), 'a\t22');
    assert.equal(finalRow('a\t222', metrics), '222');
    assert.equal(finalRow('\u0645 abc-27', metrics), '27');
    assert.equal(finalRow('a  b  c', metrics), 'c');
  });

  it('corrects a wrapped number and only corrects a Latin suffix at an interior plain-text line boundary', () => {
    for (const suffix of ['1/3', '\u0661\u0662\u066b\u0663\u0664', '\u06f1\u06f6', '18.3']) {
      const value = '\u05e2\u05d1\u05e8\u05d9\u05ea\n' + suffix;
      assert.equal(numberEndBeforeCaret({ value, caret: value.length }, false), value.length);
    }
    const value = '\u0645\u0631\u062d\u0628\u0627 caf\u00e9\nnext';
    const row = () => 'caf\u00e9';
    const caret = value.indexOf('\n');
    assert.equal(numberEndBeforeCaret({ value, caret, row, plaintext: true }, false), caret);
    assert.equal(numberEndBeforeCaret({ value, caret, row, plaintext: false }, false), undefined);
    assert.equal(numberEndBeforeCaret({ value: value.slice(0, caret), caret, row, plaintext: true }, false), undefined);
    const combined = '\u0645\u0631\u062d\u0628\u0627 e\u0301\nabc';
    assert.equal(numberEndBeforeCaret({ value: combined, caret: combined.indexOf('\n'), row, plaintext: true }, false), undefined);
  });
});
