/** Tests of ⇧⌘. and ⇧⌘, : which key steps which way, and the size each step lands on. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { steppedTextPx, textSizeKeyStep, type SizeKeyPress } from '../src/lib/text-size-step.ts';

const key = (over: Partial<SizeKeyPress>): SizeKeyPress => ({ key: '.', code: 'Period', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true, ...over });

describe('steppedTextPx', () => {
  it('goes to the next size in the list either way', () => {
    assert.equal(steppedTextPx(16, 1), 18);
    assert.equal(steppedTextPx(16, -1), 14);
    assert.equal(steppedTextPx(15, 1), 16);
    assert.equal(steppedTextPx(15, -1), 14);
    assert.equal(steppedTextPx(48, 1), 64);
  });

  it('grows and shrinks by a quarter past the last size, never below it', () => {
    assert.equal(steppedTextPx(200, 1), 250);
    assert.equal(steppedTextPx(250, -1), 200);
    assert.equal(steppedTextPx(210, -1), 200);
  });

  it('goes one pixel down below the first size and stops at the range ends', () => {
    assert.equal(steppedTextPx(10, -1), 9);
    assert.equal(steppedTextPx(8, -1), undefined);
    assert.equal(steppedTextPx(400, 1), undefined);
    assert.equal(steppedTextPx(380, 1), 400);
  });
});

describe('textSizeKeyStep', () => {
  it('reads ⇧⌘. as bigger and ⇧⌘, as smaller on a Mac', () => {
    assert.equal(textSizeKeyStep(key({ key: '>', keyCode: 190 }), true), 1);
    assert.equal(textSizeKeyStep(key({ key: '<', code: 'Comma', keyCode: 188 }), true), -1);
    assert.equal(textSizeKeyStep(key({ key: '.' }), true), 1);
    assert.equal(textSizeKeyStep(key({ key: '>' }), true), 1);
  });

  it('wants Ctrl elsewhere, and ⇧ without ⌥', () => {
    assert.equal(textSizeKeyStep(key({ metaKey: false, ctrlKey: true, key: '>', keyCode: 190 }), false), 1);
    assert.equal(textSizeKeyStep(key({ key: '>', keyCode: 190 }), false), undefined);
    assert.equal(textSizeKeyStep(key({ shiftKey: false, keyCode: 190 }), true), undefined);
    assert.equal(textSizeKeyStep(key({ altKey: true, keyCode: 190 }), true), undefined);
  });

  it('leaves keys that only make . or , on some layouts alone', () => {
    assert.equal(textSizeKeyStep(key({ key: ':', code: 'Period', keyCode: 190 }), true), undefined);
    assert.equal(textSizeKeyStep(key({ key: '.', code: 'Slash' }), true), undefined);
    assert.equal(textSizeKeyStep(key({ key: '>', code: 'IntlBackslash', keyCode: 226 }), true), undefined);
    assert.equal(textSizeKeyStep(key({ key: '>', code: 'Backquote', keyCode: 192 }), true), undefined);
  });
});
