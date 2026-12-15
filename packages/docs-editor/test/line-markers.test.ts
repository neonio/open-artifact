import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { linesOf, markerSaid, nextOnLine } from '../src/suggest/line-markers.ts';

describe('the marks beside lines with suggestions', () => {
  it('groups suggestions that start on one line', () => {
    const lines = linesOf(new Map([['b', 42], ['a', 40], ['c', 90]]));
    assert.deepEqual(lines, [{ top: 40, ids: ['a', 'b'] }, { top: 90, ids: ['c'] }]);
  });
  it('says how many', () => {
    assert.equal(markerSaid(1), '1 suggestion on this line');
    assert.equal(markerSaid(3), '3 suggestions here');
  });
  it('a press opens the next one on the line', () => {
    assert.equal(nextOnLine(['a', 'b'], null), 'a');
    assert.equal(nextOnLine(['a', 'b'], 'a'), 'b');
    assert.equal(nextOnLine(['a', 'b'], 'b'), 'a');
    assert.equal(nextOnLine(['a', 'b'], 'z'), 'a');
  });
});
