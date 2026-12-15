import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeSlideFiles as merge, mintedId } from '../src/index.ts';

const slide = (content: string): string => `<section id="slide">${content}</section>`;
const chunk = (id: string, text: string): string => `<p id="${id}">${text}</p>`;

describe('concurrent slide files', () => {
  it('keeps both changes to any two of twelve adjacent elements, with and without ids', () => {
    for (const keyed of [false, true]) {
      const parts = Array.from({ length: 12 }, (_, i) => keyed ? chunk('x' + i, `[${i}]`) : `<p>[${i}]</p>`);
      const base = slide(parts.join(''));
      for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) {
        const a = base.replace(`[${i}]`, 'local');
        const b = base.replace(`[${j}]`, 'remote');
        assert.equal(merge(base, a, b), i === j ? null : a.replace(`[${j}]`, 'remote'));
      }
    }
  });

  it('merges independent properties on one tag with text, comments, and notes', () => {
    const base = slide('<p style="font-size: 40px; color: blue">Now</p><!-- X --><aside>Notes</aside>');
    const local = base.replace('40px', '32px').replace('Notes', 'Present').replace(' X ', ' Y ');
    const other = base.replace('blue', 'red').replace('Now', 'Next');
    assert.equal(merge(base, local, other), local.replace('blue', 'red').replace('Now', 'Next'));
    assert.equal(merge(base, local, other.replace('40px', '60px')), null);
  });

  it('retains untouched bytes and inline marks when two ends of a text run change', () => {
    const base = slide("<h1 class='name'>\u732b\ud83d\udc08 and <em>fish &amp; chips</em></h1>");
    assert.equal(merge(base, base.replace('fish', 'rice'), base.replace('chips', 'peas')), base.replace('fish', 'rice').replace('chips', 'peas'));
    assert.equal(merge(base, base.replace('\u732b', '\u84dd\u732b'), base.replace(' and ', ' or ')), base.replace('\u732b', '\u84dd\u732b').replace(' and ', ' or '));
  });

  it('moves, removes and inserts siblings around the other edit', () => {
    const a = chunk('a', 'A'), b = chunk('b', 'B'), c = chunk('c', 'C'), d = '<aside>Notes</aside>';
    const remote = slide(a + b + c).replace('B', 'Other');
    assert.equal(merge(slide(a + b + c), slide(c + b + a), remote), slide(c + b + a).replace('B', 'Other'));
    assert.equal(merge(slide(a + b + c), slide(b + c), remote), slide(b + c).replace('B', 'Other'));
    assert.equal(merge(slide(a + b + c), slide(a + c), remote), null);
    assert.equal(merge(slide(a), slide(a + b), slide(a + c)), slide(a + c + b));
    assert.equal(merge(slide(a), slide(a + d), slide(a + b)), slide(a + b + d));
    assert.equal(merge(slide(a), slide(a + d), slide(a + d.replace('Notes', 'Other'))), null);
    assert.equal(merge(slide(a), slide(a + b + b.replace('id="b"', '')), slide(a + c)), slide(a + c + b + b.replace('id="b"', '')));
  });

  it('merges stable element ids into a slide another editor was changing', () => {
    const unlabeled = '<p>first</p><p>second</p>';
    const id = mintedId('slide', 0);
    const withId = unlabeled.replace('<p>', `<p id="${id}">`);
    const other = unlabeled.replace('first', 'other');
    assert.equal(merge(slide(unlabeled), slide(withId), slide(other)), slide(withId.replace('first', 'other')));
    assert.equal(merge(slide(unlabeled), slide(withId), slide(withId.replace('first', 'other'))), slide(withId.replace('first', 'other')));
  });

  it('separates two generated ids and rewrites the local endpoint', () => {
    const id = mintedId('slide', 1), id2 = mintedId('slide', 2);
    const a = chunk(id, 'One') + `<connector from="${id} right" to="90% 60%"></connector>`;
    const b = chunk(id, 'Two');
    assert.equal(merge(slide(''), slide(a), slide(b)), slide(b + a.replaceAll(id, id2)));
    assert.equal(merge(slide(''), slide(chunk('exact', 'A')), slide(chunk('exact', 'B'))), null);
  });

  it('leaves mixed representations and competing insertions to a person', () => {
    const base = slide('<p>Test</p>');
    assert.equal(merge(base, base.replace('section ', 'section data-flat '), base.replace('Test', 'Other')), null);
    assert.equal(merge(base, base.replace('Test', 'Test one'), base.replace('Test', 'Test two')), null);
  });
});
