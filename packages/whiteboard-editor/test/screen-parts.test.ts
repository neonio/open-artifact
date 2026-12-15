import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { screenParts } from '@openartifactsai/whiteboard-core';
import { partMovedMessage, partWayOf, screenPartDepth, screenPartName, screenPartRowName } from '../src/lib/screen-parts.ts';

const SCREEN =
  '<main><nav><a>Home</a><a>Settings</a></nav><div class="flex gap-4"><div class="border p-4"><h3>Account</h3><input placeholder="Email"><button>Save</button></div>' +
  '<div class="border p-4"><img><p>Some words here.</p><ul><li>One</li></ul><hr></div></div></main>';

describe('screen part names', () => {
  const screen = screenParts(SCREEN, 520)!;
  const find = (tag: string, first = ''): (typeof screen.every)[number] => screen.every.find((part) => part.tag === tag && (first === '' || part.first === first))!;

  it('names a part by its words, else by what it is', () => {
    assert.equal(screenPartName(find('button', 'Save')), 'Save');
    assert.equal(screenPartName(find('nav')), 'Menu');
    assert.equal(screenPartName(find('img')), 'Image');
    assert.equal(screenPartName(find('ul')), 'List');
    assert.equal(screenPartName(find('hr')), 'Line');
    assert.equal(screenPartName({ tag: 'section', first: '', holds: true }), 'Card');
    assert.equal(screenPartName({ tag: 'span', first: '', holds: false }), 'Block');
    assert.equal(screenPartName({ tag: 'progress', first: '', holds: false }), 'Progress bar');
  });

  it('cuts a long name with an ellipsis', () => {
    const long = screenPartName({ tag: 'h2', first: 'A heading that goes on and on well past forty characters', holds: false });
    assert.equal([...long].length, 40);
    assert.ok(long.endsWith('…'));
  });

  it('names a part inside another by the nearest one with words', () => {
    assert.equal(screenPartRowName(screen, find('button', 'Save')), 'Save, in \u2068Account\u2069');
    assert.equal(screenPartRowName(screen, find('img')), 'Image, in \u2068Some words here.\u2069');
    assert.equal(screenPartRowName(screen, find('nav')), 'Menu');
    assert.equal(screenPartDepth(screen, find('button', 'Save')), 1);
    assert.equal(screenPartDepth(screen, find('nav')), 0);
  });

  it('says which way a part moved', () => {
    assert.equal(partWayOf(-1, 0), 'left');
    assert.equal(partWayOf(0, 10), 'down');
    assert.equal(partMovedMessage('save', 'up'), '\u2068Save\u2069 moved up');
    assert.equal(partMovedMessage('Save', undefined), '\u2068Save\u2069 moved');
  });
});
