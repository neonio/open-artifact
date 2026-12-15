import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { deckLink, isCopySlideLinkKey, linkedSlide, onlySuffix, readSlideLink } from '../src/lib/slide-link.ts';

describe('slide links', () => {
  const order = ['intro', '7', 'end'];

  it('reads an id link, an older page number and a link to one slide on its own', () => {
    assert.deepEqual(readSlideLink('#slide-~7'), { target: { id: '7' }, only: false });
    assert.deepEqual(readSlideLink('#slide-2'), { target: { page: 2 }, only: false });
    assert.deepEqual(readSlideLink('#slide-~end.only'), { target: { id: 'end' }, only: true });
    assert.deepEqual(readSlideLink('#slide-~end.only.3.3'), { target: { id: 'end' }, only: true });
  });

  it('turns down what is not a slide link', () => {
    for (const hash of ['', '#view-inline', '#slide-~a.b', '#slide-2.only', '#slide-~a.only.3', '#slide-~a.only.x.y', '#slide-~a.only.1.2.3']) {
      assert.equal(readSlideLink(hash), null, hash);
    }
  });

  it('finds the linked slide in the deck, or nothing when it is gone', () => {
    assert.equal(linkedSlide(readSlideLink('#slide-~end.only')!, order), 'end');
    assert.equal(linkedSlide(readSlideLink('#slide-1')!, order), 'intro');
    assert.equal(linkedSlide(readSlideLink('#slide-~gone.only')!, order), null);
    assert.equal(linkedSlide(readSlideLink('#slide-9')!, order), null);
  });

  it('only treats an unversioned address of the editor or its own shell as a jump', () => {
    const shell = 'https://example.com/a/demo';
    const page = `https://page.example.com/decks/demo/index.html?slide_link_base=${encodeURIComponent(shell)}&oa_id=demo#slide-~intro`;
    for (const href of ['#slide-~end', 'https://page.example.com/decks/demo/index.html#slide-3', shell + '#slide-~end.only', shell + '?lang=es#slide-~end']) {
      assert.equal(deckLink(href, page, order), 'end', href);
    }
    for (const other of ['https://user:pass@example.com/a/demo', 'http://example.com/a/demo', 'https://example.com/a/old', 'https://example.com:99/a/demo', 'https://other.example.com/a/demo', 'https://page.example.com/decks/demo/index.html?oa_id=another', shell + '?ver=5', shell + '?past', shell + '?%64raft=1']) {
      assert.equal(deckLink(other + '#slide-~end', page, order), null, other);
    }
    for (const bad of ['#slide-0', '#slide-~none', '#slide-~', 'mailto:user@example.com#slide-1']) {
      assert.equal(deckLink(bad, page, order), null);
    }
  });

  it('writes the place of a slide shown on its own', () => {
    assert.equal(onlySuffix(), '.only');
    assert.equal(onlySuffix({ position: 2, count: 5 }), '.only.2.5');
    assert.deepEqual(readSlideLink('#slide-~7' + onlySuffix({ position: 2, count: 5 })), { target: { id: '7' }, only: true });
  });

  it('matches the copy-slide-link chord while ignoring Ctrl+Cmd+Alt+L', () => {
    assert.equal(isCopySlideLinkKey({ altKey: true, metaKey: true, ctrlKey: false, code: 'KeyL', key: '¬' }), true);
    assert.equal(isCopySlideLinkKey({ altKey: true, metaKey: false, ctrlKey: true, code: 'KeyL', key: 'l' }), true);
    assert.equal(isCopySlideLinkKey({ altKey: true, metaKey: true, ctrlKey: true, code: 'KeyL', key: 'l' }), false);
    assert.equal(isCopySlideLinkKey({ altKey: false, metaKey: true, ctrlKey: false, code: 'KeyL', key: 'l' }), false);
  });
});
