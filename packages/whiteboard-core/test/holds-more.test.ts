import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { holdsMoreThanShown, MAX_BOARD_ELEMENTS, parseBoardContent } from '../src/index.ts';

const notes = (count: number): unknown[] =>
  Array.from({ length: count }, (_, n) => ({ type: 'note', id: `n${n.toString(16).padStart(6, '0')}`, x: n, y: 0, w: 100, h: 100, color: 'yellow', text: '' }));

describe('a board holding more items than it shows', () => {
  it('is noticed only when the cap left valid items out', () => {
    const full = { elements: notes(MAX_BOARD_ELEMENTS + 2) };
    assert.equal(holdsMoreThanShown(full, parseBoardContent(full)), true);
    const fits = { elements: notes(10) };
    assert.equal(holdsMoreThanShown(fits, parseBoardContent(fits)), false);
    const broken = { elements: [...notes(MAX_BOARD_ELEMENTS), { type: 'nonsense' }] };
    assert.equal(holdsMoreThanShown(broken, parseBoardContent(broken)), false);
  });
});
