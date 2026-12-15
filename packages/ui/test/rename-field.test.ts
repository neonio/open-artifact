import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renameOutcome } from '../src/rename-field.ts';

describe('a name typed over in place', () => {
  it('is kept when the field is left, and goes on being typed when the window is', () => {
    assert.equal(renameOutcome({ kind: 'blur', withWindow: false }, false), 'keep');
    assert.equal(renameOutcome({ kind: 'blur', withWindow: true }, false), 'typing');
  });

  it('goes on when the window comes back with the focus in the field, and is kept when the focus came back elsewhere', () => {
    assert.equal(renameOutcome({ kind: 'window-focus', fieldHasFocus: true }, true), 'typing');
    assert.equal(renameOutcome({ kind: 'window-focus', fieldHasFocus: false }, true), 'keep');
    assert.equal(renameOutcome({ kind: 'window-focus', fieldHasFocus: false }, false), 'typing');
  });

  it('is kept when the page is left, or the field goes away while the window was away', () => {
    assert.equal(renameOutcome({ kind: 'page-hide' }, false), 'keep');
    assert.equal(renameOutcome({ kind: 'unmount' }, true), 'keep');
    assert.equal(renameOutcome({ kind: 'unmount' }, false), 'typing');
  });

  it('is dropped for a name changed elsewhere while the window is in the background', () => {
    assert.equal(renameOutcome({ kind: 'renamed-elsewhere', windowHasFocus: false }, true), 'drop');
    assert.equal(renameOutcome({ kind: 'renamed-elsewhere', windowHasFocus: true }, false), 'typing');
  });
});
