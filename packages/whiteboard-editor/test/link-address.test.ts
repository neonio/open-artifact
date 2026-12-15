import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { INVALID_WEB_ADDRESS_MESSAGE, isUnlikelyWebAddress } from '../src/lib/link-address.ts';

describe('isUnlikelyWebAddress', () => {
  it('takes dotted hosts, paths, ports and localhost for addresses', () => {
    for (const text of ['example.com', 'a.b.c/x', 'intranet/', 'host:8080/', 'localhost', 'localhost:3000', 'LOCALHOST/x', 'https://x', 'http://anything here'])
      assert.equal(isUnlikelyWebAddress(text), false, text);
  });

  it('turns down words, email addresses and leading dots', () => {
    for (const text of ['hello', 'two words', 'me@example.com', 'a@b/c', '.example.com', 'example.', 'host:8080', ''])
      assert.equal(isUnlikelyWebAddress(text), true, text);
  });

  it('says what to type instead', () => {
    assert.equal(INVALID_WEB_ADDRESS_MESSAGE, 'Enter a web address like https://example.com');
  });
});
