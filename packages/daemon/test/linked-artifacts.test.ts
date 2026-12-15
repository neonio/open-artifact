import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { linkedArtifacts, linkedRecord, type LinkableRecord } from '../src/linked-artifacts.ts';

const deck: LinkableRecord = { id: 'art_deck000001', root: '/work/menu-deck', title: 'Spring menu deck', type: 'slides' };
const doc: LinkableRecord = { id: 'art_doc0000001', root: '/work/notes', title: 'Notes', type: 'docs', remote: { url: 'https://team.example.com/a/art_doc0000001' } };
const records = [deck, doc];

describe('the artifact a link names', () => {
  it('reads its address, its page on this computer at any port, its remote address and its folder', () => {
    assert.equal(linkedRecord('open-artifacts://artifact/art_deck000001', records), deck);
    assert.equal(linkedRecord('open-artifacts://artifact/art_deck000001#slide-3', records), deck);
    assert.equal(linkedRecord('http://localhost:4319/a/art_deck000001', records), deck);
    assert.equal(linkedRecord('http://127.0.0.1:5000/a/art_deck000001/#slide-2', records), deck);
    assert.equal(linkedRecord('https://team.example.com/a/art_doc0000001/?x=1#h', records), doc);
    assert.equal(linkedRecord('/work/menu-deck/', records), deck);
  });

  it('names none for another site, an unknown id or a relative path', () => {
    assert.equal(linkedRecord('https://example.com/a/art_deck000001', records), null);
    assert.equal(linkedRecord('http://localhost:4319/a/art_missing0001', records), null);
    assert.equal(linkedRecord('http://localhost:4319/a/art_deck000001/copy', records), null);
    assert.equal(linkedRecord('menu-deck', records), null);
    assert.equal(linkedRecord('', records), null);
  });

  it('answers by each link as given and leaves the rest out', () => {
    assert.deepEqual(linkedArtifacts(['http://localhost:1/a/art_deck000001', 'https://example.com', '/work/notes'], records), {
      'http://localhost:1/a/art_deck000001': { title: 'Spring menu deck', type: 'slides' },
      '/work/notes': { title: 'Notes', type: 'docs' },
    });
  });
});
