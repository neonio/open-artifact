import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { focusOrder } from '../src/transport/keep-focus.ts';

describe('focus kept when the toolbar moves', () => {
  it('looks for the control under either of its names, then More, then Play', () => {
    assert.deepEqual(focusOrder('Mute'), ['Mute', 'Unmute', 'More', 'Play', 'Pause']);
    assert.deepEqual(focusOrder('Loop'), ['Loop', 'More', 'Play', 'Pause']);
    assert.deepEqual(focusOrder(null), ['More', 'Play', 'Pause']);
  });
});
