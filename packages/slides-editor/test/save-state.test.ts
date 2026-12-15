import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ArtifactError } from '@openartifactsai/runtime';
import { autoRetry, saveProblem, shellSaved } from '../src/services/save-state.ts';

describe('the save badge the deck reports to the Shell', () => {
  it('calls edits waiting out the debounce, or being written, saving', () => {
    assert.equal(shellSaved('dirty'), 'saving');
    assert.equal(shellSaved('saving'), 'saving');
    assert.equal(shellSaved('saved'), 'saved');
  });

  it('calls a save that failed and is retried reconnecting, never unsaved', () => {
    assert.equal(shellSaved('offline'), 'reconnecting');
  });

  it('distinguishes retryable errors from refused writes', () => {
    for (const [error, reason] of [
      [new ArtifactError('invalid', 'Rejected'), 'invalid'],
      [new ArtifactError('not_granted', 'No access'), 'denied'],
      [new ArtifactError('conflict', 'Too late'), 'conflict'],
      [new Error('HTTP 429'), 'rate'],
      [new TypeError('Failed to fetch'), 'offline'],
      [new Error('HTTP 413'), 'invalid'],
      [new Error('HTTP 403'), 'denied'],
    ] as const) {
      assert.equal(saveProblem(error), reason);
      const retry = reason !== 'invalid' && reason !== 'denied';
      assert.equal(autoRetry(reason), retry);
      assert.equal(shellSaved('offline', reason), retry ? 'reconnecting' : 'unsaved');
    }
  });

  it('calls a deck that cannot be written read-only', () => {
    assert.equal(shellSaved('readonly'), 'readonly');
  });
});
