import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ImageNode, SlideNode, TextNode } from '@openartifactsai/slides-core';
import { objectName, selectedObjectsWords } from '../src/lib/object-names.ts';

const text = (tag: TextNode['tag'], words: string): TextNode => ({ kind: 'text', tag, runs: words ? [{ text: words }] : [], style: {} });
const picture = (extra: Partial<ImageNode>): ImageNode => ({ kind: 'image', src: '/_blob/a', style: {}, ...extra });

describe('object names', () => {
  it('names text by its role and quotes its words', () => {
    assert.equal(objectName(text('h1', 'Q3   plan'), { index: 0, count: 3 }, false), 'Heading, “Q3 plan”, 1 of 3');
    assert.equal(objectName(text('p', ''), null, false), 'Text, Empty');
  });

  it('says whether a picture is described', () => {
    assert.equal(objectName(picture({}), { index: 1, count: 5 }, false), 'Image, no alt text, 2 of 5');
    assert.equal(objectName(picture({ alt: 'IMG_2041.jpg' }), null, false), 'Image, no alt text');
    assert.equal(objectName(picture({ alt: '', decorative: true }), null, false), 'Image, decorative');
    assert.equal(objectName(picture({ alt: 'A red barn' }), null, true), 'Image, “A red barn”, locked');
  });

  it('counts a group and leaves a spacer bare', () => {
    const group: SlideNode = { kind: 'box', group: true, style: {}, children: [text('p', 'One'), text('p', 'Two')] };
    assert.equal(objectName(group, null, false), 'Group, 2 objects, “One”');
    const spacer: SlideNode = { kind: 'box', style: { flex: '1' }, children: [] };
    assert.equal(objectName(spacer, { index: 0, count: 2 }, false), 'Spacer');
  });

  it('puts the count first when several are selected', () => {
    assert.equal(selectedObjectsWords(3, 'Text, “Hi”'), '3 objects selected; Text, “Hi”');
    assert.equal(selectedObjectsWords(1, 'Text, “Hi”'), 'Text, “Hi”');
  });
});
