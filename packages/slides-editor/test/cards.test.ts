import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pinNode, pinnedRectOf, type BoxNode } from '@openartifactsai/slides-core';
import { cardDestination, makeCard, setCardMode } from '../src/lib/cards.ts';

const self = 'art_1234567890';
const id = 'art_a1234567890';
const base = `open-artifacts://artifact/${id}`;
const href = base + '#slide-~intro';
const info = { title: 'Overview', type: 'slides' };
const host = { origin: 'http://127.0.0.1:9001', self, nested: false, editable: true };
describe('showing an artifact link on a slide', () => {
  it('restricts previews to links verified by the host and reduces permissions in a show', () => {
    const linked = { href, live: 'edit' as const };
    assert.equal(cardDestination(linked, host), undefined);
    assert.equal(cardDestination(linked, { ...host, self: id }, info), undefined);
    assert.equal(cardDestination(linked, { ...host, nested: true }, info)?.frame, undefined);
    assert.equal(cardDestination(linked, host, { ...info, type: 'unknown' })?.frame, undefined);
    assert.equal(cardDestination({ ...linked, href: 'https://other.example/a/' + id }, host, info), undefined);
    const edit = cardDestination(linked, host, info);
    assert.equal(edit?.href, host.origin + '/a/' + id + '#slide-~intro');
    assert.match(edit!.frame!, /open_artifacts_card=edit#slide-~intro$/);
    const showing = cardDestination(linked, { ...host, editable: false }, info);
    assert.match(showing!.frame!, /open_artifacts_card=read#slide-~intro$/);
    assert.match(cardDestination({ href: base, live: 'read' }, host, info)!.frame!, /#view-inline$/);
  });

  it('restores the original size after a permission change', () => {
    const rect = { x: 400, y: 400, w: 700, h: 124 };
    const block = pinNode(makeCard(href), rect) as BoxNode;
    const read = setCardMode(block, 'read');
    const edit = setCardMode(read, 'edit');
    assert.deepEqual(edit.artifact, { href, live: 'edit', size: [700, 124] });
    assert.deepEqual(pinnedRectOf(read), pinnedRectOf(edit));
    const card = setCardMode(edit);
    assert.deepEqual(pinnedRectOf(card), rect);
    assert.deepEqual(card.artifact, { href });
  });
});
