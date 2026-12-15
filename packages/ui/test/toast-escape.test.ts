import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { escapeEndsInToast } from '../src/toast-escape.ts';

const press = (over: Partial<Parameters<typeof escapeEndsInToast>[0]>) => ({ key: 'Escape', composing: false, defaultPrevented: false, timeout: 0, focusInside: true, ...over });

describe('Escape in a toast', () => {
  it('ends there for a toast that stays until it is closed, with the focus in it', () => {
    assert.equal(escapeEndsInToast(press({})), true);
  });

  it('goes on for a toast that goes by itself, or with the focus elsewhere', () => {
    assert.equal(escapeEndsInToast(press({ timeout: 6000 })), false);
    assert.equal(escapeEndsInToast(press({ timeout: undefined })), false);
    assert.equal(escapeEndsInToast(press({ focusInside: false })), false);
  });

  it('leaves other keys, composing and a key already taken alone', () => {
    assert.equal(escapeEndsInToast(press({ key: 'Enter' })), false);
    assert.equal(escapeEndsInToast(press({ composing: true })), false);
    assert.equal(escapeEndsInToast(press({ defaultPrevented: true })), false);
  });
});
