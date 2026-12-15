import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { linkWords, normalizeLinkAddress } from '../src/lib/link-address.ts';

describe('link addresses', () => {
  it('completes a bare host and refuses what is not a web address', () => {
    assert.equal(normalizeLinkAddress(' example.com/a '), 'https://example.com/a');
    assert.equal(normalizeLinkAddress('HTTP://Example.com'), 'http://Example.com');
    assert.equal(normalizeLinkAddress('localhost:3000'), 'https://localhost:3000');
    assert.equal(normalizeLinkAddress('me@example.com'), null);
    assert.equal(normalizeLinkAddress('hello'), null);
    assert.equal(normalizeLinkAddress('javascript:alert(1)'), null);
  });

  it('names the link button by what a click does', () => {
    assert.equal(linkWords.button(true, undefined), 'Set the link');
    assert.equal(linkWords.button(false, 'https://a.b'), 'Remove the link (https://a.b)');
    assert.equal(linkWords.button(false, undefined), 'Link the whole text');
  });
});
