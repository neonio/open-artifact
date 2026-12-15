import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type BoardElement, type ShapeElement, type StickerElement, type TextElement } from '@openartifactsai/whiteboard-core';
import { cellDetails, colorKey, itemDetails } from '../src/lib/color-key.ts';

const box = (id: string, color: ShapeElement['color'], x = 0, y = 160): ShapeElement =>
  ({ type: 'shape', id, x, y, color, kind: 'rect', w: 200, h: 120, text: 'Order' });
const words = (id: string, text: string, x = 0, y = 0): TextElement =>
  ({ type: 'text', id, x, y, color: 'ink', text, size: 'body' });

describe('spoken explanations of board colors', () => {
  it('takes the meaning from a written key, skips conflicts and avoids repeating item text', () => {
    const guide = words('guide', 'Green = Ready; blue box means Review. Peach: Wait, Purple: Next');
    const items = [guide, box('g', 'green'), box('b', 'blue'), box('p', 'peach'), { ...box('n', 'purple'), text: 'Next job' }];
    assert.equal(itemDetails(items, 'g'), 'Color key: Ready');
    assert.equal(itemDetails(items, 'b'), 'Color key: Review');
    assert.equal(itemDetails(items, 'p'), 'Color key: Wait');
    assert.equal(itemDetails(items, 'n'), '');
    assert.equal(itemDetails([...items, words('clash', 'green = done')], 'g'), '');
    assert.equal(itemDetails([words('notKey', 'Green: A chapter'), box('g', 'green')], 'g'), '');
    assert.equal(colorKey(items), colorKey(items));
  });

  it('associates adjacent words with aligned swatches, without guessing a meaning from unrelated shapes', () => {
    const sample = (color: ShapeElement['color'], y: number) => ({ ...box(String(color), color, 0, y), text: '', w: 18, h: 18 });
    const keys = [sample('blue', 12), words('caption', 'Planned', 24, 10), sample('green', 42), words('caption2', 'Done', 24, 40)];
    const items: BoardElement[] = [...keys, box('b', 'blue'), box('g', 'green'), box('y', 'yellow')];
    assert.equal(itemDetails(items, 'b'), 'Color key: Planned');
    assert.equal(itemDetails(items, 'g'), 'Color key: Done');
    assert.equal(itemDetails(items, 'y'), '');
    assert.equal(itemDetails(items, 'blue'), '');
    assert.equal(itemDetails([...items, sample('blue', 72)], 'b'), '');
    const moved = items.map(item => item.id === 'caption' ? words(item.id, 'Planned', 300, 10) : item);
    assert.equal(itemDetails(moved, 'b'), '');
  });

  it('recognizes a short row of colored labels only if repeated on larger blocks, without connectors', () => {
    const decision = { ...box('a', 'pink', 0, 0), w: 100, h: 32, text: 'Decision' };
    const step = { ...box('b', 'green', 115, 0), w: 100, h: 32, text: 'Action' };
    const blocks = [decision, step, box('p', 'pink')];
    assert.equal(itemDetails(blocks, 'p'), '');
    const items = [...blocks, box('g', 'green')];
    assert.equal(itemDetails(items, 'p'), 'Color key: Decision');
    assert.equal(itemDetails([...items, { type: 'arrow', id: 'ar', from: 'a', to: 'b', dash: false, color: 'ink', head: 'end' }], 'p'), '');
  });

  it('keeps distant swatches distinct and rejects keys mixed with other shapes of the same height', () => {
    const legend: BoardElement[] = [];
    for (let i = 0; i < 250; i++) {
      const y = i * 130;
      legend.push({ ...box('s' + i, 'green', 0, y), w: 20, h: 20, text: '' }, words('t' + i, 'Shipped', 24, y));
    }
    const items = [...legend, box('parcel', 'green')];
    assert.equal(itemDetails(items, 'parcel'), 'Color key: Shipped');
    const signal = { ...box('signal', 'blue'), y: -100, h: 20, w: 90 };
    assert.equal(itemDetails([...items, signal], 'parcel'), '');
  });

  it('counts face stickers by cell and names the fill once without disclosing who voted', () => {
    const vote = (id: string): StickerElement => ({ type: 'sticker', id, x: 120, y: 72, w: 36, h: 36, glyph: 'V', art: 'face', authorId: id, cell: ['t', 'row', 'col'] });
    const entries: BoardElement[] = [words('legend', 'blue = Waiting'), vote('a'), vote('b'), { ...vote('c'), art: 'check' }];
    const key = colorKey(entries);
    assert.equal(cellDetails(key, 't', 'row', 'col', 'Check', 'blue'), 'Color key: Waiting. 2 face stickers');
    assert.equal(cellDetails(key, 't', 'row', 'col', 'Waiting', 'blue'), '2 face stickers');
    assert.equal(cellDetails(key, 't', 'row', 'elsewhere', 'Check'), '');
  });
});
