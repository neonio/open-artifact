import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { LinkedArtifact } from '@openartifactsai/runtime';
import { cleanLinkedTitle, linksToAsk, readLinkedArtifacts, watchLinkedArtifacts, type LinkedArtifacts } from '../src/linked-artifacts.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function host(answer: (links: readonly string[]) => Record<string, LinkedArtifact> | Error) {
  const calls: string[][] = [];
  const info = async (links: readonly string[]) => {
    calls.push([...links]);
    const out = answer(links);
    if (out instanceof Error) throw out;
    return out;
  };
  return { calls, info };
}

describe('linked artifacts', () => {
  it('cleans titles and asks about each link once, sorted, at most 200', () => {
    assert.equal(cleanLinkedTitle('  Spring\n menu\u200b  deck '), 'Spring menu deck');
    assert.equal(cleanLinkedTitle('\u200b\u0007'), '');
    assert.equal(cleanLinkedTitle(7), '');
    assert.equal([...cleanLinkedTitle('x'.repeat(300))].length, 120);
    assert.deepEqual(linksToAsk(['b', 'a', 'b', '']), ['a', 'b']);
    assert.equal(linksToAsk(Array.from({ length: 300 }, (_, i) => `l${String(i).padStart(3, '0')}`)).length, 200);
    assert.deepEqual([...readLinkedArtifacts(['a', 'b', 'c'], { a: { title: 'Deck', type: 'slides' }, b: { title: ' ', type: 'docs' } })], [['a', { title: 'Deck', type: 'slides' }]]);
  });

  it('asks again when the links change or the page comes back after a minute', async () => {
    let clock = 0;
    const { calls, info } = host((links) => Object.fromEntries(links.map((link) => [link, { title: link.toUpperCase(), type: 'slides' }])));
    let known: LinkedArtifacts = new Map();
    const watcher = watchLinkedArtifacts({ lookup: () => info, publish: (next) => (known = next), now: () => clock });
    watcher.links(['b', 'a']);
    await settle();
    assert.deepEqual(calls, [['a', 'b']]);
    assert.equal(known.get('a')?.title, 'A');
    watcher.links(['a', 'b', 'a']);
    watcher.cameBack();
    await settle();
    assert.equal(calls.length, 1, 'the same links, back within a minute: not asked again');
    clock = 60_000;
    watcher.cameBack();
    await settle();
    assert.equal(calls.length, 2);
    watcher.links([]);
    assert.equal(known.size, 0);
  });

  it('stops asking a host that does not look links up', async () => {
    const refused = Object.assign(new Error('not here'), { code: 'not_granted' });
    const { calls, info } = host(() => refused);
    const watcher = watchLinkedArtifacts({ lookup: () => info, publish: () => {}, now: () => 1e9 });
    watcher.links(['a']);
    await settle();
    watcher.links(['a', 'b']);
    watcher.cameBack();
    await settle();
    assert.equal(calls.length, 1);
    let asked = 0;
    const none = watchLinkedArtifacts({ lookup: () => (asked++, null), publish: () => {} });
    none.links(['a']);
    none.links(['b']);
    assert.equal(asked, 1);
  });

  it('keeps what it knew of the links still there when a lookup finds nothing', async () => {
    let found = true;
    const { info } = host((links) => (found ? Object.fromEntries(links.map((link) => [link, { title: link, type: 'docs' }])) : {}));
    let known: LinkedArtifacts = new Map();
    const watcher = watchLinkedArtifacts({ lookup: () => info, publish: (next) => (known = next) });
    watcher.links(['a', 'b']);
    await settle();
    found = false;
    watcher.links(['a']);
    await settle();
    assert.deepEqual([...known.keys()], ['a']);
  });
});
