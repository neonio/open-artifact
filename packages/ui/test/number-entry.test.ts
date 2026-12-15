import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  characterIgnoredMessage,
  entryMessage,
  heldAtLimitMessage,
  isMinusKey,
  minusIgnoredMessage,
  notANumberMessage,
  NUMBER_ENTRY_WORDS,
  parseEntry,
  refusesCharacter,
  refusesMinus,
  settleEntry,
  startsWithMinus,
  stepEntry,
  stepTypedText,
  stepWithoutMinus,
  withinBounds,
  type NumberEntryWords,
} from '../src/number-entry.ts';

const opacity = { min: 0, max: 100 };
const offset = { min: -64, max: 64 };

describe('typing into a number field', () => {
  it('reads plain, signed, full-width and comma-decimal numbers', () => {
    assert.equal(parseEntry('42'), 42);
    assert.equal(parseEntry(' 2.5 '), 2.5);
    assert.equal(parseEntry('-7'), -7);
    assert.equal(parseEntry('−7'), -7);
    assert.equal(parseEntry('－１２'), -12);
    assert.equal(parseEntry('1,5', ','), 1.5);
    assert.equal(parseEntry('1,500'), 1500);
    assert.equal(parseEntry('.5'), 0.5);
    assert.equal(parseEntry('abc'), null);
    assert.equal(parseEntry(''), null);
    assert.equal(parseEntry('5-'), null);
  });

  it('refuses the minus sign only where the lowest value is zero or more', () => {
    assert.equal(refusesMinus(opacity), true);
    assert.equal(refusesMinus({ min: 1 }), true);
    assert.equal(refusesMinus(offset), false);
    assert.equal(refusesMinus({ max: 10 }), false);
    assert.equal(isMinusKey('-'), true);
    assert.equal(isMinusKey('−'), true);
    assert.equal(isMinusKey('－'), true);
    assert.equal(isMinusKey('ArrowDown'), false);
    assert.equal(isMinusKey('5'), false);
    assert.equal(startsWithMinus(' -5'), true);
    assert.equal(startsWithMinus('‎−5'), true);
    assert.equal(startsWithMinus('5'), false);
  });

  it('keeps a value inside the limits as typed', () => {
    assert.deepEqual(settleEntry('40', opacity), { value: 40, minusDropped: false, limit: null });
    assert.deepEqual(settleEntry('-20', offset), { value: -20, minusDropped: false, limit: null });
  });

  it('holds a value past a limit at that limit', () => {
    assert.deepEqual(settleEntry('250', opacity), { value: 100, minusDropped: false, limit: 'max' });
    assert.deepEqual(settleEntry('-90', offset), { value: -64, minusDropped: false, limit: 'min' });
    assert.deepEqual(settleEntry('0', { min: 1 }), { value: 1, minusDropped: false, limit: 'min' });
  });

  it('leaves out a refused minus sign, then holds the number inside the limits', () => {
    assert.deepEqual(settleEntry('-5', opacity), { value: 5, minusDropped: true, limit: null });
    assert.deepEqual(settleEntry('-500', opacity), { value: 100, minusDropped: true, limit: 'max' });
    assert.deepEqual(settleEntry('-0', opacity), { value: 0, minusDropped: true, limit: null });
  });

  it('has nothing to keep when the text is no number', () => {
    assert.equal(settleEntry('-', opacity), null);
  });

  it('steps from the number without a refused minus sign', () => {
    assert.equal(stepWithoutMinus('-5', 1, opacity), 6);
    assert.equal(stepWithoutMinus('-5', -1, opacity), 4);
    assert.equal(stepWithoutMinus('-0.2', 0.1, opacity), 0.3);
    assert.equal(stepWithoutMinus('-100', 10, opacity), 100);
    assert.equal(stepWithoutMinus('5', 1, opacity), null);
    assert.equal(stepWithoutMinus('-5', 1, offset), null);
  });
});

describe('stepping with the arrow keys', () => {
  it('steps from the shown number, held inside the limits, and says which limit stopped it', () => {
    assert.deepEqual(stepEntry('99', 1, opacity), { value: 100, minusDropped: false, limit: null });
    assert.deepEqual(stepEntry('100', 1, opacity), { value: 100, minusDropped: false, limit: 'max' });
    assert.deepEqual(stepEntry('0', -1, opacity), { value: 0, minusDropped: false, limit: 'min' });
    assert.deepEqual(stepEntry('-5', 1, opacity), { value: 6, minusDropped: true, limit: null });
    assert.deepEqual(stepEntry('0.1', 0.2, {}), { value: 0.3, minusDropped: false, limit: null });
    assert.equal(stepEntry('auto', 1, opacity), null);
  });

  it('holds a number inside the limits', () => {
    assert.equal(withinBounds(5, {}), 5);
    assert.equal(withinBounds(-1, opacity), 0);
    assert.equal(withinBounds(101, opacity), 100);
  });
});

describe('what a number field says, in the editor’s words', () => {
  const words: NumberEntryWords = {
    minusKey: (name) => `minus:${name ?? '-'}`,
    changed: (outcome, name, shown) => (outcome.limit || outcome.minusDropped ? `changed:${name ?? '-'}:${shown}` : null),
    notANumber: (name, unit) => `nan:${name ?? '-'}:${unit ?? '-'}`,
  };
  const context = { name: 'Opacity', shown: '100 %', unit: '%' };

  it('hands each kind of event to its own words', () => {
    assert.equal(entryMessage({ kind: 'minus-key' }, words, context), 'minus:Opacity');
    assert.equal(entryMessage({ kind: 'not-a-number' }, words, context), 'nan:Opacity:%');
    assert.equal(entryMessage({ kind: 'entry', outcome: { value: 100, minusDropped: false, limit: 'max' } }, words, context), 'changed:Opacity:100 %');
    assert.equal(entryMessage({ kind: 'entry', outcome: { value: 40, minusDropped: false, limit: null } }, words, context), null);
  });
});

describe('arrow-key steps as limits', () => {
  it('reports a dropped minus sign first, then the bound the step was held at', () => {
    assert.deepEqual(stepTypedText('-5', 1, opacity), { value: 6, limits: [{ reason: 'no-minus', limit: 0 }] });
    assert.deepEqual(stepTypedText('-100', 10, opacity), {
      value: 100,
      limits: [
        { reason: 'no-minus', limit: 0 },
        { reason: 'max', limit: 100 },
      ],
    });
    assert.deepEqual(stepTypedText('-0.2', -0.1, offset), { value: -0.3, limits: [] });
    assert.equal(stepTypedText('auto', 1, opacity), null);
  });
});

describe('the words every number field says', () => {
  it('says what was ignored, what a value was held at, and that text which is no number changed nothing', () => {
    assert.equal(minusIgnoredMessage('Blur'), 'Minus sign ignored. Blur doesn’t take negative numbers.');
    assert.equal(minusIgnoredMessage(), 'Minus sign ignored. This field doesn’t take negative numbers.');
    assert.equal(heldAtLimitMessage('max', '100 %', 'Opacity'), 'Changed to 100 %. Opacity can’t go higher.');
    assert.equal(heldAtLimitMessage('min', '1'), 'Changed to 1. This field can’t go lower.');
    assert.equal(notANumberMessage('Width', 'px'), 'Nothing changed. Width takes a number in px.');
    assert.equal(notANumberMessage(' '), 'Nothing changed. This field takes a number only.');
  });

  it('says the same through the event words', () => {
    const context = { name: 'Opacity', shown: '100 %', unit: '%' };
    assert.equal(entryMessage({ kind: 'minus-key' }, NUMBER_ENTRY_WORDS, context), 'Minus sign ignored. Opacity doesn’t take negative numbers.');
    assert.equal(
      entryMessage({ kind: 'entry', outcome: { value: 100, minusDropped: true, limit: 'max' } }, NUMBER_ENTRY_WORDS, context),
      'Minus sign ignored. Opacity doesn’t take negative numbers. Changed to 100 %. Opacity can’t go higher.',
    );
    assert.equal(entryMessage({ kind: 'not-a-number' }, NUMBER_ENTRY_WORDS, context), 'Nothing changed. Opacity takes a number in %.');
    assert.equal(entryMessage({ kind: 'entry', outcome: { value: 40, minusDropped: false, limit: null } }, NUMBER_ENTRY_WORDS, context), null);
  });

  it('takes the same minus signs as typed text, and no other dashes', () => {
    for (const sign of ['-', '−', '－', '‒', '–', '—', '﹣']) assert.ok(isMinusKey(sign), sign);
    assert.equal(isMinusKey('‐'), false);
    assert.equal(isMinusKey('―'), false);
  });
});

describe('characters a number field never takes', () => {
  it('are refused one at a time, and said by the field\u2019s name', () => {
    for (const key of ['q', '#', '!', '=', '\u4e00']) assert.ok(refusesCharacter(key, false), key);
    assert.equal(characterIgnoredMessage('Width'), 'Character ignored. Width takes only numbers.');
    assert.equal(characterIgnoredMessage(''), 'Character ignored. This field takes only numbers.');
  });

  it('leave digits, marks, signs, parentheses, spaces and keys that type nothing', () => {
    for (const key of ['7', '\u0663', '\uff17', '.', ',', '\uff0e', '\uff0c', '\u066b', '+', '-', '\u2212', '*', '/', '\u00d7', '\u00f7', '(', ')', ' ', '\u200e']) assert.equal(refusesCharacter(key, false), false, key);
    for (const key of ['Enter', 'ArrowUp', 'Tab', 'Backspace', 'F2']) assert.equal(refusesCharacter(key, false), false, key);
  });

  it('leave letters and percent to a field that takes a unit', () => {
    for (const key of ['p', 'X', '%']) {
      assert.equal(refusesCharacter(key, true), false, key);
      assert.equal(refusesCharacter(key, false), true, key);
    }
  });
});
