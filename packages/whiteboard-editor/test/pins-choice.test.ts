import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pinsChoiceWord, setPinsHidden, usePinsChoice } from '../src/collab/pins-choice.ts';

describe('comment pins choice', () => {
  it('tells the Shell whether the pins show, and follows Show and Hide', () => {
    assert.equal(pinsChoiceWord(), 'shown');
    setPinsHidden(true);
    assert.equal(usePinsChoice.getState().hidden, true);
    assert.equal(pinsChoiceWord(), 'hidden');
    setPinsHidden(false);
    assert.equal(pinsChoiceWord(), 'shown');
  });
});
