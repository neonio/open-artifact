import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LIVE_MESSAGES } from '@openartifactsai/whiteboard-core';
import { SAVE_WAIT_OVERDUE_MS, SAVE_WAIT_WORDS, createSaveWait, shellSaved } from '../src/services/save-state.ts';

describe('the save badge the board reports to the Shell', () => {
  it('calls edits waiting out the debounce, or being written, saving', () => {
    assert.equal(shellSaved({ status: 'dirty', loadState: 'live', pending: 1 }), 'saving');
    assert.equal(shellSaved({ status: 'saving', loadState: 'live', pending: 1 }), 'saving');
    assert.equal(shellSaved({ status: 'ready', loadState: 'live', pending: 0 }), 'saved');
  });

  it('calls a failed save unsaved', () => {
    assert.equal(shellSaved({ status: 'error', loadState: 'live', pending: 2 }), 'unsaved');
  });

  it('says nothing for a board that could not load and has no edits waiting', () => {
    assert.equal(shellSaved({ status: 'error', loadState: 'failed', pending: 0 }), undefined);
    // Edits made on a saved copy that then failed to load are still unsaved.
    assert.equal(shellSaved({ status: 'error', loadState: 'failed', pending: 1 }), 'unsaved');
  });

  it('says nothing while loading', () => {
    assert.equal(shellSaved({ status: 'loading', loadState: 'loading', pending: 0 }), undefined);
  });
});

describe('edits kept on the page while they cannot be saved', () => {
  const outOfReach = { status: 'offline', message: LIVE_MESSAGES.unreachableNow } as const;
  const retrying = { status: 'saving', message: LIVE_MESSAGES.saving } as const;
  const saved = { status: 'ready', message: LIVE_MESSAGES.synced } as const;

  it('waits, saying why, while the store is out of reach and through the retry after it', () => {
    const wait = createSaveWait();
    const first = wait(outOfReach, true, 0);
    assert.deepEqual([first.waiting, first.why, first.overdue, first.overdueAt], [true, SAVE_WAIT_WORDS.unreachable, false, SAVE_WAIT_OVERDUE_MS]);
    assert.equal(shellSaved({ status: 'offline', loadState: 'live', pending: 1 }, first), 'waiting');
    const retry = wait(retrying, true, 1000);
    assert.equal(retry.waiting, false, 'a retry on its way says nothing more');
    assert.equal(retry.overdueAt, SAVE_WAIT_OVERDUE_MS, 'but keeps counting');
    assert.equal(wait(outOfReach, true, 2000).overdueAt, SAVE_WAIT_OVERDUE_MS);
    const done = wait(saved, true, 3000);
    assert.deepEqual([done.waiting, done.overdue, done.overdueAt], [false, false, undefined]);
  });

  it('calls the edits not saved once the store stays out of reach too long', () => {
    const wait = createSaveWait();
    wait(outOfReach, true, 0);
    const late = wait(outOfReach, true, SAVE_WAIT_OVERDUE_MS);
    assert.deepEqual([late.waiting, late.why, late.overdue], [false, undefined, true]);
    assert.equal(shellSaved({ status: 'offline', loadState: 'live', pending: 1 }, late), 'unsaved');
  });

  it('never runs out while the browser is offline, and says the connection is lost while a save waits', () => {
    const wait = createSaveWait();
    wait(outOfReach, false, 0);
    const still = wait(outOfReach, false, SAVE_WAIT_OVERDUE_MS * 2);
    assert.deepEqual([still.waiting, still.why, still.overdue], [true, SAVE_WAIT_WORDS.unreachable, false]);
    const sending = createSaveWait()(retrying, false, 0);
    assert.deepEqual([sending.waiting, sending.why], [true, SAVE_WAIT_WORDS.offline]);
  });

  it('does not wait for a busy store', () => {
    const busy = createSaveWait()({ status: 'offline', message: LIVE_MESSAGES.busy }, true, 0);
    assert.equal(busy.waiting, false);
  });
});
