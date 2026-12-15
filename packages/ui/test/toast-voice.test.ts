/** The focus trail toasts read to tell whether the focus is still moving. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createFocusTrail, FOCUS_SETTLE_MS } from '../src/toast-voice.ts';

interface FakePopup {
  name: string;
  closed: boolean;
  contains(node: string): boolean;
}

const popup = (name: string, items: readonly string[]): FakePopup => ({ name, closed: false, contains: (node) => items.includes(node) });

describe('focus trail', () => {
  it('counts the focus as moving for a moment after it leaves a menu', () => {
    const menu = popup('menu', ['item']);
    const trail = createFocusTrail<FakePopup>((open) => open.closed);
    trail.land('item', menu, 0);
    assert.equal(trail.moving(10), false);
    assert.equal(trail.inPopup(), true);
    trail.land('button', null, 100);
    assert.equal(trail.moving(100 + FOCUS_SETTLE_MS - 1), true);
    assert.equal(trail.moving(100 + FOCUS_SETTLE_MS), false);
    assert.equal(trail.lastMove(), 100);
  });

  it('keeps moving while the focus goes on changing', () => {
    const trail = createFocusTrail<FakePopup>(() => false);
    trail.land('item', popup('menu', ['item']), 0);
    trail.land('a', null, 50);
    trail.land('b', null, 250);
    assert.equal(trail.moving(250 + FOCUS_SETTLE_MS - 1), true);
  });

  it('does not count focus moving within the same menu, or between plain controls', () => {
    const trail = createFocusTrail<FakePopup>(() => false);
    const menu = popup('menu', ['one', 'two']);
    trail.land('one', menu, 0);
    trail.land('two', menu, 500);
    assert.equal(trail.moving(501), false);
    const plain = createFocusTrail<FakePopup>(() => false);
    plain.land('a', null, 0);
    plain.land('b', null, 500);
    assert.equal(plain.moving(501), false);
  });

  it('counts a menu that is closing as moving until it is forgotten', () => {
    const menu = popup('menu', ['item']);
    const trail = createFocusTrail<FakePopup>((open) => open.closed);
    trail.land('item', menu, 0);
    menu.closed = true;
    assert.equal(trail.moving(5000), true);
    trail.settle();
    assert.equal(trail.inPopup(), false);
    assert.equal(trail.moving(5000), false);
  });
});
