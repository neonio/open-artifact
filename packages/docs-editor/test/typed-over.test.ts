import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EditorState, TextSelection } from 'prosemirror-state';
import { schema } from '../src/editor/schema.ts';
import { pendingBlockAt, typedOver } from '../src/suggest/typed-over.ts';

const text = (value: string, marks: unknown[] = []) => ({ type: 'text', text: value, marks });
const para = (bid: string, attrs: Record<string, unknown>, ...content: unknown[]) => ({ type: 'paragraph', attrs: { bid, ...attrs }, content });
const added = (id: string) => ({ suggestId: id, suggestOp: 'ins' });
const ins = (id: string) => ({ type: 'suggestIns', attrs: { suggestId: id } });

// "The last line." (1..15) then a suggested new line "A new one." (17..27).
const doc = schema.nodeFromJSON({ type: 'doc', content: [para('b1', {}, text('The last line.')), para('b2', added('sg_a'), text('A new one.', [ins('sg_a')]))] });
const select = (from: number, to: number) => EditorState.create({ doc, selection: TextSelection.create(doc, from, to) });

describe('a letter typed over a selection that crosses a suggested block', () => {
  it('finds the suggested block an end is in', () => {
    assert.equal(pendingBlockAt(doc, 3), null);
    assert.equal(pendingBlockAt(doc, 20), 'sg_a');
  });

  it('replaces the part outside the suggestion, and can go in at the cursor instead', () => {
    const plan = typedOver(select(7, 20), 7, 20, 'X')!;
    assert.deepEqual(plan.over, { from: 7, to: 15 });
    assert.equal(plan.at, 7);
    const state = select(7, 20);
    const after = state.apply(state.tr.insertText('X', plan.over!.from, plan.over!.to));
    assert.equal(after.doc.child(0).textContent, 'The laX');
    assert.equal(after.doc.child(1).textContent, 'A new one.');
  });

  it('leaves alone a selection wholly outside or wholly inside, and more than one letter', () => {
    assert.equal(typedOver(select(2, 6), 2, 6, 'X'), null);
    assert.equal(typedOver(select(18, 22), 18, 22, 'X'), null);
    assert.equal(typedOver(select(7, 20), 7, 20, 'XY'), null);
  });

  it('from inside the suggestion out: the part after it', () => {
    const second = schema.nodeFromJSON({ type: 'doc', content: [para('b2', added('sg_a'), text('A new one.', [ins('sg_a')])), para('b1', {}, text('The last line.'))] });
    const state = EditorState.create({ doc: second, selection: TextSelection.create(second, 4, 18) });
    const plan = typedOver(state, 4, 18, 'X')!;
    assert.deepEqual(plan.over, { from: 13, to: 18 });
    assert.equal(plan.at, 18);
  });
});
