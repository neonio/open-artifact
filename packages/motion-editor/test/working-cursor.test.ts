import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cursorOnCard, keptInView } from '../src/timeline/working-cursor.ts';

describe("the agent's pointer on the strip", () => {
  it('sits in the card padding, named when the card has room', () => {
    assert.deepEqual(cursorOnCard(100, 240), { left: 112, bare: false });
    assert.deepEqual(cursorOnCard(100, 60), { left: 112, bare: true });
    assert.deepEqual(cursorOnCard(100, 20), { left: 102, bare: true });
  });

  it('stays inside the part of the strip in view', () => {
    assert.equal(keptInView(40, 100, 500), 100);
    assert.equal(keptInView(600, 100, 500), 484);
    assert.equal(keptInView(250, 100, 500), 250);
  });
});
