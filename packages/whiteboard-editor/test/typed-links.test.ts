import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { webAddressAtEnd } from '../src/elements/typed-links.ts';

describe('webAddressAtEnd', () => {
  it('finds the address a text ends with', () => {
    assert.deepEqual(webAddressAtEnd('see https://example.com/a?b=1'), { start: 4, href: 'https://example.com/a?b=1' });
    assert.deepEqual(webAddressAtEnd('HTTP://Example.com'), { start: 0, href: 'HTTP://Example.com' });
  });

  it('leaves out closing punctuation and unmatched brackets', () => {
    assert.deepEqual(webAddressAtEnd('(see https://example.com/x).'), { start: 5, href: 'https://example.com/x' });
    assert.deepEqual(webAddressAtEnd('https://en.wikipedia.org/wiki/Set_(mathematics)'), { start: 0, href: 'https://en.wikipedia.org/wiki/Set_(mathematics)' });
    assert.deepEqual(webAddressAtEnd('“https://example.com”'), { start: 1, href: 'https://example.com' });
    assert.deepEqual(webAddressAtEnd('看https://example.com。'), { start: 1, href: 'https://example.com' });
  });

  it('needs the address to start a word', () => {
    assert.equal(webAddressAtEnd('xhttps://example.com'), null);
    assert.equal(webAddressAtEnd('https://'), null);
    assert.equal(webAddressAtEnd('https:///path'), null);
    assert.equal(webAddressAtEnd('example.com'), null);
    assert.equal(webAddressAtEnd('https://example.com and more'), null);
  });

  it('skips addresses with wide punctuation inside, or with other scripts right after a letter', () => {
    assert.equal(webAddressAtEnd('https://例子。com'), null);
    assert.equal(webAddressAtEnd('文https://例子.com'), null);
  });

  it('leaves very long addresses alone', () => {
    assert.equal(webAddressAtEnd(`https://example.com/${'a'.repeat(2100)}`), null);
    assert.deepEqual(webAddressAtEnd(`${'a '.repeat(1200)}https://example.com`)?.href, 'https://example.com');
  });
});
