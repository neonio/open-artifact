import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateNumberInput, looksLikeArithmetic } from '../src/numbers.ts';
import { COMMITTED_FIELD_ATTRIBUTE, commaIsDecimal, keepsFieldCommitted, plainDigits, readFieldNumber, settleTypedText, stepTypedText } from '../src/number-entry.ts';

describe('arithmetic typed into a number field', () => {
  it('works out times and divide signs, every minus sign and full-width digits', () => {
    assert.deepEqual(evaluateNumberInput('12\u00d74'), { value: 48 });
    assert.deepEqual(evaluateNumberInput('100\u00f74'), { value: 25 });
    assert.deepEqual(evaluateNumberInput('(2+3)\u00d72px'), { value: 10, unit: 'px' });
    assert.deepEqual(evaluateNumberInput('10\u22124'), { value: 6 });
    assert.deepEqual(evaluateNumberInput('\uff11\uff12\uff0b\uff14'), { value: 16 });
    assert.deepEqual(evaluateNumberInput('-5+10'), { value: 5 });
  });

  it('reads digits and decimal points of other scripts, and every minus and plus sign', () => {
    assert.deepEqual(evaluateNumberInput('\u0661\u0662+\u0663'), { value: 15 });
    assert.deepEqual(evaluateNumberInput('\u06f1\u06f2\u066b\u06f5'), { value: 12.5 });
    assert.deepEqual(evaluateNumberInput('\uff11\uff0e\uff15px'), { value: 1.5, unit: 'px' });
    for (const minus of ['\u2212', '\uff0d', '\u2012', '\u2013', '\u2014', '\ufe63']) assert.deepEqual(evaluateNumberInput(`10${minus}4`), { value: 6 }, minus);
    for (const plus of ['\uff0b', '\ufe62']) assert.deepEqual(evaluateNumberInput(`10${plus}4`), { value: 14 }, plus);
    assert.deepEqual(evaluateNumberInput('1\u200b2'), { value: 12 });
  });

  it('takes no other look-alike characters for digits or signs', () => {
    for (const text of ['2\uff0a3', '2\u00b2', '\u00bd', '2\u2044' + '3']) assert.equal(evaluateNumberInput(text), null, text);
    assert.equal(plainDigits('\u0660\u0669\u06f0\u06f9\uff10\uff19\u066b\uff0e'), '09090' + '9..');
    assert.equal(plainDigits('\u00b2\uff0a\uff0d'), '\u00b2\uff0a\uff0d');
  });

  it('drops float noise from a result', () => {
    assert.deepEqual(evaluateNumberInput('0.1+0.2'), { value: 0.3 });
    assert.deepEqual(evaluateNumberInput('100/3'), { value: 33.333 });
    assert.deepEqual(evaluateNumberInput('1/8'), { value: 0.125 });
  });

  it('reads arithmetic that does not work out as no number, not as its first number', () => {
    for (const text of ['12+', '12\u00d7', '(4+2', '4++', '3\u00f70']) assert.equal(evaluateNumberInput(text), null, text);
  });

  it('turns down text with too many parts', () => {
    assert.equal(evaluateNumberInput(Array.from({ length: 33 }, () => '1').join('+')), null);
    assert.deepEqual(evaluateNumberInput(Array.from({ length: 32 }, () => '1').join('+')), { value: 32 });
  });

  it('knows arithmetic from a plain or negative number', () => {
    assert.equal(looksLikeArithmetic('12+4'), true);
    assert.equal(looksLikeArithmetic('(2)\u00d73'), true);
    assert.equal(looksLikeArithmetic('1,5\u22122'), true);
    assert.equal(looksLikeArithmetic('-12'), false);
    assert.equal(looksLikeArithmetic('12px'), false);
  });

  it('takes a comma as a decimal point, or as no number in a field that refuses it', () => {
    assert.deepEqual(evaluateNumberInput('1,5'), { value: 1.5 });
    assert.deepEqual(evaluateNumberInput('1,5+1'), { value: 2.5 });
    assert.equal(evaluateNumberInput('1,5', 'refuse'), null);
    assert.equal(evaluateNumberInput('1,250', 'refuse'), null);
    assert.deepEqual(evaluateNumberInput('1.5', 'refuse'), { value: 1.5 });
  });
});

describe('a comma in a narrow number field', () => {
  it('is a decimal point when both bounds lie within a thousand either way', () => {
    assert.equal(commaIsDecimal('1,5', { min: 0, max: 100 }), true);
    assert.equal(commaIsDecimal('1,5', { min: -999, max: 999 }), true);
    assert.equal(readFieldNumber('1,5', { min: 0, max: 100 }), 1.5);
    assert.equal(readFieldNumber('1.5', { min: 0, max: 100 }), 1.5);
    assert.deepEqual(settleTypedText('1,5', { min: 0, max: 10 }), { value: 1.5, limits: [] });
    assert.deepEqual(stepTypedText('1,5', 1, { min: 0, max: 10 }), { value: 2.5, limits: [] });
  });

  it('is no decimal point in a wide or open field, or where it groups thousands', () => {
    assert.equal(commaIsDecimal('1,5', { min: 0 }), false);
    assert.equal(commaIsDecimal('1,5', { min: 0, max: 1000 }), false);
    assert.equal(commaIsDecimal('1,5', { min: -1000, max: 10 }), false);
    assert.equal(commaIsDecimal('1,250', { min: 0, max: 100 }), false);
    assert.equal(readFieldNumber('1,5', { min: 0 }), null);
    assert.equal(readFieldNumber('1,250', { min: 0, max: 100 }), 1250);
  });

  it('leaves a field that writes commas for decimals to read them its own way', () => {
    assert.equal(readFieldNumber('1,5', { min: 0, max: 10 }, ','), 1.5);
    assert.equal(readFieldNumber('1.5', { min: 0, max: 10 }, ','), null);
  });
});

describe('a committed number field', () => {
  it('stays committed through modifier keys and shortcuts, not through typing', () => {
    assert.equal(COMMITTED_FIELD_ATTRIBUTE, 'data-ui-committed');
    assert.equal(keepsFieldCommitted({ key: 'z', metaKey: true, ctrlKey: false }), true);
    assert.equal(keepsFieldCommitted({ key: 'y', metaKey: false, ctrlKey: true }), true);
    assert.equal(keepsFieldCommitted({ key: 'Shift', metaKey: false, ctrlKey: false }), true);
    assert.equal(keepsFieldCommitted({ key: 'Alt', metaKey: false, ctrlKey: false }), true);
    assert.equal(keepsFieldCommitted({ key: '5', metaKey: false, ctrlKey: false }), false);
    assert.equal(keepsFieldCommitted({ key: 'ArrowUp', metaKey: false, ctrlKey: false }), false);
  });
});
