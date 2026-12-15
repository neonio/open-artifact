import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { TEXT_LINE_HEIGHT, textStyleForSize, type BoardContent, type BoardElement, type TextElement } from '../src/schema.ts';
import { createFontFitContent, wrappedTextLines } from '../src/text/fit.ts';
import { questionForAnswer } from '../src/text/placeholder.ts';
import { setTextMeasurer } from '../src/text/measure.ts';

const height = textStyleForSize('body').px * TEXT_LINE_HEIGHT;
const prompt: TextElement = { type: 'text', id: 'q', x: 10, y: 10, text: 'One two three four', size: 'body', color: 'ink', wrap: 112, groups: ['form'] };
const short: TextElement = { ...prompt, text: 'One' };
const answer: TextElement = { ...prompt, id: 'a', y: 10 + Math.round(height), text: '', placeholder: 'Name' };
const form: BoardContent = { elements: [prompt, answer] };
const y = (board: BoardContent, id = 'a') => (board.elements.find(item => item.id === id) as TextElement).y;

describe('fitting answer lines to the fonts on this device', () => {
  before(() => setTextMeasurer(text => [...text].length * 9));
  after(() => setTextMeasurer());

  it('counts wrapping, explicit breaks and joined accents without editing the text', () => {
    assert.equal(wrappedTextLines(prompt), 2);
    assert.equal(wrappedTextLines({ ...short, text: 'One\nTwo\nThree' }), 3);
    assert.equal(wrappedTextLines({ ...short, text: 'abcde\u0301fg', wrap: 30 }), 3);
    assert.equal(wrappedTextLines({ ...short, text: '\u767d\u677f\u8868\u5355\u6d4b\u8bd5', wrap: 29 }), 2);
  });

  it('does not let a question run into the answer and reuses the adjusted line', () => {
    const fit = createFontFitContent();
    const first = fit(form);
    assert.equal(y(first), answer.y + Math.ceil(height));
    assert.equal(fit(form), first);
    assert.equal(fit({ ...form }).elements[1], first.elements[1]);
    assert.equal(y(fit({ elements: first.elements })), y(first), 'does not grow twice after a save');
    assert.equal(y(form), answer.y);
    assert.equal(questionForAnswer(answer, first.elements), prompt);
  });

  it('respects manual positions, changes of prompt and neighboring answer lines', () => {
    const fit = createFontFitContent();
    fit(form);
    assert.equal(fit({ ...form }, true).elements[1], answer);
    assert.equal(y(fit({ ...form })), answer.y);
    const longer = { ...prompt, text: 'A\nB\nC' };
    assert.equal(y(fit({ elements: [longer, answer] })), answer.y + Math.ceil(2 * height));
    const following = { ...answer, id: 'b', y: answer.y + height };
    assert.equal(questionForAnswer(following, [prompt, answer, following]), undefined);
    assert.equal(createFontFitContent()({ elements: [short, answer] }).elements[1], answer);
  });

  it('moves subsequent rows in the same group only as far as needed', () => {
    const second = { ...short, id: 'q2', y: answer.y + Math.round(height * 2.2) };
    const secondField = { ...answer, id: 'a2', y: second.y + Math.round(height) };
    const far = { ...short, id: 'away', x: 500 };
    const wideGap = { ...second, y: second.y + 200 };
    const fit = createFontFitContent();
    const tight = fit({ elements: [...form.elements, second, secondField, far] });
    assert.equal(y(tight, 'q2'), second.y + Math.ceil(height));
    assert.equal(y(tight, 'a2'), secondField.y + Math.ceil(height));
    assert.equal(y(tight, 'away'), far.y);
    assert.equal(y(fit({ elements: [...form.elements, wideGap] }), 'q2'), wideGap.y);
  });

  it('does not push locked or rotated fields, across page boundaries or into an obstacle', () => {
    const fit = createFontFitContent();
    for (const change of [{ locked: true as const }, { turn: 30 }, { groups: ['elsewhere'] }]) {
      assert.equal(y(fit({ elements: [prompt, { ...answer, ...change }] })), answer.y);
    }
    assert.equal(y(fit({ ...form, paged: { q: 'p2' } })), answer.y);
    const stop: BoardElement = { type: 'shape', kind: 'rect', id: 'fixed', x: 10, w: 90, h: 90, y: answer.y + Math.ceil(height) + 2, text: '', color: 'white' };
    assert.equal(y(fit({ elements: [...form.elements, stop] })), answer.y);
    assert.equal(y(fit({ elements: [...form.elements, stop], paged: { fixed: 'p2' } })), answer.y + Math.ceil(height));
  });
});
