import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inkGround } from '../src/layers/ink-ground.ts';

describe('what the text colour box shows its letter over', () => {
  it('puts a gray behind a pale ink or a deep one, and nothing behind the rest', () => {
    assert.equal(inkGround('#ffffff'), 'pale');
    assert.equal(inkGround('#fafaf0'), 'pale');
    assert.equal(inkGround('#000000'), 'deep');
    assert.equal(inkGround('#1d2a5a'), 'deep');
    assert.equal(inkGround('#d9480f'), 'plain');
  });
});
