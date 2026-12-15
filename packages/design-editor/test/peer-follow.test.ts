import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FOLLOW_WORDS, cameraShowing, peersByPage, readPeerView } from '../src/lib/peer-follow.ts';

const peer = (id: string, page: string | null, kind = 'person') => ({ id, kind, state: { page } });

describe('following another person', () => {
  it('reads the view a peer shares, and drops one that makes no sense', () => {
    assert.deepEqual(readPeerView({ x: -10, y: 20, w: 800, h: 600 }), { x: -10, y: 20, w: 800, h: 600 });
    assert.equal(readPeerView({ x: 0, y: 0, w: 0, h: 600 }), null);
    assert.equal(readPeerView({ x: 'a', y: 0, w: 10, h: 10 }), null);
    assert.equal(readPeerView(null), null);
  });

  it('groups the people by page and leaves the agent out', () => {
    const groups = peersByPage([peer('Ana', 'p1'), peer('Bo', 'p2'), peer('Cy', 'p1'), peer('agent', 'p1', 'agent')]);
    assert.deepEqual(groups.get('p1')?.map((each) => each.id), ['Ana', 'Cy']);
    assert.deepEqual(groups.get('p2')?.map((each) => each.id), ['Bo']);
  });

  it('shows the whole of their view, centred', () => {
    assert.deepEqual(cameraShowing({ x: 0, y: 0, w: 800, h: 600 }, { width: 400, height: 600 }, 0.1), { zoom: 0.5, x: 0, y: 150 });
    assert.equal(cameraShowing({ x: 0, y: 0, w: 1e5, h: 1e5 }, { width: 400, height: 400 }, 0.1).zoom, 0.1);
  });

  it('names who is on a page', () => {
    assert.equal(FOLLOW_WORDS.onPage(['Ana'], 0), 'On this page: Ana');
    assert.equal(FOLLOW_WORDS.onPage(['Ana', 'Bo', 'Cy'], 2), 'On this page: Ana, Bo, Cy, and 2 more');
  });
});
