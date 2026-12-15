import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LINK_KEPT, LINK_NOT_SAVED, LinkDrafts, linkDraftKey } from '../src/lib/link-drafts.ts';

describe('unsaved link addresses', () => {
  it('finds the same words whatever the spacing and marks around them', () => {
    assert.equal(linkDraftKey('Read the  ', '**guide**'), linkDraftKey('Read the', 'guide'));
    assert.notEqual(linkDraftKey('Read the', 'guide'), linkDraftKey('Read a', 'guide'));
  });

  it('keeps an address left behind for its words, and says so', () => {
    const drafts = new LinkDrafts();
    assert.equal(drafts.close('left', 'k', 'example.com', true), LINK_KEPT);
    assert.equal(drafts.get('k'), 'example.com');
  });

  it('forgets it when the field is closed on purpose or the link is saved', () => {
    const drafts = new LinkDrafts();
    drafts.close('left', 'k', 'example.com', true);
    assert.equal(drafts.close('cancelled', 'k', 'example.com', true), LINK_NOT_SAVED);
    assert.equal(drafts.get('k'), undefined);
    drafts.close('left', 'k', 'example.com', true);
    assert.equal(drafts.close('saved', 'k', 'example.com', true), null);
    assert.equal(drafts.get('k'), undefined);
  });

  it('says nothing when nothing was typed', () => {
    const drafts = new LinkDrafts();
    assert.equal(drafts.close('left', 'k', null, true), null);
    assert.equal(drafts.close('cancelled', 'k', null, true), null);
  });

  it('only says the address is kept when the words are still there', () => {
    const drafts = new LinkDrafts();
    assert.equal(drafts.close('left', 'k', 'example.com', false), LINK_NOT_SAVED);
    assert.equal(drafts.close('left', null, 'example.com', true), LINK_NOT_SAVED);
  });

  it('remembers the last eight', () => {
    const drafts = new LinkDrafts();
    for (let i = 0; i < 9; i++) drafts.close('left', `k${i}`, `site${i}.com`, true);
    assert.equal(drafts.get('k0'), undefined);
    assert.equal(drafts.get('k8'), 'site8.com');
    assert.equal(drafts.get('k1'), 'site1.com');
  });
});
