/**
 * Tests of the tool in hand around comment mode: the annotation tools take the
 * board tools' place, and leaving comment mode gives back the tool that was in
 * hand, unless another was picked meanwhile.
 */

import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { useTool } from '../src/state/tool.ts';

describe('the tool in hand around comment mode', () => {
  afterEach(() => {
    useTool.getState().setCommentMode(false);
    useTool.getState().pick({ tool: 'select' });
  });

  it('gives back the tool that was in hand', () => {
    useTool.getState().pick({ tool: 'hand' });
    useTool.getState().setCommentMode(true);
    assert.equal(useTool.getState().commentMode, true);
    assert.equal(useTool.getState().tool, 'select');
    useTool.getState().setCommentMode(false);
    assert.equal(useTool.getState().commentMode, false);
    assert.equal(useTool.getState().tool, 'hand');
  });

  it('keeps a tool picked to leave comment mode', () => {
    useTool.getState().pick({ tool: 'hand' });
    useTool.getState().setCommentMode(true);
    useTool.getState().pick({ tool: 'note' });
    assert.equal(useTool.getState().commentMode, false);
    assert.equal(useTool.getState().tool, 'note');
    // Comment mode again and out: the note tool, not the hand.
    useTool.getState().setCommentMode(true);
    useTool.getState().setCommentMode(false);
    assert.equal(useTool.getState().tool, 'note');
  });

  it('does nothing when asked for the mode it is in', () => {
    useTool.getState().pick({ tool: 'hand' });
    useTool.getState().setCommentMode(false);
    assert.equal(useTool.getState().tool, 'hand');
  });
});
