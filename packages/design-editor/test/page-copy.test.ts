import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pageCopyName, retargetCopy } from '../src/lib/page-copy.ts';

describe('duplicating a page', () => {
  it('names the copy after the page, counting up past names in use', () => {
    assert.equal(pageCopyName('Flows', ['Flows']), 'Flows copy');
    assert.equal(pageCopyName('Flows', ['Flows', 'Flows copy']), 'Flows copy 2');
    assert.equal(pageCopyName('Flows copy', ['Flows', 'Flows copy', 'Flows copy 2']), 'Flows copy 3');
    assert.equal(pageCopyName('x'.repeat(80), []).length, 75);
    assert.equal(pageCopyName('Flows copy 12', []), 'Flows copy', 'a copy of a copy starts from the base name');
    assert.equal(pageCopyName('Flows copyedit', []), 'Flows copyedit copy');
    assert.equal(pageCopyName('Flows copy 2b', []), 'Flows copy 2b copy');
    assert.equal(pageCopyName('Flows copy 1234567890', []), 'Flows copy 1234567890 copy');
  });

  it('points links and imports between copied artboards at the copies', () => {
    const renames = new Map([
      ['Cart.dc.html', 'Cart-2.dc.html'],
      ['Main.dc.html', 'Main-2.dc.html'],
      ['Card.dc.html', 'Card-2.dc.html'],
    ]);
    const source = [
      '<a href="Cart.dc.html#total">Cart</a>',
      "<a class='x' href='/Cart.dc.html'>Root</a>",
      '<a href="Other.dc.html">Other</a>',
      '<a href="https://example.com/Cart.dc.html">Web</a>',
      '<dc-import name="Card" item="{{ it }}"></dc-import>',
      '<dc-import name="Badge"></dc-import>',
    ].join('\n');
    assert.equal(
      retargetCopy(source, 'Main.dc.html', 'Main-2.dc.html', renames),
      [
        '<a href="Cart-2.dc.html#total">Cart</a>',
        "<a class='x' href='/Cart-2.dc.html'>Root</a>",
        '<a href="Other.dc.html">Other</a>',
        '<a href="https://example.com/Cart.dc.html">Web</a>',
        '<dc-import name="Card-2" item="{{ it }}"></dc-import>',
        '<dc-import name="Badge"></dc-import>',
      ].join('\n'),
    );
  });

  it('reads a link relative to the artboard it was written in', () => {
    const renames = new Map([['flows/Cart.dc.html', 'Cart.dc.html']]);
    assert.equal(retargetCopy('<a href="Cart.dc.html">x</a>', 'flows/Main.dc.html', 'Main.dc.html', renames), '<a href="Cart.dc.html">x</a>');
    assert.equal(retargetCopy('<a href="Cart.dc.html">x</a>', 'Main.dc.html', 'Main-2.dc.html', renames), '<a href="Cart.dc.html">x</a>');
  });
});
