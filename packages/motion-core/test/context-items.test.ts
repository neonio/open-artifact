import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { contextItemRequest, contextItems, publicContextLink } from '../src/index.ts';

describe('Sources shown beside the uploads', () => {
  it('accepts public HTTPS locations, removes token and fragment, and refuses credentials', () => {
    assert.equal(publicContextLink('https://example.org/post?secret=q#where'), 'https://example.org/post');
    for (const bad of ['http://example.org/', 'https://you@example.org/', 'file:///tmp/a', 'data:,x', '', undefined]) {
      assert.equal(publicContextLink(bad), undefined);
    }
  });

  it('reads at most twelve, limits text and does not turn a source title into a request', () => {
    const entry = { title: '  Some \n words\u202e ', id: '42', kind: 'work', for: 'art'.repeat(40) };
    const rows = contextItems({ v: 1, items: [null, { ...entry, id: 'no' }, ...Array(20).fill(entry)] });
    assert.equal(rows.length, 11);
    assert.equal(rows[0].id, undefined);
    assert.equal(rows[1].id, '42');
    assert.equal(rows[1].title, 'Some words');
    assert.equal(rows[1].for?.length, 60);
    assert.match(contextItemRequest(rows[1], true).text, /Use context item 42 more/);
    assert.doesNotMatch(JSON.stringify(contextItemRequest(rows[1], false)), /Some words/);
    assert.deepEqual(contextItems({ v: 2, items: [entry] }), []);
  });
});
