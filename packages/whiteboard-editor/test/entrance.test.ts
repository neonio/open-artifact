
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { entrances } from '../src/lib/entrance.ts';
import type { BoardElement } from '@openartifactsai/whiteboard-core';

const title = (id: string, x: number): BoardElement => ({ type: 'text', size: 'title', color: 'ink', text: id, id, x, y: 100, wrap: 140 });
describe('showing incoming work', () => {
  it('includes fresh agent writing, ignoring local placements and moves', () => {
    const before = [title('kept', 120)];
    const next = [title('kept', 200), title('local', 40), title('new', 400)];
    assert.deepEqual(entrances(before, next, id => id !== 'local').map(item => item.id), ['new']);
  });
  it('places containers before their children and caps the delay for large boards', () => {
    const section: BoardElement = { type: 'container', id: 'scope', text: 'Section', color: 'blue', x: 0, y: 0, w: 640, h: 400 };
    const plan = entrances([], [section, ...Array.from({ length: 21 }, (_, i) => title('a' + i, 20 + 190 * i))], () => true);
    const start = (id: string) => plan.find(item => item.id === id)!.delay;
    assert.ok(start('scope') < start('a0'));
    assert.equal(start('a0'), start('a1'));
    assert.ok(start('a6') > start('a0'));
    assert.ok(plan.every(item => item.delay + item.duration < 2500));
  });
});
