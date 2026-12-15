import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { linkAddress } from '../src/lib/link-address.ts';

describe('typed links', () => {
  it('adds https to a bare address and keeps web, mail, phone and in-page links', () => {
    assert.equal(linkAddress('example.com'), 'https://example.com');
    assert.equal(linkAddress('  HTTPS://Example.com/A  '), 'https://Example.com/A');
    assert.equal(linkAddress('localhost:3000/x'), 'https://localhost:3000/x');
    assert.equal(linkAddress('//cdn.example.com'), 'https://cdn.example.com');
    assert.equal(linkAddress('mailto:a@b.co'), 'mailto:a@b.co');
    assert.equal(linkAddress('tel:+15550100'), 'tel:+15550100');
    assert.equal(linkAddress('#artboard-home'), '#artboard-home');
    assert.equal(linkAddress('/pricing'), '/pricing');
  });

  it('refuses scripts, other schemes, spaces, nothing and very long text', () => {
    assert.equal(linkAddress('javascript:alert(1)'), null);
    assert.equal(linkAddress('data:text/html,x'), null);
    assert.equal(linkAddress('ftp://example.com'), null);
    assert.equal(linkAddress('two words'), null);
    assert.equal(linkAddress('   '), null);
    assert.equal(linkAddress('https://'), null);
    assert.equal(linkAddress(`https://example.com/${'a'.repeat(2048)}`), null);
  });
});
