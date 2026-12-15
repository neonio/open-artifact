import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Node as PMNode } from 'prosemirror-model';
import { pictureHasDots } from '../src/dots/places.ts';
import { schema } from '../src/editor/schema.ts';

const picture = { type: 'media', attrs: { blob: 'blob/abc' } };
const text = (words: string) => ({ type: 'text', text: words });
const line = (...content: unknown[]) => ({ type: 'paragraph', content });

function pictureIn(...blocks: unknown[]): { doc: PMNode; pos: number } {
  const doc = schema.nodeFromJSON({ type: 'doc', content: blocks });
  let pos = -1;
  doc.descendants((node, at) => {
    if (pos < 0 && node.type === schema.nodes.media) pos = at;
  });
  return { doc, pos };
}

const dotted = (...blocks: unknown[]) => {
  const { doc, pos } = pictureIn(...blocks);
  return pictureHasDots(doc, pos);
};

describe('the dots beside a picture', () => {
  it('show beside a picture in a line of its own or after words', () => {
    assert.equal(dotted(line(picture)), true);
    assert.equal(dotted(line(text('See '), picture)), true);
  });

  it('do not show in a heading, a table, a quote or a panel', () => {
    assert.equal(dotted({ type: 'paragraph', attrs: { heading: 2 }, content: [picture] }), false);
    assert.equal(dotted({ type: 'blockquote', content: [line(text('\u2139\ufe0f '), picture)] }), false);
    assert.equal(dotted({ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'cell', content: [line(picture)] }] }] }), false);
  });

  it('do not show at the start of a list item, only further on', () => {
    const item = (...content: unknown[]) => ({ type: 'list', content: [{ type: 'listItem', content }] });
    assert.equal(dotted(item(line(picture))), false);
    assert.equal(dotted(item(line(text('One '), picture))), true);
    assert.equal(dotted(item(line(text('One')), line(picture))), true);
  });

  it('are not for anything but a picture', () => {
    const doc = schema.nodeFromJSON({ type: 'doc', content: [line(text('Words'))] });
    assert.equal(pictureHasDots(doc, 1), false);
  });
});
