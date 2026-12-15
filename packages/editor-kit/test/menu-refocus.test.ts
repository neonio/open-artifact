import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { rowToRefocus } from '../src/menu-refocus.ts';

interface FakeRow {
  name: string;
}

/** A menu that answers the two selectors the helper asks. */
function menuOf(checked: FakeRow | null, first: FakeRow | null): Pick<ParentNode, 'querySelector'> {
  const rows: Record<string, FakeRow | null> = {
    '[role^="menuitem"][aria-checked="true"]': checked,
    '[role^="menuitem"]': first,
  };
  return { querySelector: ((selector: string) => rows[selector] ?? null) as ParentNode['querySelector'] };
}

describe('the focus going back into a redrawn menu', () => {
  it('goes to the checked row, else the first', () => {
    const checked = { name: 'checked' };
    const first = { name: 'first' };
    assert.equal(rowToRefocus(menuOf(checked, first)), checked);
    assert.equal(rowToRefocus(menuOf(null, first)), first);
    assert.equal(rowToRefocus(menuOf(null, null)), null);
  });
});
