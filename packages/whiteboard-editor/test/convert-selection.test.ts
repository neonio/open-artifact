
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { BoardElement } from '@openartifactsai/whiteboard-core';
import { selectionBrief, conversionRefusal, destinations } from '../src/lib/convert-selection.ts';

const group: BoardElement = { id: 'section', type: 'container', x: 0, y: 0, w: 1200, h: 640, color: 'white', text: 'Idea' };
const shape = (id: string, x = 60): BoardElement => ({ id, x, y: 100, type: 'shape', kind: 'rect', color: 'blue', w: 120, h: 60, text: id });
const line = (from: string, to: string): BoardElement => ({ type: 'arrow', id: from + to, from, to, color: '#111111', head: 'end', dash: false, label: '' });

describe('choosing a destination for a board selection', () => {
  it('offers diagram destinations for connected nodes, including the contents of a section', () => {
    const items = [group, shape('a'), shape('b', 300), shape('c', 600), line('a','b'), line('b','c')];
    assert.deepEqual(selectionBrief(items, ['section']), { subject: 'flow', ids: ['section', 'a', 'b', 'c'] });
    assert.deepEqual(selectionBrief(items, ['section', 'a', 'b']), { subject: 'words', ids: ['section', 'a', 'b'] });
    assert.equal(selectionBrief(items, ['a', 'ab']), undefined);
    assert.equal(destinations.table[0], 'sheets');
  });
  it('does not silently truncate the selected items', () => {
    const many = Array.from({ length: 51 }, (_, n) => shape(String(n)));
    assert.deepEqual(selectionBrief([group, ...many], ['section'])?.ids, ['section']);
    assert.equal(selectionBrief([group, ...many], ['section','1','2']), undefined);
    assert.equal(selectionBrief(many, many.map(item => item.id)), undefined);
  });
  it('leaves another request or comment alone and guards against a stale selection', () => {
    assert.match(conversionRefusal(false, true, false, true)!, /comment/);
    assert.match(conversionRefusal(true, false, false, true)!, /chat/);
    assert.match(conversionRefusal(false, false, true, true)!, /request/);
    assert.match(conversionRefusal(false, false, false, false)!, /selection/);
    assert.equal(conversionRefusal(false, false, false, true), undefined);
  });
});
