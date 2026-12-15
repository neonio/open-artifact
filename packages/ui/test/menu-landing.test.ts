/** A menu that starts with a group of choices opens on the checked one. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkedChoiceAfter, type MenuRowLike } from '../src/menu-landing.ts';

const groupA = { name: 'a' };
const groupB = { name: 'b' };

function row(role: string, group: object | null, attrs: Record<string, string> = {}): MenuRowLike {
  return { getAttribute: (name) => (name === 'role' ? role : (attrs[name] ?? null)), closest: () => group };
}

describe('checkedChoiceAfter', () => {
  it('finds the checked choice of the group the menu starts with', () => {
    const rows = [row('menuitemradio', groupA), row('menuitemradio', groupA, { 'aria-checked': 'true' }), row('menuitem', null)];
    assert.equal(checkedChoiceAfter(rows[0]!, rows), rows[1]);
  });

  it('skips a first row that is off', () => {
    const rows = [row('menuitem', null, { 'aria-disabled': 'true' }), row('menuitemradio', groupA), row('menuitemradio', groupA, { 'aria-checked': 'true' })];
    assert.equal(checkedChoiceAfter(rows[1]!, rows), rows[2]);
  });

  it('stays put when the menu does not start with choices, the checked one is off, or sits in another group', () => {
    const plain = [row('menuitem', null), row('menuitemradio', groupA, { 'aria-checked': 'true' })];
    assert.equal(checkedChoiceAfter(plain[0]!, plain), null);
    const off = [row('menuitemradio', groupA), row('menuitemradio', groupA, { 'aria-checked': 'true', 'aria-disabled': 'true' })];
    assert.equal(checkedChoiceAfter(off[0]!, off), null);
    const other = [row('menuitemradio', groupA), row('menuitemradio', groupB, { 'aria-checked': 'true' })];
    assert.equal(checkedChoiceAfter(other[0]!, other), null);
  });
});
