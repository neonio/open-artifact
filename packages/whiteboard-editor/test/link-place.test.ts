/** Tests of what Copy link points at for a selection, and of the key that copies it. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BoardElement } from '@openartifactsai/whiteboard-core';
import { COPY_LINK_LABELS, linkPlaceOf } from '../src/lib/link-place.ts';
import { isCopyLinkShortcut, type KeyPress } from '../src/services/keyboard.ts';

const note = (id: string, groups?: string[]): BoardElement =>
  ({ type: 'note', id, x: 0, y: 0, w: 100, h: 100, color: 'yellow', text: '', tilt: 0, ...(groups ? { groups } : {}) }) as BoardElement;
const section = (id: string): BoardElement => ({ type: 'container', id, x: 0, y: 0, w: 400, h: 300, text: 'Ideas' }) as BoardElement;

const elements = [section('s1'), note('a'), note('b'), note('g1', ['grp']), note('g2', ['grp']), note('h1', ['other'])];

describe('linkPlaceOf', () => {
  it('links one item, one section, or one whole group', () => {
    assert.deepEqual(linkPlaceOf(elements, ['a']), { kind: 'item', id: 'a' });
    assert.deepEqual(linkPlaceOf(elements, ['s1']), { kind: 'section', id: 's1' });
    assert.deepEqual(linkPlaceOf(elements, ['g1', 'g2']), { kind: 'group', group: 'grp' });
  });

  it('has no link for several loose items or two groups', () => {
    assert.equal(linkPlaceOf(elements, ['a', 'b']), undefined);
    assert.equal(linkPlaceOf(elements, ['g1', 'g2', 'h1']), undefined);
    assert.equal(linkPlaceOf(elements, []), undefined);
  });

  it('names the row by what it links', () => {
    assert.equal(COPY_LINK_LABELS.group, 'Copy link to group');
    assert.equal(COPY_LINK_LABELS.section, 'Copy link to section');
  });
});

const press = (over: Partial<KeyPress>): KeyPress => ({ key: 'l', code: 'KeyL', metaKey: false, ctrlKey: false, altKey: true, shiftKey: false, ...over });

describe('isCopyLinkShortcut', () => {
  it('takes ⌥⌘L by the key under ⌘ on Apple platforms', () => {
    assert.equal(isCopyLinkShortcut(press({ metaKey: true, key: '¬' }), true), true);
    assert.equal(isCopyLinkShortcut(press({ metaKey: true, ctrlKey: true }), true), false);
    assert.equal(isCopyLinkShortcut(press({ metaKey: true, shiftKey: true }), true), false);
    assert.equal(isCopyLinkShortcut(press({ metaKey: true, altKey: false }), true), false);
  });

  it('takes Ctrl+Alt+L elsewhere', () => {
    assert.equal(isCopyLinkShortcut(press({ ctrlKey: true, key: 'L' }), false), true);
    assert.equal(isCopyLinkShortcut(press({ ctrlKey: true, key: 'k', code: 'KeyK' }), false), false);
  });
});
