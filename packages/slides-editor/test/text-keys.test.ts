import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isStrikeKey, listKey, sizesMatching, sizeChoices, stepFontSize, textAlignKey, textSizeKey } from '../src/lib/text-keys.ts';

const key = (k: string, extra: Partial<{ code: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({
  key: k,
  code: extra.code ?? '',
  metaKey: extra.metaKey ?? true,
  ctrlKey: extra.ctrlKey ?? false,
  shiftKey: extra.shiftKey ?? true,
  altKey: extra.altKey ?? false,
});

describe('text keys', () => {
  it('reads strikethrough, lists, sizes and alignment with Shift and ⌘', () => {
    assert.equal(isStrikeKey(key('X', { code: 'KeyX' }), true), true);
    assert.equal(isStrikeKey(key('x', { shiftKey: false }), true), false);
    assert.equal(listKey(key('&', { code: 'Digit7' }), true), 'ol');
    assert.equal(listKey(key('*', { code: 'Digit8' }), true), 'ul');
    assert.equal(textSizeKey(key('>', { code: 'Period' }), true), 1);
    assert.equal(textSizeKey(key('<', { code: 'Comma' }), true), -1);
    assert.equal(textAlignKey(key('E', { code: 'KeyE' }), true), 'center');
    assert.equal(textAlignKey(key('E', { code: 'KeyE', metaKey: false, ctrlKey: true }), false), 'center');
    assert.equal(textAlignKey(key('E', { code: 'KeyE', altKey: true }), true), null);
  });

  it('steps through the common sizes, a quarter at a time past them', () => {
    assert.equal(stepFontSize(24, 1), 28);
    assert.equal(stepFontSize(25, 1), 28);
    assert.equal(stepFontSize(24, -1), 20);
    assert.equal(stepFontSize(200, 1), 250);
    assert.equal(stepFontSize(250, -1), 200);
    assert.equal(stepFontSize(9, -1), 8);
    assert.equal(stepFontSize(400, 1), 400);
  });

  it('lists sizes, and those a typed number starts', () => {
    assert.deepEqual(sizeChoices([27]).slice(6, 9), [24, 27, 28]);
    assert.deepEqual(sizesMatching('3', [], 8, 40), [30, 31, 32, 33, 34, 35, 36, 37, 38, 39]);
    assert.deepEqual(sizesMatching('36px', [], 8, 100), [36]);
    assert.deepEqual(sizesMatching('abc', []), []);
  });
});
