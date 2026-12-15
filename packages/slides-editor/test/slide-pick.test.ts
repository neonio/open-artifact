import assert from 'node:assert/strict';
import { it } from 'node:test';
import { pickSlide, slideInterval, sweepPick } from '../src/lib/slide-pick.ts';

it('keeps the moving end last in either direction and discards a stale anchor', () => {
  const ids = ['a','b','c','d','e'];
  for (const start of ids) for (const end of ids) {
    const selected = slideInterval(ids, start, end);
    assert.equal(selected[0], start);
    assert.equal(selected.at(-1), end);
    assert.equal(selected.length, Math.abs(ids.indexOf(start) - ids.indexOf(end)) + 1);
    assert.deepEqual(selected, slideInterval(ids, end, start).reverse());
  }
  assert.deepEqual(pickSlide(ids, ['lost','d'], 'd', 'lost', 'b', 'range'), { ids: ['d','c','b'], anchor: 'd', current: 'b' });
});

it('repairs focus after toggling the active thumbnail and contracts a keyboard range', () => {
  const ids = ['a','b','c','d','e'];
  const selected = ['a','b','c','d'];
  assert.deepEqual(pickSlide(ids, selected, 'd', 'a', 'd', 'toggle'), { ids: ['a','b','c'], current: 'c', anchor: 'c' });
  assert.deepEqual(pickSlide(ids, selected, 'd', 'a', 'a', 'range'), { ids: ['b','c','d'], current: 'd', anchor: 'b' });
  assert.deepEqual(pickSlide(ids, selected, 'd', 'a', 'b', 'extend'), { ids: ['a','b'], current: 'b', anchor: 'a' });
});

it('takes a reverse sweep once per remaining slide even during a refresh', () => {
  const deck = ['b','d','a'];
  assert.deepEqual(sweepPick(deck,['a','e','d'],['a','b','c'],true), { ids: ['a','d','b'], anchor: 'a', current: 'b' });
  assert.equal(sweepPick(deck,[],['c'],false), null);
});
