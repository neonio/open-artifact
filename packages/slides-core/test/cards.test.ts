import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cardLink, compileSlide, readCard, serializeSlide } from '../src/index.ts';

const origin = 'http://127.0.0.1:24107';
const id = 'art_01abcdef1234';
const ref = `open-artifacts://artifact/${id}`;
describe('artifact cards', () => {
  it('normalizes same-host addresses and refuses credentials, other hosts and queries', () => {
    const hash = '#slide-~march';
    for (const link of [ref, ref.replace('artifacts:', 'artifact:'), origin + '/a/' + id, '/a/' + id]) {
      assert.deepEqual(cardLink(link + hash, origin), { id, href: ref + hash, hash });
    }
    for (const href of [origin + '/a/' + id + '?v=old', ref + '?past', ref + '#x y', ref + '/extra',
      'http://u:p@127.0.0.1:24107/a/' + id, 'http://localhost:24107/a/' + id, 'https://example.org/a/' + id]) {
      assert.equal(cardLink(href, origin), undefined);
    }
    assert.deepEqual(readCard(ref, 'anything', '2 3'), { href: ref });
    assert.deepEqual(readCard(ref, 'read', '-2 3'), { href: ref, live: 'read' });
  });
  it('round trips the display mode and the ordinary content used when a frame is unavailable', () => {
    const input = `<section id="a"><div data-artifact="${ref}" data-live="edit" data-card-size="640 112"><p>Read the notes</p></div></section>`;
    const { slide } = compileSlide(input, { id: 'a' });
    const saved = serializeSlide(slide);
    assert.match(saved, /data-live="edit" data-card-size="640 112"/);
    assert.match(saved, /Read the notes/);
    const card = compileSlide(saved, { id: 'a' }).slide.children[0];
    assert.deepEqual(card?.kind === 'box' && card.artifact, { href: ref, live: 'edit', size: [640, 112] });
    assert.doesNotMatch(serializeSlide(compileSlide(input.replace(ref, 'https://example.org'), { id: 'a' }).slide), /data-artifact|data-live/);
  });
});
