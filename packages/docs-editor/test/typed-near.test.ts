import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EditorState, TextSelection } from 'prosemirror-state';
import { Mapping } from 'prosemirror-transform';
import { schema } from '../src/editor/schema.ts';
import { TypedNearOthers, typedInTheirs } from '../src/suggest/typed-near.ts';

const ins = (id: string) => ({ type: 'suggestIns', attrs: { suggestId: id } });
const paragraph = (bid: string, ...content: unknown[]) => ({ type: 'paragraph', attrs: { bid }, content });
const docOf = (...blocks: unknown[]) => schema.nodeFromJSON({ type: 'doc', content: blocks });
const theirs = (id: string) => id === 'sg_theirs';
const same = new Mapping();

// "The final line." with "final" added by someone else's suggestion: positions 1..16, "final" at 5..10.
const withSuggestion = () =>
  docOf(paragraph('b1', { type: 'text', text: 'The ' }, { type: 'text', text: 'final', marks: [ins('sg_theirs')] }, { type: 'text', text: ' line.' }));

const typeAt = (doc: ReturnType<typeof docOf>, at: number, text: string) => {
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, at) });
  return state.tr.insertText(text, at);
};

describe('words typed near someone else\u2019s suggestion', () => {
  it('letters typed inside it are into it, letters typed at its edge are beside it, others are not followed', () => {
    const doc = withSuggestion();
    assert.deepEqual(typedInTheirs(typeAt(doc, 7, 'zz'), theirs), [{ id: 'sg_theirs', bid: 'b1', letters: 'zz', into: true, from: 7, to: 9 }]);
    const end = typedInTheirs(typeAt(doc, 10, 'x'), theirs);
    assert.equal(end[0]?.id, 'sg_theirs');
    assert.deepEqual(typedInTheirs(typeAt(doc, 2, 'x'), theirs), []);
    assert.deepEqual(typedInTheirs(typeAt(doc, 7, 'zz'), () => false), []);
  });

  it('when the suggestion goes from elsewhere and takes the letters, that is said; not when it was decided here or the letters stay', () => {
    const kept = new TypedNearOthers();
    kept.typed([{ id: 'sg_theirs', bid: 'b1', letters: 'zz', into: true, from: 7, to: 9 }]);
    assert.equal(kept.settle(docOf(paragraph('b1', { type: 'text', text: 'The fizznal line.', marks: [ins('sg_theirs')] })), same, () => false), null);
    assert.equal(kept.size, 1);
    assert.equal(kept.settle(docOf(paragraph('b1', { type: 'text', text: 'The last line.' })), same, () => false), 'into');
    assert.equal(kept.size, 0);

    kept.typed([{ id: 'sg_theirs', bid: 'b1', letters: 'zz', into: true, from: 7, to: 9 }]);
    assert.equal(kept.settle(docOf(paragraph('b1', { type: 'text', text: 'The last line.' })), same, id => id === 'sg_theirs'), null);

    kept.typed([{ id: 'sg_theirs', bid: 'b1', letters: 'zz', into: true, from: 7, to: 9 }]);
    assert.equal(kept.settle(docOf(paragraph('b1', { type: 'text', text: 'The fizznal line.' })), same, () => false), null);

    kept.typed([{ id: 'sg_theirs', bid: 'b1', letters: ' new', into: false, from: 10, to: 14 }]);
    assert.equal(kept.settle(docOf(paragraph('b1', { type: 'text', text: 'The last line.' })), same, () => false), 'beside');
  });

  it('letters the person took out again themself are forgotten; letters typed at two places are followed apart', () => {
    const kept = new TypedNearOthers();
    const typing = typeAt(withSuggestion(), 7, 'zz');
    kept.typed(typedInTheirs(typing, theirs));
    assert.equal(kept.size, 1);
    kept.follow(EditorState.create({ doc: typing.doc }).tr.delete(7, 9).mapping);
    assert.equal(kept.size, 0);

    // "fi|zz|n|yy|al": two runs into the same suggestion, not one "zzyy".
    const first = typeAt(withSuggestion(), 7, 'zz');
    kept.typed(typedInTheirs(first, theirs));
    const second = typeAt(first.doc, 10, 'yy');
    kept.follow(second.mapping);
    kept.typed(typedInTheirs(second, theirs));
    // Withdrawn elsewhere, with the person's letters both left standing in the line: nothing is said.
    assert.equal(kept.settle(docOf(paragraph('b1', { type: 'text', text: 'The zz yy line.' })), same, () => false), null);
  });
});
