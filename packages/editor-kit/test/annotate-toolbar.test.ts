/**
 * The annotation toolbar's rules: how it folds on a narrow surface, where keyboard focus goes in it, and which keys it
 * leaves to an input method.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chooseLayout, nearestControl, nextControl, relativeSide } from '../src/annotate/toolbar-layout.ts';
import { f6EntersToolbar, routeToolbarKey, type ToolbarKey } from '../src/annotate/toolbar-keys.ts';

describe('the toolbar’s layout and focus rules', () => {
  it('folds the tools, then the colour and width, as the room shrinks', () => {
    assert.equal(chooseLayout(0, 0, 300), 'full', 'not measured yet: shown full, to be measured');
    assert.equal(chooseLayout(420, 0, 500), 'full');
    assert.equal(chooseLayout(420, 0, 400), 'compact');
    assert.equal(chooseLayout(420, 330, 400), 'compact');
    assert.equal(chooseLayout(420, 330, 300), 'minimal');
    assert.equal(chooseLayout(420, 330, 300, false), 'compact');
  });

  it('steps and wraps with the arrows, mirrored, and jumps with Home and End', () => {
    assert.equal(nextControl('ArrowRight', 2, 5, 1), 3);
    assert.equal(nextControl('ArrowRight', 4, 5, 1), 0);
    assert.equal(nextControl('ArrowLeft', 0, 5, -1), 4);
    assert.equal(nextControl('Home', 3, 5, 1), 0);
    assert.equal(nextControl('End', 0, 5, 1), 4);
    assert.equal(nextControl('ArrowRight', 2, 5, 1, true), 2, 'resting on the toolbar: the heir');
    assert.equal(nextControl('Enter', 2, 5, 1), null);
  });

  it('hands focus to the nearest control left when the focused one goes', () => {
    const before = ['pick', 'pen', 'shapes', 'text', 'color', 'width', 'undo', 'redo', 'clear', 'write', 'close'];
    const after = ['pick', 'pen', 'shapes', 'text', 'close'];
    assert.equal(nearestControl(before, 'undo', after), 'close');
    assert.equal(nearestControl(before, 'pen', ['pick', 'shapes', 'text']), 'shapes');
    assert.equal(nearestControl(['a', 'b', 'c'], 'c', ['a']), 'a');
    assert.equal(relativeSide(before, 'undo', 'close'), -1);
    assert.equal(relativeSide(before, 'undo', 'text'), 1);
  });
});

describe('the toolbar’s keys while an input method composes', () => {
  const press = (key: string, more: Partial<ToolbarKey> = {}): ToolbarKey => ({ key, code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false, ...more });
  const composing = [{ isComposing: true }, { keyCode: 229 }, { isComposing: true, keyCode: 229 }];

  it('picks no tool, undoes nothing, does not leave, and moves and deletes nothing', () => {
    for (const how of composing) {
      for (const key of ['p', 'r', 'v', 'z', 'F6', 'ArrowRight', 'Home', 'Delete', 'Backspace', 'Enter', 'Escape']) {
        assert.equal(routeToolbarKey(press(key, how), false), 'composing', `${key} ${JSON.stringify(how)}`);
      }
      assert.equal(routeToolbarKey(press('z', { ...how, metaKey: true }), true), 'composing', 'undo');
    }
  });

  it('acts on the same keys when nothing is composing', () => {
    assert.equal(routeToolbarKey(press('p'), false), 'letter');
    assert.equal(routeToolbarKey(press('z', { metaKey: true }), true), 'letter');
    assert.equal(routeToolbarKey(press('F6'), false), 'leave');
    assert.equal(routeToolbarKey(press('ArrowRight'), false), 'controls');
    assert.equal(routeToolbarKey(press('Delete'), false), 'controls');
    assert.equal(routeToolbarKey(press('p', { altKey: true }), false), 'controls');
  });

  it('F6 on the page reaches the toolbar only when nothing composes and the editor left it alone', () => {
    assert.equal(f6EntersToolbar(press('F6')), true);
    for (const how of composing) assert.equal(f6EntersToolbar(press('F6', how)), false, JSON.stringify(how));
    assert.equal(f6EntersToolbar(press('F6', { defaultPrevented: true })), false);
    assert.equal(f6EntersToolbar(press('F6', { ctrlKey: true })), false);
    assert.equal(f6EntersToolbar(press('F5')), false);
  });
});
